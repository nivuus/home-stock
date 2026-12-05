/** The batch sheet: what a tap on a Stock row opens, to act on that batch.
 *
 *  Four gestures, every write through the offline queue (`FileAttente`):
 *  - the date: confirm the one shown (sent unchanged, which clears the
 *    « ~ » of an estimate), « +1 sem » / « +1 mois » (7 and 31 days)
 *    from the household's civil date (`today`, from `stock/view_settings`,
 *    never the device clock), or any date from the native picker →
 *    `batch/set_best_before`;
 *  - « J'en mange »: the existing eat screen, aimed at THIS batch, through
 *    the panel's `manger-produit` `{product_id, batch_id}`; nothing is
 *    written here;
 *  - « Jeter »: two taps, as every destructive gesture of the panel, then
 *    the whole remaining quantity as waste → `stock/consume`;
 *  - move: the other locations inline, then `batch/transfer`.
 *
 *  Emits `fermee` with `{ changed }` (bubbles, composed) when it should
 *  close: after a write the server accepted (`changed: true`), or on
 *  Escape, a tap on the scrim, or « J'en mange » (`changed: false`). The
 *  owner unmounts it and puts the focus back. A refused or queued write
 *  keeps it open, with a message: for a refusal, the server's own reason,
 *  since the panel's banner that also gets it is behind the scrim. */
import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import '../shell/ui/hs-sheet';
import {
  addDays, formatQuantity, pastilleDate, type Lot, type StockLocation,
} from '../stock-groupes';

/** `const.REASON_WASTE` on the server. */
const REASON_WASTE = 'waste';
/** Labelled as the spec and mockup say; counted in days from `today`. */
const SHORTCUTS = [{ days: 7, label: '+1 sem' }, { days: 31, label: '+1 mois' }] as const;

const CONFIRM_LABEL = 'Confirmer';
const NO_DATE = 'Sans date';
const ESTIMATED_PREFIX = 'Date estimée :';
const DATE_PREFIX = 'Date limite :';
const DATE_GROUP = 'Date limite';
const CHOOSE_LABEL = 'Choisir…';
const CHOOSE_INPUT_LABEL = 'Choisir une date limite';
const EAT_LABEL = 'J’en mange';
const DISCARD_LABEL = 'Jeter';
const DISCARD_CONFIRM_PREFIX = 'Tout jeter';
const CANCEL_LABEL = 'Annuler';
const MOVE_LABEL = 'Déplacer';
const MOVE_GROUP = 'Déplacer vers';
const QUEUED = 'Pas de réseau : le geste est en file et partira au retour de la connexion.';

const absoluteFormats = new Map<string, Intl.DateTimeFormat>();

/** A civil date in the locale, read at UTC midnight so a device west of
 *  Greenwich does not show the day before. */
function formatDate(iso: string, locale: string | undefined, short: boolean): string {
  const key = `${locale}|${short}`;
  let format = absoluteFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, short
      ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
      : { dateStyle: 'medium', timeZone: 'UTC' });
    absoluteFormats.set(key, format);
  }
  const [year, month, day] = iso.split('-').map(Number);
  return format.format(new Date(Date.UTC(year, month - 1, day)));
}

@customElement('home-stock-feuille-lot')
export class BatchSheet extends LitElement {
  @property({ attribute: false }) lot?: Lot;
  /** Every location, the batch's own included (it is left out of the targets). */
  @property({ attribute: false }) emplacements: StockLocation[] = [];
  @property({ attribute: false }) file?: FileAttente;
  /** The household's civil date (`stock/view_settings`). */
  @property({ attribute: false }) today?: string;
  @property({ attribute: false }) locale?: string;

  /** A write is out: every gesture waits for its outcome. */
  @state() private sending = false;
  /** A write is queued for the network: no second gesture would be honest. */
  @state() private queued = false;
  @state() private discardArmed = false;
  @state() private moveOpen = false;
  @state() private error: string | null = null;

  private close(changed: boolean): void {
    this.dispatchEvent(new CustomEvent('fermee', {
      detail: { changed }, bubbles: true, composed: true,
    }));
  }

