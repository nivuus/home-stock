/** The cart card of the shopping tab: what was scanned, as the shop's route
 *  orders it, with the server's total.
 *
 *  A row reads « name · quantity … price », like the mockup. Tapping it opens
 *  its editor: − and + by one pack, the price paid for the pack, and remove
 *  (two taps: arm, then confirm). Every write goes through the offline
 *  queue: the aisle of a shop is where the network drops.
 *
 *  - Offline taps on − / + add up locally (`delta`) until the server's
 *    quantity for that line changes, so three taps move the figure three
 *    times.
 *  - A typed price is converted to a price per base unit with the pack's
 *    weight; without a weight it is kept on screen with the reason, never
 *    dropped silently.
 *  - Any data refresh or other gesture disarms a pending removal: an armed
 *    « Retirer » found two aisles later must not stay a loaded trigger.
 *  - The off-list count is a toggle: pressed, only the lines off the list
 *    show (what invited itself into the cart, checked before the till); the
 *    total and the count stay the whole cart's. */
import { LitElement, html, css, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import '../shell/ui/hs-card';
import { currencySymbol, formatMoney, type MoneyFormat } from '../money';
import { formatQuantity } from '../stock-groupes';
import { basePriceFromInput, packPriceText } from '../pack-price';
import { groupByAisle, packStep, type CartLine, type SessionData, type Totals } from '../courses-etat';

const LABELS = {
  empty: 'Le panier est vide : scannez un article pour l’y mettre.',
  noAisle: 'Sans rayon',
  noStore: 'Sans enseigne',
  title: 'Courses en cours',
  unpriced: 'sans prix',
  price: 'Prix payé (paquet)',
  priceError: 'Prix non enregistré : poids du paquet inconnu.',
  less: 'Retirer un paquet',
  more: 'Ajouter un paquet',
  remove: 'Retirer du panier',
  confirm: 'Confirmer',
  cancel: 'Annuler',
} as const;

/** The per-piece price label, in the household's currency. */
function pricePerPiece(money: MoneyFormat | undefined): string {
  return `Prix payé (${money ? currencySymbol(money) : ''} / unité)`;
}

function plural(n: number, one: string, many: string): string {
  return n > 1 ? many : one;
}

@customElement('home-stock-courses-panier')
export class CartCard extends LitElement {
  @property({ attribute: false }) data: SessionData | null = null;
  @property({ attribute: false }) file?: FileAttente;
  @property({ attribute: false }) money?: MoneyFormat;
  @property({ attribute: false }) locale?: string;

  @state() private open: number | null = null;
  @state() private armed: number | null = null;
  @state() private typedPrice: Record<number, string> = {};
  @state() private priceError: Record<number, string> = {};
  @state() private delta: Record<number, number> = {};
  /** Only the lines off the list are shown. A display filter, one tap. */
  @state() private offListOnly = false;
  private seenQuantity: Record<number, number> = {};

  protected willUpdate(changed: PropertyValues): void {
    if (!changed.has('data')) return;
    this.armed = null;
    for (const line of this.data?.lines ?? []) {
      if (this.seenQuantity[line.id] === line.quantity) continue;
      this.seenQuantity[line.id] = line.quantity;
      if (this.delta[line.id]) {
        const { [line.id]: _dropped, ...rest } = this.delta;
        this.delta = rest;
      }
    }
  }

  /** Queue then replay at once; `file-changee` keeps the panel's count. */
  private write(type: string, payload: Record<string, unknown>): void {
    if (!this.file) return;
    this.file.add(type, payload);
    this.notifyQueue();
    void this.file.rejouer().then(() => this.notifyQueue()); // policy: allow-fr
  }

  private notifyQueue(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  private shownQuantity(line: CartLine): number {
    return line.quantity + (this.delta[line.id] ?? 0);
  }

  private step(line: CartLine, signed: number): void {
    this.armed = null;
    const next = (this.delta[line.id] ?? 0) + signed;
    const quantity = line.quantity + next;
    if (quantity <= 0) return;
    this.delta = { ...this.delta, [line.id]: next };
    this.write('home_stock/session/update_line', { line_id: line.id, quantity });
  }

  private commitPrice(line: CartLine): void {
    this.armed = null;
    const typed = this.typedPrice[line.id];
    if (typed === undefined) return;
    const perBase = basePriceFromInput(typed, line.base_unit, line.net_quantity, this.money?.locale ?? this.locale);
    if (perBase === null) {
      this.priceError = { ...this.priceError, [line.id]: LABELS.priceError };
      return;
    }
    const { [line.id]: _error, ...errors } = this.priceError;
    const { [line.id]: _typed, ...typedRest } = this.typedPrice;
    this.priceError = errors;
    this.typedPrice = typedRest;
    this.write('home_stock/session/update_line', { line_id: line.id, unit_price: perBase });
  }

  private removeLine(line: CartLine): void {
    this.write('home_stock/session/remove_line', { line_id: line.id });
    this.armed = null;
    this.open = null;
  }

  private lineName(line: CartLine): string {
    const name = line.article_label ?? line.product_name;
    return line.brand ? `${name} — ${line.brand}` : name;
  }

  private renderEditor(line: CartLine): TemplateResult {
    const stepSize = packStep(line);
    const quantity = this.shownQuantity(line);
    const price = this.typedPrice[line.id]
      ?? (this.money ? packPriceText(line.unit_price, line.base_unit, line.net_quantity, this.money) : '');
    return html`
      <div class="editor">
        <div class="quantity">
          <button class="less" aria-label=${LABELS.less} ?disabled=${quantity <= stepSize}
            @click=${() => this.step(line, -stepSize)}>−</button>
          <span class="quantity-value">${formatQuantity(quantity, line.base_unit, this.locale)}</span>
          <button class="more" aria-label=${LABELS.more}
            @click=${() => this.step(line, stepSize)}>+</button>
        </div>
        <label class="price-label">
          ${line.base_unit === 'piece' ? pricePerPiece(this.money) : LABELS.price}
          <input class="price" inputmode="decimal" .value=${price}
            @input=${(e: InputEvent) => {
              this.armed = null;
              this.typedPrice = { ...this.typedPrice, [line.id]: (e.target as HTMLInputElement).value };
            }}
            @change=${() => this.commitPrice(line)} />
        </label>
        ${this.priceError[line.id] ? html`<p class="error">${this.priceError[line.id]}</p>` : nothing}
        ${this.armed === line.id ? html`
          <div class="confirm-remove">
            <button class="confirm" @click=${() => this.removeLine(line)}>${LABELS.confirm}</button>
            <button class="cancel" @click=${() => { this.armed = null; }}>${LABELS.cancel}</button>
          </div>` : html`
          <button class="remove" @click=${() => { this.armed = line.id; }}>${LABELS.remove}</button>`}
      </div>`;
  }

  private renderLine(line: CartLine): TemplateResult {
    const open = this.open === line.id;
    const shown = this.shownQuantity(line);
    const quantity = formatQuantity(shown, line.base_unit, this.locale);
    const amount = line.unit_price === null || !this.money
      ? LABELS.unpriced : formatMoney(shown * line.unit_price, this.money);
    return html`
      <button class="row" data-line=${line.id} aria-expanded=${open ? 'true' : 'false'}
        @click=${() => { this.armed = null; this.open = open ? null : line.id; }}>
        <span class="text">
          <span class="name">${this.lineName(line)}</span>
          <span class="detail">${quantity}</span>
        </span>
        <span class="amount">${amount}</span>
      </button>
      ${open ? this.renderEditor(line) : nothing}`;
  }

  /** One total, said in up to three facts: the estimated share, the lines
   *  with no price, and the list's progress. An unexplained gap with the
   *  receipt ruins trust in everything else. */
  private renderBreakdown(t: Totals): TemplateResult | typeof nothing {
    const facts: string[] = [];
    if (t.estimated !== undefined && t.estimated > 0 && this.money) {
      facts.push(`dont ${formatMoney(t.estimated, this.money)} estimé`);
    }
    const unpriced = t.unpriced_lines ?? 0;
    if (unpriced > 0) facts.push(`${unpriced} ${plural(unpriced, 'ligne sans prix', 'lignes sans prix')}`);
    if ((t.list_items ?? 0) > 0) facts.push(`${t.checked_items ?? 0} / ${t.list_items} de la liste`);
    return facts.length ? html`<p class="breakdown">${facts.join(' · ')}</p>` : nothing;
  }

  render(): TemplateResult | typeof nothing {
    const data = this.data;
    if (!data) return nothing;
    const store = data.session.store ?? LABELS.noStore;
    const count = data.totals.lines;
    const offList = data.totals.off_list_lines ?? 0;
    // No line is off the list any more (one was removed): nothing to filter.
    const filtering = this.offListOnly && offList > 0;
    const shown = filtering ? data.lines.filter((l) => l.off_list === 1) : data.lines;
    return html`
      <hs-card class="card">
        <h2 class="card-title">${`${LABELS.title} · ${store}`}</h2>
        ${data.lines.length === 0 ? html`<p class="empty">${LABELS.empty}</p>` : nothing}
        ${offList > 0 ? html`
          <div class="filters">
            <button class="off-list" aria-pressed=${filtering ? 'true' : 'false'}
              @click=${() => { this.offListOnly = !filtering; }}>${`${offList} hors liste`}</button>
          </div>` : nothing}
        ${groupByAisle(shown, LABELS.noAisle).map((g) => html`
          <h3 class="aisle">${g.aisle}</h3>
          ${g.items.map((line) => this.renderLine(line))}`)}
        <div class="total">
          <span>${`${count} ${plural(count, 'article', 'articles')}`}</span>
          <span class="total-amount">${this.money ? formatMoney(data.totals.total, this.money) : ''}</span>
        </div>
        ${this.renderBreakdown(data.totals)}
      </hs-card>`;
  }

  static styles = [tokens, css`
    :host { display: block; }
    .card-title {
      margin: 0; padding: var(--hs-space-3) var(--hs-space-4) var(--hs-space-1);
      font-size: 0.875rem; font-weight: 500; color: var(--hs-text-2);
    }
    .aisle {
      margin: 0; padding: var(--hs-space-2) var(--hs-space-4) 0;
      font-size: 0.75rem; font-weight: 500; color: var(--hs-text-2); letter-spacing: 0.04em;
    }
    .row {
      display: flex; align-items: center; gap: var(--hs-space-3);
      width: 100%; box-sizing: border-box; min-height: var(--hs-touch);
      padding: var(--hs-space-2) var(--hs-space-4);
      border: none; border-top: 1px solid var(--hs-divider);
      background: none; color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem; text-align: start; cursor: pointer;
    }
    .aisle + .row { border-top: none; }
    .text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .name { overflow-wrap: anywhere; }
    .detail, .amount { color: var(--hs-text-2); font-size: 0.875rem; }
    .amount { flex-shrink: 0; white-space: nowrap; }
    .editor { padding: 0 var(--hs-space-4) var(--hs-space-3); }
    .quantity { display: flex; align-items: center; gap: var(--hs-space-2); }
    .quantity button {
      min-width: var(--hs-touch); min-height: var(--hs-touch); font-size: 1.3rem;
      border-radius: var(--hs-radius-s); border: 1px solid var(--hs-divider);
      background: var(--hs-surface-2); color: var(--hs-text); cursor: pointer;
    }
    .quantity button:disabled { opacity: 0.5; }
    .quantity-value { min-width: 72px; text-align: center; }
    .price-label { display: block; margin-top: var(--hs-space-2); font-size: 0.875rem; color: var(--hs-text-2); }
    .price {
      display: block; width: 100%; box-sizing: border-box; min-height: var(--hs-touch);
      margin-top: var(--hs-space-1); padding: 0 var(--hs-space-3);
      border: 1px solid var(--hs-divider); border-radius: var(--hs-radius-s);
      background: var(--hs-surface); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem;
    }
    .remove, .confirm, .cancel {
      min-height: var(--hs-touch); padding: 0 var(--hs-space-4); margin-top: var(--hs-space-2);
      border-radius: var(--hs-radius-s); font-family: var(--hs-font); font-size: 0.95rem; cursor: pointer;
    }
    /* A border, not a fill: no text holds 4.5:1 on --hs-danger. */
    .remove, .confirm {
      background: var(--hs-surface); color: var(--hs-text); border: 2px solid var(--hs-danger);
    }
    .cancel { background: var(--hs-surface-2); color: var(--hs-text); border: none; }
    .confirm-remove { display: flex; gap: var(--hs-space-2); }
    .total {
      display: flex; justify-content: space-between; gap: var(--hs-space-3);
      padding: var(--hs-space-3) var(--hs-space-4); border-top: 1px solid var(--hs-divider);
      font-weight: 500;
    }
    .filters { padding: var(--hs-space-1) var(--hs-space-4) var(--hs-space-2); }
    .off-list {
      min-height: var(--hs-touch); padding: 0 var(--hs-space-4);
      border: 1px solid var(--hs-divider); border-radius: var(--hs-radius-l);
      background: var(--hs-surface); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 0.875rem; cursor: pointer;
    }
    .off-list[aria-pressed='true'] {
      background: var(--hs-accent); color: var(--hs-on-accent); border-color: transparent;
    }
    .breakdown, .empty {
      margin: 0; padding: 0 var(--hs-space-4) var(--hs-space-3);
      font-size: 0.875rem; color: var(--hs-text-2);
    }
    .error {
      color: var(--hs-text); border-inline-start: 3px solid var(--hs-danger);
      padding-inline-start: var(--hs-space-2); margin: var(--hs-space-2) 0 0; font-size: 0.875rem;
    }
  `];
}
