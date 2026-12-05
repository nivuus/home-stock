/** Plus → Tickets: the receipts already photographed, newest first, from
 *  `home_stock/receipt/list`. Each row opens that receipt.
 *
 *  No "new photo" entry here, on purpose: a receipt submitted from Plus
 *  would be attached to no shopping trip. Photographing belongs to Courses,
 *  once the trip is finished.
 *
 *  Emits `ticket-choisi` with `{ receipt_id }`; the panel navigates. */
import { LitElement, html, css } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import { formatMoney, type MoneyFormat } from '../money';
import { formatCivilDate, formatInstantDay } from '../dates';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import '../shell/ui/hs-spinner';
import { RECEIPT_STATE_LABELS, type ReceiptData } from './ticket';
import '../shell/ui/hs-card';
import '../shell/ui/hs-nav-list';

/** One row of `receipt/list`: the receipt columns plus the store's name. */
export type ReceiptSummary = Pick<ReceiptData,
  'id' | 'captured_at' | 'purchased_on' | 'state' | 'total'> & { store_name: string | null };

/** The purchase day when the reading found one (a civil day, never moved
 *  by a time zone), else the day of the capture (an instant, naive UTC),
 *  in Home Assistant's time zone. Written in the person's locale. */
export function dateDuTicket(ticket: ReceiptSummary, locale: string | undefined,
                             timeZone: string | undefined): string {
  if (ticket.purchased_on && /^\d{4}-\d{2}-\d{2}$/.test(ticket.purchased_on)) {
    return formatCivilDate(ticket.purchased_on, locale);
  }
  return formatInstantDay(ticket.captured_at, locale, timeZone);
}

@customElement('home-stock-tickets')
export class EcranTickets extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  @property({ attribute: false }) money?: MoneyFormat;
  /** Home Assistant's time zone (`hass.config.time_zone`): capture days. */
  @property({ attribute: false }) timeZone?: string;

  @state() private tickets: ReceiptSummary[] | null = null;
  @state() private error: string | null = null;

  static styles = [tokens, controlStyles, css`
    :host {
      display: block;
      max-width: 600px; margin: 0 auto;
      padding: var(--hs-space-4) var(--hs-space-3) var(--hs-space-6);
    }
    .error { margin: var(--hs-space-4) var(--hs-space-2); }
    .chargement { display: flex; justify-content: center; padding: var(--hs-space-6) 0; }
  `];

  connectedCallback(): void {
    super.connectedCallback();
    void this.charger();
  }

  private async charger(): Promise<void> {
    if (!this.connexion) return;
    try {
      const reponse = await this.connexion.appeler<{ receipts: ReceiptSummary[] }>(
        'home_stock/receipt/list');
      this.tickets = reponse.receipts;
      this.error = null;
    } catch {
      // Said on screen, never swallowed: an empty list would claim there
      // are no receipts.
      this.error = 'Impossible de charger les tickets — réessayez plus tard.';
    }
  }

  private choisir = (e: CustomEvent<{ id: string }>): void => {
    this.dispatchEvent(new CustomEvent('ticket-choisi', {
      detail: { receipt_id: Number(e.detail.id) }, bubbles: true, composed: true,
    }));
  };

  render() {
    if (this.error) return html`<p class="error hs-error" role="alert">${this.error}</p>`;
    if (this.tickets === null) {
      return html`<p class="chargement"><hs-spinner label="Chargement…"></hs-spinner></p>`;
    }
    if (this.tickets.length === 0) {
      return html`<p class="empty hs-empty">Aucun ticket pour l’instant : photographiez-le à la fin des courses.</p>`;
    }
    const locale = this.money?.locale;
    const items = this.tickets.map((t) => ({
      id: String(t.id),
      label: [dateDuTicket(t, locale, this.timeZone), t.store_name].filter(Boolean).join(' · '),
      supporting: RECEIPT_STATE_LABELS[t.state] ?? t.state,
      trailing: t.total !== null && this.money ? formatMoney(t.total, this.money) : undefined,
      icon: 'receipt' as const,
    }));
    return html`
      <hs-card>
        <hs-nav-list label="Tickets" .items=${items} @hs-item-selected=${this.choisir}></hs-nav-list>
      </hs-card>`;
  }
}
