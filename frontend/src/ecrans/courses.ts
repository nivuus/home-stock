/** The shopping tab, in three states (`courses-etat.ts` picks one):
 *
 *  - `avant`: one « Commencer les courses » button, the last store used
 *    preselected, the other stores as pills, and a free-text « Autre
 *    magasin » (the one way a new store comes into being).
 *  - `en-magasin`: the cart (`courses-panier.ts`), the list items still to find
 *    in the aisle order of the trip's store, « Terminer les courses », and
 *    « Abandonner les courses » (two taps: the trip's lines never go into
 *    stock). Scanning is the floating Scan button: the scanner opens over
 *    this tab and a scan joins the cart.
 *  - `termine`: what the finish did (into stock, left on Stock's « À
 *    ranger » card, hand-ticked items taken off the list, total), then
 *    « Photographier le ticket », tied to THIS trip by its id, and « Fermer ».
 *
 *  This element holds no trip state: the session comes from the panel, and
 *  the finished trip from the panel's `ShoppingController`, which also
 *  sends the finish (it must outlive this element: the receipt screen
 *  replaces it, and an offline finish may land after that). Starting and
 *  abandoning are written here, through the offline queue. */
import { LitElement, html, css, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import type { ListData, ListLine } from './liste';
import { tokens } from '../shell/ui/tokens';
import { pageStyles } from '../shell/ui/page-styles';
import '../shell/ui/hs-card';
import './courses-panier';
import { formatMoney, type MoneyFormat } from '../money';
import { formatQuantity, type BaseUnit } from '../stock-groupes';
import {
  finishedDay, groupByAisle, preselectedStore, recapOf, shoppingState, stillOnList,
  type FinishedTrip, type LastFinished, type SessionData, type Store,
} from '../courses-etat';

const LABELS = {
  start: 'Commencer les courses',
  starting: 'Ouverture…',
  otherStore: 'Autre magasin',
  otherStorePlaceholder: 'ex. Leclerc',
  noStore: 'Sans enseigne',
  storesError: 'Impossible de récupérer les magasins connus. Saisissez-en un.',
  startQueued: 'Envoi en attente de réseau : les courses s’ouvriront à la reconnexion.',
  onList: 'Encore sur la liste',
  noAisle: 'Sans rayon',
  openList: 'Ouvrir la liste',
  finish: 'Terminer les courses',
  abandon: 'Abandonner les courses',
  abandonWarning: 'Rien de ce panier n’entrera en stock.',
  abandonConfirm: 'Confirmer l’abandon',
  cancel: 'Annuler',
  abandonQueued: 'Envoi en attente de réseau : les courses seront abandonnées à la reconnexion.',
  done: 'Courses terminées',
  last: 'Dernières courses',
  queued: 'En attente d’envoi : le résultat s’affichera au retour du réseau. Les articles scannés hors ligne n’y sont pas encore comptés.',
  photo: 'Photographier le ticket',
  close: 'Fermer',
} as const;

function plural(n: number, one: string, many: string): string {
  return n > 1 ? many : one;
}

@customElement('home-stock-courses')
export class ShoppingScreen extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  @property({ attribute: false }) file?: FileAttente;
  @property({ attribute: false }) money?: MoneyFormat;
  @property({ attribute: false }) locale?: string;
  /** Desktop: the basket and the list side by side (see `pageStyles`). */
  @property({ type: Boolean, reflect: true }) large = false;
  /** Home Assistant's time zone (`hass.config.time_zone`): the last trip's day. */
  @property({ attribute: false }) timeZone?: string;
  /** `session/current`: the open trip, or `null`. */
  @property({ attribute: false }) session: SessionData | null = null;
  @property({ attribute: false }) finished: FinishedTrip | null = null;

  @state() private stores: Store[] = [];
  @state() private chosen: Store | null = null;
  @state() private typedStore = '';
  @state() private storesError: string | null = null;
  /** The last finished trip with no receipt yet: its photo, after a reload
   *  or from another device. */
  @state() private lastFinished: LastFinished | null = null;
  @state() private listItems: ListLine[] = [];
  @state() private busy = false;
  @state() private message: string | null = null;
  @state() private abandonArmed = false;

  protected willUpdate(changed: PropertyValues): void {
    // A refresh disarms the abandon: another device may have changed the
    // trip under the finger that armed it.
    if (changed.has('session')) this.abandonArmed = false;
    // A « waiting for the network » message speaks of the state it was
    // written in: once the trip moves on, it is stale.
    const before = shoppingState(
      changed.has('session') ? (changed.get('session') as SessionData | null) : this.session,
      changed.has('finished') ? (changed.get('finished') as FinishedTrip | null) : this.finished);
    if (before !== shoppingState(this.session, this.finished)) this.message = null;
  }

  /** Each state loads what it shows. A cart refresh (a scan, a quantity)
   *  reloads the list too: a scan ticks the item it matches. */
  protected updated(changed: PropertyValues): void {
    if (!changed.has('session') && !changed.has('finished')) return;
    const now = shoppingState(this.session, this.finished);
    if (now === 'avant') { void this.loadStores(); void this.loadLastFinished(); }
    else if (now === 'en-magasin') void this.loadList();
  }

  private async loadStores(): Promise<void> {
    if (!this.connexion) return;
    this.storesError = null;
    try {
      const [stores, list] = await Promise.all([
        this.connexion.appeler<{ stores: Store[] }>('home_stock/stores/list'), // policy: allow-fr
        this.connexion.appeler<ListData>('home_stock/list/items'),
      ]);
      this.stores = stores.stores;
      if (!this.chosen) this.chosen = preselectedStore(this.stores, list.store_id);
    } catch {
      this.storesError = LABELS.storesError;
    }
  }

  private async loadLastFinished(): Promise<void> {
    if (!this.connexion) return;
    try {
      this.lastFinished = await this.connexion.appeler<LastFinished | null>( // policy: allow-fr
        'home_stock/session/last_finished');
    } catch {
      // Offline: no photo offered rather than one for a trip not confirmed.
      this.lastFinished = null;
    }
  }

  private photograph(sessionId: number): void {
    this.emit('ticket-ouvert', { ticket: null, agent_configure: true, session_id: sessionId });
  }

  private renderLastFinished(last: LastFinished): TemplateResult {
    const locale = this.money?.locale ?? this.locale;
    const day = finishedDay(last.finished_at, locale, this.timeZone);
    const title = [LABELS.last, last.store ?? LABELS.noStore, day].join(' · ');
    return html`
      <hs-card class="card card-last">
        <h2 class="card-title">${title}</h2>
        <div class="row"><span class="name">${this.money ? formatMoney(last.total, this.money) : ''}</span></div>
        <button class="link last-photo" @click=${() => this.photograph(last.session_id)}>${LABELS.photo}</button>
      </hs-card>`;
  }

  private async loadList(): Promise<void> {
    if (!this.connexion) return;
    try {
      // No store_id: the server sorts by the open trip's store.
      const list = await this.connexion.appeler<ListData>('home_stock/list/items');
      this.listItems = stillOnList(list.items);
    } catch {
      // Offline in the shop: keep the last list shown rather than none.
    }
  }

  /** Queue, replay, and say whether THIS write went through. A write that
   *  went through or waits is handed to the panel (`session-changee` with
   *  its `settled`): it reads the trip again when the write lands, even
   *  after this element is gone. */
  private async write(type: string, payload: Record<string, unknown>): Promise<'sent' | 'queued' | 'refused'> {
    if (!this.file) return 'refused';
    const tracked = this.file.add(type, payload);
    this.emit('file-changee');
    void this.file.rejouer().then(() => this.emit('file-changee')); // policy: allow-fr
    const outcome = await tracked.sort;
    if (outcome === 'refusee') return 'refused';
    this.emit('session-changee', { settled: tracked.settled });
    return outcome === 'envoyee' ? 'sent' : 'queued';
  }

  private emit(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  private async start(): Promise<void> {
    if (this.busy) return;
    const typed = this.typedStore.trim();
    const payload = typed ? { store: typed } : this.chosen ? { store_id: this.chosen.id } : {};
    this.busy = true;
    this.message = null;
    const outcome = await this.write('home_stock/session/start', payload);
    this.busy = false;
    // A refusal is already on the panel's banner, in the server's words.
    if (outcome === 'queued') this.message = LABELS.startQueued;
  }

  private async abandon(): Promise<void> {
    const sessionId = this.session?.session.id;
    if (!this.abandonArmed || this.busy || sessionId === undefined) return;
    this.busy = true;
    this.message = null;
    // Named, like a finish: a replay late on the network never closes the
    // trip opened since.
    const outcome = await this.write('home_stock/session/close', { session_id: sessionId });
    this.busy = false;
    this.abandonArmed = false;
    if (outcome === 'queued') this.message = LABELS.abandonQueued;
  }

  private finish(data: SessionData): void {
    this.emit('terminer-courses', {
      sessionId: data.session.id, store: data.session.store,
      cartLines: data.totals.lines, cartTotal: data.totals.total, result: null,
    } satisfies FinishedTrip);
  }

  private renderBefore(): TemplateResult {
    const typed = this.typedStore.trim();
    return html`
      ${this.lastFinished ? this.renderLastFinished(this.lastFinished) : nothing}
      <hs-card class="card">
        <div class="pad">
          ${this.stores.length ? html`
            <div class="pills" role="group" aria-label=${LABELS.otherStore}>
              ${this.stores.map((s) => {
                const on = !typed && this.chosen?.id === s.id;
                return html`
                  <button class="pill ${on ? 'on' : ''}" aria-pressed=${on ? 'true' : 'false'}
                    @click=${() => { this.chosen = s; this.typedStore = ''; }}>${s.name}</button>`;
              })}
            </div>` : nothing}
          ${this.storesError ? html`<p class="error">${this.storesError}</p>` : nothing}
          <label class="field-label">${LABELS.otherStore}
            <input class="other-store" placeholder=${LABELS.otherStorePlaceholder} .value=${this.typedStore}
              @input=${(e: InputEvent) => { this.typedStore = (e.target as HTMLInputElement).value; }} />
          </label>
        </div>
      </hs-card>
      <button class="primary start" ?disabled=${this.busy} @click=${this.start}>
        ${this.busy ? LABELS.starting : LABELS.start}
      </button>`;
  }

  private renderListCard(): TemplateResult | typeof nothing {
    if (this.listItems.length === 0) return nothing;
    return html`
      <hs-card class="card card-list">
        <h2 class="card-title">${`${LABELS.onList} · ${this.listItems.length}`}</h2>
        ${groupByAisle(this.listItems, LABELS.noAisle).map((g) => g.items.map((item) => html`
          <div class="row">
            <span class="name">${item.product_name ?? item.free_text ?? ''}</span>
            <span class="detail">${item.quantity !== null
              ? `${formatQuantity(item.quantity, (item.base_unit ?? 'piece') as BaseUnit, this.locale)} · ${g.aisle}`
              : g.aisle}</span>
          </div>`))}
        <button class="link" @click=${() => this.emit('aller-liste')}>${LABELS.openList}</button>
      </hs-card>`;
  }

  private renderShopping(data: SessionData): TemplateResult {
    return html`
      <div class="split">
      <div class="basket-column">
      <home-stock-courses-panier .data=${data} .file=${this.file} .money=${this.money}
        .locale=${this.locale}></home-stock-courses-panier>
      ${this.large ? nothing : this.renderListCard()}
      <button class="primary finish" ?disabled=${this.busy} @click=${() => this.finish(data)}>
        ${LABELS.finish}
      </button>
      ${this.abandonArmed ? html`
        <p class="warning">${LABELS.abandonWarning}</p>
        <div class="pair">
          <button class="danger confirm-abandon" ?disabled=${this.busy} @click=${this.abandon}>
            ${LABELS.abandonConfirm}</button>
          <button class="quiet" @click=${() => { this.abandonArmed = false; }}>${LABELS.cancel}</button>
        </div>` : html`
        <button class="quiet abandon" @click=${() => { this.abandonArmed = true; }}>${LABELS.abandon}</button>`}
      </div>
      ${this.large ? html`<div class="list-column">${this.renderListCard()}</div>` : nothing}
      </div>`;
  }

  private renderDone(trip: FinishedTrip): TemplateResult {
    const recap = recapOf(trip);
    const money = (v: number) => (this.money ? formatMoney(v, this.money) : '');
    const facts = recap.pending
      ? [`${recap.lines} ${plural(recap.lines, 'article', 'articles')} · ${money(recap.total)}`]
      : [
        `${recap.stored} ${plural(recap.stored, 'article mis en stock', 'articles mis en stock')}`,
        ...(recap.toStore > 0
          ? [`${recap.toStore} à ranger : voir la carte « À ranger » du Stock`] : []),
        ...(recap.untickedRemoved > 0
          ? [`${recap.untickedRemoved} ${plural(recap.untickedRemoved,
            'article coché à la main retiré de la liste', 'articles cochés à la main retirés de la liste')}`]
          : []),
        `Total : ${money(recap.total)}`,
      ];
    return html`
      <hs-card class="card card-done">
        <h2 class="card-title">${`${LABELS.done} · ${trip.store ?? LABELS.noStore}`}</h2>
        ${facts.map((f) => html`<div class="row"><span class="name">${f}</span></div>`)}
        ${recap.pending ? html`<p class="pending" role="status">${LABELS.queued}</p>` : nothing}
      </hs-card>
      <button class="primary photo" ?disabled=${recap.pending}
        @click=${() => this.photograph(trip.result!.session_id)}>
        ${LABELS.photo}
      </button>
      <button class="quiet close" @click=${() => this.emit('courses-fermees')}>${LABELS.close}</button>`;
  }

  render(): TemplateResult {
    const now = shoppingState(this.session, this.finished);
    // Before and after a trip there is one card and its buttons: kept at
    // the narrow width even on desktop, a 1040 px wide button reads as a bar.
    return html`
      ${now === 'en-magasin' ? this.renderShopping(this.session!) : html`<div class="single">${
        now === 'termine' ? this.renderDone(this.finished!) : this.renderBefore()}</div>`}
      ${this.message ? html`<p class="message" role="status">${this.message}</p>` : nothing}`;
  }

  static styles = [tokens, pageStyles, css`
    :host { color: var(--hs-text); }
    .single { max-width: 600px; margin: 0 auto; }
    home-stock-courses-panier { display: block; margin-bottom: var(--hs-space-3); }
    :host([large]) .split {
      display: grid; grid-template-columns: 1fr 1fr;
      gap: var(--hs-space-4); align-items: start;
    }
    .card { display: block; margin-bottom: var(--hs-space-3); }
    .pad { padding: var(--hs-space-3) var(--hs-space-4); }
    .card-title {
      margin: 0; padding: var(--hs-space-3) var(--hs-space-4) var(--hs-space-1);
      font-size: 0.875rem; font-weight: 500; color: var(--hs-text-2);
    }
    .row {
      display: flex; align-items: center; gap: var(--hs-space-3);
      min-height: var(--hs-touch); box-sizing: border-box;
      padding: var(--hs-space-2) var(--hs-space-4); border-top: 1px solid var(--hs-divider);
    }
    .card-title + .row { border-top: none; }
    .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .detail { flex-shrink: 0; color: var(--hs-text-2); font-size: 0.875rem; }
    .pills { display: flex; flex-wrap: wrap; gap: var(--hs-space-2); margin-bottom: var(--hs-space-3); }
    .pill {
      min-height: var(--hs-touch); min-width: var(--hs-touch); padding: 0 var(--hs-space-4);
      border-radius: var(--hs-radius-s); border: 1px solid var(--hs-divider);
      background: var(--hs-surface-2); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem; cursor: pointer;
    }
    .pill.on { background: var(--hs-accent); color: var(--hs-on-accent); border-color: var(--hs-accent); }
    .field-label { display: block; font-size: 0.875rem; color: var(--hs-text-2); }
    .other-store {
      display: block; width: 100%; box-sizing: border-box; min-height: var(--hs-touch);
      margin-top: var(--hs-space-1); padding: 0 var(--hs-space-3);
      border: 1px solid var(--hs-divider); border-radius: var(--hs-radius-s);
      background: var(--hs-surface); color: var(--hs-text); font-family: var(--hs-font); font-size: 1rem;
    }
    .primary, .quiet, .danger, .link {
      display: block; width: 100%; min-height: var(--hs-touch); box-sizing: border-box;
      margin-bottom: var(--hs-space-2); padding: 0 var(--hs-space-4);
      border-radius: var(--hs-radius-l); font-family: var(--hs-font); font-size: 1rem; cursor: pointer;
    }
    .primary { border: none; background: var(--hs-accent); color: var(--hs-on-accent); font-weight: 500; }
    .finish { background: var(--hs-surface); color: var(--hs-text); border: 1px solid var(--hs-accent); }
    .primary:disabled { opacity: 0.5; cursor: default; }
    .quiet { border: none; background: none; color: var(--hs-text-2); }
    /* A border, not a fill: no text holds 4.5:1 on --hs-danger. */
    .danger { background: var(--hs-surface); color: var(--hs-text); border: 2px solid var(--hs-danger); }
    .link { border: none; border-top: 1px solid var(--hs-divider); border-radius: 0; margin: 0;
            background: none; color: var(--hs-text); text-align: start; }
    .pair { display: flex; gap: var(--hs-space-2); }
    .warning, .error {
      color: var(--hs-text); border-inline-start: 3px solid var(--hs-danger);
      padding-inline-start: var(--hs-space-2); margin: 0 0 var(--hs-space-2); font-size: 0.9rem;
    }
    .pending, .message { margin: 0; padding: 0 var(--hs-space-4) var(--hs-space-3); color: var(--hs-text-2); }
  `];
}
