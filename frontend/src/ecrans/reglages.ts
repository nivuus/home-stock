/** L'écran Réglages : l'ordre des rayons, la liste des emplacements, et la
 *  resynchronisation Open Food Facts — un écran de bureau, comme le
 *  Catalogue, jamais consulté au milieu d'un rayon de magasin.
 *
 *  Le réordonnancement des rayons se fait par boutons « monter » / « descendre »,
 *  jamais par glisser-déposer : la contrainte « aucun geste » du panneau vaut
 *  ici comme partout ailleurs. Chaque appui envoie la liste ordonnée complète
 *  à `home_stock/aisles/reorder`, qui refuse tout identifiant de rayon
 *  inconnu — donc toujours la liste actuelle, jamais une liste reconstruite
 *  à la main. L'ordre affiché bouge tout de suite (optimiste), mais si le
 *  serveur refuse, l'écran recharge la vraie liste au lieu de continuer à
 *  montrer — et à renvoyer au prochain appui — un ordre que le serveur n'a
 *  jamais accepté.
 *
 *  Le réordonnancement passe par la file hors-ligne comme le Catalogue (une
 *  écriture est une écriture). La resynchronisation, elle, n'y passe pas :
 *  `home_stock.resync_off` est un SERVICE Home Assistant, pas une commande
 *  websocket du domaine — `FileAttente` ne sait rejouer que des commandes
 *  `home_stock/*`, et une resynchronisation qu'on ne voulait plus (retardée
 *  hors ligne, puis rejouée sans qu'on s'y attende des heures plus tard)
 *  serait pire qu'un simple échec immédiat à retenter à la main.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import type { Emplacement } from '../stock-groupes';
import type { Store as Magasin } from '../courses-etat';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import type { Rayon } from './catalogue-model';
import { moveItem, type Recurrente } from './reglages-model';
import { StoresSection, storesStyles } from './reglages-magasins';
import { MaintenanceSections, maintenanceStyles } from './reglages-maintenance';
import '../shell/ui/hs-card';
import '../shell/ui/hs-icon-button';
import { pendingSendsText } from '../pending-sends';

/** Each section's French explanation, one single-line string each. */
const HELP = {
  aisles: "L'ordre du parcours en magasin — utilisé pour trier le panier. Pas de glisser-déposer : « monter » et « descendre » déplacent un rayon d'un cran.",
  stores: "L'ordre appris de chaque magasin. Déplacer un rayon l'épingle : l'apprentissage ne le déplacera plus. Fusionner deux enseignes réunit leurs sessions, leurs prix et leurs parcours — et ne réécrit jamais ce qui a été observé.",
  recurring: "Ce qu'on rachète sans que rien ne le réclame : le café, les sacs poubelle.",
  openFoodFacts: "Relit tout le catalogue depuis Open Food Facts — environ 40 minutes au rythme qu'OFF tolère. Les champs corrigés à la main ne sont jamais écrasés.",
  switchover: "Où en est la reprise de Grocy. Ce bloc MONTRE l'état de la bascule ; il ne la conduit pas : les imports se lancent une fois depuis Outils de développement, et les acquittements se font nommément par le service.",
};

const RETRY_LABEL = 'Réessayer';

export { moveItem, type ParcoursMagasin, type RayonMagasin, type Recurrente } from './reglages-model';
export type { ControleBascule, RapportBascule } from './reglages-maintenance';

