/** L'écran « Piles » : ce qui est suivi, ce qui reste à déclarer, et le geste
 *  « je viens de la changer ».
 *
 *  Trois règles gouvernent tout ce fichier :
 *
 *  - **Rien ne s'écrit à l'ouverture.** `batteries/discover` ne crée aucune
 *    ligne : le seul fait d'ouvrir cet écran ne doit pas peupler la base de
 *    vingt-huit piles. C'est le bouton qui déclare.
 *  - **Toute écriture passe par la file hors-ligne**, jamais par
 *    `connexion.appeler` : une pile changée dans un couloir sans Wi-Fi ne
 *    doit pas être perdue.
 *  - **Aucune couleur ne porte seule l'information.** Un niveau bas se lit au
 *    chiffre et au mot ; la teinte ne fait que redire ce que le texte dit
 *    déjà, parce que le vérificateur de rendu mesure le contraste, jamais la
 *    sémantique.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import { formatInstantDay } from '../dates';
import { formatNumber } from '../nombres';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import '../shell/ui/hs-card';

export type Pile = {
  id: number;
  label: string;
  kind: 'primary' | 'rechargeable_cell' | 'built_in';
  verb: string;
  tracked: boolean | null;
  exclusion_reason: string | null;
  entity_id: string | null;
  state: string | null;
  orphaned: boolean;
  device_name: string | null;
  model: string | null;
  equipment_id: number | null;
  cell_count: number;
  low_percent: number;
  keep_percent: number;
  last_percent: number | null;
  last_reading_at: string | null;
  installed_on: string | null;
  note: string | null;
  spare_label: string | null;
  spare_in_stock: number | null;
};

export type PileADeclarer = {
  entity_registry_id: string;
  entity_id: string;
  device_id: string | null;
  device_name: string | null;
  model: string | null;
  state: string | null;
};

export type EvenementPile = {
  id: number;
  occurred_at: string;
  kind: string;
  movement_id: number | null;
  note: string | null;
};

const REASON_LABEL = 'Motif — pourquoi cette pile n’est pas suivie';

const LIBELLE_EVENEMENT: Record<string, string> = {
  install: 'posée',
  charge: 'rechargée',
  replacement: 'changée',
  removal: 'retirée',
};

/** The day of an event (an instant, naive UTC from the server), in the
 *  household's time zone and the person's locale. */
function jour(iso: string, locale: string | undefined, timeZone: string | undefined): string {
  return formatInstantDay(iso, locale, timeZone, 'short');
}

/** Ce que la ligne dit du niveau. Jamais « 0 % » pour « on ne sait pas » :
 *  les deux phrases ne veulent pas dire la même chose, et c'est la seconde
 *  qui est vraie quand on n'a rien relevé. */
function niveauLisible(pile: Pile): string {
  if (pile.orphaned) return 'entité introuvable';
  if (pile.last_percent === null) return 'jamais relevée';
  if (pile.state === 'unavailable' || pile.state === 'unknown') {
    return `${Math.trunc(pile.last_percent)} % — muette depuis le dernier relevé`;
  }
  return `${Math.trunc(pile.last_percent)} %`;
}

function rechangeLisible(pile: Pile, locale: string | undefined): string | null {
  if (!pile.spare_label) return null;
  const feminin = pile.kind !== 'built_in';
  const stock = pile.spare_in_stock ?? 0;
  const reste = stock > 0
    ? `${formatNumber(stock, locale, { maximumFractionDigits: 1 })} en stock`
    : `${feminin ? 'aucune' : 'aucun'} en stock`;
  return `${pile.cell_count}× ${pile.spare_label}, ${reste}`;
}

