/** The Stock tab: what expires first, then the stock by location.
 *
 *  Cards, top to bottom: the put-away card when a finished trip left lines
 *  no location could take; the eat-soon card (expired, or due within the
 *  entry's alert threshold, by date); then one card per location. Each batch
 *  wears a date pill (`pastilleDate`). The grouping is pure and lives in
 *  `stock-groupes.ts`; this element loads, filters and renders.
 *
 *  The threshold and today's date come from `home_stock/stock/view_settings`,
 *  never from the device: the card must agree with the expiry sensors. Every
 *  read is redone whenever the server pushes a new summary (after each write,
 *  and on the coordinator's 15-minute tick), so a kitchen tablet left on this
 *  tab overnight moves to the new day and sees what the phone changed.
 *
 *  Tapping a batch opens the batch sheet (`feuille-lot.ts`) over the tab. The
 *  open batch is held by id and read from the current list, so a reload
 *  refreshes what the sheet shows, and closes it when the batch is gone.
 *  On close the focus goes back to the row; when the row left (thrown away,
 *  eaten), to the row now at its place, never to the search field while a
 *  row remains (focusing a text field opens the tablet's keyboard).
 *
 *  Tapping a line to put away opens the list of locations inline; choosing
 *  one sends `session/store_line` with `remember_location`, so the next
 *  trip stocks that product there. */
import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import '../shell/ui/hs-card';
import '../shell/ui/hs-icon';
import './feuille-lot';
import {
  filterByName, formatQuantity, groupesStock, indexByName, pastilleDate,
  type LigneARanger, type Lot, type NameIndex, type StockGroups, type StockLocation,
} from '../stock-groupes';

type ViewSettings = { expiration_alert_days: number; today: string };

const LOAD_ERROR = 'Impossible de lire le stock. Vérifiez la connexion.';
const STORE_ERROR = 'Cet article n’a pas pu être rangé.';
const TO_STORE_TITLE = 'À ranger';
const SOON_TITLE = 'À consommer vite';

