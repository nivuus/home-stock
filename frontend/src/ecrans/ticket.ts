/** L'écran « Ticket » : de la photo aux prix appliqués.
 *
 *  Deux fils PARALLÈLES partent de la caisse : ranger les sacs, et lire le
 *  ticket. Aucun des deux n'attend l'autre — on vide les sacs pendant que le
 *  modèle lit, et on lit le lendemain matin si le réseau du parking était
 *  mauvais. Cet écran ne bloque donc jamais rien.
 *
 *  Opened from Courses to photograph a new receipt (no id yet), or from
 *  Plus → Tickets to read an existing one (`/more/receipt/<id>`). A new
 *  photo is tied to the trip just finished (`sessionId`, passed explicitly):
 *  with no trip named, no photo is offered, never a session-less one.
 *
 *  Appliquer demande DEUX appuis, parce que ça peut écrire des
 *  contrepassations dans un journal en ajout seul ; rapprocher une ligne
 *  n'en demande qu'un, parce que ça se refait.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import '../shell/ui/hs-card';
import { formatMoney, type MoneyFormat } from '../money';

export type CandidatLigne = { line_id: number; label: string; score: number };

export type LigneTicket = {
  id: number;
  receipt_id: number;
  position: number;
  label: string;
  quantity: number | null;
  unit_price: number | null;
  total_price: number | null;
  line_id: number | null;
  article_id: number | null;
  match_state: 'unmatched' | 'auto' | 'confirmed' | 'ignored';
  applied_at: string | null;
  candidates: CandidatLigne[];
};

export type LigneChariot = {
  id: number;
  article_label: string | null;
  product_name: string;
  quantity: number;
  unit_price: number | null;
  base_unit: string;
  brand: string | null;
  stored_at?: string | null;
  /** Combien de mouvements ce lot porte déjà : ce que l'application devra
   *  contrepasser. Rendu par le serveur, jamais deviné ici. */
  movements?: number;
};

export type ReceiptData = {
  id: number;
  session_id: number | null;
  media_content_id: string;
  captured_at: string;
  state: 'pending' | 'read' | 'failed' | 'applied' | 'discarded';
  store_id: number | null;
  purchased_on: string | null;
  total: number | null;
  agent_entity_id: string | null;
  read_at: string | null;
  attempts: number;
  error: string | null;
  raw: string | null;
  lines: LigneTicket[];
  cart_lines: LigneChariot[];
  lines_total: number;
  total_gap: number | null;
};

export const RECEIPT_STATE_LABELS: Record<ReceiptData['state'], string> = {
  pending: 'Lecture en cours…',
  read: 'Ticket lu',
  failed: 'Lecture impossible',
  applied: 'Prix appliqués',
  discarded: 'Ticket abandonné',
};


/** Traduit un refus du téléversement de Home Assistant. Les deux cas qui
 *  arrivent réellement : le compte n'est pas administrateur (403), et le
 *  fichier dépasse ce que la vue accepte (413). Un rond qui tourne sans rien
 *  dire est pire que les deux. */
export function messageTeleversement(erreur: unknown): string {
  const texte = String((erreur as Error)?.message ?? erreur);
  // 401 is an expired or revoked session, not a missing right: telling the
  // person to log in with the account they already use would be wrong.
  if (texte.includes('401')) {
    return 'Votre session a expiré : rechargez la page, puis reprenez la photo.';
  }
  if (texte.includes('403')) {
    return 'Le téléversement demande un compte administrateur : '
      + 'connectez-vous avec celui du foyer.';
  }
  if (texte.includes('413')) {
    return 'Photo refusée : elle dépasse 20 Mo. Reprenez-la en moins grand.';
  }
  if (texte.includes('415') || texte.toLowerCase().includes('image')) {
    return 'Photo refusée : seules les images sont acceptées.';
  }
  return `Le téléversement a échoué (${texte}).`;
}

/** Jamais sous `www/` : tout ce qui y vit est servi sur `/local/` SANS
 *  authentification, et un ticket porte un magasin, une heure et des
 *  habitudes. */
/** A bare `/more/receipt`: no trip named, so nothing to photograph for. */
const NO_TRIP = 'Aucun ticket ouvert. On photographie un ticket depuis Courses, une fois les courses terminées.';

const RETRY_READING = 'Réessayer la lecture';

