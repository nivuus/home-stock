/** Putting a scanned item away directly, when no trip is open.
 *
 *  Shown by the item sheet once the article is resolved (`article-pret` in
 *  `rangement` mode). It sends `home_stock/stock/add` through the offline
 *  queue with `estimate_best_before`: the server dates the batch by the
 *  product's shelf life, marked estimated (« ~ » on the Stock tab, fixed
 *  from the batch sheet), the rule a finished trip uses.
 *
 *  The location is the product's default one, sent at once. A product with
 *  none gets the location pills Stock's « À ranger » card shows, and the
 *  one picked becomes the product's default, as there; a refusal
 *  shows them too, with the server's reason, so another location can be
 *  picked. Once sent (or queued offline: the queue keeps it and replays
 *  it), `article-range` tells the panel, which goes back to the opener.
 *
 *  The idempotency key is drawn once per put-away: a second tap after a
 *  refusal, or a replay, is the same action to the server. */
import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import type { ArticlePret } from './fiche';
import type { StockLocation } from '../stock-groupes';
import { tokens } from '../shell/ui/tokens';

/** What the panel receives once the item is sent or queued. */
export type PutAwayDone = { queued: boolean; offDroppedFields: string[] };

const LABELS = {
  choose: 'Où le ranger ?',
  sending: 'Rangement…',
  locationsError: 'Impossible de récupérer les emplacements. Vérifiez la connexion.',
  noLocation: 'Aucun emplacement n’existe encore : créez-en un dans les réglages.',
} as const;

@customElement('home-stock-fiche-rangement')
export class PutAwayStep extends LitElement {
  @property({ attribute: false }) item!: ArticlePret;
  /** The product's default location, or `null` to ask. */
  @property({ attribute: false }) defaultLocationId: number | null = null;
  @property({ attribute: false }) connexion?: Connexion;
  @property({ attribute: false }) file?: FileAttente;

  @state() private locations: StockLocation[] | null = null;
  @state() private asking = false;
  @state() private busy = false;
  @state() private error: string | null = null;

  private readonly key = `fiche-put-away:${crypto.randomUUID()}`;

  protected firstUpdated(): void {
    if (this.defaultLocationId !== null) void this.store(this.defaultLocationId);
    else void this.ask();
  }

  private async ask(): Promise<void> {
    this.asking = true;
    if (this.locations !== null || !this.connexion) return;
    try {
      const answer = await this.connexion.appeler<{ locations: StockLocation[] }>( // policy: allow-fr
        'home_stock/locations/list');
      this.locations = answer.locations;
    } catch {
      this.error = LABELS.locationsError;
    }
  }

  /** `picked`: chosen from the pills, so remembered as the product's
   *  default (`remember_location`), as Stock's « À ranger » card does. */
  private async store(locationId: number, picked = false): Promise<void> {
    if (!this.file || this.busy) return;
    this.busy = true;
    this.error = null;
    const payload: Record<string, unknown> = {
      article_id: this.item.articleId, quantity: this.item.quantite, location_id: locationId,
      estimate_best_before: true, idempotency_key: this.key,
    };
    if (this.item.prixUnitaire !== null) payload.price_per_base_unit = this.item.prixUnitaire; // policy: allow-fr
    if (picked) payload.remember_location = true;
    const tracked = this.file.ajouter('home_stock/stock/add', payload); // policy: allow-fr
    this.notifyQueue();
    void this.file.rejouer().then(() => this.notifyQueue()); // policy: allow-fr
    const outcome = await tracked.sort;
    this.busy = false;
    if (outcome === 'refusee') {
      this.error = await tracked.refusal;
      void this.ask();
      return;
    }
    this.dispatchEvent(new CustomEvent<PutAwayDone>('article-range', {
      detail: { queued: outcome === 'en-attente', offDroppedFields: this.item.offDroppedFields },
      bubbles: true, composed: true,
    }));
  }

  private notifyQueue(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  render(): TemplateResult {
    const locations = this.locations ?? [];
    return html`
      ${this.busy ? html`<p class="status" role="status">${LABELS.sending}</p>` : nothing}
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      ${this.asking ? html`
        <p class="question">${LABELS.choose}</p>
        ${this.locations !== null && locations.length === 0
          ? html`<p class="error">${LABELS.noLocation}</p>` : nothing}
        <div class="location-choice" role="group" aria-label=${LABELS.choose}>
          ${locations.map((l) => html`
            <button ?disabled=${this.busy} @click=${() => { void this.store(l.id, true); }}>
              ${l.name}
            </button>`)}
        </div>` : nothing}`;
  }

  static styles = [tokens, css`
    :host { display: block; margin-top: var(--hs-space-3); }
    .question { margin: 0 0 var(--hs-space-2); font-weight: 500; }
    .status { margin: 0 0 var(--hs-space-2); color: var(--hs-text-2); }
    .location-choice { display: flex; flex-wrap: wrap; gap: var(--hs-space-2); }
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
      padding-inline-start: var(--hs-space-2); margin: 0 0 var(--hs-space-2);
    }
  `];
}