@customElement('home-stock-stock')
export class StockScreen extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  @property({ attribute: false }) file?: FileAttente;
  /** The person's locale (`hass.locale.language`): dates and quantities.
   *  Unset, `Intl` falls back to the runtime's own, never to a fixed one. */
  @property({ attribute: false }) locale?: string;

  @state() private batches: NameIndex<Lot> = indexByName([]);
  @state() private locations: StockLocation[] = [];
  @state() private toStore: NameIndex<LigneARanger> = indexByName([]);
  @state() private settings: ViewSettings | null = null;
  @state() private query = '';
  @state() private error: string | null = null;
  @state() private loaded = false;
  /** The line to put away whose location choice is open, if any. */
  @state() private openLine: number | null = null;
  /** Lines being sent: a second tap is ignored until the outcome is known. */
  @state() private sending: ReadonlySet<number> = new Set();
  /** The batch whose sheet is open, by id. */
  @state() private openBatch: number | null = null;

  private unsubscribe?: () => void;
  private pushes = 0;
  /** Bumped by each `load()`: only the latest one may write its answers, so
   *  a slow older round never overwrites a newer one. */
  private generation = 0;
  /** The last grouping and what it was computed from (compared by identity:
   *  every load replaces the arrays, every keystroke the query). */
  private memo?: {
    batches: NameIndex<Lot>; locations: StockLocation[]; toStore: NameIndex<LigneARanger>;
    settings: ViewSettings; query: string; groups: StockGroups;
  };

  connectedCallback(): void {
    super.connectedCallback();
    void this.load();
    this.subscribe();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  /** `home_stock/subscribe` answers at once with the summary it already
   *  holds (see `websocket_api.subscribe`): the mount's own load covers that
   *  first push, so only the later ones, which follow a real change or the
   *  periodic refresh, trigger a reload. */
  private subscribe(): void {
    if (!this.connexion) return;
    this.pushes = 0;
    void this.connexion.abonner(() => { // policy: allow-fr (Connexion's API)
      this.pushes += 1;
      if (this.pushes > 1) void this.load();
    }).then((unsubscribe) => {
      // Disconnected while the subscription was in flight: disconnectedCallback
      // has already run and will not run again, so release it now.
      if (this.isConnected) this.unsubscribe = unsubscribe;
      else unsubscribe();
    });
  }

  private async load(): Promise<void> {
    if (!this.connexion) return;
    const generation = ++this.generation;
    try {
      const [batches, locations, toStore, settings] = await Promise.all([
        this.connexion.appeler<{ batches: Lot[] } | null>('home_stock/batches/list'),
        this.connexion.appeler<{ locations: StockLocation[] } | null>('home_stock/locations/list'),
        this.connexion.appeler<{ lines: LigneARanger[] } | null>('home_stock/session/unstored'),
        this.connexion.appeler<ViewSettings | null>('home_stock/stock/view_settings'),
      ]);
      // Without the server's date there is no honest eat-soon card: say so
      // rather than show a stock where nothing seems to expire.
      if (!settings?.today || typeof settings.expiration_alert_days !== 'number') {
        throw new Error('view_settings answered no date');
      }
      if (generation !== this.generation) return;
      this.batches = indexByName(batches?.batches ?? []);
      this.locations = locations?.locations ?? [];
      this.toStore = indexByName(toStore?.lines ?? []);
      this.settings = settings;
      this.error = null;
      if (this.openBatch !== null && !this.findBatch(this.openBatch)) void this.closeSheet(false);
    } catch {
      if (generation !== this.generation) return;
      this.error = LOAD_ERROR;
    }
    this.loaded = true;
  }

  private groups(settings: ViewSettings): StockGroups {
    const m = this.memo;
    if (m && m.batches === this.batches && m.locations === this.locations
        && m.toStore === this.toStore && m.settings === settings && m.query === this.query) {
      return m.groups;
    }
    const groups = groupesStock(
      filterByName(this.batches, this.query), this.locations,
      settings.today, settings.expiration_alert_days,
      filterByName(this.toStore, this.query),
    );
    this.memo = {
      batches: this.batches, locations: this.locations, toStore: this.toStore,
      settings, query: this.query, groups,
    };
    return groups;
  }

  private notifyQueue(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  private findBatch(id: number): Lot | undefined {
    return this.batches.items.find((lot) => lot.id === id);
  }

  /** Unmounts the sheet and gives the focus back: to the row, again after
   *  the reload a write calls for (the row may have moved card, or left). */
  private async closeSheet(changed: boolean): Promise<void> {
    const id = this.openBatch;
    this.openBatch = null;
    if (id === null) return;
    const position = this.batchRows().findIndex((row) => row.dataset.batch === String(id));
    await this.updateComplete;
    this.focusRow(id, position);
    if (!changed) return;
    await this.load();
    await this.updateComplete;
    // Another sheet opened meanwhile owns the focus now.
    if (this.openBatch === null) this.focusRow(id, position);
  }

  private batchRows(): HTMLElement[] {
    return Array.from(this.renderRoot.querySelectorAll<HTMLElement>('[data-batch]'));
  }

  /** The row of `id`; when it left, the row now at `position` (or the last
   *  one); the search field only when no row is left. */
  private focusRow(id: number, position: number): void {
    const rows = this.batchRows();
    const target = rows.find((row) => row.dataset.batch === String(id))
      ?? (rows.length > 0 ? rows[Math.min(Math.max(position, 0), rows.length - 1)] : null)
      ?? this.renderRoot.querySelector<HTMLElement>('input.search');
    target?.focus();
  }

  private toggle(line: LigneARanger): void {
    this.openLine = this.openLine === line.id ? null : line.id;
  }

  /** No date from the panel: `estimate_best_before` lets the server date
   *  the batch by the rule « Terminer » uses (today plus the product's shelf
   *  life, marked estimated, so it shows « ~ » and teaches no shelf life;
   *  no shelf life, no date). The key is stable per line, so a replay is the
   *  same action (the server also keys the batch `shopping_line:{id}`). */
  private store(line: LigneARanger, location: StockLocation): void {
    if (!this.file || this.sending.has(line.id)) return;
    const payload: Record<string, unknown> = {
      line_id: line.id, location_id: location.id, estimate_best_before: true,
      remember_location: true, idempotency_key: `stock-store-line:${line.id}`,
    };

    this.sending = new Set(this.sending).add(line.id);
    const tracked = this.file.ajouter('home_stock/session/store_line', payload); // policy: allow-fr
    this.notifyQueue();
    void this.file.rejouer().then(() => this.notifyQueue()); // policy: allow-fr
    void tracked.sort.then((outcome) => {
      const rest = new Set(this.sending);
      rest.delete(line.id);
      this.sending = rest;
      if (outcome === 'envoyee') {
        this.openLine = null;
        void this.load();
      } else if (outcome === 'refusee') {
        this.error = STORE_ERROR;
      }
    });
  }

  private renderBatch(lot: Lot, withLocation: boolean): TemplateResult {
    const settings = this.settings!;
    const pill = pastilleDate(lot, settings.today, this.locale, settings.expiration_alert_days);
    const quantity = formatQuantity(lot.remaining, lot.base_unit, this.locale);
    return html`
      <button class="row" data-batch=${lot.id} @click=${() => { this.openBatch = lot.id; }}>
        <span class="text">
          <span class="name">${lot.product_name}</span>
          <span class="detail">${withLocation ? `${lot.location_name} · ${quantity}` : quantity}</span>
        </span>
        <span class="pill ${pill.ton}">${pill.ton === 'danger'
          ? html`<hs-icon name="alert"></hs-icon>` : nothing}${pill.texte}</span>
      </button>`;
  }

  private renderToStore(lines: LigneARanger[]): TemplateResult | typeof nothing {
    if (lines.length === 0) return nothing;
    return html`
      <hs-card class="card card-to-store">
        <h2 class="card-title">${TO_STORE_TITLE}</h2>
        ${lines.map((line) => {
          const open = this.openLine === line.id;
          const busy = this.sending.has(line.id);
          return html`
            <button class="row" data-line=${line.id} aria-expanded=${open ? 'true' : 'false'}
              ?disabled=${busy} @click=${() => this.toggle(line)}>
              <span class="text">
                <span class="name">${line.product_name}</span>
                <span class="detail">${formatQuantity(line.quantity, line.base_unit, this.locale)}</span>
              </span>
              <span class="pill neutre">${busy ? '…' : 'Ranger'}</span>
            </button>
            ${open ? html`
              <div class="location-choice" role="group" aria-label="Emplacement">
                ${this.locations.map((l) => html`
                  <button ?disabled=${busy} @click=${() => this.store(line, l)}>${l.name}</button>`)}
              </div>` : nothing}`;
        })}
      </hs-card>`;
  }

  render() {
    const search = html`
      <input class="search" type="search" placeholder="Chercher dans le stock"
        aria-label="Chercher dans le stock" .value=${this.query}
        @input=${(e: Event) => { this.query = (e.target as HTMLInputElement).value; }} />`;
    const error = this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing;
    if (!this.settings) return html`${search}${error}`;

    const groups = this.groups(this.settings);
    const empty = groups.aRanger.length === 0 && groups.vite.length === 0
      && groups.parEmplacement.length === 0;
    return html`
      ${search}${error}
      ${this.renderToStore(groups.aRanger)}
      ${groups.vite.length > 0 ? html`
        <hs-card class="card card-soon">
          <h2 class="card-title">${SOON_TITLE}</h2>
          ${groups.vite.map((lot) => this.renderBatch(lot, true))}
        </hs-card>` : nothing}
      ${groups.parEmplacement.map((g) => html`
        <hs-card class="card" data-location=${g.locationId}>
          <h2 class="card-title">${g.emplacement}</h2>
          ${g.lots.map((lot) => this.renderBatch(lot, false))}
        </hs-card>`)}
      ${empty && this.loaded ? html`
        <p class="empty">${this.query.trim() ? 'Rien ne correspond.' : 'Le stock est vide.'}</p>` : nothing}
      ${this.renderSheet(this.settings)}`;
  }

  private renderSheet(settings: ViewSettings): TemplateResult | typeof nothing {
    const lot = this.openBatch === null ? undefined : this.findBatch(this.openBatch);
    if (!lot) return nothing;
    return html`
      <home-stock-feuille-lot .lot=${lot} .emplacements=${this.locations} .file=${this.file}
        .today=${settings.today} .locale=${this.locale}
        @fermee=${(e: CustomEvent<{ changed: boolean }>) => { void this.closeSheet(e.detail.changed); }}>
      </home-stock-feuille-lot>`;
  }

  static styles = [tokens, css`
    :host {
      display: block; box-sizing: border-box;
      max-width: 600px; margin: 0 auto;
      /* Room under the last card for the floating Scan button. */
      padding: var(--hs-space-3) var(--hs-space-3) calc(var(--hs-touch) + var(--hs-space-6));
    }
    .search {
      display: block; width: 100%; box-sizing: border-box;
      min-height: var(--hs-touch); margin-bottom: var(--hs-space-3);
      padding: 0 var(--hs-space-4);
      border: 1px solid var(--hs-divider); border-radius: var(--hs-radius-l);
      background: var(--hs-surface); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem;
    }
    .search::placeholder { color: var(--hs-text-2); opacity: 1; }
    .card { margin-bottom: var(--hs-space-3); }
    .card-title {
      margin: 0; padding: var(--hs-space-3) var(--hs-space-4) var(--hs-space-1);
      font-size: 0.875rem; font-weight: 500; color: var(--hs-text-2);
    }
    .row {
      display: flex; align-items: center; gap: var(--hs-space-3);
      width: 100%; box-sizing: border-box; min-height: var(--hs-touch);
      padding: var(--hs-space-2) var(--hs-space-4);
      border: none; border-top: 1px solid var(--hs-divider);
      background: none; color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem; text-align: start; cursor: pointer;
    }
    .card-title + .row { border-top: none; }
    .row:disabled { cursor: default; }
    .text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .name { overflow-wrap: anywhere; }
    .detail { color: var(--hs-text-2); font-size: 0.875rem; overflow-wrap: anywhere; }
    .pill {
      flex-shrink: 0; white-space: nowrap;
      display: inline-flex; align-items: center; gap: var(--hs-space-1);
      padding: 2px var(--hs-space-2); border-radius: var(--hs-radius-s);
      font-size: 0.8125rem; border: 1px solid transparent;
    }
    /* Drawn in the pill's text colour (currentColor): the expired cue that
       does not rest on the danger border alone (WCAG 1.4.11). */
    .pill hs-icon { width: 1.125em; height: 1.125em; }
    /* Each tone carries its own background and text pair. Danger is never a
       fill (--error-color sits near 4.3:1 against both text colours): a
       border on the card surface, the text staying --hs-text, plus the
       alert icon and the word, since that border can fall under 3:1. */
    .pill.danger {
      background: var(--hs-surface); color: var(--hs-text);
      border: 2px solid var(--hs-danger); font-weight: 500;
    }
    .pill.warning { background: var(--hs-warning); color: var(--hs-on-warning); }
    .pill.estime { background: var(--hs-accent); color: var(--hs-on-accent); }
    .pill.neutre { background: var(--hs-surface-2); color: var(--hs-text); }
    .pill.inconnu {
      background: var(--hs-surface); color: var(--hs-text);
      border: 1px dashed var(--hs-text-2);
    }
    .location-choice {
      display: flex; flex-wrap: wrap; gap: var(--hs-space-2);
      padding: 0 var(--hs-space-4) var(--hs-space-3);
    }
    .location-choice button {
      min-height: var(--hs-touch); min-width: var(--hs-touch);
      padding: 0 var(--hs-space-4); border-radius: var(--hs-radius-s);
      border: 1px solid var(--hs-divider);
      background: var(--hs-surface-2); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem; cursor: pointer;
    }
    .location-choice button:disabled { opacity: 0.5; }
    .error {
      color: var(--hs-text); border-inline-start: 3px solid var(--hs-danger);
      padding-inline-start: var(--hs-space-2); margin: 0 0 var(--hs-space-3);
    }
    .empty { text-align: center; color: var(--hs-text-2); margin-top: var(--hs-space-6); }
  `];
}
