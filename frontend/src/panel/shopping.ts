/** The shopping trip, as the panel holds it: the open session
 *  (`session/current`), the trip just finished from the Courses tab, the
 *  scans that join the cart, and the badge on « Courses ».
 *
 *  The finished trip lives HERE, not in the Courses element: the receipt
 *  screen replaces that element, and a finish queued offline settles
 *  whenever the network returns. It is memory only: after a reload the tab
 *  shows its start again, and the receipt stays reachable from Plus →
 *  Tickets. The finish names its trip (`session_id`), so a late replay can
 *  never land on a trip started in between. */
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import type { QueueController } from './queue';
import type { Settlement } from '../file-attente';
import type { FinishResult, FinishedTrip, SessionData } from '../courses-etat';

type Call = <T>(type: string, payload?: object) => Promise<T>;

export class ShoppingController implements ReactiveController {
  session: SessionData | null = null;
  finished: FinishedTrip | null = null;
  /** Trips whose finish is queued or in flight. Their session still reads
   *  `shopping` on the server until the finish lands, but for this panel
   *  the trip is over, recap closed or not. */
  private readonly finishing = new Set<number>();

  constructor(private readonly host: ReactiveControllerHost, private readonly call: Call,
              private readonly queue: QueueController) {
    host.addController(this);
  }

  hostConnected(): void {
    void this.refresh();
  }

  /** `session/current` is the truth, not what the panel believed. Offline,
   *  the last session known stays rather than a false one. */
  refresh = async (): Promise<void> => {
    try {
      this.session = await this.call<SessionData | null>('home_stock/session/current');
      this.host.requestUpdate();
    } catch {
      // Offline: keep what is shown.
    }
  };

  /** The trip still open for this panel: `shopping` on the server, and no
   *  « Terminer » tapped on it. */
  get openSession(): SessionData | null {
    const s = this.session;
    return s && s.session.state === 'shopping' && !this.finishing.has(s.session.id) ? s : null;
  }

  /** In the shop. A finish still queued offline already closes the trip
   *  for this panel: a scan then puts the item away, never adds it behind
   *  the finish. */
  get shopping(): boolean {
    return this.finished === null && this.openSession !== null;
  }

  /** The badge on « Courses »: the lines of the cart in progress. */
  get badge(): number {
    return this.shopping ? this.session!.totals.lines : 0;
  }

  /** A scan during the trip joins the cart through the queue; once it is
   *  sent, now or at a later replay, the cart is read again so Courses
   *  shows it. */
  addToCart(articleId: number, quantity: number, unitPrice: number | null): void {
    const file = this.queue.file!;
    const tracked = file.ajouter('home_stock/session/add_line', { // policy: allow-fr
      article_id: articleId, quantity, unit_price: unitPrice,
    });
    this.queue.changed();
    void file.rejouer().then(() => this.queue.changed()); // policy: allow-fr
    this.refreshWhenSent(tracked.settled);
  }

  /** « Terminer les courses »: the recap shows at once, pending until the
   *  server's result arrives, however late. A refusal (its reason is on the
   *  banner) puts the cart back. */
  finish(trip: FinishedTrip): void {
    const file = this.queue.file;
    if (!file) return;
    this.finished = { ...trip, result: null };
    this.finishing.add(trip.sessionId);
    this.host.requestUpdate();
    const tracked = file.ajouter('home_stock/session/finish', { session_id: trip.sessionId }); // policy: allow-fr
    this.queue.changed();
    void file.rejouer().then(() => this.queue.changed()); // policy: allow-fr
    void tracked.settled.then((outcome) => {
      this.finishing.delete(trip.sessionId);
      // The recap shown is this trip's (not closed, no other since).
      if (this.finished?.sessionId === trip.sessionId) {
        this.finished = outcome.sent ? { ...this.finished, result: outcome.response as FinishResult } : null;
      }
      this.host.requestUpdate();
      void this.refresh();
    });
  }

  /** A write that changes the trip: read it again once it lands, however
   *  late (an offline write lands at a replay nobody else awaits). */
  refreshWhenSent(settled: Promise<Settlement>): void {
    void settled.then((outcome) => { if (outcome.sent) void this.refresh(); });
  }

  /** « Fermer » on the recap, pending or not: a pending finish still lands
   *  (and the trip stays over meanwhile, see `openSession`). */
  close = (): void => {
    this.finished = null;
    this.host.requestUpdate();
  };
}
