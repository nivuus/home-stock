/** The catalogue screen: browsing and correcting products.
 *
 *  Designed for the PC — a search field, a dense list, a product's edit
 *  form — not for a shop aisle: the mouse and long lists are tolerated
 *  here, unlike in the scanner or the cart.
 *
 *  Every write still goes through the offline queue (`FileAttente`), like
 *  the cart and the put-away: no second write path through `connexion`
 *  directly.
 *
 *  `home_stock/product/update` only knows the server's allow-list
 *  (`PRODUCT_EDITABLE`) and refuses everything else — `base_unit` included:
 *  a unit change would rewrite the meaning of every quantity already
 *  recorded (batches, prices, nutrition), which only
 *  `home_stock/product/convert_unit` does, atomically. So this screen
 *  **never** offers a field for `base_unit` — only its value, read-only.
 *
 *  The category is read-only in the same way: no
 *  `home_stock/categories/list` exists on the server (only
 *  `insert_category` is used, by the Grocy import), so no name is available
 *  to check an entry — a wrong but valid id would file a product under
 *  someone else's category without the slightest warning, data that the
 *  recipes and shopping-list batches will read one day. Rather than invent
 *  an out-of-scope command, this screen shows the id as is and does not
 *  offer to edit it.
 *
 *  A numeric field typed by hand (threshold, shelf life) can hold a decimal
 *  comma — the one a French keyboard produces, and that
 *  `inputmode="decimal"` encourages. `Number('1,5')` is `NaN`, and `NaN`
 *  serialised to JSON is `null`: without care, a plain comma would silently
 *  erase a threshold while letting the user believe the save had succeeded
 *  — see `parseNumber` and `changedFields`, which refuse the send
 *  explicitly rather than guess.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import type { Emplacement } from '../stock-groupes';
import { tokens } from '../shell/ui/tokens';
import '../shell/ui/hs-button';
import { controlStyles } from '../shell/ui/control-styles';
import { filterProducts, type Produit, type Rayon } from './catalogue-model';
import { ProductEditor } from './catalogue-edition';
import '../shell/ui/hs-card';
import { pendingSendsText } from '../pending-sends';

const RETRY_LABEL = 'Réessayer';

export {
  CHAMPS_CATALOGUE_MODIFIABLES, draftFrom, changedFields, filterProducts,
  type Brouillon, type Produit, type Rayon, type ChangedFieldsResult,
} from './catalogue-model';

@customElement('home-stock-catalogue')
export class EcranCatalogue extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  /** The person's locale (`hass.locale.language`): the form's numbers. */
  @property({ attribute: false }) locale?: string;
  /** Au-delà de 1000 px, la place existe pour une mise en page dense. Posé par
   *  le panneau, qui la MESURE (`window.innerWidth`) et laisse un hôte étroit
   *  la refuser. Faux par défaut : l'écran étroit reste la mise en page de
   *  référence, et c'est la large qui doit se justifier. */
  @property({ type: Boolean }) large = false;
  /** La file hors-ligne : une correction depuis le catalogue est une
   *  écriture comme une autre (spec §14), même si le contexte — un bureau,
   *  pas un rayon — la rend rarement nécessaire en pratique. */
  @property({ attribute: false }) file?: FileAttente;
  @property({ attribute: false }) enAttente = 0;

  @state() private produits: Produit[] = [];
  @state() private rayons: Rayon[] = [];
  @state() private emplacements: Emplacement[] = [];
  @state() private quantitesParProduit: Record<number, number> = {};
  @state() private loadError: string | null = null;
  @state() private query = '';

  /** Le nombre de lignes rendues à la fois. Trois cents lignes en produisaient
   *  25 949 px sur 412 px de large : le navigateur les met toutes en page à
   *  chaque frappe dans la recherche. Cinquante suffisent à remplir l'écran
   *  le plus haut, et le bouton « voir plus » évite un défilement infini que
   *  la tablette (pas de geste) ne saurait pas piloter. */
  private static readonly FENETRE = 50;

  @state() private nbAffiches = EcranCatalogue.FENETRE;

  private readonly editor = new ProductEditor(this);

  connectedCallback(): void {
    super.connectedCallback();
    void this.charger();
  }

  async charger(): Promise<void> {
    if (!this.connexion) return;
    this.loadError = null;
    try {
      const [produits, rayons, emplacements, lots] = await Promise.all([
        this.connexion.appeler<{ products: Produit[] }>('home_stock/products/list'),
        this.connexion.appeler<{ aisles: Rayon[] }>('home_stock/aisles/list'),
        this.connexion.appeler<{ locations: Emplacement[] }>('home_stock/locations/list'),
        this.connexion.appeler<{ batches: { product_id: number; remaining: number }[] }>('home_stock/batches/list'),
      ]);
      this.produits = produits.products;
      this.rayons = rayons.aisles;
      this.emplacements = emplacements.locations;
      const quantites: Record<number, number> = {};
      for (const lot of lots.batches) {
        quantites[lot.product_id] = (quantites[lot.product_id] ?? 0) + lot.remaining;
      }
      this.quantitesParProduit = quantites;
    } catch {
      this.loadError = 'Impossible de récupérer le catalogue. Vérifiez la connexion.';
    }
  }

  private nomRayon = (id: number | null): string => {
    if (id === null) return 'Sans rayon';
    return this.rayons.find((r) => r.id === id)?.name ?? 'Sans rayon';
  };

  private nomEmplacement(id: number | null): string {
    if (id === null) return 'Aucun';
    return this.emplacements.find((e) => e.id === id)?.name ?? 'Aucun';
  }

  private get produitsFiltres(): Produit[] {
    return filterProducts(this.produits, this.query, this.nomRayon);
  }

  /** La recherche filtre AVANT la fenêtre : un produit cherché doit se
   *  trouver, même s'il est le trois-centième. */
  private get produitsVisibles(): Produit[] {
    return this.produitsFiltres.slice(0, this.nbAffiches);
  }

  /** Queues then replays at once, like the Courses cart and the item
   *  sheet: `file-changee` keeps the panel's count current, before the send
   *  and after. Without `file`, no write: there is no second path through
   *  `connexion` any more. */
  write(type: string, charge: Record<string, unknown>): Promise<boolean> {
    if (!this.file) return Promise.resolve(false);
    const suivi = this.file.add(type, charge);
    this.avertirFile();
    void this.file.rejouer().then(() => this.avertirFile());
    return suivi.sort.then((sort) => sort === 'envoyee');
  }

  private avertirFile(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  /** Le chemin du fond d'huile dont l'emballage n'est plus sous la main :
   *  déclarer une consommation sans repasser par un scan. Comme la fiche,
   *  cet écran ne l'ouvre jamais lui-même — il n'a ni FIFO ni file dédiée
   *  pour `stock/consume`, c'est le panneau qui bascule sur l'écran
   *  « manger ». */
  private mangerProduit(produit: Produit): void {
    this.dispatchEvent(new CustomEvent('manger-produit',
                                       { detail: { product_id: produit.id }, bubbles: true, composed: true }));
  }

  private rendreLigne(produit: Produit) {
    const quantite = this.quantitesParProduit[produit.id] ?? 0;
    const suffixe = produit.base_unit !== 'piece' ? ` ${produit.base_unit}` : '';
    return html`
      <article class="ligne hs-row">
        <div class="infos">
          <p class="nom">${produit.name}</p>
          <p class="meta hs-secondary">
            ${this.nomRayon(produit.aisle_id)} · en stock : ${quantite}${suffixe}
            ${produit.min_quantity !== null ? html` · seuil : ${produit.min_quantity}${suffixe}` : nothing}
            · emplacement : ${this.nomEmplacement(produit.default_location_id)}
          </p>
        </div>
        <button class="manger hs-neutral" @click=${() => this.mangerProduit(produit)}>Manger</button>
        <button class="modifier hs-primary" @click=${() => this.editor.open(produit)}>Modifier</button>
        ${this.editor.isEditing(produit)
          ? this.editor.render(this.editor.current ?? produit, this.rayons, this.emplacements) : nothing}
      </article>
    `;
  }

  /** Une ligne du tableau dense. Cinq colonnes de données — nom, unité,
   *  seuil, catégorie, conservation — et les deux mêmes boutons qu'en étroit.
   *  L'unité et la catégorie y sont du TEXTE, exactement comme en étroit :
   *  élargir un écran n'élargit pas ses droits. */
  private rendreLigneTableau(produit: Produit) {
    const suffixe = produit.base_unit !== 'piece' ? ` ${produit.base_unit}` : '';
    return html`
      <tr class="ligne ${this.editor.isEditing(produit) ? 'ligne-editee' : ''}">
        <td class="nom">${produit.name}</td>
        <td class="cellule-unite">${produit.base_unit === 'piece' ? 'à la pièce' : produit.base_unit}</td>
        <td class="cellule-seuil">${produit.min_quantity !== null
          ? `${produit.min_quantity}${suffixe}` : '—'}</td>
        <td class="cellule-categorie">${produit.category_id ?? '—'}</td>
        <td class="cellule-conservation">${produit.default_shelf_life_days !== null
          ? `${produit.default_shelf_life_days} j` : '—'}</td>
        <td class="cellule-actions">
          <button class="manger hs-neutral" @click=${() => this.mangerProduit(produit)}>Manger</button>
          <button class="modifier hs-primary" @click=${() => this.editor.open(produit)}>Modifier</button>
        </td>
      </tr>
    `;
  }

  /** L'en-tête : recherche, file en attente, erreur de chargement, liste vide.
   *  Le même dans les deux mises en page — seule la DISPOSITION change, jamais
   *  les données ni les commandes. */
  private rendreEntete() {
    return html`
      <input class="search" type="search" placeholder="Rechercher un produit ou un rayon…"
        .value=${this.query}
        @input=${(e: InputEvent) => {
          this.query = (e.target as HTMLInputElement).value;
          // Une recherche change l'ensemble filtré : repartir de la première
          // fenêtre, sinon un « voir plus » d'avant la frappe resterait
          // affiché sur une liste devenue plus courte.
          this.nbAffiches = EcranCatalogue.FENETRE;
        }} />

      ${this.enAttente > 0 ? html`
        <p class="en-attente hs-secondary">${pendingSendsText(this.enAttente)}</p>
      ` : nothing}

      ${this.loadError ? html`
        <p class="error hs-error">${this.loadError}</p>
        <button class="reessayer hs-primary hs-full" @click=${() => { void this.charger(); }}>${RETRY_LABEL}</button>
      ` : nothing}

      ${!this.loadError && this.produitsFiltres.length === 0 ? html`
        <p class="vide hs-empty">Aucun produit.</p>
      ` : nothing}
    `;
  }

  /** Au-delà de 1000 px : trente lignes d'un coup à gauche, le formulaire
   *  d'édition à droite. C'est tout l'intérêt de la largeur — corriger un
   *  seuil, voir la ligne suivante, corriger — et un formulaire qui remplacerait
   *  la liste annulerait le gain. Le formulaire est le MÊME (`rendreEdition`) :
   *  mêmes champs, mêmes validations, même file d'attente. */
  private rendreDense() {
    const edite = this.editor.current;
    return html`
      ${this.rendreEntete()}
      <div class="dense">
        <hs-card class="carte-tableau">
        <table class="tableau">
          <thead>
            <tr>
              <th>Nom</th><th>Unité</th><th>Seuil</th><th>Catégorie</th>
              <th>Conservation</th><th class="actions-column"></th>
            </tr>
          </thead>
          <tbody>${this.produitsVisibles.map((p) => this.rendreLigneTableau(p))}</tbody>
        </table>
        </hs-card>
        ${edite !== null ? html`
          <aside class="volet-edition">${this.editor.render(edite, this.rayons, this.emplacements)}</aside>
        ` : nothing}
      </div>
      ${this.rendreVoirPlus()}
    `;
  }

  render() {
    if (this.large) return this.rendreDense();
    return html`
      ${this.rendreEntete()}
      <hs-card class="list">
        ${this.produitsVisibles.map((p) => this.rendreLigne(p))}
      </hs-card>
      ${this.rendreVoirPlus()}
    `;
  }

  /** Le bouton de fenêtrage, identique dans les deux mises en page — seul le
   *  nombre de lignes déjà affichées diffère selon `produitsVisibles`. */
  private rendreVoirPlus() {
    const restants = this.produitsFiltres.length - this.nbAffiches;
    if (restants <= 0) return nothing;
    return html`
      <hs-button full @click=${() => { this.nbAffiches += EcranCatalogue.FENETRE; }}>
        Voir ${Math.min(EcranCatalogue.FENETRE, restants)} produits de plus (${restants} restants)
      </hs-button>
    `;
  }

  static styles = [tokens, controlStyles, css`
    :host {
      display: block; max-width: 1400px; margin: 0 auto;
      padding: var(--hs-space-3); box-sizing: border-box; color: var(--hs-text);
    }
    .search {
      display: block; width: 100%; min-height: var(--hs-touch);
      margin-block-end: var(--hs-space-3);
      /* Sticky: over three hundred products, typing one more letter must not
         mean scrolling back to the top to fix the search. */
      position: sticky; top: 0; z-index: 1;
    }
    .en-attente { text-align: center; margin: 0 0 var(--hs-space-2); }
    .error { font-size: 0.9rem; }
    .reessayer { min-height: var(--hs-touch); }
    .list { display: block; margin-block-end: var(--hs-space-3); }
    .ligne { flex-wrap: wrap; }
    .infos { flex: 1; min-width: 0; }
    .nom { margin: 0 0 var(--hs-space-1); font-weight: 500; }
    .meta { margin: 0; }
    .modifier, .manger { min-height: var(--hs-touch); min-width: var(--hs-touch); flex-shrink: 0; }
    .edition {
      flex: 1 0 100%; display: flex; flex-direction: column; gap: var(--hs-space-3);
      margin-block: var(--hs-space-2); padding: var(--hs-space-4);
      border-radius: var(--hs-radius-m); border: 1px solid var(--hs-divider);
      background: var(--hs-surface); box-sizing: border-box;
    }
    .champ-nom, .champ-rayon, .champ-emplacement, .champ-seuil, .champ-conservation, .champ-portion {
      display: block; width: 100%; min-height: var(--hs-touch);
    }
    .mention { font-size: 0.8rem; }
    .champ-lecture-seule { color: var(--hs-text-2); font-size: 0.875rem; margin: 0; }
    .etat-envoi { color: var(--hs-text-2); font-size: 0.875rem; }
    .actions-edition { display: flex; flex-wrap: wrap; gap: var(--hs-space-2); }
    .save, .annuler { min-height: var(--hs-touch); flex: 1; }

    /* --- the dense view, above 1000 px -------------------------------------
       The list stays ENTIRELY visible while editing: the pane sits beside it,
       never over it. Its width is capped so the table does not shrink to
       nothing on a 1280 and the text does not stretch on a 1920. */
    .dense { display: flex; align-items: flex-start; gap: var(--hs-space-4); }
    .carte-tableau { flex: 1 1 auto; min-width: 0; }
    .tableau { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .tableau th, .tableau td {
      text-align: start; padding: var(--hs-space-1) var(--hs-space-3);
      border-block-end: 1px solid var(--hs-divider); overflow-wrap: anywhere;
    }
    .tableau tr:last-child td { border-block-end: none; }
    .tableau th { font-size: 0.875rem; color: var(--hs-text-2); font-weight: 500; }
    .tableau .nom { font-weight: 500; }
    .tableau .ligne { height: 48px; }
    .ligne-editee { background: var(--hs-surface-2); }
    /* With a fixed layout the header row sets the column widths: the
       actions column must hold its two buttons side by side, sized in em so
       it follows the text size, or they spill out of the card. */
    .actions-column { width: 13em; }
    .cellule-actions { white-space: nowrap; }
    .cellule-actions .manger, .cellule-actions .modifier { padding: 0 var(--hs-space-3); }
    .volet-edition {
      flex: 0 0 320px; position: sticky; top: 12px;
      max-height: calc(100vh - 24px); overflow-y: auto;
    }
    .volet-edition .edition { margin-block-start: 0; }
  `];
}