  private notifyQueue(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  /** One write, then close on success. The queue stamps the idempotency
   *  key and keeps it across replays. */
  private send(type: string, payload: Record<string, unknown>): void {
    if (!this.file || this.sending || this.queued) return;
    this.sending = true;
    this.error = null;
    const tracked = this.file.ajouter(type, payload); // policy: allow-fr (FileAttente's API)
    this.notifyQueue();
    void this.file.rejouer().then(() => this.notifyQueue()); // policy: allow-fr
    void Promise.all([tracked.sort, tracked.refusal]).then(([outcome, reason]) => {
      this.sending = false;
      if (outcome === 'envoyee') {
        this.close(true);
      } else if (outcome === 'refusee') {
        // The banner that also gets it sits behind the scrim.
        this.error = reason;
      } else {
        this.queued = true;
        this.error = QUEUED;
      }
    });
  }

  private setDate(lot: Lot, bestBefore: string): void {
    this.send('home_stock/batch/set_best_before', { batch_id: lot.id, best_before: bestBefore });
  }

  /** The input stays empty: `change` does not fire for the value already
   *  there, so a preset (today, or the current date) could never be picked. */
  private pickDate(lot: Lot, event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value;
    input.value = '';
    if (value) this.setDate(lot, value);
  }

  private eat(lot: Lot): void {
    this.dispatchEvent(new CustomEvent('manger-produit', {
      detail: { product_id: lot.product_id, batch_id: lot.id }, bubbles: true, composed: true,
    }));
    this.close(false);
  }

  private async armDiscard(armed: boolean): Promise<void> {
    this.discardArmed = armed;
    await this.updateComplete;
    // The tapped button is gone: the focus follows the gesture.
    this.renderRoot.querySelector<HTMLButtonElement>(armed ? '.confirm-discard' : '.discard')?.focus();
  }

  private discard(lot: Lot): void {
    this.send('home_stock/stock/consume', {
      product_id: lot.product_id, batch_id: lot.id, quantity: lot.remaining, reason: REASON_WASTE,
    });
  }

  private move(lot: Lot, location: StockLocation): void {
    this.send('home_stock/batch/transfer', { batch_id: lot.id, location_id: location.id });
  }

  private renderDates(lot: Lot, today: string, busy: boolean): TemplateResult {
    const estimated = Boolean(lot.best_before_estimated);
    const current = lot.best_before;
    return html`
      <div class="chips" role="group" aria-label=${DATE_GROUP}>
        ${current !== null ? html`
          <button class="chip date-confirm ${estimated ? '' : 'on'}" ?disabled=${busy}
            aria-pressed=${estimated ? 'false' : 'true'} @click=${() => this.setDate(lot, current)}>
            ${estimated ? `${CONFIRM_LABEL} ` : ''}${pastilleDate(lot, today, this.locale, 0).texte}
          </button>` : nothing}
        ${SHORTCUTS.map(({ days, label }) => {
          const target = addDays(today, days);
          return html`
            <button class="chip date-plus-${days}" ?disabled=${busy}
              @click=${() => this.setDate(lot, target)}>
              <span>${label}</span>
              <span class="sub">${formatDate(target, this.locale, true)}</span>
            </button>`;
        })}
        <label class="chip date-choose">
          <span>${CHOOSE_LABEL}</span>
          <input type="date" aria-label=${CHOOSE_INPUT_LABEL} ?disabled=${busy}
            @click=${(e: Event) => (e.target as HTMLInputElement).showPicker?.()}
            @change=${(e: Event) => this.pickDate(lot, e)} />
        </label>
      </div>`;
  }

  private renderActions(lot: Lot, busy: boolean): TemplateResult {
    const targets = this.emplacements.filter((l) => l.id !== lot.location_id);
    const quantity = formatQuantity(lot.remaining, lot.base_unit, this.locale);
    return html`
      <div class="chips">
        <button class="chip eat" ?disabled=${busy} @click=${() => this.eat(lot)}>${EAT_LABEL}</button>
        ${this.discardArmed ? html`
          <button class="chip danger confirm-discard" ?disabled=${busy}
            @click=${() => this.discard(lot)}>${DISCARD_CONFIRM_PREFIX} (${quantity})</button>
          <button class="chip cancel-discard" ?disabled=${busy}
            @click=${() => this.armDiscard(false)}>${CANCEL_LABEL}</button>
        ` : html`
          <button class="chip discard" ?disabled=${busy}
            @click=${() => this.armDiscard(true)}>${DISCARD_LABEL}</button>`}
        ${targets.length > 0 ? html`
          <button class="chip move" ?disabled=${busy} aria-expanded=${this.moveOpen ? 'true' : 'false'}
            @click=${() => { this.moveOpen = !this.moveOpen; }}>${MOVE_LABEL}</button>` : nothing}
      </div>
      ${this.moveOpen ? html`
        <div class="chips move-choice" role="group" aria-label=${MOVE_GROUP}>
          ${targets.map((l) => html`
            <button class="chip" ?disabled=${busy} @click=${() => this.move(lot, l)}>${l.name}</button>`)}
        </div>` : nothing}`;
  }

  render() {
    const lot = this.lot;
    const today = this.today;
    if (!lot || !today) return nothing;
    const busy = this.sending || this.queued;
    const date = lot.best_before === null ? NO_DATE
      : `${lot.best_before_estimated ? ESTIMATED_PREFIX : DATE_PREFIX} ${formatDate(lot.best_before, this.locale, false)}`;
    const quantity = formatQuantity(lot.remaining, lot.base_unit, this.locale);
    return html`
      <hs-sheet .label=${lot.product_name} @sheet-close=${() => this.close(false)}>
        <h2 class="title">${lot.product_name}</h2>
        <p class="detail">${date} · ${lot.location_name} · ${quantity}</p>
        ${this.renderDates(lot, today, busy)}
        ${this.renderActions(lot, busy)}
        ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      </hs-sheet>`;
  }

  static styles = [tokens, css`
    :host { display: contents; }
    .title {
      margin: 0; font-size: 1.125rem; font-weight: 500; color: var(--hs-text);
      overflow-wrap: anywhere;
    }
    .detail {
      margin: var(--hs-space-1) 0 var(--hs-space-2);
      color: var(--hs-text-2); font-size: 0.875rem; overflow-wrap: anywhere;
    }
    .chips {
      display: flex; flex-wrap: wrap; gap: var(--hs-space-2);
      margin: var(--hs-space-2) 0;
    }
    .chip {
      position: relative; box-sizing: border-box;
      display: inline-flex; flex-direction: column; align-items: center; justify-content: center;
      min-height: var(--hs-touch); min-width: var(--hs-touch);
      padding: 0 var(--hs-space-4);
      /* An inset ring, not a border: the padding box stays the full 62 px,
         so the input laid over « Choisir… » is a full-size target. */
      border: 0; box-shadow: inset 0 0 0 1px var(--hs-divider);
      border-radius: var(--hs-radius-s);
      background: var(--hs-surface); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem; cursor: pointer;
    }
    .chip:disabled { opacity: 0.5; cursor: default; }
    .chip.on { background: var(--hs-accent); color: var(--hs-on-accent); box-shadow: none; }
    /* Danger is a border, never a fill (spec § 6.1 ter): two taps protect
       the gesture, not its colour. */
    .chip.danger { box-shadow: inset 0 0 0 2px var(--hs-danger); }
    .sub { font-size: 0.75rem; color: inherit; opacity: 0.8; }
    /* The native input covers its chip, transparent: a tap anywhere on
       « Choisir… » is a tap on the input, which opens the platform picker. */
    .date-choose input {
      position: absolute; top: 0; right: 0; bottom: 0; left: 0;
      width: 100%; height: 100%; box-sizing: border-box; margin: 0; padding: 0; border: 0;
      opacity: 0; cursor: pointer;
      font-size: 1rem;
    }
    .date-choose:focus-within { outline: 2px solid var(--hs-accent); outline-offset: 2px; }
    .error {
      margin: var(--hs-space-2) 0 0; color: var(--hs-text);
      border-inline-start: 3px solid var(--hs-danger); padding-inline-start: var(--hs-space-2);
    }
  `];
}
