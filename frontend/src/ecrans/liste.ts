/** L'écran « Liste » : ce qu'il faut acheter, dans l'ordre du magasin où l'on
 *  est.
 *
 *  Les lignes viennent de `home_stock/list/items`, déjà triées côté serveur
 *  par l'ordre appris de ce magasin (`store_aisle.position`, à défaut
 *  `aisle.position`). Cet écran ne fait qu'un passage linéaire pour les
 *  grouper visuellement : il ne retrie JAMAIS — c'est ce tri-là qui est testé
 *  côté serveur, et le refaire ici laisserait les deux dériver.
 *
 *  Cocher est UN appui, pas deux. Le double appui protège les gestes
 *  destructifs (cocher une tâche de maintenance, supprimer une ligne de
 *  panier) ; cocher une ligne de courses porte un bit, et se défait sur place
 *  d'un appui.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import { pageStyles } from '../shell/ui/page-styles';
import '../shell/ui/hs-card';
import { formatMoney, type MoneyFormat } from '../money';
import { formatNumber } from '../nombres';

/** Une revendication : pourquoi cette ligne est là. */
export type Revendication = {
  origin: 'shortage' | 'meal_plan' | 'manual' | 'recurring';
  quantity: number | null;
  detail: string | null;
};

/** Une ligne de liste, exactement comme `home_stock/list/items` la rend. */
export type ListLine = {
  id: number;
  product_id: number | null;
  free_text: string | null;
  quantity: number | null;
  /** What the open trip holds of this item, in the same unit as `quantity`. */
  scanned_quantity: number | null;
  note: string | null;
  added_at: string;
  checked_at: string | null;
  removed_at: string | null;
  session_id: number | null;
  line_id: number | null;
  product_name: string | null;
  base_unit: string | null;
  aisle_id: number | null;
  aisle_name: string | null;
  aisle_position: number;
  claims: Revendication[];
};

export type Estimation = {
  amount: number;
  confidence: number;
  priced: number;
  total: number;
};

export type ListData = {
  items: ListLine[];
  store_id: number | null;
  store_name: string | null;
  estimate: Estimation;
};


/** Groupe des lignes DÉJÀ triées, par un simple passage linéaire — ne jamais
 *  trier ici, seulement grouper ce qui est déjà contigu. */
export function grouperListeParRayon(
  lignes: ListLine[],
): { rayon: string; lignes: ListLine[] }[] {
  const groupes: { rayon: string; lignes: ListLine[] }[] = [];
  for (const ligne of lignes) {
    const rayon = ligne.aisle_name ?? 'Sans rayon';
    const dernier = groupes[groupes.length - 1];
    if (dernier && dernier.rayon === rayon) dernier.lignes.push(ligne);
    else groupes.push({ rayon, lignes: [ligne] });
  }
  return groupes;
}

/** `math.isclose`'s default relative tolerance, the one the server ticks a
 *  list item with (`ShoppingService._sync_list_tick`): the row says
 *  complete exactly when the server says held. */
const SERVER_REL_TOL = 1e-9;

function heldAsTheServerSays(scanned: number, needed: number): boolean {
  return scanned >= needed
    || Math.abs(scanned - needed) <= SERVER_REL_TOL * Math.max(Math.abs(scanned), Math.abs(needed));
}

function displayedUnit(ligne: ListLine): string {
  return ligne.base_unit && ligne.base_unit !== 'piece' ? ` ${ligne.base_unit}` : '';
}

/** Ce qu'on affiche à droite du nom. Sans quantité, « ce qu'il faut » : la
 *  liste dit qu'elle ne sait pas, plutôt que d'écrire « 0 ». */
export function displayedQuantity(ligne: ListLine, locale: string | undefined): string {
  if (ligne.quantity === null) return 'ce qu’il faut';
  return `${formatNumber(ligne.quantity, locale)}${displayedUnit(ligne)}`;
}

