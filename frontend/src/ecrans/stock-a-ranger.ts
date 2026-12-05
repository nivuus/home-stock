/** The « À ranger » card of the Stock tab: the lines a finished trip could
 *  not place (their product has no default location).
 *
 *  Tapping a line opens the list of locations inline; choosing one sends
 *  `session/store_line` with `remember_location`, so the next trip stocks
 *  that product there. « Retirer » (two taps: arm, then confirm) dismisses
 *  the line instead (`session/remove_line`): it never became stock, so no
 *  movement is written, and its trip ends once nothing is left to put away.
 *
 *  Every write goes through the offline queue, keyed per line. A write that
 *  waits for the network shows « En attente » on its line, which takes no
 *  other gesture meanwhile: a second one would carry the same key and be
 *  answered as the first.
 *
 *  A Lit reactive controller rather than a child element: it renders inside
 *  the Stock tab's own shadow root, with its card styles. */
import { css, html, nothing, type ReactiveController, type ReactiveControllerHost,
  type TemplateResult } from 'lit';
import type { FileAttente, Settlement } from '../file-attente';
import { formatQuantity, type LigneARanger, type StockLocation } from '../stock-groupes';
import '../shell/ui/hs-card';

const TITLE = 'À ranger';
const STORE_LABEL = 'Ranger';
const STORE_ERROR = 'Cet article n’a pas pu être rangé.';
const REMOVE_LABEL = 'Retirer';
const REMOVE_CONFIRM = 'Confirmer le retrait';
const REMOVE_ERROR = 'Cet article n’a pas pu être retiré.';
const CANCEL_LABEL = 'Annuler';
const QUEUED_LABEL = 'En attente';
const LOCATION_GROUP = 'Emplacement';

/** What the Stock tab lends its put-away card. */
export type PutAwayHost = ReactiveControllerHost & HTMLElement & {
  file?: FileAttente;
  locale?: string;
  readonly renderRoot: HTMLElement | DocumentFragment;
  readonly updateComplete: Promise<boolean>;
};

export type PutAwayDeps = {
  locations: () => StockLocation[];
  /** Reads the tab again: a line stored or dismissed leaves the card. */
  reload: () => void;
  /** Says a refusal on the tab. */
  report: (message: string) => void;
};

function withId(set: ReadonlySet<number>, id: number): ReadonlySet<number> {
  return new Set(set).add(id);
}

function withoutId(set: ReadonlySet<number>, id: number): ReadonlySet<number> {
  const rest = new Set(set);
  rest.delete(id);
  return rest;
}

export class PutAwayCard implements ReactiveController {
  /** The line whose location choice is open, if any. */
  private openLine: number | null = null;
  /** Lines being sent: a second tap is ignored until the outcome is known. */
  private sending: ReadonlySet<number> = new Set();
  /** Lines whose write is queued for the network. */
  private queued: ReadonlySet<number> = new Set();
  /** The line whose « Retirer » is armed, waiting for its confirmation. */
  private removeArmed: number | null = null;

  constructor(private readonly host: PutAwayHost, private readonly deps: PutAwayDeps) {
    host.addController(this);
  }

  hostConnected(): void {}

  /** Fresh data disarms a removal: an armed « Retirer » must not outlive
   *  what it was armed on. */
  disarm(): void {
    this.removeArmed = null;
    this.host.requestUpdate();
  }

