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

  get shopping(): boolean {
    return this.session?.session.state === 'shopping';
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
    this.host.requestUpdate();
    const tracked = file.ajouter('home_stock/session/finish', { session_id: trip.sessionId }); // policy: allow-fr
    this.queue.changed();
    void file.rejouer().then(() => this.queue.changed()); // policy: allow-fr
    void tracked.settled.then((outcome) => {
      // Closed in the meantime, or another trip finished since: not ours.
      if (this.finished?.sessionId !== trip.sessionId) return;
      this.finished = outcome.sent ? { ...this.finished, result: outcome.response as FinishResult } : null;
      this.host.requestUpdate();
      void this.refresh();
    });
  }

  /** A write that changes the trip: read it again once it lands, however
   *  late (an offline write lands at a replay nobody else awaits). */
  refreshWhenSent(settled: Promise<Settlement>): void {
    void settled.then((outcome) => { if (outcome.sent) void this.refresh(); });
  }

  /** « Fermer » on the recap. */
  close = (): void => {
    this.finished = null;
    this.host.requestUpdate();
  };
}