@customElement('home-stock-reglages')
export class EcranReglages extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  /** Au-delà de 1000 px, la place existe pour une mise en page dense. Posé par
   *  le panneau, qui la MESURE (`window.innerWidth`) et laisse un hôte étroit
   *  la refuser. Faux par défaut : l'écran étroit reste la mise en page de
   *  référence, et c'est la large qui doit se justifier. */
  @property({ type: Boolean }) large = false;
  /** La file hors-ligne : le réordonnancement des rayons est une écriture
   *  comme une autre (spec §14). */
  @property({ attribute: false }) file?: FileAttente;
  @property({ attribute: false }) enAttente = 0;

  @state() private rayons: Rayon[] = [];
  @state() private emplacements: Emplacement[] = [];
  @state() private loadError: string | null = null;

  private readonly stores = new StoresSection(this);
  private readonly maintenance = new MaintenanceSections(this);
  @state() private recurrentes: Recurrente[] = [];
  @state() private saisieRecurrente = '';
  @state() private saisieJours = '';
  /** Renseignés par le panneau quand il les connaît : l'entité de lecture
   *  des tickets, et le poids du dossier des photos. La photo n'est jamais
   *  supprimée toute seule — elle justifie ce que le modèle en a tiré — donc
   *  les réglages disent au moins ce qu'elle pèse. */
  @property({ attribute: false }) agentTicket: string | null = null;
  @property({ attribute: false }) tailleTickets: string | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    void this.charger();
  }

  private async charger(): Promise<void> {
    if (!this.connexion) return;
    this.loadError = null;
    try {
      const [rayons, emplacements, magasins, recurrentes] = await Promise.all([
        this.connexion.appeler<{ aisles: Rayon[] }>('home_stock/aisles/list'),
        this.connexion.appeler<{ locations: Emplacement[] }>('home_stock/locations/list'),
        this.connexion.appeler<{ stores: Magasin[] }>('home_stock/stores/list'),
        this.connexion.appeler<{ recurring: Recurrente[] }>('home_stock/recurring/list'),
      ]);
      // `?? []` sur chacune : une réponse qui n'a pas la clé attendue ne
      // doit pas vider un écran entier de réglages. C'est une lecture
      // accessoire, pas une condition d'affichage.
      this.rayons = rayons?.aisles ?? [];
      this.emplacements = emplacements?.locations ?? [];
      this.stores.magasins = magasins?.stores ?? [];
      this.recurrentes = recurrentes?.recurring ?? [];
    } catch {
      this.loadError = 'Impossible de récupérer les rayons et les emplacements. Vérifiez la connexion.';
    }
  }

  private avertirFile(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  /** Empile, rejoue tout de suite, et — c'est ce qui distingue ce geste du
   *  même motif dans le Catalogue — recharge la vraie liste depuis le
   *  serveur si CE réordonnancement précis a été refusé (un rayon disparu
   *  entre-temps, par exemple). Sans ça, l'écran continuerait d'afficher un
   *  ordre optimiste que le serveur n'a jamais accepté, et le renverrait
   *  identique au prochain appui. Une panne de transport (toujours en
   *  file, hors ligne) laisse l'ordre optimiste en place — la file le
   *  retentera d'elle-même. */
  private async moveAisle(index: number, sens: -1 | 1): Promise<void> {
    const nouvelOrdre = moveItem(this.rayons, index, sens);
    if (nouvelOrdre === null) return;
    this.rayons = nouvelOrdre;
    if (!this.file) return;
    const suivi = this.file.add('home_stock/aisles/reorder', { aisle_ids: nouvelOrdre.map((r) => r.id) });
    this.avertirFile();
    await this.file.rejouer();
    this.avertirFile();
    if (await suivi.sort === 'refusee') {
      // Déjà signalé en français dans la bannière globale du panneau : rien
      // à ajouter ici, seulement corriger l'affichage.
      await this.charger();
    }
  }

  private renderAisles() {
    if (this.rayons.length === 0) return html`<p class="vide">Aucun rayon.</p>`;
    return html`
      <ul class="aisle-list">
        ${this.rayons.map((rayon, index) => html`
          <li class="rayon">
            <span class="rayon-nom">${rayon.name}</span>
            <span class="rayon-boutons">
              <hs-icon-button class="monter" icon="up" label="Monter ${rayon.name}" ?disabled=${index === 0}
                @click=${() => { void this.moveAisle(index, -1); }}></hs-icon-button>
              <hs-icon-button class="descendre" icon="down" label="Descendre ${rayon.name}"
                ?disabled=${index === this.rayons.length - 1}
                @click=${() => { void this.moveAisle(index, 1); }}></hs-icon-button>
            </span>
          </li>
        `)}
      </ul>
    `;
  }

  private async enregistrerRecurrente(): Promise<void> {
    const texte = this.saisieRecurrente.trim();
    const jours = Number.parseInt(this.saisieJours, 10);
    if (!texte || !Number.isFinite(jours) || !this.connexion) return;
    const rendu = await this.connexion.appeler<{ recurring: Recurrente[] }>(
      'home_stock/recurring/save', { free_text: texte, every_days: jours });
    this.recurrentes = rendu.recurring;
    this.saisieRecurrente = '';
    this.saisieJours = '';
  }

  private async deleteRecurring(id: number): Promise<void> {
    if (!this.connexion) return;
    const rendu = await this.connexion.appeler<{ recurring: Recurrente[] }>(
      'home_stock/recurring/delete', { recurring_id: id });
    this.recurrentes = rendu.recurring;
  }

  private rendreRecurrentes() {
    return html`
      <ul class="recurring-list">
        ${this.recurrentes.map((ligne) => html`
          <li class="recurrente">
            <span class="recurrente-nom">${ligne.product_name ?? ligne.free_text}</span>
            <span class="recurrente-jours">${`tous les ${ligne.every_days} j`}</span>
            <hs-icon-button class="supprimer-recurrente" icon="close"
              label=${`Supprimer ${ligne.product_name ?? ligne.free_text}`}
              @click=${() => { void this.deleteRecurring(ligne.id); }}></hs-icon-button>
          </li>
        `)}
      </ul>
      <div class="ajout-recurrente">
        <input class="champ-recurrente" placeholder="Ce qu’on rachète" .value=${this.saisieRecurrente}
          aria-label="Libellé de la ligne récurrente"
          @input=${(e: InputEvent) => { this.saisieRecurrente = (e.target as HTMLInputElement).value; }} />
        <input class="champ-jours" inputmode="numeric" placeholder="jours" .value=${this.saisieJours}
          aria-label="Tous les combien de jours"
          @input=${(e: InputEvent) => { this.saisieJours = (e.target as HTMLInputElement).value; }} />
        <button class="add-recurring hs-primary"
          @click=${() => { void this.enregistrerRecurrente(); }}>Ajouter</button>
      </div>
    `;
  }

  private rendreEmplacements() {
    if (this.emplacements.length === 0) return html`<p class="vide">Aucun emplacement.</p>`;
    return html`
      <ul class="location-list">
        ${this.emplacements.map((emp) => html`
          <li class="emplacement">
            <span class="emplacement-nom">${emp.name}</span>
            <span class="emplacement-type hs-secondary">${emp.kind}</span>
          </li>
        `)}
      </ul>
    `;
  }

  /** One settings section, as HA's settings pages draw them: a title, then
   *  a card holding the explanation and the controls. */
  private section(title: string, body: unknown, explanation?: unknown) {
    return html`
      <section class="section">
        <h3 class="titre hs-section-title">${title}</h3>
        <hs-card><div class="hs-card-content">
          ${explanation ? html`<p class="explication">${explanation}</p>` : nothing}
          ${body}
        </div></hs-card>
      </section>`;
  }

  render() {
    // Above 1000 px, seven short sections stop being stacked two screens
    // high. They are ARRANGED, not changed: each list keeps its own buttons
    // and its own index, which is what keeps three reorderable lists side by
    // side from mixing; a move is computed in the list's array, never from
    // the position in the document.
    const sections = html`
      ${this.section('Ordre des rayons', this.renderAisles(), HELP.aisles)}
      ${this.section('Magasins et parcours', this.stores.render(), HELP.stores)}
      ${this.section('Achats récurrents', this.rendreRecurrentes(), HELP.recurring)}
      ${this.section('Tickets de caisse', html`
        <p class="agent-ticket">${
          this.agentTicket
            ? `Lus par ${this.agentTicket}.`
            : 'Aucune entité de lecture configurée : choisissez-en une dans les options '
              + 'de l’intégration pour photographier vos tickets.'
        }</p>
        <p class="receipts-size">${
          this.tailleTickets
            ? `Le dossier des photos pèse ${this.tailleTickets}. Les photos ne sont jamais `
              + 'supprimées automatiquement : elles justifient ce qui en a été tiré.'
            : 'Les photos ne sont jamais supprimées automatiquement : elles justifient ce '
              + 'qui en a été tiré.'
        }</p>`)}
      ${this.section('Emplacements', this.rendreEmplacements())}
      ${this.section('Open Food Facts', this.maintenance.renderResync(), HELP.openFoodFacts)}
      ${this.section('Bascule', this.maintenance.renderCheck(), HELP.switchover)}
    `;

    return html`
      ${this.enAttente > 0 ? html`
        <p class="en-attente hs-secondary">${pendingSendsText(this.enAttente)}</p>
      ` : nothing}

      ${this.loadError ? html`
        <p class="error hs-error">${this.loadError}</p>
        <button class="reessayer hs-primary hs-full" @click=${() => { void this.charger(); }}>${RETRY_LABEL}</button>
      ` : nothing}

      ${this.large ? html`<div class="trois-colonnes">${sections}</div>` : sections}
    `;
  }

  static styles = [tokens, controlStyles, storesStyles, maintenanceStyles, css`
    :host {
      display: block; max-width: 1400px; margin: 0 auto;
      padding: var(--hs-space-3); box-sizing: border-box; color: var(--hs-text);
    }
    /* --- the dense view, above 1000 px -------------------------------------
       Columns of at least 320 px: below that, each section's explanation
       breaks into lines of three words. auto-fill lets the column count
       follow the real width, three on a 1280 and more on a 1920, never
       stretching one section over the whole page. */
    .trois-colonnes {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
      gap: 0 var(--hs-space-5); align-items: start;
    }
    .section { margin: 0 0 var(--hs-space-4); }
    .titre { margin-block-start: var(--hs-space-2); }
    .explication { margin: 0 0 var(--hs-space-3); color: var(--hs-text-2); font-size: 0.875rem; }
    .vide { color: var(--hs-text-2); margin: 0; }
    .en-attente { text-align: center; margin: 0 0 var(--hs-space-2); }
    .error { font-size: 0.9rem; }
    .reessayer { min-height: var(--hs-touch); }
    .aisle-list, .location-list, .recurring-list { list-style: none; margin: 0; padding: 0; }
    .rayon, .emplacement, .recurrente {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: var(--hs-space-2); padding-block: var(--hs-space-1);
      border-block-end: 1px solid var(--hs-divider);
    }
    .emplacement { min-height: 48px; }
    .rayon:last-child, .emplacement:last-child, .recurrente:last-child { border-block-end: none; }
    .rayon-nom, .emplacement-nom, .recurrente-nom { flex: 1; min-width: 0; }
    .recurrente-jours { color: var(--hs-text-2); font-size: 0.875rem; }
    .rayon-boutons { display: flex; gap: var(--hs-space-1); flex-shrink: 0; }
    .ajout-recurrente { display: flex; flex-wrap: wrap; gap: var(--hs-space-2); margin-block-start: var(--hs-space-2); }
    .champ-recurrente { flex: 1 1 140px; min-height: var(--hs-touch); }
    .champ-jours { flex: 0 0 88px; min-height: var(--hs-touch); }
    .add-recurring { min-height: var(--hs-touch); min-width: var(--hs-touch); }
    .agent-ticket, .receipts-size { margin: var(--hs-space-1) 0; color: var(--hs-text-2); font-size: 0.9rem; }
  `];
}