/** The scanned-over-needed reading of a row, once something is scanned.
 *  `null` when there is nothing to compare (no needed quantity, or nothing
 *  scanned yet): the row then shows the plain quantity. `text` is what is
 *  seen, `spoken` what a screen reader says (« 2 sur 8 »). */
export function fractionScannee(
  ligne: ListLine, locale: string | undefined,
): { text: string; spoken: string; complete: boolean } | null {
  const needed = ligne.quantity;
  const scanned = ligne.scanned_quantity;
  if (needed === null || scanned == null || !(scanned > 0)) return null;
  const a = formatNumber(scanned, locale);
  const b = formatNumber(needed, locale);
  const unite = displayedUnit(ligne);
  return {
    text: `${a}/${b}${unite}`,
    spoken: `${a} sur ${b}${unite}`,
    complete: heldAsTheServerSays(scanned, needed),
  };
}

@customElement('home-stock-list')
export class EcranListe extends LitElement {
  @property({ attribute: false }) data: ListData | null = null;
  @property({ attribute: false }) connexion?: Connexion;
  /** How amounts are written (locale and currency, from Home Assistant). Set
   *  by the panel from `Connexion.money()`. */
  @property({ attribute: false }) money?: MoneyFormat;
  /** Au-delà de 1000 px, la place existe pour une mise en page dense. Posé par
   *  le panneau, qui la MESURE (`window.innerWidth`) et laisse un hôte étroit
   *  la refuser. Faux par défaut : l'écran étroit reste la mise en page de
   *  référence, et c'est la large qui doit se justifier. */
  @property({ type: Boolean, reflect: true }) large = false;
  /** Toute écriture passe par la file : cet écran se lit debout dans un
   *  rayon, l'endroit où le réseau lâche le plus souvent. */
  @property({ attribute: false }) file?: FileAttente;
  @property({ attribute: false }) enAttente = 0;

  /** Ce qu'on vient de cocher ou de retirer sans que le serveur ait encore
   *  répondu. Sans cet état, un appui hors ligne n'aurait AUCUN effet visible
   *  et la ligne semblerait ne pas avoir été prise en compte — le défaut
   *  exact que la file existe pour éviter. */
  @state() private cocheesLocalement = new Set<number>();
  @state() private decocheesLocalement = new Set<number>();
  @state() private retireesLocalement = new Set<number>();
  @state() private saisie = '';

  connectedCallback(): void {
    super.connectedCallback();
    void this.charger();
  }

  /** Se charge elle-même quand une connexion est là, comme `piles` et
   *  `journal` : le panneau n'a pas à connaître la forme de la liste pour la
   *  lui passer. Les tests montent l'écran sans connexion et lui donnent
   *  `data` directement. */
  private async charger(): Promise<void> {
    if (!this.connexion) return;
    this.data = await this.connexion.appeler<ListData>('home_stock/list/items');
    this.cocheesLocalement = new Set();
    this.decocheesLocalement = new Set();
    this.retireesLocalement = new Set();
  }

  private ecrire(type: string, charge: Record<string, unknown>): void {
    if (!this.file) return;
    this.file.add(type, charge);
    this.avertirFile();
    void this.file.rejouer().then(() => {
      this.avertirFile();
      void this.charger();
    });
  }

