/** The « journal » screen: what left the stock, day by day.
 *
 *  Two views: the detail of ONE food day (`home_stock/journal/day`) and a
 *  histogram of several buckets (`home_stock/journal/series`), by day, week
 *  or month, used to pick the day to open. Tapping a bar reloads the detail
 *  on the day it stands for; for a week or a month its `label` is already
 *  the bucket's first day, which `journal/day` takes as is.
 *
 *  It writes one thing only, a CORRECTION: see `journal-corrections.ts`.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { formatNumber } from '../nombres';
import { tokens } from '../shell/ui/tokens';
import { formatMoney, type MoneyFormat } from '../money';
import { controlStyles } from '../shell/ui/control-styles';
import {
  LIBELLE_GRANULARITE, LIBELLE_NUTRIMENT, BUCKET_COUNT,
  type EntreeJournal, type Granularite, type JourJournal, type SeauJournal, type SerieJournal,
} from './journal-model';
import { MovementCorrections } from './journal-corrections';
import '../shell/ui/hs-card';

const EMPTY_DAY = 'Rien de déclaré ce jour-là.';

@customElement('home-stock-journal')
export class EcranJournal extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  /** How amounts are written (locale and currency, from Home Assistant). Set
   *  by the panel from `Connexion.money()`. */
  @property({ attribute: false }) money?: MoneyFormat;
  /** Home Assistant's time zone (`hass.config.time_zone`). */
  @property({ attribute: false }) timeZone?: string;
  /** Au-delà de 1000 px, la place existe pour une mise en page dense. Posé par
   *  le panneau, qui la MESURE (`window.innerWidth`) et laisse un hôte étroit
   *  la refuser. Faux par défaut : l'écran étroit reste la mise en page de
   *  référence, et c'est la large qui doit se justifier. */
  @property({ type: Boolean, reflect: true }) large = false;

  @state() jour: JourJournal | null = null;
  @state() serie: SerieJournal | null = null;
  @state() granularite: Granularite = 'day';
  @state() enCours = false;
  /** Le seau touché en vue « semaine » ou « mois ». Il n'existe aucune
   *  commande serveur qui rende le détail d'un seau — seul `journal/day`
   *  rend un détail, et seulement pour UN jour. Toucher une barre « mois »
   *  ne doit donc jamais recharger `jour` sur son premier jour (qui ne
   *  représenterait qu'une fraction du seau) : les totaux affichés sont
   *  ceux du seau lui-même, déjà dans la réponse de `journal/series`. */
  @state() seauSelectionne: SeauJournal | null = null;

  /** La file hors-ligne. Corriger est une écriture comme une autre : elle se
   *  fait souvent depuis la cuisine, et le réseau n'y est pas meilleur qu'en
   *  rayon. */
  @property({ attribute: false }) file?: FileAttente;
  private readonly corrections = new MovementCorrections(this);

  connectedCallback(): void {
    super.connectedCallback();
    void this.chargerJour();
    void this.chargerSerie(this.granularite);
  }

  private async chargerJour(date?: string): Promise<void> {
    if (!this.connexion) return;
    this.jour = await this.connexion.appeler<JourJournal>('home_stock/journal/day',
                                                          date ? { date } : {});
  }

  private async chargerSerie(granularite: Granularite): Promise<void> {
    if (!this.connexion) return;
    this.enCours = true;
    try {
      this.serie = await this.connexion.appeler<SerieJournal>('home_stock/journal/series',
        { granularity: granularite, count: BUCKET_COUNT[granularite] });
    } finally {
      this.enCours = false;
    }
  }

  /** Change de vue (jour, semaine, mois) : recharge la série avec le compte
   *  qui va avec, jamais celui de la vue précédente. */
  async choisirGranularite(granularite: Granularite): Promise<void> {
    this.granularite = granularite;
    this.seauSelectionne = null;
    await this.chargerSerie(granularite);
  }

  /** Touché un seau. En vue « jour », le seau EST le jour : son `label` est
   *  la date, `journal/day` la rend telle quelle. En vue « semaine » ou
   *  « mois », le seau couvre plusieurs jours — `journal/day` ne rendrait
   *  que le premier d'entre eux, un jour qui ne pèse qu'une fraction du
   *  seau affiché. Faute d'une commande serveur qui rende le détail d'un
   *  seau, on affiche donc les totaux du seau lui-même plutôt que de
   *  mentir avec le détail d'un seul jour. */
  async ouvrirSeau(seau: SeauJournal): Promise<void> {
    if (this.granularite === 'day') {
      this.seauSelectionne = null;
      await this.chargerJour(seau.label);
    } else {
      this.jour = null;
      this.seauSelectionne = seau;
    }
  }

  /** La hauteur relative d'une barre.
   *
   *  La garde sur `maximum > 0` n'est pas décorative : une semaine sans rien
   *  de déclaré donnerait `0 / 0`, donc `NaN`, donc une hauteur CSS invalide
   *  — et des barres invisibles sans la moindre erreur nulle part.
   */
  private partDeLaBarre(kcal: number, maximum: number): number {
    return maximum > 0 ? kcal / maximum : 0;
  }

  /** Le seau lui-même n'est jamais la cible tactile : à quatorze seaux sur
   *  un téléphone de 412 px, un bouton qui vaudrait la barre entière ferait
   *  moins de 24 px de large — sous les 48 px de cible tactile, quelle que
   *  soit sa hauteur. Le bouton reste donc toujours la colonne (ou la ligne,
   *  cf. le style plus bas) EN ENTIER, à taille fixe ; seul le remplissage
   *  intérieur — décoratif, jamais cliqué pour lui-même — varie avec `part`,
   *  via la variable CSS `--part` que le style choisit d'appliquer en
   *  hauteur (histogramme large) ou en largeur (liste étroite). */
  private rendreBarres() {
    const seaux = this.serie?.buckets ?? [];
    const maximum = Math.max(0, ...seaux.map((b) => b.kcal));
    return html`
      <hs-card class="carte-barres"><div class="barres">
        ${seaux.map((seau) => {
          const part = this.partDeLaBarre(seau.kcal, maximum);
          return html`
            <button class="barre" data-part=${part}
                    style=${`--part: ${Math.round(part * 100)}%`}
                    title=${`${seau.label} — ${Math.round(seau.kcal)} kcal`}
                    @click=${() => this.ouvrirSeau(seau)}>
              <span class="barre-remplissage"></span>
            </button>`;
        })}
      </div></hs-card>`;
  }

  private rendreGranularites() {
    return html`
      <nav class="granularites">
        ${(Object.keys(LIBELLE_GRANULARITE) as Granularite[]).map((g) => html`
          <button type="button"
            class="granularite ${this.granularite === g ? 'granularite-active hs-primary' : 'hs-neutral'}"
            @click=${() => this.choisirGranularite(g)}>
            ${LIBELLE_GRANULARITE[g]}
          </button>
        `)}
      </nav>
    `;
  }

  private rendreEntree(entree: EntreeJournal) {
    const partagee = entree.parts_total !== null && entree.parts_total !== entree.parts_mine;
    const corrigee = (entree.corrected_by ?? null) !== null;
    const contrepassation = (entree.corrects_id ?? null) !== null;
    const classes = [
      'entree', 'hs-row',
      entree.reason !== 'consumption' ? 'jete' : '',
      corrigee ? 'corrigee' : '',
      contrepassation ? 'contrepassation' : '',
    ].filter(Boolean).join(' ');
    return html`
      <li class=${classes}>
        <button class="entree-ouvrir" @click=${() => this.corrections.toggle(entree)}>
          <span class="entree-nom">${entree.product_name}</span>
          <span class="entree-quantite">
            ${formatNumber(Math.abs(entree.quantity), this.money?.locale)} ${entree.base_unit}
          </span>
          ${partagee ? html`
            <span class="entree-parts">${entree.parts_mine ?? 0}/${entree.parts_total}</span>
          ` : nothing}
          <span class="entree-kcal">${entree.kcal === null ? '—' : `${Math.round(entree.kcal)} kcal`}</span>
        </button>
        ${this.corrections.isOpen(entree) ? this.corrections.render() : nothing}
      </li>
    `;
  }

  private rendreJour() {
    const jour = this.jour;
    if (!jour) return nothing;
    return html`
      <section class="jour">
        <h2 class="titre-jour">${jour.food_day}</h2>
        <hs-card>
        ${jour.entries.length === 0 ? html`
          <p class="vide hs-empty">${EMPTY_DAY}</p>
        ` : html`
          <ul class="entrees hs-list">
            ${jour.entries.map((e) => this.rendreEntree(e))}
          </ul>
        `}
        <div class="totaux">
        <p class="total-kcal">${Math.round(jour.totals.kcal)} kcal</p>
        <p class="total-cout">
          ${formatMoney(jour.totals.cost, this.money!)}
          ${jour.totals.waste_cost > 0 ? html` — dont ${formatMoney(jour.totals.waste_cost, this.money!)} jeté` : nothing}
        </p>
        ${jour.totals.unvalued > 0 ? html`
          <p class="non-chiffre hs-error">${jour.totals.unvalued} sortie(s) sans calories connues.</p>
        ` : nothing}
        ${this.rendreObjectifs(jour)}
        </div>
        </hs-card>
      </section>
    `;
  }

  /** Une ligne par objectif réglé — « Sel 1,2 / 6 g » — et, quand la moyenne
   *  des sept journées closes dépasse elle aussi, une seconde ligne grise.
   *  Aucun objectif réglé : aucune ligne, et l'écran reste celui du lot 2.
   *
   *  Ce sont des PLAFONDS : une journée vide ne dépasse rien, donc rien ne
   *  s'y marque — il n'y a aucune garde « la journée est vide » à écrire. */
  private rendreObjectifs(jour: JourJournal) {
    const objectifs = jour.goals ?? {};
    const semaine = jour.week_mean ?? {};
    const lignes = Object.keys(LIBELLE_NUTRIMENT)
      .filter((nutriment) => typeof objectifs[nutriment] === 'number');
    if (lignes.length === 0) return nothing;
    return html`
      <ul class="objectifs">
        ${lignes.map((nutriment) => {
          const { nom, unite } = LIBELLE_NUTRIMENT[nutriment];
          const plafond = objectifs[nutriment];
          const dayValue = (jour.totals as Record<string, number | undefined>)[nutriment] ?? 0;
          const weekValue = (semaine as Record<string, number | undefined>)[nutriment];
          return html`
            <li class="objectif ${dayValue > plafond ? 'objectif-depasse' : ''}">
              ${nom} ${formatNumber(dayValue, this.money?.locale)} / ${formatNumber(plafond, this.money?.locale)} ${unite}
            </li>
            ${typeof weekValue === 'number' && weekValue > plafond ? html`
              <li class="objectif-semaine">
                ${nom}, moyenne sur 7 jours ${formatNumber(weekValue, this.money?.locale)} /
                ${formatNumber(plafond, this.money?.locale)} ${unite}
              </li>
            ` : nothing}
          `;
        })}
      </ul>
    `;
  }

  /** Le seau touché en vue « semaine » ou « mois » : ses propres totaux,
   *  pas le détail d'un jour qui ne le représenterait qu'en partie. Un
   *  seau n'a ni liste d'entrées ni compteur `unvalued` (voir SeauJournal) —
   *  seuls kcal et coût s'affichent, à l'identique du bloc totaux du jour. */
  private rendreSeauTotaux() {
    const seau = this.seauSelectionne;
    if (!seau) return nothing;
    return html`
      <section class="jour">
        <h2 class="titre-jour">${seau.label}</h2>
        <hs-card><div class="totaux">
        <p class="total-kcal">${Math.round(seau.kcal)} kcal</p>
        <p class="total-cout">
          ${formatMoney(seau.cost, this.money!)}
          ${seau.waste_cost > 0 ? html` — dont ${formatMoney(seau.waste_cost, this.money!)} jeté` : nothing}
        </p>
        </div></hs-card>
      </section>
    `;
  }

  /** Ce que le seau sélectionné donne à lire : la journée entière en vue
   *  « jour », les totaux du seau sinon. Nom distinct de `rendreDetail`, qui
   *  est le détail d'UNE LIGNE du journal — les confondre a produit une
   *  récursion infinie le temps d'une écriture. */
  private rendrePeriode() {
    return this.granularite === 'day' ? this.rendreJour() : this.rendreSeauTotaux();
  }

  render() {
    // Au-delà de 1000 px, les douze barres et le détail cessent d'être
    // empilés : ils se regardent. C'est ce qui permet de COMPARER — cliquer
    // une barre, lire le jour, cliquer la suivante — au lieu de défiler entre
    // les deux à chaque fois. Sous 1000 px la disposition ne change pas d'un
    // pixel : c'est la même série et le même détail, dans le même ordre.
    if (this.large) {
      return html`
        <h1 class="titre">Journal</h1>
        ${this.rendreGranularites()}
        <div class="two-columns">
          <div class="colonne-serie">${this.rendreBarres()}</div>
          <div class="colonne-detail">${this.rendrePeriode()}</div>
        </div>
      `;
    }
    return html`
      <h1 class="titre">Journal</h1>
      ${this.rendreGranularites()}
      ${this.rendreBarres()}
      ${this.rendrePeriode()}
    `;
  }

  static styles = [tokens, controlStyles, css`
    :host {
      display: block; max-width: 1200px; margin: 0 auto;
      padding: var(--hs-space-3); box-sizing: border-box; color: var(--hs-text);
    }
    .titre { margin: 0 0 var(--hs-space-2); font-size: 1.5rem; font-weight: 400; }
    .granularites { display: flex; gap: var(--hs-space-2); margin-block-end: var(--hs-space-3); }
    .granularite { flex: 1 1 auto; min-height: var(--hs-touch); font-size: 0.9rem; }
    .entree-ouvrir {
      display: flex; width: 100%; gap: var(--hs-space-2); align-items: baseline;
      min-height: var(--hs-touch); padding: 0;
      border: none; background: transparent; color: inherit; font: inherit;
      text-align: start; justify-content: flex-start;
    }
    .corrigee .entree-nom, .corrigee .entree-quantite { text-decoration: line-through; }
    .contrepassation { color: var(--hs-text-2); }
    .detail {
      width: 100%; margin-block: var(--hs-space-1) var(--hs-space-2); padding: var(--hs-space-3);
      border-radius: var(--hs-radius-s); background: var(--hs-surface-2);
    }
    .annonce { margin: 0 0 var(--hs-space-2); }
    .refus { margin: 0 0 var(--hs-space-2); color: var(--hs-text-2); font-size: 0.9rem; }
    .corriger, .corriger-repas, .confirmer-correction, .annuler-correction {
      min-height: var(--hs-touch); margin-block-start: var(--hs-space-2);
    }
    .objectifs { list-style: none; margin: var(--hs-space-1) 0 0; padding: 0; }
    .objectif { font-size: 0.95rem; }
    /* No fill under text (spec 6.1 ter): the text stays --hs-text and the
       border carries --hs-danger. */
    .objectif-depasse {
      color: var(--hs-text); border-inline-start: 3px solid var(--hs-danger);
      padding-inline-start: var(--hs-space-2);
    }
    .objectif-semaine { font-size: 0.9rem; color: var(--hs-text-2); }
    /* The touch target of .barre is fixed (a full-height column here, a
       full-width row when the panel is not wide), never the size of the bucket, which
       would only grow the big days and shrink the small ones below 62 px.
       Fourteen buckets on 412 px do not fit as 62 px columns, so under
       the dense width the graph becomes a list of stacked rows, each full width,
       where the width of the fill carries the value. */
    .carte-barres { display: block; margin-block: var(--hs-space-2) var(--hs-space-4); }
    .barres { display: flex; gap: var(--hs-space-1); padding: var(--hs-space-3); box-sizing: border-box; }
    .barre {
      /* A real touch target, not just a visual one: min-width holds the
         column at 62 px. The dense view widens the series column (below) so
         all fourteen fit on one line: a flex-wrap tried here spread the
         last two orphan bars over their whole line. */
      flex: 1 1 auto; min-width: var(--hs-touch); height: 120px; min-height: var(--hs-touch);
      display: flex; align-items: flex-end; padding: 0;
      border: none; border-radius: 4px; background: transparent;
    }
    .barre:hover { background: var(--hs-surface-2); }
    .barre-remplissage {
      display: block; width: 100%; height: var(--part); min-height: 4px;
      border-radius: 4px 4px 0 0; background: var(--hs-accent); pointer-events: none;
    }
    /* Stacked rows whenever the PANEL is not wide, not under a 700 px
       window: with HA's sidebar docked, a 1100 px window leaves the panel
       about 850 px, and fourteen 62 px columns overflowed it. */
    :host(:not([large])) .barres { flex-direction: column; }
    :host(:not([large])) .barre {
      flex: none; width: 100%; height: auto; min-height: var(--hs-touch); align-items: stretch;
    }
    /* Stretched, not height: 100%: the button's height is auto (a
       min-height only), so a percentage resolves to nothing and the fill
       collapsed to 0 px, every bar invisible on a phone. */
    :host(:not([large])) .barre-remplissage {
      width: var(--part); height: auto; align-self: stretch; min-width: 4px; min-height: 0;
      border-start-start-radius: 0; border-end-start-radius: 0;
      border-start-end-radius: 4px; border-end-end-radius: 4px;
    }
    .titre-jour {
      margin: var(--hs-space-4) var(--hs-space-2) var(--hs-space-2);
      color: var(--hs-text-2); font-size: 0.875rem; font-weight: 500;
    }
    .entree { flex-wrap: wrap; gap: var(--hs-space-2); }
    .entree-nom { flex: 1 1 auto; }
    .entree-quantite, .entree-kcal { color: var(--hs-text-2); font-size: 0.875rem; }
    .entree-parts {
      font-size: 0.8rem; padding: 2px 6px; border-radius: 999px;
      background: var(--hs-accent); color: var(--hs-on-accent);
    }
    /* No fill under text (spec 6.1 ter): the text stays --hs-text and the
       border carries --hs-danger. */
    .entree.jete { color: var(--hs-text); border-inline-start: 3px solid var(--hs-danger); }
    .totaux { padding: var(--hs-space-3) var(--hs-space-4); border-block-start: 1px solid var(--hs-divider); }
    .total-kcal { margin: 0; font-size: 1.1rem; font-weight: 500; }
    .total-cout { margin: 2px 0; color: var(--hs-text-2); }
    .non-chiffre { font-size: 0.875rem; }

    /* --- the dense view, above 1000 px -------------------------------------
       Fourteen 62 px targets make an 868 px floor for the series column. It
       takes its natural width (0 0 auto) and the detail column absorbs the
       rest, staying elastic (1 1 0, zero min-width so it never pushes the
       grid out of frame). */
    .two-columns { display: flex; gap: var(--hs-space-4); align-items: start; }
    .colonne-serie { flex: 0 0 auto; }
    .colonne-detail { flex: 1 1 0; min-width: 0; }
    .two-columns .carte-barres { margin-block-start: 0; }
    .two-columns .titre-jour { margin-block-start: 0; }
  `];
}
