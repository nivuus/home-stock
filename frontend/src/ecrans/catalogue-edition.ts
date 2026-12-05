/** The catalogue's edit form: one product's draft, its validation and its
 *  save through the offline queue. The list (`catalogue.ts`) decides where
 *  the form sits (under its row when narrow, in a side pane when wide); the
 *  form is the same in both.
 *
 *  A Lit reactive controller rather than a child element: it renders inside
 *  the catalogue's own shadow root, with its styles, so the list's tests and
 *  the render checker see one DOM. */
import { html, nothing, type ReactiveController, type ReactiveControllerHost } from 'lit';
import type { Connexion } from '../connexion';
import type { Emplacement } from '../stock-groupes';
import { draftFrom, changedFields, type Brouillon, type Produit, type Rayon } from './catalogue-model';

/** The form's French labels and notes, one single-line string each. */
const TEXT = {
  defaultLocation: 'Emplacement par défaut',
  threshold: 'Seuil de réapprovisionnement',
  shelfLife: 'Durée de conservation (jours)',
  portionHint: 'vide = déduite automatiquement',
  categoryNote: (id: number | null) => `Catégorie : ${id ?? 'aucune'} (identifiant interne) — non modifiable ici : aucune liste de noms n'existe côté serveur pour vérifier une saisie.`,
  unitNote: (unit: string) => `Unité de base : ${unit === 'piece' ? 'à la pièce' : unit} — se change uniquement par une conversion, pas depuis cet écran.`,
};

/** What the catalogue lends its form. */
export type EditionHost = ReactiveControllerHost & {
  connexion?: Connexion;
  /** The person's locale: how the numeric fields are written and read. */
  locale?: string;
  /** Queues a write and replays at once; resolves to `true` once sent. */
  write(type: string, payload: Record<string, unknown>): Promise<boolean>;
  /** Reloads the list after a saved edit. */
  charger(): Promise<void>;
};

export class ProductEditor implements ReactiveController {
  private editedId: number | null = null;
  private editing: Produit | null = null;
  private draft: Brouillon | null = null;
  private error: string | null = null;
  private busy = false;
  private pendingSend = false;

  constructor(private readonly host: EditionHost) {
    host.addController(this);
  }

  hostConnected(): void {}

  isEditing(produit: Produit): boolean {
    return this.editedId === produit.id;
  }

  /** The product being edited, at its freshest known state. */
  get current(): Produit | null {
    return this.editing;
  }

  async open(produit: Produit): Promise<void> {
    this.editedId = produit.id;
    // A row of the list may be stale (another window, a resync running):
    // the edit starts from a fresh read.
    this.editing = produit;
    this.draft = draftFrom(produit, this.host.locale);
    this.error = null;
    this.pendingSend = false;
    this.host.requestUpdate();
    const connexion = this.host.connexion;
    if (!connexion) return;
    try {
      const reponse = await connexion.appeler<{ product: Produit }>('home_stock/product/get', {
        product_id: produit.id,
      });
      if (this.editedId === produit.id) {
        this.editing = reponse.product;
        this.draft = draftFrom(reponse.product, this.host.locale);
        this.host.requestUpdate();
      }
    } catch {
      // The list's row stays shown in the form: better than a blocked
      // screen, even if it may be slightly stale.
    }
  }

  close(): void {
    this.editedId = null;
    this.editing = null;
    this.draft = null;
    this.error = null;
    this.pendingSend = false;
    this.host.requestUpdate();
  }

  private modify(field: keyof Brouillon, value: string): void {
    if (!this.draft) return;
    this.draft = { ...this.draft, [field]: value };
    this.host.requestUpdate();
  }

  private async save(): Promise<void> {
    const produit = this.editing;
    const draft = this.draft;
    if (!produit || !draft || this.busy) return;
    const result = changedFields(draft, produit, this.host.locale);
    if (!result.ok) {
      // A comma, a unit typed with the number ("7 jours"): refuse the whole
      // send rather than let part of it through with a field erased by
      // mistake (see `parseNumber`).
      this.error = result.error;
      this.host.requestUpdate();
      return;
    }
    if (Object.keys(result.champs).length === 0) {
      this.close();
      return;
    }
    this.busy = true;
    this.error = null;
    this.pendingSend = false;
    this.host.requestUpdate();
    const sent = await this.host.write('home_stock/product/update', {
      product_id: produit.id, fields: result.champs,
    });
    this.busy = false;
    if (sent) {
      await this.host.charger();
      this.close();
    } else {
      // Refused (the panel already says so in French in its banner) or
      // simply still queued (offline): the form stays open, nothing is lost.
      this.pendingSend = true;
      this.host.requestUpdate();
    }
  }

  render(produit: Produit, rayons: Rayon[], emplacements: Emplacement[]) {
    const draft = this.draft;
    if (!draft) return nothing;
    const input = (field: keyof Brouillon) =>
      (e: Event) => this.modify(field, (e.target as HTMLInputElement | HTMLSelectElement).value);
    return html`
      <div class="edition">
        <label class="champ hs-field">
          Nom
          <input class="champ-nom" .value=${draft.name} @input=${input('name')} />
        </label>
        <label class="champ hs-field">
          Rayon
          <select class="champ-rayon" .value=${draft.aisle_id} @change=${input('aisle_id')}>
            <option value="">Sans rayon</option>
            ${rayons.map((r) => html`<option value=${String(r.id)}>${r.name}</option>`)}
          </select>
        </label>
        <label class="champ hs-field">
          ${TEXT.defaultLocation}
          <select class="champ-emplacement" .value=${draft.default_location_id}
            @change=${input('default_location_id')}>
            <option value="">Aucun</option>
            ${emplacements.map((e) => html`<option value=${String(e.id)}>${e.name}</option>`)}
          </select>
        </label>
        <label class="champ hs-field">
          ${TEXT.threshold}${produit.base_unit !== 'piece' ? ` (${produit.base_unit})` : ''}
          <input class="champ-seuil" inputmode="decimal" placeholder="ex. 200" .value=${draft.min_quantity}
            @input=${input('min_quantity')} />
        </label>
        <label class="champ hs-field">
          ${TEXT.shelfLife}
          <input class="champ-conservation" inputmode="decimal" placeholder="ex. 5"
            .value=${draft.default_shelf_life_days} @input=${input('default_shelf_life_days')} />
        </label>
        ${produit.base_unit !== 'piece' ? html`
          <label class="champ hs-field">
            Ma portion (${produit.base_unit})
            <input class="champ-portion" inputmode="decimal" placeholder="ex. 45" .value=${draft.manual_portion}
              @input=${input('manual_portion')} />
            <span class="mention">${TEXT.portionHint}</span>
          </label>
        ` : nothing}
        <p class="champ-lecture-seule">${TEXT.categoryNote(produit.category_id)}</p>
        <p class="champ-lecture-seule">${TEXT.unitNote(produit.base_unit)}</p>
        ${this.pendingSend ? html`
          <p class="etat-envoi">Enregistrement en file d'attente (hors ligne) ou refusé — voir le message ci-dessus.</p>
        ` : nothing}
        ${this.error ? html`<p class="error hs-error">${this.error}</p>` : nothing}
        <div class="actions-edition">
          <button class="save hs-primary" ?disabled=${this.busy} @click=${() => this.save()}>
            ${this.busy ? 'Enregistrement…' : 'Enregistrer'}
          </button>
          <button class="annuler hs-neutral" ?disabled=${this.busy} @click=${() => this.close()}>Annuler</button>
        </div>
      </div>
    `;
  }
}
