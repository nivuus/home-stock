/** La fiche article : ce que le scan rend, avant que l'article ne rejoigne le
 *  panier, ou le stock directement hors courses (`fiche-rangement.ts`).
 *
 *  Les prix de la maison sont TOUJOURS par unité de base (le gramme, le
 *  millilitre ou la pièce) — c'est ce que `home_stock/lookup` renvoie dans
 *  `price.price_per_base_unit`, et ce que `home_stock/session/add_line`
 *  attend en `unit_price`. Mais personne ne lit « 0,004 € » sur une étiquette
 *  de rayon, et le diviseur qui fait le lien dépend de l'unité de suivi du
 *  PRODUIT (`product.base_unit`), pas de la simple présence d'un poids :
 *
 *   - à la pièce : le paquet EST l'unité. Pas de diviseur — un poids net
 *     d'Open Food Facts n'a rien à faire dans ce calcul.
 *   - au gramme/millilitre, poids connu : le prix du paquet divisé par ce
 *     poids.
 *   - au gramme/millilitre, poids inconnu — le cas le plus courant du
 *     catalogue actuel : on ne devine JAMAIS de diviseur. Le poids est
 *     demandé, pré-rempli depuis Open Food Facts quand il y en a un, et
 *     envoyé comme correction du champ `net_quantity` pour ne plus jamais
 *     être redemandé.
 */