export const DOSSIER_TICKETS = 'media-source://media_source/local/home_stock/receipts';

@customElement('home-stock-ticket')
export class EcranTicket extends LitElement {
  @property({ attribute: false }) ticket: ReceiptData | null = null;
  @property({ attribute: false }) connexion?: Connexion;
  /** How amounts are written (locale and currency, from Home Assistant). Set
   *  by the panel from `Connexion.money()`. */
  @property({ attribute: false }) money?: MoneyFormat;
  /** Au-delà de 1000 px, la place existe pour une mise en page dense. Posé par
   *  le panneau, qui la MESURE (`window.innerWidth`) et laisse un hôte étroit
   *  la refuser. Faux par défaut : l'écran étroit reste la mise en page de
   *  référence, et c'est la large qui doit se justifier. */
  @property({ type: Boolean }) large = false;
  @property({ attribute: false }) file?: FileAttente;
  @property({ attribute: false }) enAttente = 0;
  /** Faux quand aucune entité `ai_task` n'est réglée : on n'affiche alors
   *  pas de bouton mort, on dit pourquoi. Un réglage, pas une panne. */
  @property({ attribute: false }) agentConfigure = true;
  /** The finished trip a new photo belongs to; `null` offers no photo. */
  @property({ attribute: false }) sessionId: number | null = null;
  /** Le téléversement, injecté : la vue de Home Assistant est du HTTP, pas
   *  du websocket, et un test n'a aucune raison d'ouvrir une socket. */
  @property({ attribute: false }) televerser?: (fichier: File) => Promise<string>;

  @state() private error: string | null = null;
  @state() private applicationArmee = false;

  private ecrire(type: string, charge: Record<string, unknown>): void {
    if (!this.file) return;
    this.file.add(type, charge);
    this.avertirFile();
    void this.file.rejouer().then(() => this.avertirFile());
  }

  private avertirFile(): void {
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
  }

  private async surPhoto(evenement: Event): Promise<void> {
    const champ = evenement.target as HTMLInputElement;
    const fichier = champ.files?.[0];
    const envoyer = this.televerser
      ?? ((f: File) => this.connexion!.televerserMedia(f, DOSSIER_TICKETS));
    if (!fichier || this.sessionId === null || (!this.televerser && !this.connexion)) return; // policy: allow-fr
    this.error = null;
    let identifiant: string;
    try {
      identifiant = await envoyer(fichier);
    } catch (err) {
      // La photo n'est PAS perdue : elle est encore sur le téléphone, et le
      // message dit quoi faire. Une file d'attente ne sert à rien ici — c'est
      // le téléversement lui-même qui a été refusé, pas le réseau.
      this.error = messageTeleversement(err);
      return;
    }
    this.ecrire('home_stock/receipt/submit', { // policy: allow-fr (existing method)
      media_content_id: identifiant, session_id: this.sessionId }); // policy: allow-fr
  }

  private rapprocher(ligne: LigneTicket, lineId: number): void {
    this.ecrire('home_stock/receipt/line/match',
      { line_id: ligne.id, shopping_line_id: lineId, state: 'confirmed' });
  }

  private ignorer(ligne: LigneTicket): void {
    this.ecrire('home_stock/receipt/line/match',
      { line_id: ligne.id, shopping_line_id: null, state: 'ignored' });
  }

  private reessayer(): void {
    if (!this.ticket) return;
    this.ecrire('home_stock/receipt/retry', { receipt_id: this.ticket.id });
  }

  private appliquer(): void {
    if (!this.ticket) return;
    this.ecrire('home_stock/receipt/apply', { receipt_id: this.ticket.id });
    this.applicationArmee = false;
  }

  /** Combien de mouvements déjà écrits l'application corrigera. Compté sur
   *  les lignes de panier RANGÉES que le ticket vise — le seul cas où
   *  appliquer touche au journal. */
  private mouvementsACorriger(): number {
    const ticket = this.ticket;
    if (!ticket) return 0;
    const visees = new Set(ticket.lines
      .filter((l) => l.line_id !== null && l.match_state !== 'ignored')
      .map((l) => l.line_id));
    return ticket.cart_lines
      .filter((l) => visees.has(l.id))
      .reduce((total, l) => total + (l.movements ?? 0), 0);
  }