  private notifyQueue(): void {
    this.host.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  private toggle(line: LigneARanger): void {
    this.removeArmed = null;
    this.openLine = this.openLine === line.id ? null : line.id;
    this.host.requestUpdate();
  }

  /** No date from the panel: `estimate_best_before` lets the server date
   *  the batch by the rule « Terminer » uses (today plus the product's shelf
   *  life, marked estimated, so it shows « ~ » and teaches no shelf life;
   *  no shelf life, no date). The key is stable per line, so a replay is the
   *  same action (the server also keys the batch `shopping_line:{id}`). The
   *  command literal stays at the call site, first argument: the offline-queue
   *  contract test finds the queued commands by scanning for
   *  `.write('home_stock/…`. */
  private store(line: LigneARanger, location: StockLocation): void {
    this.write('home_stock/session/store_line', line, {
      line_id: line.id, location_id: location.id, estimate_best_before: true,
      remember_location: true, idempotency_key: `stock-store-line:${line.id}`,
    }, STORE_ERROR);
  }

  private dismiss(line: LigneARanger): void {
    this.removeArmed = null;
    this.write('home_stock/session/remove_line', line, {
      line_id: line.id, idempotency_key: `stock-remove-line:${line.id}`,
    }, REMOVE_ERROR);
  }

  private async armRemove(line: LigneARanger | null): Promise<void> {
    this.removeArmed = line?.id ?? null;
    this.host.requestUpdate();
    await this.host.updateComplete;
    // The tapped button is gone: the focus follows the gesture.
    this.host.renderRoot.querySelector<HTMLButtonElement>(
      line ? '.confirm-remove-line' : '.remove-line')?.focus();
  }

  /** One write for one line, through the queue. Sent: the tab is read
   *  again. Refused: said. Queued: the line shows « En attente » until the
   *  replay settles it. */
  private write(type: string, line: LigneARanger, payload: Record<string, unknown>,
                refused: string): void {
    const file = this.host.file;
    if (!file || this.sending.has(line.id) || this.queued.has(line.id)) return;
    this.sending = withId(this.sending, line.id);
    this.host.requestUpdate();
    const tracked = file.add(type, payload);
    this.notifyQueue();
    void file.rejouer().then(() => this.notifyQueue()); // policy: allow-fr
    void tracked.sort.then((outcome) => {
      this.sending = withoutId(this.sending, line.id);
      if (outcome === 'envoyee') {
        this.openLine = null;
        this.deps.reload();
      } else if (outcome === 'refusee') {
        this.deps.report(refused);
      } else {
        this.queued = withId(this.queued, line.id);
        this.openLine = null;
        void tracked.settled.then((settlement: Settlement) => {
          this.queued = withoutId(this.queued, line.id);
          this.host.requestUpdate();
          if (settlement.sent) this.deps.reload();
          else this.deps.report(refused);
        });
      }
      this.host.requestUpdate();
    });
  }

  private renderLine(line: LigneARanger): TemplateResult {
    const open = this.openLine === line.id;
    const waiting = this.queued.has(line.id);
    const busy = this.sending.has(line.id) || waiting;
    return html`
      <button class="row" data-line=${line.id} aria-expanded=${open ? 'true' : 'false'}
        ?disabled=${busy} @click=${() => this.toggle(line)}>
        <span class="text">
          <span class="name">${line.product_name}</span>
          <span class="detail">${formatQuantity(line.quantity, line.base_unit, this.host.locale)}</span>
        </span>
        <span class="pill neutre">${waiting ? QUEUED_LABEL : busy ? '…' : STORE_LABEL}</span>
      </button>
      ${open ? html`
        <div class="location-choice" role="group" aria-label=${LOCATION_GROUP}>
          ${this.deps.locations().map((l) => html`
            <button ?disabled=${busy} @click=${() => this.store(line, l)}>${l.name}</button>`)}
        </div>
        <div class="line-actions">
          ${this.removeArmed === line.id ? html`
            <button class="confirm-remove-line danger" ?disabled=${busy}
              @click=${() => this.dismiss(line)}>${REMOVE_CONFIRM}</button>
            <button class="cancel-remove-line" ?disabled=${busy}
              @click=${() => this.armRemove(null)}>${CANCEL_LABEL}</button>
          ` : html`
            <button class="remove-line" ?disabled=${busy}
              @click=${() => this.armRemove(line)}>${REMOVE_LABEL}</button>`}
        </div>` : nothing}`;
  }

  render(lines: LigneARanger[]): TemplateResult | typeof nothing {
    if (lines.length === 0) return nothing;
    return html`
      <hs-card class="card card-to-store">
        <h2 class="card-title">${TITLE}</h2>
        ${lines.map((line) => this.renderLine(line))}
      </hs-card>`;
  }

  /** Composed into the Stock tab's styles: the card's rows and pills are
   *  the tab's own. */
  static styles = css`
    .location-choice, .line-actions {
      display: flex; flex-wrap: wrap; gap: var(--hs-space-2);
      padding: 0 var(--hs-space-4) var(--hs-space-3);
    }
    .location-choice button, .line-actions button {
      min-height: var(--hs-touch); min-width: var(--hs-touch);
      padding: 0 var(--hs-space-4); border-radius: var(--hs-radius-s);
      border: 1px solid var(--hs-divider);
      background: var(--hs-surface-2); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem; cursor: pointer;
    }
    .line-actions button { background: var(--hs-surface); }
    /* Danger is a border, never a fill (spec § 6.1 ter). */
    .line-actions button.danger { border: 2px solid var(--hs-danger); }
    .location-choice button:disabled, .line-actions button:disabled { opacity: 0.5; }
  `;
}
