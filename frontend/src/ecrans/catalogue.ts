/** L'écran Catalogue : consultation et correction des produits.
 *
 *  Pensé pour le PC — un champ de recherche, une liste dense, l'édition
 *  d'un produit — pas pour le rayon d'un magasin : la souris et les listes
 *  longues sont ici tolérées, contrairement au scanner ou au panier.
 *
 *  Toute écriture passe quand même par la file hors-ligne (`FileAttente`),
 *  comme le panier et le rangement : aucun deuxième chemin d'écriture par
 *  `connexion` directe.
 *
 *  `home_stock/product/update` ne connaît que la liste blanche du serveur
 *  (`PRODUCT_EDITABLE`) et refuse tout le reste — `base_unit` y compris : un
 *  changement d'unité réécrirait le sens de chaque quantité déjà enregistrée
 *  (lots, prix, nutrition), ce que seul `home_stock/product/convert_unit`
 *  fait, atomiquement. Cet écran n'offre donc **jamais** de champ pour
 *  `base_unit` — juste sa valeur, en lecture seule.
 *
 *  La catégorie est, de la même façon, en lecture seule : aucun
 *  `home_stock/categories/list` n'existe côté serveur (seul
 *  `insert_category` est utilisé, par l'import Grocy), donc aucun nom n'est
 *  disponible pour vérifier une saisie — un mauvais identifiant, mais
 *  valide, filerait un produit sous la catégorie de quelqu'un d'autre sans
 *  le moindre avertissement, une donnée que les lots recettes et liste de
 *  courses liront un jour. Plutôt qu'inventer une commande hors périmètre,
 *  cet écran affiche l'identifiant tel quel et n'en propose pas l'édition.
 *
 *  Un champ numérique saisi à la main (seuil, durée de conservation) peut
 *  contenir une virgule décimale — celle qu'un clavier français produit, et
 *  que `inputmode="decimal"` encourage. `Number('1,5')` vaut `NaN`, et
 *  `NaN` sérialisé en JSON vaut `null` : sans précaution, une simple
 *  virgule effacerait silencieusement un seuil tout en laissant croire à un
 *  enregistrement réussi — voir `analyserNombre` et `champsModifies`, qui
 *  refusent explicitement l'envoi plutôt que de deviner.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import type { Emplacement } from '../stock-groupes';
import { tokens } from '../shell/ui/tokens';
import '../shell/ui/hs-button';
import { controlStyles } from '../shell/ui/control-styles';
import { filtrerProduits, type Produit, type Rayon } from './catalogue-model';
import { ProductEditor } from './catalogue-edition';
import '../shell/ui/hs-card';

export {
  CHAMPS_CATALOGUE_MODIFIABLES, brouillonDepuis, champsModifies, filtrerProduits,
  type Brouillon, type Produit, type Rayon, type ResultatChampsModifies,
} from './catalogue-model';

@customElement('home-stock-catalogue')
export class EcranCatalogue extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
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
  @state() private erreurChargement: string | null = null;
  @state() private recherche = '';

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
    this.erreurChargement = null;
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
      this.erreurChargement = 'Impossible de récupérer le catalogue. Vérifiez la connexion.';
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
    return filtrerProduits(this.produits, this.recherche, this.nomRayon);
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
  ecrire(type: string, charge: Record<string, unknown>): Promise<boolean> {
    if (!this.file) return Promise.resolve(false);
    const suivi = this.file.ajouter(type, charge);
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
      <input class="recherche" type="search" placeholder="Rechercher un produit ou un rayon…"
        .value=${this.recherche}
        @input=${(e: InputEvent) => {
          this.recherche = (e.target as HTMLInputElement).value;
          // Une recherche change l'ensemble filtré : repartir de la première
          // fenêtre, sinon un « voir plus » d'avant la frappe resterait
          // affiché sur une liste devenue plus courte.
          this.nbAffiches = EcranCatalogue.FENETRE;
        }} />

      ${this.enAttente > 0 ? html`
        <p class="en-attente hs-secondary">${this.enAttente} envoi${this.enAttente > 1 ? 's' : ''} en attente de réseau</p>
      ` : nothing}

      ${this.erreurChargement ? html`
        <p class="erreur hs-error">${this.erreurChargement}</p>
        <button class="reessayer hs-primary hs-full" @click=${() => { void this.charger(); }}>Réessayer</button>
      ` : nothing}

      ${!this.erreurChargement && this.produitsFiltres.length === 0 ? html`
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
              <th>Conservation</th><th class="colonne-actions"></th>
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
      <hs-card class="liste">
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
    .recherche {
      display: block; width: 100%; min-height: var(--hs-touch);
      margin-block-end: var(--hs-space-3);
      /* Sticky: over three hundred products, typing one more letter must not
         mean scrolling back to the top to fix the search. */
      position: sticky; top: 0; z-index: 1;
    }
    .en-attente { text-align: center; margin: 0 0 var(--hs-space-2); }
    .erreur { font-size: 0.9rem; }
    .reessayer { min-height: var(--hs-touch); }
    .liste { display: block; margin-block-end: var(--hs-space-3); }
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
    .enregistrer, .annuler { min-height: var(--hs-touch); flex: 1; }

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
    .colonne-actions { width: 13em; }
    .cellule-actions { white-space: nowrap; }
    .cellule-actions .manger, .cellule-actions .modifier { padding: 0 var(--hs-space-3); }
    .volet-edition {
      flex: 0 0 320px; position: sticky; top: 12px;
      max-height: calc(100vh - 24px); overflow-y: auto;
    }
    .volet-edition .edition { margin-block-start: 0; }
  `];
}