  private chariotPour(ligne: LigneTicket): LigneChariot | null {
    if (ligne.line_id === null) return null;
    return this.ticket?.cart_lines.find((l) => l.id === ligne.line_id) ?? null;
  }

  private rendreLigne(ligne: LigneTicket) {
    const chariot = this.chariotPour(ligne);
    const candidat = ligne.candidates[0] ?? null;
    return html`
      <article class="ligne-ticket hs-row">
        <div class="cote-ticket">
          <p class="libelle">${ligne.label}</p>
          <p class="prix hs-secondary">${ligne.total_price === null ? '—' : formatMoney(ligne.total_price, this.money!)}</p>
        </div>
        <div class="cote-chariot">
          ${chariot ? html`
            <p class="rapproche">${chariot.article_label ?? chariot.product_name}</p>
          ` : html`
            <p class="orphelin">Aucune ligne de panier — Scanner l’article pour la rattacher</p>
          `}
          ${ligne.match_state === 'ignored' ? html`<p class="ignoree">Ignorée</p>` : nothing}
        </div>
        <div class="actions-ligne">
          ${candidat ? html`
            <button class="rapprocher hs-neutral" @click=${() => this.rapprocher(ligne, candidat.line_id)}>
              ${candidat.label}
            </button>
          ` : nothing}
          <button class="ignorer hs-plain" @click=${() => this.ignorer(ligne)}>Ignorer</button>
        </div>
      </article>
    `;
  }

  render() {
    if (!this.agentConfigure) {
      return html`
        <p class="vide hs-empty">
          Aucune entité de lecture n’est configurée : choisissez-en une dans les
          réglages du garde-manger pour photographier vos tickets.
        </p>`;
    }
    const ticket = this.ticket;
    return html`
      ${this.enAttente > 0 ? html`
        <p class="en-attente hs-secondary">
          ${this.enAttente} envoi${this.enAttente > 1 ? 's' : ''} en attente de réseau
        </p>
      ` : nothing}

      ${ticket === null && this.sessionId === null ? html`
        <p class="vide hs-empty">${NO_TRIP}</p>
      ` : ticket === null ? html`
        <section class="bloc-principal">
          <label class="prendre-photo">
            Photographier le ticket
            <input class="photo" type="file" accept="image/*" capture="environment"
              @change=${this.surPhoto} />
          </label>
        </section>
      ` : this.rendreTicket(ticket)}

      ${this.error ? html`<p class="error hs-error">${this.error}</p>` : nothing}
    `;
  }

  private rendreTicket(ticket: ReceiptData) {
    const mouvements = this.mouvementsACorriger();
    return html`
      <section class="entete">
        <p class="etat">${RECEIPT_STATE_LABELS[ticket.state]}</p>
        ${ticket.total !== null ? html`
          <p class="total">${formatMoney(ticket.total, this.money!)}</p>
        ` : nothing}
      </section>

      ${ticket.error ? html`<p class="error hs-error">${ticket.error}</p>` : nothing}

      ${ticket.total_gap !== null ? html`
        <p class="ecart">
          ${`La somme des lignes s’écarte du total de ${formatMoney(Math.abs(ticket.total_gap), this.money!)}.`}
        </p>
      ` : nothing}

      ${ticket.state === 'failed' ? html`
        <button class="reessayer hs-neutral" @click=${this.reessayer}>${RETRY_READING}</button>
      ` : nothing}

      ${this.large ? html`
        <div class="deux-volets">
          <aside class="volet-ticket">
            <h2 class="titre-volet">Ticket lu</h2>
            ${ticket.raw
              ? html`<pre class="texte-lu">${ticket.raw}</pre>`
              : html`<p class="pas-encore-lu">Le ticket n’a pas encore été lu :
                  rien à comparer pour l’instant.</p>`}
          </aside>
          <hs-card class="bloc-principal volet-lignes">
            ${ticket.lines.map((ligne) => this.rendreLigne(ligne))}
          </hs-card>
        </div>
      ` : html`
        <hs-card class="bloc-principal">
          ${ticket.lines.map((ligne) => this.rendreLigne(ligne))}
        </hs-card>
      `}

      ${this.applicationArmee ? html`
        <div class="confirmation">
          <p class="avertissement">${
            mouvements === 0
              ? 'Aucun mouvement déjà écrit ne sera corrigé.'
              : `${mouvements} mouvement${mouvements > 1 ? 's' : ''} déjà écrit${
                  mouvements > 1 ? 's' : ''} seront corrigés.`
          }</p>
          <button class="confirmer-application hs-primary hs-full" @click=${this.appliquer}>Confirmer</button>
          <button class="annuler-application hs-neutral hs-full"
            @click=${() => { this.applicationArmee = false; }}>Annuler</button>
        </div>
      ` : html`
        <button class="appliquer hs-primary hs-full" ?disabled=${ticket.state !== 'read'}
          @click=${() => { this.applicationArmee = true; }}>
          Appliquer les prix
        </button>
      `}
    `;
  }

