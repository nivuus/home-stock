/** L'écran « recettes » : la liste, la recherche locale, « Chercher ailleurs ».
 *
 *  La liste vient de la base et se filtre EN LOCAL : quelques dizaines de
 *  recettes tiennent en mémoire, et rappeler le serveur à chaque frappe ferait
 *  clignoter l'écran pour rien.
 *
 *  Un seul bouton dépend du réseau — « Chercher ailleurs », qui interroge
 *  TheMealDB. Tout le reste de l'écran fonctionne hors ligne sur ce qui est
 *  déjà en base, parce qu'il n'y a aucune raison qu'une panne de box empêche
 *  de relire ses propres recettes.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import '../shell/ui/hs-card';
import { matchesSearch } from '../fold';

const FOUND_AT_SOURCE = 'Trouvées à la source';

/** Une recette telle que `home_stock/recipes/list` la rend. */
export type LigneRecette = {
  id: number;
  name: string;
  servings: number;
  total_minutes: number | null;
  image_url: string | null;
  summary: string | null;
  language: string;
  needs_review: number;
  unmatched_count: number;
};

/** Une fiche de la source en ligne. Rien n'est encore écrit en base. */
export type FicheExterne = {
  source_ref: string;
  name: string;
  image_url: string | null;
  category: string | null;
  area: string | null;
};