@customElement('home-stock-piles')
export class EcranPiles extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  /** The person's locale (`hass.locale.language`) and the household's time
   *  zone (`hass.config.time_zone`): the history's days and the counts. */
  @property({ attribute: false }) locale?: string;
  @property({ attribute: false }) timeZone?: string;
  /** Au-delà de 1000 px, la place existe pour une mise en page dense. Posé par
   *  le panneau, qui la MESURE (`window.innerWidth`) et laisse un hôte étroit
   *  la refuser. Faux par défaut : l'écran étroit reste la mise en page de
   *  référence, et c'est la large qui doit se justifier. */
  @property({ type: Boolean }) large = false;
  @property({ attribute: false }) file?: FileAttente;

  @state() private piles: Pile[] = [];
  @state() private aDeclarer: PileADeclarer[] = [];
  @state() private selection: number | null = null;
  @state() private evenements: EvenementPile[] = [];
  /** L'action destructive armée, en attente de sa confirmation. Deux appuis,
   *  jamais un appui long : c'est la contrainte du foyer. */
  @state() private armee: string | null = null;
  @state() private refus: string | null = null;
  @state() private ignoree: PileADeclarer | null = null;
  @state() private motif = '';
  @state() private reasonError: string | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    void this.charger();
  }

  private async charger(): Promise<void> {
    if (!this.connexion) return;
    const [suivies, decouvertes] = await Promise.all([
      this.connexion.appeler<{ batteries: Pile[] }>('home_stock/batteries/list'),
      this.connexion.appeler<{ sensors: PileADeclarer[] }>('home_stock/batteries/discover'),
    ]);
    this.piles = [...suivies.batteries].sort((a, b) => {
      const na = a.last_percent ?? Number.POSITIVE_INFINITY;
      const nb = b.last_percent ?? Number.POSITIVE_INFINITY;
      return na - nb || a.label.localeCompare(b.label);
    });
    this.aDeclarer = decouvertes.sensors;
  }

  /** Toute écriture passe par ici, donc par la file. Rend la réponse du
   *  serveur quand il y en a une — `spare_refused` en est la seule
   *  aujourd'hui, et la perdre laisserait croire qu'il reste une CR2032. */
  private async ecrire(type: string, charge: Record<string, unknown>): Promise<unknown> {
    if (!this.file) return undefined;
    const suivi = this.file.add(type, charge);
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
    void this.file.rejouer().then(() => {
      this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
    });
    return suivi.reponse;
  }

  private async ouvrir(pile: Pile): Promise<void> {
    this.selection = pile.id;
    this.armee = null;
    this.refus = null;
    this.evenements = [];
    if (!this.connexion) return;
    const reponse = await this.connexion.appeler<{ events: EvenementPile[] }>(
      'home_stock/battery/events', { battery_id: pile.id });
    this.evenements = reponse.events;
  }

  /** Le geste destructif : il écrit un mouvement et décrémente le placard.
   *  Armement puis confirmation — le premier appui n'écrit rien. */
  private async surEvenement(pile: Pile): Promise<void> {
    const kind = pile.kind === 'built_in' || pile.kind === 'rechargeable_cell'
      ? 'charge' : 'replacement';
    const cle = `${pile.id}:${kind}`;
    if (this.armee !== cle) {
      this.armee = cle;
      return;
    }
    this.armee = null;
    const reponse = await this.ecrire('home_stock/battery/event',
      { battery_id: pile.id, kind }) as { spare_refused?: string } | undefined;
    this.refus = reponse?.spare_refused ?? null;
    await this.charger();
  }

  private async suivre(capteur: PileADeclarer): Promise<void> {
    await this.ecrire('home_stock/battery/declare', {
      label: capteur.device_name || capteur.entity_id,
      kind: 'primary',
      entity_registry_id: capteur.entity_registry_id,
      device_id: capteur.device_id,
      tracked: true,
    });
    await this.charger();
  }

  private async confirmerIgnorer(): Promise<void> {
    const capteur = this.ignoree;
    if (!capteur) return;
    // La colonne exige un motif, donc le panneau en demande un, donc le
    // serveur refuse sans : les trois disent la même chose.
    if (!this.motif.trim()) {
      this.reasonError = 'Un motif est nécessaire pour ignorer une pile.';
      return;
    }
    this.reasonError = null;
    await this.ecrire('home_stock/battery/declare', {
      label: capteur.device_name || capteur.entity_id,
      kind: 'primary',
      entity_registry_id: capteur.entity_registry_id,
      device_id: capteur.device_id,
      tracked: false,
      exclusion_reason: this.motif.trim(),
    });
    this.ignoree = null;
    this.motif = '';
    await this.charger();
  }

  static styles = [tokens, controlStyles, css`
    :host {
      display: block; max-width: 1200px; margin: 0 auto;
      padding: var(--hs-space-3); color: var(--hs-text); box-sizing: border-box;
    }
    * { box-sizing: border-box; max-width: 100%; }
    /* An entity_id is long and has no space (sensor.browser_mod_606bfd06_
       browser_battery): unbroken, it pushes the page past the phone's 412 px
       and the render checker rightly refuses it. No backtick in this
       comment: it sits INSIDE a template literal and would end it. */
    .libelle, .detail, .verbe, .lien { overflow-wrap: anywhere; }
    h2 {
      margin: var(--hs-space-4) var(--hs-space-2) var(--hs-space-2);
      color: var(--hs-text-2); font-size: 0.875rem; font-weight: 500;
    }
    hs-card { margin-block-end: var(--hs-space-3); }
    /* A list row of a card, as in HA's lists. */
    .pile {
      display: block; width: 100%; min-height: var(--hs-touch); text-align: start;
      border: none; border-radius: 0; background: none; font-weight: 400;
      font-size: 0.95rem;
    }
    .pile:hover { background: var(--hs-surface-2); }
    .capteur { margin-block-end: var(--hs-space-3); }
    .libelle { display: block; font-weight: 500; }
    .detail, .verbe { display: block; font-size: 0.875rem; color: var(--hs-text-2); }
    .verbe { color: var(--hs-text); }
    button.action { min-height: var(--hs-touch); width: 100%; margin-block-end: var(--hs-space-2); }
    .motif { width: 100%; min-height: var(--hs-touch); margin-block: var(--hs-space-1) var(--hs-space-2); }
    .refus, .error { margin-block: var(--hs-space-2); font-size: 0.9rem; }
    .evenement-passe { display: block; font-size: 0.875rem; margin-block-end: var(--hs-space-1); }

    /* --- the dense view, above 1000 px ------------------------------------
       The label, detail and verb classes are blocks when narrow; in a table
       cell they are cell content again, otherwise every column breaks in
       height. No backtick in this comment: it is INSIDE a template literal. */
    .tableau { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .tableau th, .tableau td {
      text-align: start; padding: var(--hs-space-1) var(--hs-space-3);
      border-block-end: 1px solid var(--hs-divider);
      overflow-wrap: anywhere; font-size: 0.9rem;
    }
    .tableau tr:last-child td { border-block-end: none; }
    .tableau th { font-size: 0.875rem; color: var(--hs-text-2); font-weight: 500; }
    .tableau .ligne { height: var(--hs-touch); }
    /* The open button keeps the narrow card's class: it is the SAME gesture,
       and one selector names it in both layouts, for the render checker
       too. */
    .tableau .ouvrir {
      display: block; width: 100%; min-height: var(--hs-touch); text-align: start;
      padding: var(--hs-space-2); font-weight: 500;
      border: none; background: none; color: var(--hs-text);
    }
    .tableau .ouvrir:hover { background: var(--hs-surface-2); }
  `];

  /** Le second temps d'« Ignorer » : le motif, puis la confirmation.
   *
   *  Rendu DANS la boucle, sous le capteur visé — jamais en bas de section.
   *  Il y était : avec six capteurs à déclarer (le compte de la maison), le
   *  champ apparaissait douze cents pixels sous le bouton qu'on venait
   *  d'appuyer, hors écran. Un geste à deux appuis dont le second temps n'est
   *  pas visible n'est pas un geste à deux appuis, c'est un bouton mort. */
  private rendreMotif() {
    return html`
      <label class="detail hs-field" for="motif">${REASON_LABEL}</label>
      <input id="motif" class="motif" .value=${this.motif}
        @input=${(e: Event) => { this.motif = (e.target as HTMLInputElement).value; }}>
      ${this.reasonError ? html`<p class="error hs-error">${this.reasonError}</p>` : nothing}
      <button class="action confirmer-ignorer hs-primary" @click=${() => this.confirmerIgnorer()}>
        Confirmer et ignorer
      </button>
      <button class="action ignorer annuler-ignorer hs-neutral" @click=${() => {
        this.ignoree = null; this.reasonError = null;
      }}>Annuler</button>
    `;
  }

  private rendreADeclarer() {
    if (this.aDeclarer.length === 0) return nothing;
    return html`
      <section class="section">
        <h2>${this.aDeclarer.length} pile(s) à déclarer</h2>
        ${this.aDeclarer.map((capteur) => html`
          <hs-card class="a-declarer"><div class="hs-card-content">
          <div class="capteur">
            <span class="libelle">${capteur.device_name ?? capteur.entity_id}</span>
            <span class="detail">${capteur.entity_id}${capteur.model ? ` — ${capteur.model}` : ''}</span>
            <span class="detail">${capteur.state !== null ? `${capteur.state} %` : 'sans relevé'}</span>
          </div>
          <button class="action suivre hs-primary" @click=${() => this.suivre(capteur)}>Suivre</button>
          <button class="action ignorer hs-neutral" @click=${() => {
            this.ignoree = capteur; this.reasonError = null;
          }}>Ignorer</button>
          ${this.ignoree?.entity_id === capteur.entity_id ? this.rendreMotif() : nothing}
          </div></hs-card>
        `)}
      </section>
    `;
  }

  private rendreFiche(pile: Pile) {
    const kind = pile.kind === 'built_in' || pile.kind === 'rechargeable_cell'
      ? 'charge' : 'replacement';
    const arme = this.armee === `${pile.id}:${kind}`;
    const verbe = kind === 'charge' ? 'de la recharger' : 'de la changer';
    return html`
      <section class="section">
        <h2>${pile.label}</h2>
        <hs-card><div class="hs-card-content">
        <span class="detail">${pile.verb} — ${niveauLisible(pile)}</span>
        ${rechangeLisible(pile, this.locale) ? html`<span class="detail">${rechangeLisible(pile, this.locale)}</span>` : nothing}
        <span class="detail">Seuils : ${pile.low_percent} % / ${pile.keep_percent} %</span>
        ${pile.entity_id ? html`<span class="detail">${pile.entity_id}</span>` : nothing}
        <button class="action evenement hs-primary" @click=${() => this.surEvenement(pile)}>
          ${arme ? `Confirmer : je viens ${verbe}` : `Je viens ${verbe}`}
        </button>
        ${this.refus ? html`<p class="refus hs-error">${this.refus}</p>` : nothing}
        </div></hs-card>
        <h2>Historique</h2>
        <hs-card><div class="hs-card-content">
        ${this.evenements.length === 0
          ? html`<span class="detail">Aucun événement enregistré.</span>`
          : this.evenements.map((evenement) => html`
              <span class="evenement-passe">
                ${jour(evenement.occurred_at, this.locale, this.timeZone)} — ${LIBELLE_EVENEMENT[evenement.kind] ?? evenement.kind}
              </span>`)}
        </div></hs-card>
        <button class="action retour hs-neutral" @click=${() => { this.selection = null; this.refus = null; }}>
          Retour à la liste
        </button>
      </section>
    `;
  }

  /** Le tableau de la vue dense. Quatorze piles empilées en cartes tiennent
   *  sur deux écrans ; en lignes, elles se comparent d'un coup d'œil — et
   *  c'est justement ce qu'on veut d'un inventaire de piles. Les mêmes
   *  phrases qu'en étroit : une pile muette ou orpheline le dit encore. */
  private rendreTableau() {
    return html`
      ${this.rendreADeclarer()}
      <section class="section">
        <h2>${this.piles.length} pile(s) suivie(s)</h2>
        <hs-card>
        <table class="tableau">
          <thead>
            <tr><th>Pile</th><th>À faire</th><th>Niveau</th><th>Rechange</th></tr>
          </thead>
          <tbody>
            ${this.piles.map((pile) => html`
              <tr class="ligne">
                <td class="libelle">
                  <button class="pile ouvrir" @click=${() => this.ouvrir(pile)}>${pile.label}</button>
                </td>
                <td class="verbe">${pile.verb}</td>
                <td class="detail">${niveauLisible(pile)}</td>
                <td class="detail">${rechangeLisible(pile, this.locale) ?? '—'}</td>
              </tr>
            `)}
          </tbody>
        </table>
        </hs-card>
      </section>
    `;
  }

  render() {
    const choisie = this.piles.find((pile) => pile.id === this.selection) ?? null;
    if (choisie) return this.rendreFiche(choisie);
    if (this.large) return this.rendreTableau();
    return html`
      ${this.rendreADeclarer()}
      <section class="section">
        <h2>${this.piles.length} pile(s) suivie(s)</h2>
        <hs-card>
        ${this.piles.map((pile) => html`
          <button class="pile hs-row" @click=${() => this.ouvrir(pile)}>
            <span class="libelle">${pile.label}</span>
            <span class="verbe">${pile.verb}</span>
            <span class="detail">${niveauLisible(pile)}</span>
            ${rechangeLisible(pile, this.locale) ? html`<span class="detail">${rechangeLisible(pile, this.locale)}</span>` : nothing}
          </button>
        `)}
        </hs-card>
      </section>
    `;
  }
}