  static styles = [tokens, controlStyles, css`
    :host {
      display: block; max-width: 1200px; margin: 0 auto;
      padding: var(--hs-space-3); box-sizing: border-box; color: var(--hs-text);
    }
    .en-attente { text-align: center; margin-block: var(--hs-space-1) var(--hs-space-2); }
    .entete { display: flex; justify-content: space-between; align-items: baseline; }
    .etat { font-weight: 500; margin: 0; }
    .total { font-size: 1.375rem; font-weight: 500; margin: 0; }
    .error { margin-block: var(--hs-space-2); font-size: 0.9rem; }
    .ecart {
      color: var(--hs-text); border-inline-start: 3px solid var(--hs-warning);
      padding-inline-start: var(--hs-space-2); font-size: 0.9rem; margin-block: var(--hs-space-2);
    }
    /* The photo input is the whole primary button: a label HA-styled as
       one, wrapping the native file picker. */
    .prendre-photo {
      display: block; min-height: var(--hs-touch); padding: var(--hs-space-4);
      border-radius: var(--hs-radius-m); text-align: center; cursor: pointer;
      background: var(--hs-accent); color: var(--hs-on-accent); font-weight: 500;
    }
    .photo { display: block; margin: var(--hs-space-2) auto 0; color: inherit; }
    .bloc-principal { display: block; margin-block-start: var(--hs-space-3); }
    /* --- the dense view, above 1000 px -------------------------------------
       Matching is COMPARING: the read text on one side, the lines on the
       other, without scrolling between them. The receipt column is capped
       at 360 px and never a fraction of the width: a till receipt is tall
       and narrow. It scrolls on its own without taking the page along. */
    .deux-volets {
      display: grid; grid-template-columns: minmax(0, 360px) minmax(0, 1fr);
      gap: var(--hs-space-4); align-items: start; margin-block-start: var(--hs-space-2);
    }
    .deux-volets .bloc-principal { margin-block-start: 0; }
    .volet-ticket {
      background: var(--hs-surface-2); border-radius: var(--hs-radius-m);
      padding: var(--hs-space-2) var(--hs-space-3);
      max-height: 70vh; overflow: auto; min-width: 0;
    }
    .titre-volet { font-size: 0.875rem; font-weight: 500; margin: 0 0 var(--hs-space-2); color: var(--hs-text-2); }
    .texte-lu { margin: 0; font-family: monospace; font-size: 0.85rem; white-space: pre-wrap;
                overflow-wrap: anywhere; }
    .pas-encore-lu { margin: 0; font-size: 0.9rem; color: var(--hs-text-2); }
    .volet-lignes { min-width: 0; }
    .ligne-ticket { flex-wrap: wrap; gap: var(--hs-space-2); }
    .cote-ticket { flex: 1 1 40%; min-width: 0; }
    .cote-chariot { flex: 1 1 40%; min-width: 0; }
    .libelle { margin: 0; font-family: monospace; }
    .prix { margin: 2px 0 0; }
    .rapproche { margin: 0; }
    .orphelin, .ignoree { margin: 0; font-size: 0.875rem; color: var(--hs-text-2); }
    .actions-ligne { display: flex; gap: var(--hs-space-2); flex-basis: 100%; }
    .rapprocher, .ignorer, .reessayer { min-height: var(--hs-touch); min-width: var(--hs-touch); font-size: 0.9rem; }
    .appliquer, .confirmer-application, .annuler-application {
      min-height: var(--hs-touch); font-size: 1.1rem; margin-block-start: var(--hs-space-3);
    }
    .avertissement { margin: var(--hs-space-3) 0 0; font-size: 0.9rem; }
  `];
}
