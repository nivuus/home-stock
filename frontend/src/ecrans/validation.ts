/** L'écran de validation d'un repas : ce qui va sortir, et ce qu'on a mangé.
 *
 *  Une validation écrit dans un journal en AJOUT SEUL. C'est destructif au sens
 *  du panneau, donc c'est le même geste que le cochage d'une tâche sur les
 *  tablettes : armement, puis confirmation, en boutons. Jamais de
 *  `window.confirm`, qui n'est ni stylable ni désarmable.
 *
 *  Et l'écran DIT qu'il n'y a pas de retour en arrière, en toutes lettres et
 *  avant l'appui de confirmation, plutôt que de laisser croire à une annulation
 *  possible qui n'existe pas au lot 3.
 *
 *  Le sélecteur de parts est repris tel quel de l'écran « manger » du lot 2 :
 *  mêmes classes, même borne, mêmes messages de refus. Deux sélecteurs de
 *  parts divergeraient.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { parseNumber, formatNumber, formatNumberForInput } from '../nombres';
import { formatMoney, type MoneyFormat } from '../money';
import { formatCivilDate } from '../dates';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import '../shell/ui/hs-card';
import '../shell/ui/hs-spinner';

/** Repris du lot 2 (`consommation.ts`) : la même borne, parce que c'est la
 *  même question posée au même endroit. */
const PARTS_MAX = 24;

export type LignePreview = {
  ingredient_id: number;
  label: string;
  product_id: number | null;
  product_name: string | null;
  base_unit: string | null;
  status: 'ok' | 'short' | 'unmatched' | 'unquantified' | 'ignored';
  needed: number | null;
  available: number;
  raw_text: string;
  batches: { batch_id: number; quantity: number }[];
};

export type PlatPreview = {
  product_name: string;
  parts: number;
  best_before: string;
  cost: number | null;
  kcal: number | null;
  unvalued: number;
  [nutriment: string]: unknown;
};

export type Preview = {
  meal_id: number;
  day: string;
  slot_key: string;
  recipe: { id: number; name: string; servings: number } | null;
  servings: number;
  factor: number;
  lines: LignePreview[];
  by_hand: LignePreview[];
  dish: PlatPreview | null;
  blocking: string[];
};

const LIBELLE_STATUT: Record<string, string> = {
  ok: 'prêt',
  short: 'stock insuffisant',
  unmatched: 'produit non identifié',
  unquantified: 'quantité inconnue',
  ignored: 'ignoré',
};