@customElement('home-stock-recettes')
export class EcranRecettes extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  @property({ attribute: false }) file?: FileAttente;
  @property({ type: Boolean }) enAttente = false;

  @state() recettes: LigneRecette[] = [];
  @state() filtre = '';
  @state() fiches: FicheExterne[] | null = null;
  @state() searchingOnline = false;
  @state() message = '';

  connectedCallback(): void {
    super.connectedCallback();
    void this.charger();
  }

  async charger(): Promise<void> {
    if (!this.connexion) return;
    const reponse = await this.connexion.appeler<{ recipes: LigneRecette[] }>(
      'home_stock/recipes/list', {});
    this.recettes = reponse.recipes ?? [];
  }

  /** Le filtre s'applique en mémoire, sans aller-retour serveur. */
  private get recettesFiltrees(): LigneRecette[] {
    if (!this.filtre.trim()) return this.recettes;
    return this.recettes.filter((r) => matchesSearch(r.name, this.filtre));
  }

  private ouvrir(recette: LigneRecette): void {
    this.dispatchEvent(new CustomEvent('recette-ouverte', {
      detail: { recipe_id: recette.id }, bubbles: true, composed: true,
    }));
  }

  async searchElsewhere(): Promise<void> {
    if (!this.connexion || this.enAttente) return;
    this.searchingOnline = true;
    this.message = '';
    try {
      const reponse = await this.connexion.appeler<{
        hits: FicheExterne[]; reachable: boolean;
      }>('home_stock/recipe/search_external', { query: this.filtre.trim() });
      this.fiches = reponse.hits ?? [];
      if (!this.fiches.length) {
        // Une source injoignable et une recherche infructueuse se disent de la
        // même façon à l'écran : dans les deux cas, il n'y a rien à importer.
        this.message = reponse.reachable === false
          ? 'La source de recettes est injoignable pour le moment.'
          : 'Aucune recette trouvée à la source.';
      }
    } finally {
      this.searchingOnline = false;
    }
  }

  async importer(fiche: FicheExterne): Promise<void> {
    if (!this.connexion) return;
    const reponse = await this.connexion.appeler<{
      recipe_id: number; adapted: boolean;
    }>('home_stock/recipe/import_external', { source_ref: fiche.source_ref });
    this.message = reponse.adapted
      ? `« ${fiche.name} » a été importée et adaptée en français.`
      : `« ${fiche.name} » a été importée. Elle est en anglais : à relire.`;
    this.fiches = null;
    await this.charger();
  }

  /** Marquer une recette relue. Passe par la file : c'est une écriture, et
   *  elle doit survivre à une coupure comme toutes les autres. */
  async marquerRelue(recette: LigneRecette): Promise<void> {
    if (!this.file) return;
    this.file.add('home_stock/recipe/update', {
      recipe_id: recette.id, fields: { needs_review: 0 },
    });
    this.recettes = this.recettes.map((r) =>
      r.id === recette.id ? { ...r, needs_review: 0 } : r);
  }

  private rendreRecette(recette: LigneRecette) {
    return html`
      <button class="recette hs-row" @click=${() => this.ouvrir(recette)}>
        <span class="recette-nom">${recette.name}</span>
        <span class="badges">
          ${recette.needs_review
            ? html`<span class="badge relire">à relire</span>`
            : nothing}
          ${recette.unmatched_count > 0
            ? html`<span class="badge manque">${recette.unmatched_count} non apparié${
                recette.unmatched_count > 1 ? 's' : ''}</span>`
            : nothing}
        </span>
      </button>
    `;
  }

  private rendreFiche(fiche: FicheExterne) {
    return html`
      <button class="fiche hs-row" @click=${() => this.importer(fiche)}>
        <span class="fiche-nom">${fiche.name}</span>
        <span class="fiche-meta hs-secondary">${[fiche.category, fiche.area]
          .filter(Boolean).join(' · ')}</span>
      </button>
    `;
  }

  render() {
    const recettes = this.recettesFiltrees;
    return html`
      <div class="entete">
        <input class="search" type="search" placeholder="Chercher une recette"
               .value=${this.filtre}
               @input=${(e: Event) => {
                 this.filtre = (e.target as HTMLInputElement).value;
               }} />
        <button class="ailleurs hs-neutral" ?disabled=${this.enAttente || this.searchingOnline}
                @click=${() => this.searchElsewhere()}>
          ${this.searchingOnline ? 'Recherche…' : 'Chercher ailleurs'}
        </button>
      </div>

      ${this.message ? html`<p class="message">${this.message}</p>` : nothing}

      ${this.fiches
        ? html`<section class="fiches">
            <h2 class="hs-section-title">${FOUND_AT_SOURCE}</h2>
            <hs-card>${this.fiches.map((f) => this.rendreFiche(f))}</hs-card>
          </section>`
        : nothing}

      ${recettes.length
        ? html`<hs-card class="liste">
            ${recettes.map((r) => this.rendreRecette(r))}
          </hs-card>`
        : html`<p class="vide hs-empty">${this.filtre
            ? 'Aucune recette ne correspond.'
            : 'Aucune recette pour le moment.'}</p>`}
    `;
  }

  static styles = [tokens, controlStyles, css`
    :host {
      display: block; max-width: 900px; margin: 0 auto;
      padding: var(--hs-space-3); color: var(--hs-text);
    }
    .entete { display: flex; gap: var(--hs-space-2); margin-block-end: var(--hs-space-3); }
    .search { flex: 1; min-height: var(--hs-touch); }
    .ailleurs { min-height: var(--hs-touch); }
    .message { margin-block: var(--hs-space-2); }
    .fiches { margin-block-end: var(--hs-space-4); }
    .fiches .hs-section-title { margin-block-start: 0; }
    /* A list row of a card, as in HA's lists: full width, flat, a divider
       between rows (controlStyles' .hs-row + .hs-row). */
    .recette, .fiche {
      width: 100%; min-height: var(--hs-touch);
      justify-content: space-between; text-align: start;
      border: none; border-radius: 0; background: none; font-weight: 400;
    }
    .recette:hover, .fiche:hover { background: var(--hs-surface-2); }
    .recette-nom, .fiche-nom { flex: 1; }
    .badges { display: flex; gap: 6px; }
    .badge {
      padding: 2px var(--hs-space-2); border-radius: 999px; font-size: 0.8rem; white-space: nowrap;
    }
    /* --hs-on-warning is computed at mount: the fill stays readable under
       the three measured palettes. */
    .relire { background: var(--hs-warning); color: var(--hs-on-warning); }
    /* No fill under text (spec 6.1 ter): --hs-danger is a border. */
    .manque {
      background: var(--hs-surface); color: var(--hs-text);
      border: 2px solid var(--hs-danger);
    }
    @media (max-width: 700px) {
      .entete { flex-direction: column; }
    }
  `];
}
