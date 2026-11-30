/** L'écran « Courses » : ouvrir une session, et la clore.
 *
 *  Sans lui, tout le mode magasin était injoignable : `home_stock/session/
 *  start` n'était appelé par rien, un scan en rayon ne proposait que
 *  « Ranger », et le panier répondait « Aucune session de courses ouverte. »
 *  sans le moindre moyen d'en ouvrir une. Les deux capteurs de panier, le
 *  parcours trié par rayon et tout le rangement de session étaient morts.
 *
 *  Le magasin se choisit parmi ceux déjà utilisés — présentés en pastilles,
 *  spec §11 — ou se saisit. La liste vient de `home_stock/stores/list` :
 *  `session/current` porte la même, mais répond `null` quand aucune session
 *  n'existe, c'est-à-dire précisément au moment où il faut en choisir un.
 *
 *  Clore est destructif (les lignes jamais rangées ne le seront plus) : deux
 *  appuis, armement puis confirmation, comme partout ailleurs dans ce
 *  panneau. Sans cette sortie, une session abandonnée bloque le voyage
 *  suivant — l'index partiel de la base refuse une seconde session ouverte.
 */
import { LitElement, html, css, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import type { DonneesSession, Magasin } from './panier';
import { tokens } from '../shell/ui/tokens';
import { formatMoney, type MoneyFormat } from '../money';


@customElement('home-stock-session')
export class EcranSession extends LitElement {
  /** L'enveloppe de `session/current`, ou `null` quand aucune session
   *  n'existe — c'est ce qui décide de l'écran montré : ouvrir, ou clore. */
  @property({ attribute: false }) donnees: DonneesSession | null = null;
  @property({ attribute: false }) connexion?: Connexion;
  /** How amounts are written (locale and currency, from Home Assistant). Set
   *  by the panel from `Connexion.money()`. */
  @property({ attribute: false }) money?: MoneyFormat;
  /** La file hors-ligne : ouvrir une session est une écriture comme les
   *  autres, et le parking d'un magasin n'a pas plus de réseau que son
   *  rayon. */
  @property({ attribute: false }) file?: FileAttente;
  @property({ attribute: false }) enAttente = 0;

  /** Depuis le lot 4, un magasin est une LIGNE : le panneau envoie un
   *  identifiant, pas une chaîne. La saisie libre reste ouverte — elle crée
   *  le magasin s'il n'existe pas, par égalité exacte — parce que c'est le
   *  seul chemin quand on entre dans une enseigne pour la première fois. */
  @state() private magasins: Magasin[] = [];
  @state() private magasinChoisi: Magasin | null = null;
  @state() private magasinSaisi = '';
  @state() private erreurMagasins: string | null = null;
  /** Vrai après le premier appui sur « Clore la session » : le second, sur
   *  le bouton de confirmation, exécute. Aucun appui long, aucune popup
   *  système — la même règle que la suppression d'une ligne de panier. */
  @state() private clotureArmee = false;
  @state() private enCours = false;
  @state() private message: string | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    void this.chargerMagasins();
  }

  /** Un rafraîchissement de données désarme la clôture. Même règle — et
   *  même raison — que la suppression d'une ligne dans `<home-stock-panier>`
   *  (voir son `willUpdate`) : une gâchette armée ne doit jamais survivre à
   *  un écran qui vient de changer sous les doigts. Ici le coût est plus
   *  lourd qu'un panier vidé : quelqu'un arme la clôture, une poussée du
   *  coordinateur arrive (l'autre tablette, son propre rangement), il pose
   *  l'appareil, et le suivant appuie sur ce qui a l'air d'un bouton rouge
   *  ordinaire — les lignes non rangées du voyage sont abandonnées en un
   *  seul appui. Ré-armer coûte un appui ; ne pas désarmer coûte un
   *  voyage. */
  protected willUpdate(changed: PropertyValues): void {
    if (changed.has('donnees')) this.clotureArmee = false;
  }

  private async chargerMagasins(): Promise<void> {
    this.erreurMagasins = null;
    // Ce que `session/current` a déjà rapporté, s'il y avait une session :
    // évite un écran vide le temps de la réponse.
    if (this.donnees?.stores?.length) this.magasins = this.donnees.stores;
    if (!this.connexion) return;
    try {
      const reponse = await this.connexion.appeler<{ stores: Magasin[] }>('home_stock/stores/list');
      this.magasins = reponse.stores;
    } catch {
      // Hors ligne : on garde les pastilles déjà connues (souvent aucune) et
      // la saisie libre reste ouverte — jamais un écran qui ne permet plus
      // rien parce qu'une lecture accessoire a échoué.
      this.erreurMagasins = 'Impossible de récupérer les magasins connus. Saisissez-en un.';
    }
  }

  /** Empile puis rejoue tout de suite, comme le panier et le rangement.
   *  Rend `true` seulement si CETTE action est bien partie. */
  private ecrire(type: string, charge: Record<string, unknown>): Promise<boolean> {
    if (!this.file) return Promise.resolve(false);
    const suivi = this.file.ajouter(type, charge);
    this.avertirFile();
    void this.file.rejouer().then(() => this.avertirFile());
    return suivi.sort.then((sort) => sort === 'envoyee');
  }

  private avertirFile(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  /** Ce qui sera envoyé : un identifiant de pastille, ou un nom saisi. Le
   *  nom saisi gagne, parce qu'on vient de le taper. */
  private get chargeMagasin(): Record<string, unknown> {
    const saisi = this.magasinSaisi.trim();
    if (saisi) return { store: saisi };
    if (this.magasinChoisi) return { store_id: this.magasinChoisi.id };
    return {};
  }

  private get magasinRetenu(): string | null {
    const saisi = this.magasinSaisi.trim();
    if (saisi) return saisi;
    return this.magasinChoisi?.name ?? null;
  }

  private async ouvrir(): Promise<void> {
    if (this.enCours) return;
    this.enCours = true;
    this.message = null;
    const partie = await this.ecrire('home_stock/session/start', this.chargeMagasin);
    this.enCours = false;
    if (partie) {
      this.dispatchEvent(new CustomEvent('session-changee', {
        detail: { action: 'ouverte' }, bubbles: true, composed: true,
      }));
      return;
    }
    // Ni envoyée ni refusée : elle attend le réseau. Le refus, lui, est
    // déjà annoncé en français par la bannière du panneau (`surRefus`).
    this.message = 'Envoi en attente de réseau : la session s’ouvrira à la reconnexion.';
  }

  private async clore(): Promise<void> {
    // La garde ne dépend pas de la présence du bouton à l'écran : un
    // désarmement (voir `willUpdate`) retire le bouton de confirmation du
    // DOM, mais une référence gardée dessus porte toujours son écouteur.
    // C'est la donnée qui autorise la clôture, pas le rendu.
    if (!this.clotureArmee || this.enCours) return;
    this.enCours = true;
    this.message = null;
    const partie = await this.ecrire('home_stock/session/close', {});
    this.enCours = false;
    this.clotureArmee = false;
    if (partie) {
      this.dispatchEvent(new CustomEvent('session-changee', {
        detail: { action: 'fermee' }, bubbles: true, composed: true,
      }));
      return;
    }
    this.message = 'Envoi en attente de réseau : la session se clora à la reconnexion.';
  }

  private rendreOuverture() {
    return html`
      <h2 class="titre">Nouvelle session de courses</h2>
      <p class="explication">
        Choisissez le magasin : les scans partiront au panier au lieu d’aller directement au rangement.
      </p>

      ${this.magasins.length ? html`
        <div class="pastilles">
          ${this.magasins.map((magasin) => html`
            <button class="pastille ${this.magasinChoisi?.id === magasin.id ? 'choisie' : ''}"
              aria-pressed=${this.magasinChoisi?.id === magasin.id ? 'true' : 'false'}
              @click=${() => { this.magasinChoisi = magasin; this.magasinSaisi = ''; }}>
              ${magasin.name}
            </button>
          `)}
        </div>` : nothing}

      ${this.erreurMagasins ? html`<p class="erreur">${this.erreurMagasins}</p>` : nothing}

      <label class="magasin-label">
        Autre magasin
        <input class="champ-magasin" placeholder="ex. Leclerc" .value=${this.magasinSaisi}
          @input=${(e: InputEvent) => {
            this.magasinSaisi = (e.target as HTMLInputElement).value;
            this.magasinChoisi = null;
          }} />
      </label>

      <p class="magasin-retenu">
        ${this.magasinRetenu ? `Magasin : ${this.magasinRetenu}` : 'Aucun magasin choisi — la session sera sans enseigne.'}
      </p>

      <button class="ouvrir-session" ?disabled=${this.enCours} @click=${this.ouvrir}>
        ${this.enCours ? 'Ouverture…' : 'Ouvrir la session'}
      </button>
    `;
  }

  private rendreCloture(donnees: DonneesSession) {
    const enCourses = donnees.session.state === 'shopping';
    const restantes = donnees.totals.pending;
    const total = formatMoney(donnees.totals.total, this.money!); // policy: allow-fr (existing parameter)
    return html`
      <h2 class="titre">${enCourses ? 'Session en cours' : 'Courses à ranger'}</h2>
      <p class="magasin-retenu">${donnees.session.store ?? 'Sans enseigne'}</p>
      <p class="resume">
        ${donnees.totals.lines} ligne${donnees.totals.lines > 1 ? 's' : ''} —
        ${total}
      </p>
      ${enCourses && (donnees.totals.list_items ?? 0) > 0 ? html`
        <button class="emporter-liste" @click=${() => this.dispatchEvent(
          new CustomEvent('aller-liste', { bubbles: true, composed: true }))}>
          ${`Emporter la liste (${donnees.totals.list_items})`}
        </button>
      ` : nothing}

      ${!enCourses ? html`
        <button class="photographier" @click=${() => this.dispatchEvent(
          new CustomEvent('ticket-ouvert', {
            detail: { ticket: null, agent_configure: true },
            bubbles: true, composed: true,
          }))}>
          Photographier le ticket
        </button>
      ` : nothing}

      ${restantes > 0 ? html`
        <p class="restantes">
          ${restantes} ligne${restantes > 1 ? 's' : ''} pas encore rangée${restantes > 1 ? 's' : ''}.
          Clore la session les abandonne : rien n’entrera en stock pour elles.
        </p>` : nothing}

      ${this.clotureArmee ? html`
        <div class="confirmation-cloture">
          <button class="confirmer-cloture" ?disabled=${this.enCours} @click=${this.clore}>
            Confirmer la clôture
          </button>
          <button class="annuler-cloture" @click=${() => { this.clotureArmee = false; }}>
            Annuler
          </button>
        </div>
      ` : html`
        <button class="clore-session" @click=${() => { this.clotureArmee = true; }}>
          Clore la session
        </button>
      `}
    `;
  }

  render() {
    return html`
      ${this.enAttente > 0 ? html`
        <p class="en-attente">${this.enAttente} envoi${this.enAttente > 1 ? 's' : ''} en attente de réseau</p>
      ` : nothing}
      ${this.donnees ? this.rendreCloture(this.donnees) : this.rendreOuverture()}
      ${this.message ? html`<p class="message">${this.message}</p>` : nothing}
    `;
  }

  static styles = [tokens, css`
    :host { display: block; padding: 12px; box-sizing: border-box; color: var(--hs-text); }
    .titre { margin: 0 0 8px; font-size: 1.2rem; }
    .explication, .resume, .magasin-retenu { margin: 4px 0; color: var(--hs-text-2); }
    .en-attente { text-align: center; color: var(--hs-text-2); font-size: 0.85rem; margin: 0 0 8px; }
    .pastilles { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
    .pastille {
      min-height: var(--hs-touch); min-width: var(--hs-touch); padding: 0 16px; border-radius: 24px; border: none;
      font-size: 1rem; background: var(--hs-surface-2); color: var(--hs-text);
    }
    .pastille.choisie { background: var(--hs-accent); color: var(--hs-on-accent); }
    .emporter-liste, .photographier {
      display: block; width: 100%; min-height: var(--hs-touch); font-size: 1.05rem; border-radius: 12px;
      border: none; margin: 8px 0; background: var(--hs-surface-2);
      color: var(--hs-text);
    }
    .magasin-label { display: block; margin: 8px 0; }
    .champ-magasin {
      min-height: var(--hs-touch); width: 100%; box-sizing: border-box; font-size: 1rem; padding: 4px 8px;
    }
    /* Pas d'aplat sous du texte (§ 6.1 ter) : le texte reste --hs-text, la
       bordure porte --hs-danger. */
    .erreur { color: var(--hs-text); border-left: 3px solid var(--hs-danger); padding-left: 8px; font-size: 0.9rem; }
    .restantes { color: var(--hs-text); border-left: 3px solid var(--hs-danger); padding-left: 8px; font-size: 0.9rem; }
    .message { color: var(--hs-text-2); font-size: 0.9rem; }
    .ouvrir-session {
      display: block; width: 100%; min-height: var(--hs-touch); font-size: 1.2rem; border-radius: 12px;
      border: none; background: var(--hs-accent); color: var(--hs-on-accent);
      margin-top: 16px;
    }
    .ouvrir-session:disabled { opacity: 0.5; }
    .clore-session, .confirmer-cloture, .annuler-cloture {
      display: block; width: 100%; min-height: var(--hs-touch); font-size: 1.1rem; border-radius: 12px;
      border: none; margin-top: 12px;
    }
    .clore-session, .confirmer-cloture {
      background: var(--hs-surface); color: var(--hs-text); border: 2px solid var(--hs-danger);
    }
    .annuler-cloture {
      background: var(--hs-surface-2); color: var(--hs-text);
    }
    .confirmation-cloture { display: block; }
  `];
}