@customElement('home-stock-validation')
export class EcranValidation extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  @property({ attribute: false }) file?: FileAttente;
  @property({ type: Number }) mealId?: number;
  /** The person's locale and the household's currency (`Connexion.money()`). */
  @property({ attribute: false }) money?: MoneyFormat;

  @state() preview: Preview | null = null;
  /** Pré-rempli avec les parts que le repas fait RÉELLEMENT, dès que la
   *  simulation a répondu — pas avec 1.
   *
   *  Un « 1 » en dur refusait toute validation des repas hérités de Grocy,
   *  dont neuf sur trente-neuf portent une part fractionnaire (0,15 / 0,2 /
   *  0,25 : une portion d'un batch du dimanche). L'écran affichait « 1 »,
   *  le plat en faisait 0,15, et le garde-fou « on ne mange pas plus de
   *  parts que le plat n'en fait » se déclenchait mécaniquement. Le défaut
   *  était la valeur par défaut, jamais la garde. */
  @state() partsMangees: number | null = 1;
  /** Vrai dès que l'utilisateur a touché le champ : la simulation ne doit
   *  plus écraser ce qu'il vient de taper. `simuler()` est rejouée à chaque
   *  retrait de ligne. */
  private partsTouchees = false;
  @state() partage = false;
  @state() partsTotal = 4;
  @state() partsMoi = 1;
  /** Les lignes que l'utilisateur a retirées de ce décrément. */
  @state() retirees: number[] = [];
  @state() arme = false;
  @state() enCours = false;
  @state() enAttenteEnvoi = false;
  @state() error: string | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    void this.simuler();
  }

  /** Rappelle la simulation. N'écrit jamais rien : `meal/preview` est en
   *  lecture seule, et c'est elle qu'on rejoue à chaque retrait de ligne. */
  async simuler(): Promise<void> {
    if (!this.connexion || this.mealId === undefined) return;
    this.preview = await this.connexion.appeler<Preview>('home_stock/meal/preview', {
      meal_id: this.mealId, skip_ingredient_ids: this.retirees,
    });
    // `servings` plutôt que `dish.parts` : c'est la même valeur, et elle
    // existe aussi pour un repas sans plat cuisiné (un yaourt), où `dish`
    // vaut null.
    if (!this.partsTouchees && typeof this.preview?.servings === 'number') {
      this.partsMangees = this.preview.servings;
    }
  }

  async retirerLigne(ligne: LignePreview): Promise<void> {
    this.retirees = [...this.retirees, ligne.ingredient_id];
    this.arme = false;
    await this.simuler();
  }

  get bloque(): boolean {
    return (this.preview?.blocking.length ?? 0) > 0;
  }

  private valider(): void {
    if (this.bloque || this.enCours) return;
    if (!this.arme) {
      this.arme = true;
      return;
    }
    void this.envoyer();
  }

  annuler(): void {
    this.arme = false;
  }

  private async envoyer(): Promise<void> {
    if (!this.file || this.mealId === undefined || this.enCours) return;
    const parts = this.partsMangees;
    if (parts === null || parts < 0) {
      this.error = 'Parts mangées : donne un nombre positif ou zéro.';
      return;
    }
    if (this.preview?.dish && parts > this.preview.dish.parts) {
      this.error = 'On ne mange pas plus de parts que le plat n’en fait.';
      return;
    }
    if (this.partage && !(this.partsTotal >= 1 && this.partsTotal <= PARTS_MAX
                          && this.partsMoi >= 0 && this.partsMoi <= this.partsTotal)) {
      this.error = this.partsTotal > PARTS_MAX
        ? `On ne sert pas plus de ${PARTS_MAX} parts.`
        : 'On ne mange pas plus de parts qu’il n’en a été servi.';
      return;
    }

    this.error = null;
    this.enCours = true;
    this.arme = false;
    const charge: Record<string, unknown> = {
      meal_id: this.mealId, portions_eaten: parts,
      skip_ingredient_ids: this.retirees,
    };
    if (this.partage) {
      charge.parts_total = this.partsTotal;
      charge.parts_mine = this.partsMoi;
    }
    const suivi = this.file.add('home_stock/meal/validate', charge);
    void this.file.rejouer?.();
    const sort = await suivi.sort;
    this.enCours = false;
    this.enAttenteEnvoi = sort === 'en-attente';
    if (sort === 'refusee') {
      this.error = 'La validation a été refusée.';
      return;
    }
    this.dispatchEvent(new CustomEvent('repas-valide', {
      detail: { meal_id: this.mealId }, bubbles: true, composed: true,
    }));
  }

  // --- rendu --------------------------------------------------------------

  private rendreLigne(ligne: LignePreview, retirable: boolean) {
    return html`
      <li class="ligne hs-row statut-${ligne.status}">
        <span class="ligne-quantite">${ligne.label}</span>
        <span class="ligne-nom">${ligne.product_name ?? ligne.raw_text}</span>
        <span class="ligne-statut hs-secondary">${LIBELLE_STATUT[ligne.status]}</span>
        ${retirable
          ? html`<button class="retirer hs-plain" @click=${() => this.retirerLigne(ligne)}>
              Retirer
            </button>`
          : nothing}
      </li>
    `;
  }

  /** A dash, never « 0 »: `null` means unknown, and zero would claim a
   *  measure nobody made. */
  private rendreValeur(valeur: unknown, suffixe = ''): string {
    if (typeof valeur !== 'number') return '—';
    return `${formatNumber(valeur, this.money?.locale)}${suffixe}`;
  }

  /** The dish's cost in the household's currency, as the locale writes it. */
  private rendreCout(valeur: unknown): string {
    if (typeof valeur !== 'number' || !this.money) return '—';
    return formatMoney(valeur, this.money);
  }

  private rendrePlat() {
    const plat = this.preview?.dish;
    if (!plat) return nothing;
    return html`
      <section class="plat">
        <h2>${plat.product_name}</h2>
        <hs-card><div class="hs-card-content">
        <dl>
          <div><dt>Parts</dt><dd class="plat-parts">${formatNumber(plat.parts, this.money?.locale)}</dd></div>
          <div><dt>À consommer avant</dt>
               <dd class="plat-dlc">${plat.best_before
                 ? formatCivilDate(plat.best_before, this.money?.locale) : '—'}</dd></div>
          <div><dt>Coût</dt>
               <dd class="plat-cout">${this.rendreCout(plat.cost)}</dd></div>
          <div><dt>Par part</dt>
               <dd class="plat-kcal">${this.rendreValeur(plat.kcal, ' kcal')}</dd></div>
        </dl>
        </div></hs-card>
      </section>
    `;
  }

  /** Repris tel quel du lot 2 : mêmes classes, mêmes bornes. */
  private rendreParts() {
    return html`
      <section class="parts">
        <label class="partage-bascule">
          <input type="checkbox" .checked=${this.partage}
            @change=${(e: Event) => {
              this.partage = (e.target as HTMLInputElement).checked;
            }} />
          Je partage
        </label>
        ${this.partage ? html`
          <div class="compteurs">
            <label class="compteur hs-field">
              Parts servies
              <input class="parts-total" type="number" inputmode="numeric"
                min="1" max=${PARTS_MAX} .value=${String(this.partsTotal)}
                @input=${(e: Event) => {
                  const valeur = Number.parseInt((e.target as HTMLInputElement).value, 10);
                  if (Number.isFinite(valeur)) this.partsTotal = valeur;
                }} />
            </label>
            <label class="compteur hs-field">
              Les miennes
              <input class="parts-moi" type="number" inputmode="numeric"
                min="0" max=${this.partsTotal} .value=${String(this.partsMoi)}
                @input=${(e: Event) => {
                  const valeur = Number.parseInt((e.target as HTMLInputElement).value, 10);
                  if (Number.isFinite(valeur)) this.partsMoi = valeur;
                }} />
            </label>
          </div>` : nothing}
      </section>
    `;
  }

  render() {
    if (!this.preview) {
      return html`<p class="chargement"><hs-spinner label="Chargement…"></hs-spinner></p>`;
    }
    const preview = this.preview;
    return html`
      <h1>${preview.recipe?.name ?? 'Repas'}</h1>

      <section class="sorties">
        <h2>Ce qui sort du stock</h2>
        <hs-card><ul class="hs-list">${preview.lines.map((l) => this.rendreLigne(l, true))}</ul></hs-card>
      </section>

      ${preview.by_hand.length
        ? html`<section class="a-la-main">
            <h2>À sortir à la main</h2>
            <hs-card><ul class="hs-list">${preview.by_hand.map((l) => this.rendreLigne(l, false))}</ul></hs-card>
          </section>`
        : nothing}

      ${this.rendrePlat()}

      <label class="mangees hs-field">
        Parts mangées
        <input class="parts-mangees" type="text" inputmode="decimal"
          .value=${this.partsMangees === null ? ''
            : formatNumberForInput(this.partsMangees, this.money?.locale)}
          @input=${(e: Event) => {
            const lu = parseNumber((e.target as HTMLInputElement).value, this.money?.locale);
            this.partsTouchees = true;
            // `parseNumber` reads the locale's way of typing a number: writing
            // another parser here would repeat the phase-1 incident, where a
            // comma silently erased a threshold.
            if (lu.ok) this.partsMangees = lu.value;
          }} />
      </label>

      ${this.rendreParts()}

      ${this.bloque
        ? html`<p class="blocage hs-error">
            Il manque du stock pour au moins un ingrédient : ajustez la quantité
            ou retirez ces lignes avant de valider.
          </p>`
        : nothing}

      ${this.error ? html`<p class="error hs-error">${this.error}</p>` : nothing}
      ${this.enAttenteEnvoi
        ? html`<p class="en-attente hs-secondary">Enregistré, en attente de réseau.</p>`
        : nothing}

      ${this.arme
        ? html`<p class="sans-retour">
            Cette validation ne s'annule pas : les mouvements écrits restent au
            journal.
          </p>`
        : nothing}

      <div class="actions">
        <button class="valider hs-primary" ?disabled=${this.bloque || this.enCours}
                @click=${() => this.valider()}>
          ${this.arme ? 'Confirmer la validation' : 'Valider le repas'}
        </button>
        ${this.arme
          ? html`<button class="annuler hs-neutral" @click=${() => this.annuler()}>Annuler</button>`
          : nothing}
      </div>
    `;
  }

  static styles = [tokens, controlStyles, css`
    :host {
      display: block; max-width: 900px; margin: 0 auto;
      padding: var(--hs-space-3); color: var(--hs-text);
    }
    .chargement { display: flex; justify-content: center; padding: var(--hs-space-6) 0; }
    h1 { font-size: 1.5rem; font-weight: 400; margin: 0 0 var(--hs-space-3); }
    h2 {
      margin: var(--hs-space-4) var(--hs-space-2) var(--hs-space-2);
      color: var(--hs-text-2); font-size: 0.875rem; font-weight: 500;
    }
    .ligne { min-height: var(--hs-touch); }
    .ligne-quantite { font-weight: 500; min-width: 6em; }
    .ligne-nom { flex: 1; }
    /* A short line says so with a border, never a fill under its text. */
    .statut-short { border-inline-start: 3px solid var(--hs-danger); }
    .retirer, .valider, .annuler { min-height: var(--hs-touch); }
    .plat dl { display: flex; flex-wrap: wrap; gap: var(--hs-space-3); margin: 0; }
    .plat dt { color: var(--hs-text-2); font-size: 0.875rem; }
    .plat dd { margin: 0; font-weight: 500; }
    .mangees { margin-block-start: var(--hs-space-4); }
    .parts-mangees { min-height: var(--hs-touch); }
    .partage-bascule {
      display: flex; align-items: center; gap: var(--hs-space-3);
      min-height: var(--hs-touch); margin-block-start: var(--hs-space-2);
    }
    .compteurs { display: flex; gap: var(--hs-space-3); }
    .compteur { flex: 1; }
    .parts-total, .parts-moi { min-height: var(--hs-touch); width: 100%; }
    .sans-retour { font-weight: 500; }
    .actions { display: flex; gap: var(--hs-space-2); margin-block-start: var(--hs-space-4); }
    @media (max-width: 700px) {
      .ligne { flex-wrap: wrap; }
      .compteurs { flex-direction: column; }
    }
  `];
}