  private avertirFile(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  private estCochee(ligne: ListLine): boolean {
    if (this.decocheesLocalement.has(ligne.id)) return false;
    return this.cocheesLocalement.has(ligne.id) || ligne.checked_at !== null;
  }

  private cocher(ligne: ListLine): void {
    this.cocheesLocalement = new Set(this.cocheesLocalement).add(ligne.id);
    const restantes = new Set(this.decocheesLocalement);
    restantes.delete(ligne.id);
    this.decocheesLocalement = restantes;
    this.ecrire('home_stock/list/check', { item_id: ligne.id });
  }

  private decocher(ligne: ListLine): void {
    this.decocheesLocalement = new Set(this.decocheesLocalement).add(ligne.id);
    const restantes = new Set(this.cocheesLocalement);
    restantes.delete(ligne.id);
    this.cocheesLocalement = restantes;
    this.ecrire('home_stock/list/uncheck', { item_id: ligne.id });
  }

  private retirer(ligne: ListLine): void {
    this.retireesLocalement = new Set(this.retireesLocalement).add(ligne.id);
    this.ecrire('home_stock/list/remove', { item_id: ligne.id });
  }

  private ajouter(): void {
    const texte = this.saisie.trim();
    if (!texte) return;
    this.ecrire('home_stock/list/add', { free_text: texte });
    this.saisie = '';
  }

  private origines(ligne: ListLine): string {
    return ligne.claims.map((c) => c.detail).filter(Boolean).join(' · ');
  }

  private renderQuantity(ligne: ListLine) {
    const locale = this.money?.locale;
    const fraction = fractionScannee(ligne, locale);
    if (!fraction) return html`<p class="quantite">${displayedQuantity(ligne, locale)}</p>`;
    return html`
      <p class="quantite fraction ${fraction.complete ? 'fraction-complete' : ''}">
        <span role="img" aria-label=${fraction.spoken}>${fraction.text}</span>
      </p>`;
  }

  private rendreLigne(ligne: ListLine, cochee: boolean) {
    const nom = ligne.product_name ?? ligne.free_text ?? '';
    const origines = this.origines(ligne);
    return html`
      <article class="ligne ${cochee ? 'ligne-cochee' : ''}">
        <button class=${cochee ? 'decocher' : 'cocher'}
          aria-label=${cochee ? `Décocher ${nom}` : `Cocher ${nom}`}
          @click=${() => (cochee ? this.decocher(ligne) : this.cocher(ligne))}>
          ${cochee ? '☑' : '☐'}
        </button>
        <div class="infos">
          <p class="nom">${nom}</p>
          ${this.renderQuantity(ligne)}
          ${origines ? html`<p class="origines">${origines}</p>` : nothing}
        </div>
        <button class="retirer" aria-label=${`Retirer ${nom} de la liste`}
          @click=${() => this.retirer(ligne)}>×</button>
      </article>
    `;
  }

  render() {
    const data = this.data;
    if (!data) return html`<p class="vide">Liste indisponible.</p>`;
    const visibles = data.items.filter((l) => !this.retireesLocalement.has(l.id));
    const ouvertes = visibles.filter((l) => !this.estCochee(l));
    const cochees = visibles.filter((l) => this.estCochee(l));
    const estimation = data.estimate;
    const inCartTitle = `Dans le chariot (${cochees.length})`; // policy: allow-fr (existing name)
    return html`
      <section class="bandeau">
        <p class="magasin">${data.store_name ?? 'Ordre par défaut'}</p>
        <p class="compte">${
          `${ouvertes.length} ligne${ouvertes.length > 1 ? 's' : ''} — ≈ ${formatMoney(estimation.amount, this.money!)}`
        }</p>
        <p class="confiance">${
          `estimation sur ${estimation.priced} ligne${estimation.priced > 1 ? 's' : ''} sur ${estimation.total}`
        }</p>
      </section>

      ${this.enAttente > 0 ? html`
        <p class="en-attente">
          ${this.enAttente} envoi${this.enAttente > 1 ? 's' : ''} en attente de réseau
        </p>
      ` : nothing}

      <section class="ajout">
        <input class="champ-ajout" .value=${this.saisie} placeholder="Ajouter une ligne"
          aria-label="Ajouter une ligne"
          @input=${(e: InputEvent) => { this.saisie = (e.target as HTMLInputElement).value; }} />
        <button class="ajouter" @click=${this.ajouter}>Ajouter</button>
      </section>

      ${ouvertes.length === 0 ? html`
        <p class="vide">Rien à acheter pour l’instant.</p>
      ` : nothing}

      <!-- One card per aisle, like the Stock's per location; when wide
           they flow in two columns (pageStyles) — same lines, same
           commands, widening adds no data. -->
      <div class="cards">
        ${/* policy: allow-fr (existing names) */ grouperListeParRayon(ouvertes).map((groupe) => html`
          <hs-card class="rayon">
            <h3 class="rayon-nom">${groupe.rayon}</h3>
            ${groupe.lignes.map((ligne) => this.rendreLigne(ligne, false))}
          </hs-card>
        `)}
        ${cochees.length > 0 ? html`
          <hs-card class="rayon cochees">
            <h3 class="rayon-nom">${inCartTitle}</h3>
            ${cochees.map((ligne) => this.rendreLigne(ligne, true))}
          </hs-card>
        ` : nothing}
      </div>
    `;
  }

  static styles = [tokens, pageStyles, css`
    :host { color: var(--hs-text); }
    .bandeau {
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px;
      justify-content: space-between; margin-bottom: 8px;
    }
    .magasin { font-weight: 600; margin: 0; }
    .compte { font-size: 1.2rem; font-weight: 700; margin: 0; }
    .confiance { font-size: 0.8rem; color: var(--hs-text-2); margin: 0; flex-basis: 100%; }
    .en-attente { text-align: center; color: var(--hs-text-2); font-size: 0.85rem; margin: 4px 0 8px; }
    .ajout { display: flex; gap: 8px; margin-bottom: 8px; }
    /* Same field as the Stock's search: one look for every text entry. */
    .champ-ajout {
      flex: 1; min-width: 0; min-height: var(--hs-touch); box-sizing: border-box;
      padding: 0 var(--hs-space-4);
      border: 1px solid var(--hs-divider); border-radius: var(--hs-radius-l);
      background: var(--hs-surface); color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem;
    }
    .champ-ajout::placeholder { color: var(--hs-text-2); opacity: 1; }
    .ajouter {
      min-height: var(--hs-touch); min-width: var(--hs-touch); padding: 0 var(--hs-space-4);
      border-radius: var(--hs-radius-l); border: none;
      background: var(--hs-accent); color: var(--hs-on-accent);
      font-family: var(--hs-font); font-size: 1rem; font-weight: 500; cursor: pointer;
    }
    .ajout { margin-bottom: var(--hs-space-3); }
    .vide { color: var(--hs-text-2); text-align: center; }
    .rayon { display: block; margin-bottom: var(--hs-space-3); }
    .rayon-nom {
      margin: 0; padding: var(--hs-space-3) var(--hs-space-4) var(--hs-space-1);
      font-size: 0.875rem; font-weight: 500; color: var(--hs-text-2);
    }

    /* --- la vue dense (lot 6) ---------------------------------------------
       Des colonnes d'au moins 320 px : en dessous, le nom, la quantité et
       l'origine d'une ligne se cassent en trois et on perd tout le gain.
       Le remplissage automatique laisse le nombre de colonnes suivre la largeur
       réelle, plutôt que de le figer à trois. */
    .ligne {
      display: flex; align-items: center; gap: 8px;
      padding: var(--hs-space-1) var(--hs-space-2) var(--hs-space-1) var(--hs-space-3);
      border-top: 1px solid var(--hs-divider);
    }
    .rayon-nom + .ligne { border-top: none; }
    .ligne-cochee .nom { text-decoration: line-through; color: var(--hs-text-2); }
    .cocher, .decocher {
      min-width: var(--hs-touch); min-height: var(--hs-touch); border-radius: 8px; border: none; font-size: 1.3rem;
      background: var(--hs-surface-2); color: var(--hs-text); flex-shrink: 0;
    }
    .infos { flex: 1; min-width: 0; }
    .nom { margin: 0; }
    .quantite { margin: 2px 0 0; font-size: 0.9rem; color: var(--hs-text-2); }
    .fraction-complete { color: var(--success-color, #43a047); font-weight: 600; }
    .origines { margin: 2px 0 0; font-size: 0.8rem; color: var(--hs-text-2); }
    .retirer {
      min-width: var(--hs-touch); min-height: var(--hs-touch); border-radius: 8px; border: none; font-size: 1.2rem;
      background: var(--hs-surface-2); color: var(--hs-text); flex-shrink: 0;
    }
  `];
}