import { LitElement, html, css, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import { basePriceFromInput, packPriceText, positiveFromInput } from '../pack-price';
import { currencySymbol, formatMoney, type MoneyFormat } from '../money';
import {
  kcalPour100g, errorMessage, poidsDejaConnu, texteProvenancePrix,
  type ArticleCree, type ReadyItem, type LookupResult, type UniteBase,
} from './fiche-model';
import { UnitConversionOffer } from './fiche-conversion';
import './fiche-rangement';

export type {
  UniteBase, Off, Candidat, Prix, OffreConversion, RapportConversion, LookupResult, ReadyItem,
} from './fiche-model';
export { LIBELLES_CHAMPS, libellesChamps } from './fiche-model';

@customElement('home-stock-fiche')
export class FicheArticle extends LitElement {
  @property({ attribute: false }) result!: LookupResult;
  @property({ attribute: false }) mode: 'panier' | 'rangement' = 'rangement';
  @property({ attribute: false }) connexion?: Connexion;
  @property({ attribute: false }) money?: MoneyFormat; // no price shows without it
  /** The panel's offline queue, for the weight fix of a known article
   *  (`article/update`): a bad network in the aisle must not fail it. */
  @property({ attribute: false }) file?: FileAttente;

  @state() private productChoisi: number | 'new' | null = null;
  @state() private newProductName = '';
  @state() private newProductUnit: UniteBase = 'piece';
  /** `null` tant que l'utilisateur n'a pas touché le champ : la valeur
   *  affichée suit alors le prix suggéré ET l'unité, qui peut se résoudre
   *  après coup (candidat existant, le temps que `products/list` réponde) —
   *  un état figé au montage raterait cette mise à jour. */
  @state() private prixSaisi: string | null = null;
  @state() private poidsPaquet = '';
  @state() private quantitePaquets = 1;
  @state() private produitsBaseUnit: Record<number, UniteBase> = {};
  @state() private actionError: string | null = null;
  @state() private unitsError: string | null = null;
  @state() private enCours = false;
  private readonly conversion = new UnitConversionOffer(this, () => this.connexion);
  /** Resolved out of a trip: the put-away step replaces the main button. */
  @state() private toPutAway: ReadyItem | null = null;

  protected willUpdate(changed: PropertyValues): void {
    if (changed.has('result') && this.result) {
      this.productChoisi = this.result.preselected_product_id;
      this.newProductName = this.result.off?.generic_name ?? '';
      this.newProductUnit = (this.result.off?.net_unit as UniteBase) ?? 'piece';
      const poidsConnu = poidsDejaConnu(this.result);
      this.poidsPaquet = poidsConnu !== null ? String(poidsConnu) : '';
      this.prixSaisi = null;
      this.quantitePaquets = 1;
      this.conversion.reset();
      this.actionError = null;
      this.unitsError = null;
      this.produitsBaseUnit = {};
      this.toPutAway = null;
    }
  }

  protected updated(changed: PropertyValues): void {
    // L'unité d'un candidat déjà au catalogue n'arrive pas dans `candidates`
    // (id/nom/score seulement) : impossible de savoir si c'est un produit à
    // la pièce ou au poids sans la demander. Un seul appel, à chaque nouveau
    // résultat qui en a besoin — jamais pour deviner, seulement pour savoir.
    // `valeurPrix` relit `produitsBaseUnit` à chaque rendu, donc le champ
    // prix suit automatiquement cette résolution une fois qu'elle arrive.
    if (changed.has('result') && this.result && !this.result.known
        && this.result.candidates.length && this.connexion) {
      void this.chargerUnitesProduits();
    }
  }

  private async chargerUnitesProduits(): Promise<void> {
    this.unitsError = null;
    try {
      const reponse = await this.connexion!.appeler<{ products: { id: number; base_unit: UniteBase }[] }>(
        'home_stock/products/list');
      const carte: Record<number, UniteBase> = {};
      for (const p of reponse.products) carte[p.id] = p.base_unit;
      this.produitsBaseUnit = carte;
    } catch {
      // Un échec ici ne doit jamais laisser « Chargement… » affiché pour
      // toujours : c'est le chemin le plus courant (code-barres neuf,
      // candidat déjà au catalogue) et le réseau y est justement le moins
      // fiable — un rayon de magasin. Le bouton « Réessayer » du template
      // relance le même appel.
      this.unitsError = 'Impossible de récupérer les informations du produit. Vérifiez la connexion.';
    }
  }

  /** L'unité du produit visé, ou `null` tant qu'elle n'est pas connue —
   *  jamais devinée. */
  private uniteConnue(): UniteBase | null {
    if (this.result.known) return (this.result.product?.base_unit as UniteBase) ?? null;
    if (this.productChoisi === 'new') return this.newProductUnit;
    if (typeof this.productChoisi === 'number') return this.produitsBaseUnit[this.productChoisi] ?? null;
    return null;
  }

  private get poidsEffectif(): number | null {
    return positiveFromInput(this.poidsPaquet, this.money?.locale); // policy: allow-fr (existing field)
  }

  /** Ce que le champ prix affiche : la saisie de l'utilisateur si elle
   *  existe, sinon le prix suggéré converti en prix-du-paquet pour l'unité
   *  et le poids actuellement connus — jamais un diviseur deviné. */
  private get valeurPrix(): string {
    if (this.prixSaisi !== null) return this.prixSaisi;
    const unite = this.uniteConnue();
    const poids = unite === 'piece' ? null : this.poidsEffectif;
    return this.money ? packPriceText(this.result.price?.price_per_base_unit, unite, poids, this.money) : '';
  }

  private get raisonBlocage(): string | null {
    if (!this.result) return null;
    if (!this.result.known) {
      if (!this.connexion) return 'Connexion indisponible.';
      if (this.productChoisi === null) return 'Choisissez un produit.';
      if (this.productChoisi === 'new' && !this.newProductName.trim()) {
        return 'Donnez un nom au nouveau produit.';
      }
    }
    const unite = this.uniteConnue();
    if (unite === null) return this.unitsError ?? 'Chargement des informations du produit…';
    if ((unite === 'g' || unite === 'ml') && this.poidsEffectif === null) {
      return 'Indiquez le poids du paquet pour calculer le prix.';
    }
    return null;
  }

  private get canConfirm(): boolean {
    return !this.enCours && this.raisonBlocage === null;
  }

  /** La correction de poids d'un article déjà connu, envoyée comme les
   *  ajouts au panier : par la file hors-ligne quand elle existe, pour
   *  qu'une coupure réseau ne bloque jamais l'ajout lui-même — le poids
   *  suivra dès que la file rejoue. Sans file (l'élément peut être utilisé
   *  seul, hors du panneau), on tente quand même l'appel direct, mais sans
   *  jamais faire échouer la validation à cause de lui. */
  private enregistrerPoidsCorrige(articleId: number, poids: number): void {
    const charge = { article_id: articleId, fields: { net_quantity: poids } };
    if (this.file) {
      this.file.add('home_stock/article/update', charge);
    } else if (this.connexion) {
      void this.connexion.appeler('home_stock/article/update', charge).catch(() => {});
    }
  }

  private async valider(): Promise<void> {
    if (!this.canConfirm) return;
    this.enCours = true;
    this.actionError = null;
    try {
      const unite = this.uniteConnue()!;
      const poids = unite === 'piece' ? null : this.poidsEffectif!;
      const poidsEtaitInconnu = poidsDejaConnu(this.result) === null;
      let articleId: number;
      let dropped: string[] = [];

      if (this.result.known) {
        articleId = this.result.article!.id;
        if (poids !== null && poidsEtaitInconnu) {
          this.enregistrerPoidsCorrige(articleId, poids);
        }
      } else {
        const charge: Record<string, unknown> = { code: this.result.code };
        if (this.result.off_raw) charge.off = this.result.off_raw;
        if (this.result.off_source) charge.off_source = this.result.off_source;
        if (this.productChoisi === 'new') {
          charge.new_product = { name: this.newProductName.trim(), base_unit: this.newProductUnit };
        } else {
          charge.product_id = this.productChoisi;
        }
        // Open Food Facts fournit déjà le poids quand il en a un (via `off`
        // ci-dessus) : on ne complète en `fields` QUE ce qu'il n'a pas dit,
        // pour ne jamais écraser une valeur OFF valable par une resaisie
        // identique marquée « manuelle » pour rien.
        if (poids !== null && poidsEtaitInconnu) {
          charge.fields = { net_quantity: poids };
        }
        const cree = await this.connexion!.appeler<ArticleCree>('home_stock/article/create', charge);
        articleId = cree.article_id;
        dropped = cree.off_dropped_fields ?? [];
      }

      const quantite = unite === 'piece' ? this.quantitePaquets : poids! * this.quantitePaquets;
      const detail: ReadyItem = {
        articleId, quantite,
        prixUnitaire: basePriceFromInput(this.valeurPrix, unite, poids, this.money?.locale), // policy: allow-fr
        mode: this.mode, offDroppedFields: dropped,
      };
      this.dispatchEvent(new CustomEvent('article-pret', { detail, bubbles: true, composed: true }));
      if (this.mode === 'rangement') this.toPutAway = detail;
    } catch (err) {
      this.actionError = errorMessage(err);
    } finally {
      this.enCours = false;
    }
  }

  /** Envoie l'identifiant du produit rattaché à qui veut ouvrir l'écran
   *  « manger » — cette fiche ne le fait jamais elle-même, elle n'a ni
   *  connexion garantie ni file dédiée pour `stock/consume`. */
  private mangerProduit(productId: number): void {
    this.dispatchEvent(new CustomEvent('manger-produit',
                                       { detail: { product_id: productId }, bubbles: true, composed: true }));
  }

  private rendreRattachement() {
    if (this.result.known) return nothing;
    return html`
      <section class="rattachement">
        ${this.result.candidates.map((c) => html`
          <label class="candidat">
            <input type="radio" name="produit" .value=${String(c.product_id)}
              .checked=${this.productChoisi === c.product_id}
              @change=${() => { this.productChoisi = c.product_id; }} />
            <span>${c.name}</span>
          </label>
        `)}
        <label class="candidat nouveau">
          <input type="radio" name="produit" value="new"
            .checked=${this.productChoisi === 'new'}
            @change=${() => { this.productChoisi = 'new'; }} />
          <span>Nouveau produit</span>
        </label>
        ${this.productChoisi === 'new' ? html`
          <div class="new-product">
            <input class="new-product-name" placeholder="Nom du produit" .value=${this.newProductName}
              @input=${(e: InputEvent) => { this.newProductName = (e.target as HTMLInputElement).value; }} />
            <select class="new-product-unit" .value=${this.newProductUnit}
              @change=${(e: Event) => {
                this.newProductUnit = (e.target as HTMLSelectElement).value as UniteBase;
              }}>
              <option value="g">grammes</option>
              <option value="ml">millilitres</option>
              <option value="piece">à la pièce</option>
            </select>
          </div>` : nothing}
        ${this.unitsError ? html`
          <p class="unit-error hs-error">${this.unitsError}</p>
          <button class="reessayer-unite hs-primary hs-full" @click=${() => { void this.chargerUnitesProduits(); }}>
            Réessayer
          </button>` : nothing}
      </section>
    `;
  }

  private rendreAlerteOff() {
    const r = this.result;
    if (r.known || r.off) return nothing;
    if (r.throttled) {
      return html`<p class="alerte-off">Open Food Facts limite les requêtes en ce moment — réessayez
        dans un instant plutôt que de créer un doublon.</p>`;
    }
    if (r.timed_out) {
      return html`<p class="alerte-off">Open Food Facts n'a pas répondu à temps — le produit existe
        peut-être déjà là-bas, réessayez avant de créer un doublon.</p>`;
    }
    return nothing;
  }

  render() {
    if (!this.result) return nothing;
    const r = this.result;
    const nom = r.off?.label ?? r.article?.label ?? r.product?.name ?? 'Article';
    const marque = r.off?.brand ?? r.article?.brand ?? null;
    const poidsAffiche = r.article?.net_quantity ?? r.off?.net_quantity ?? null;
    const uniteAffichee = r.product?.base_unit ?? r.off?.net_unit ?? '';
    const image = r.off?.image ?? r.article?.image ?? null;
    const nutriscore = r.off?.nutriscore ?? r.article?.nutriscore ?? null;
    const kcal = kcalPour100g(r);

    const unite = this.uniteConnue();
    const poidsEffectif = unite === 'piece' ? null : this.poidsEffectif;
    // Le détail au kilo/litre n'a de sens qu'au poids : à la pièce, le champ
    // prix EST déjà la forme lisible, un « soit X €/kg » ne ferait
    // qu'inventer un troisième chiffre à côté d'un « €/unité » déjà clair.
    const detailPrix = (unite === 'g' || unite === 'ml')
      ? basePriceFromInput(this.valeurPrix, unite, poidsEffectif, this.money?.locale) : null; // policy: allow-fr
    const detailParMille = detailPrix != null ? detailPrix * 1000 : null;
    const uniteDetail = unite === 'ml' ? 'L' : 'kg';

    return html`
      <section class="entete">
        ${image ? html`<img class="image" src=${image} alt="" />` : nothing}
        <h2 class="nom">${nom}</h2>
        ${marque ? html`<p class="marque">${marque}</p>` : nothing}
        ${poidsAffiche ? html`<p class="poids">${poidsAffiche} ${uniteAffichee}</p>` : nothing}
        ${nutriscore ? html`<p class="nutriscore">Nutri-Score ${nutriscore.toUpperCase()}</p>` : nothing}
        ${kcal != null ? html`<p class="kcal">${Math.round(kcal)} kcal / 100 g</p>` : nothing}
      </section>

      ${this.rendreAlerteOff()}
      ${this.rendreRattachement()}

      <section class="prix">
        <p class="prix-provenance">${texteProvenancePrix(r.price)}</p>
        ${(unite === 'g' || unite === 'ml') && poidsDejaConnu(r) === null ? html`
          <label class="poids-label hs-field">
            Poids du paquet
            <span class="champ-unite">
              <input class="poids-champ" inputmode="decimal" placeholder="ex. 500" .value=${this.poidsPaquet}
                @input=${(e: InputEvent) => { this.poidsPaquet = (e.target as HTMLInputElement).value; }} />
              <span>${unite === 'ml' ? 'ml' : 'g'}</span>
            </span>
          </label>` : nothing}
        <label class="prix-label hs-field">
          ${unite === 'piece' ? `Prix payé (${this.money ? currencySymbol(this.money) : ''} / unité)` : 'Prix payé (paquet)'}
          <input class="prix-champ" inputmode="decimal" .value=${this.valeurPrix}
            @input=${(e: InputEvent) => { this.prixSaisi = (e.target as HTMLInputElement).value; }} />
        </label>
        ${detailParMille != null && this.money ? html`
          <p class="prix-detail hs-secondary">soit ${formatMoney(detailParMille, this.money)}/${uniteDetail}</p>` : nothing}
      </section>

      <section class="quantite">
        <span>Quantité</span>
        <button class="moins hs-primary" aria-label="Retirer un" ?disabled=${this.quantitePaquets <= 1}
          @click=${() => { this.quantitePaquets = Math.max(1, this.quantitePaquets - 1); }}>−</button>
        <span class="valeur-quantite">${this.quantitePaquets}</span>
        <button class="plus hs-primary" aria-label="Ajouter un"
          @click=${() => { this.quantitePaquets += 1; }}>+</button>
      </section>

      ${this.conversion.render(r.conversion_offer)}

      ${this.raisonBlocage ? html`<p class="motif-blocage hs-error">${this.raisonBlocage}</p>` : nothing}
      ${this.actionError ? html`<p class="action-error hs-error">${this.actionError}</p>` : nothing}

      ${this.toPutAway ? html`
        <home-stock-fiche-rangement .item=${this.toPutAway} .connexion=${this.connexion}
          .file=${this.file} .defaultLocationId=${r.known ? r.product?.default_location_id ?? null : null}>
        </home-stock-fiche-rangement>` : html`
      <button class="action-principale hs-primary hs-full" ?disabled=${!this.canConfirm} @click=${this.valider}>
        ${this.mode === 'panier' ? 'Au panier' : 'Ranger'}
      </button>`}
      ${r.product?.id != null ? html`
        <button type="button" class="manger hs-neutral hs-full" @click=${() => this.mangerProduit(r.product!.id)}>
          Manger
        </button>
      ` : nothing}
    `;
  }

  static styles = [tokens, controlStyles, css`
    :host { display: block; padding: var(--hs-space-3); box-sizing: border-box; color: var(--hs-text); }
    section { margin-block: var(--hs-space-3); }
    .image {
      max-width: 100%; max-height: 160px; display: block;
      margin: 0 auto var(--hs-space-2); border-radius: var(--hs-radius-s);
    }
    .nom { margin: 0; font-size: 1.375rem; font-weight: 400; }
    .marque, .poids, .nutriscore, .kcal { margin: 2px 0; color: var(--hs-text-2); }
    /* --hs-on-warning is computed at mount: the fill stays readable under
       the three measured palettes. */
    .alerte-off {
      background: var(--hs-warning); color: var(--hs-on-warning);
      padding: var(--hs-space-2) var(--hs-space-3); border-radius: var(--hs-radius-s);
      margin-block: var(--hs-space-2);
    }
    .candidat { display: flex; align-items: center; gap: var(--hs-space-3); min-height: var(--hs-touch); }
    .new-product { display: flex; flex-direction: column; gap: var(--hs-space-2); }
    .new-product-name, .prix-champ, .new-product-unit { width: 100%; }
    .champ-unite { display: flex; align-items: center; gap: var(--hs-space-2); color: var(--hs-text); }
    .poids-champ { flex: 1; min-width: 0; }
    .prix-provenance { color: var(--hs-text-2); margin: 0 0 var(--hs-space-1); }
    .poids-label, .prix-label { margin-block: var(--hs-space-2); }
    .prix-detail { margin: 0; }
    .quantite { display: flex; align-items: center; gap: var(--hs-space-3); }
    .quantite button { min-width: var(--hs-touch); padding: 0; font-size: 1.5rem; }
    .valeur-quantite { min-width: 32px; text-align: center; font-size: 1.2rem; }
    .conversion-offre {
      padding: var(--hs-space-3); border-radius: var(--hs-radius-m);
      border: 1px solid var(--hs-divider); background: var(--hs-surface);
    }
    .hs-error { font-size: 0.9rem; }
    .reessayer-unite { margin-block-start: var(--hs-space-1); }
    .action-principale { margin-block-start: var(--hs-space-3); font-size: 1.125rem; }
    .manger { margin-block-start: var(--hs-space-2); }
  `];
}
