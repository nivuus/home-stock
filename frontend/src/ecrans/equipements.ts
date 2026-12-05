/** L'écran « Équipements » : la liste par emplacement, et la fiche.
 *
 *  Trois règles de présentation, chacune payée par une vraie leçon :
 *
 *  - **Trois états de garantie, trois phrases distinctes** : à venir,
 *    terminée, absente. Jamais une case vide — une case vide se lit « bug ».
 *  - **Une notice introuvable est signalée, pas masquée.** Le lien reste, avec
 *    la mention ; et rien ne devient indisponible pour autant.
 *  - **Aucun bouton de téléversement**, nulle part. Déposer un fichier dans
 *    `media/` est une copie faite une ou deux fois par an, et 0 des 34
 *    équipements Grocy avait une notice alors que la colonne existait.
 */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type { Connexion } from '../connexion';
import { formatCivilDate } from '../dates';
import { formatNumber } from '../nombres';
import type { FileAttente } from '../file-attente';
import { tokens } from '../shell/ui/tokens';
import { controlStyles } from '../shell/ui/control-styles';
import '../shell/ui/hs-card';

export type Equipement = {
  id: number;
  name: string;
  location_name: string | null;
  brand: string | null;
  model: string | null;
  serial: string | null;
  purchased_on: string | null;
  warranty_months: number | null;
  warranty_ends_on: string | null;
  days_left: number | null;
  manual_url: string | null;
  manual_media_id: string | null;
  note: string | null;
  consumable_count?: number;
  device_id: string | null;
};

export type Consommable = {
  id: number;
  product_id: number;
  role: string;
  label: string | null;
  unit: string | null;
  low_value: number | null;
  keep_value: number | null;
  product_name: string;
  in_stock: number;
};

export type PileRattachee = {
  id: number;
  label: string;
  verb: string;
  last_percent: number | null;
};

export type FicheEquipement = Equipement & {
  consumables: Consommable[];
  batteries: PileRattachee[];
  /** Renseigné par le serveur quand le chemin ne pointe sur aucun fichier.
   *  L'absence du fichier n'est pas une erreur : on le dit, c'est tout. */
  manual_introuvable?: boolean;
};

const SANS_EMPLACEMENT = 'Sans emplacement';

/** A civil date (`YYYY-MM-DD`) as the person's locale writes it. */
function jour(iso: string, locale: string | undefined): string {
  return formatCivilDate(iso, locale, 'short');
}

/** Les trois phrases. Jamais de quatrième, jamais de case vide. */
function garantieLisible(equipement: Equipement, locale: string | undefined): string {
  if (!equipement.warranty_ends_on || equipement.days_left === null) {
    return 'garantie non renseignée';
  }
  if (equipement.days_left < 0) {
    return `garantie terminée depuis le ${jour(equipement.warranty_ends_on, locale)}`;
  }
  return `garantie jusqu’au ${jour(equipement.warranty_ends_on, locale)} — ${equipement.days_left} jours`;
}

function stockLisible(consommable: Consommable, locale: string | undefined): string {
  const stock = consommable.in_stock ?? 0;
  if (stock <= 0) return 'aucun en stock';
  return `${formatNumber(stock, locale, { maximumFractionDigits: 1 })} en stock`;
}

@customElement('home-stock-equipements')
export class EcranEquipements extends LitElement {
  @property({ attribute: false }) connexion?: Connexion;
  /** The person's locale (`hass.locale.language`): dates and numbers. */
  @property({ attribute: false }) locale?: string;
  /** Au-delà de 1000 px, la place existe pour une mise en page dense. Posé par
   *  le panneau, qui la MESURE (`window.innerWidth`) et laisse un hôte étroit
   *  la refuser. Faux par défaut : l'écran étroit reste la mise en page de
   *  référence, et c'est la large qui doit se justifier. */
  @property({ type: Boolean }) large = false;
  @property({ attribute: false }) file?: FileAttente;

  @state() private equipements: Equipement[] = [];
  @state() private fiche: FicheEquipement | null = null;
  /** L'action destructive armée : délier demande deux appuis, comme tout ce
   *  qui défait quelque chose. */
  @state() private armee: number | null = null;

  connectedCallback(): void {
    super.connectedCallback();
    void this.charger();
  }

  private async charger(): Promise<void> {
    if (!this.connexion) return;
    const reponse = await this.connexion.appeler<{ equipment: Equipement[] }>(
      'home_stock/equipment/list');
    this.equipements = reponse.equipment;
  }

  private async ouvrir(equipement: Equipement): Promise<void> {
    if (!this.connexion) return;
    this.armee = null;
    const reponse = await this.connexion.appeler<{ equipment: FicheEquipement }>(
      'home_stock/equipment/get', { equipment_id: equipement.id });
    this.fiche = reponse.equipment;
  }

  private async delier(consommable: Consommable): Promise<void> {
    if (this.armee !== consommable.id) {
      this.armee = consommable.id;
      return;
    }
    this.armee = null;
    if (!this.file) return;
    this.file.add('home_stock/equipment/consumable/unlink',
      { consumable_id: consommable.id });
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
    await this.file.rejouer();
    this.dispatchEvent(new CustomEvent('file-changee', { bubbles: true, composed: true }));
    if (this.fiche) await this.ouvrir(this.fiche);
  }

  /** Les emplacements, dans l'ordre alphabétique, « Sans emplacement » en
   *  dernier : une poêle n'a pas de pièce, et ce n'est pas une anomalie. */
  private groupes(): [string, Equipement[]][] {
    const par = new Map<string, Equipement[]>();
    for (const equipement of this.equipements) {
      const cle = equipement.location_name ?? SANS_EMPLACEMENT;
      par.set(cle, [...(par.get(cle) ?? []), equipement]);
    }
    return [...par.entries()].sort(([a], [b]) => {
      if (a === SANS_EMPLACEMENT) return 1;
      if (b === SANS_EMPLACEMENT) return -1;
      return a.localeCompare(b);
    });
  }

  static styles = [tokens, controlStyles, css`
    :host {
      display: block; max-width: 1200px; margin: 0 auto;
      padding: var(--hs-space-3); color: var(--hs-text); box-sizing: border-box;
    }
    * { box-sizing: border-box; max-width: 100%; }
    /* A serial number or a manual URL is long and has no space: unbroken, it
       pushes the page past the phone's 412 px and the render checker rightly
       refuses it. No backtick in this comment: it sits INSIDE a template
       literal and would end it. */
    .libelle, .detail, .verbe, .lien { overflow-wrap: anywhere; }
    h2 {
      margin: var(--hs-space-4) var(--hs-space-2) var(--hs-space-2);
      color: var(--hs-text-2); font-size: 0.875rem; font-weight: 500;
    }
    hs-card { margin-block-end: var(--hs-space-3); }
    /* In the list, a row of a card as in HA's lists; in the sheet, a
       consumable's block. */
    .equipement {
      display: block; width: 100%; min-height: var(--hs-touch); text-align: start;
      border: none; border-radius: 0; background: none; font-weight: 400;
      font-size: 0.95rem;
    }
    button.equipement:hover { background: var(--hs-surface-2); }
    div.equipement { min-height: 0; margin-block: var(--hs-space-2); }
    .libelle { display: block; font-weight: 500; }
    .detail { display: block; font-size: 0.875rem; color: var(--hs-text-2); }
    button.action { min-height: var(--hs-touch); width: 100%; margin-block-end: var(--hs-space-2); }
    .lien { word-break: break-all; }

    /* --- the dense view, above 1000 px ------------------------------------ */
    .tableau { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .tableau th, .tableau td {
      text-align: start; padding: var(--hs-space-1) var(--hs-space-3);
      border-block-end: 1px solid var(--hs-divider);
      overflow-wrap: anywhere; font-size: 0.9rem;
    }
    .tableau tr:last-child td { border-block-end: none; }
    .tableau th { font-size: 0.875rem; color: var(--hs-text-2); font-weight: 500; }
    .tableau .ligne { height: var(--hs-touch); }
    /* The open button keeps the narrow row's class: it is the SAME gesture,
       and one selector names it in both layouts, for the render checker
       too. */
    .tableau .ouvrir {
      display: block; width: 100%; min-height: var(--hs-touch); text-align: start;
      padding: var(--hs-space-2); font-weight: 500;
      border: none; background: none; color: var(--hs-text);
    }
    .tableau .ouvrir:hover { background: var(--hs-surface-2); }
  `];

  private rendreFiche(fiche: FicheEquipement) {
    return html`
      <section class="section">
        <h2>${fiche.name}</h2>
        <hs-card><div class="hs-card-content">
        <span class="detail">${fiche.location_name ?? SANS_EMPLACEMENT}</span>
        ${fiche.brand || fiche.model ? html`
          <span class="detail">${[fiche.brand, fiche.model].filter(Boolean).join(' ')}</span>` : nothing}
        ${fiche.serial ? html`<span class="detail">N° de série : ${fiche.serial}</span>` : nothing}
        ${fiche.purchased_on
          ? html`<span class="detail">Acheté le ${jour(fiche.purchased_on, this.locale)}</span>`
          : html`<span class="detail">Date d’achat non renseignée</span>`}
        <span class="detail">${garantieLisible(fiche, this.locale)}</span>
        ${fiche.manual_media_id || fiche.manual_url ? html`
          <span class="detail lien">
            Notice : ${fiche.manual_url ?? fiche.manual_media_id}
            ${fiche.manual_introuvable ? ' — fichier introuvable' : ''}
          </span>` : html`<span class="detail">Notice non renseignée</span>`}
        </div></hs-card>

        <h2>Consommables</h2>
        <hs-card><div class="hs-card-content">
        ${fiche.consumables.length === 0
          ? html`<span class="detail">Aucun consommable rattaché.</span>`
          : fiche.consumables.map((consommable) => html`
              <div class="equipement">
                <span class="libelle">${consommable.product_name}</span>
                <span class="detail">
                  ${consommable.label ?? consommable.role} — ${stockLisible(consommable, this.locale)}
                </span>
                ${consommable.low_value !== null ? html`
                  <span class="detail">
                    Seuils : ${consommable.low_value} / ${consommable.keep_value}
                    ${consommable.unit === 'percent' ? '%' : consommable.unit ?? ''}
                  </span>` : nothing}
              </div>
              <button class="action delier hs-neutral" @click=${() => this.delier(consommable)}>
                ${this.armee === consommable.id
                  ? 'Confirmer : délier ce consommable'
                  : 'Délier ce consommable'}
              </button>
            `)}
        </div></hs-card>

        <h2>Piles</h2>
        <hs-card><div class="hs-card-content">
        ${fiche.batteries.length === 0
          ? html`<span class="detail">Aucune pile rattachée.</span>`
          : fiche.batteries.map((pile) => html`
              <span class="detail">
                ${pile.label} — ${pile.verb}${pile.last_percent !== null
                  ? ` — ${Math.trunc(pile.last_percent)} %` : ' — jamais relevée'}
              </span>`)}
        </div></hs-card>

        <button class="action retour hs-neutral" @click=${() => { this.fiche = null; this.armee = null; }}>
          Retour à la liste
        </button>
      </section>
    `;
  }

  /** Le tableau de la vue dense : une ligne par appareil, l'emplacement en
   *  colonne plutôt qu'en titre de section. Même argument que le catalogue,
   *  sur beaucoup moins de lignes — mais comparer deux garanties suppose de
   *  les voir l'une sous l'autre, ce qu'un empilement par emplacement
   *  interdit. Aucune information de moins : la garantie et le nombre de
   *  consommables sont les mêmes phrases qu'en étroit. */
  private rendreTableau() {
    return html`
      <hs-card>
      <table class="tableau">
        <thead>
          <tr><th>Appareil</th><th>Emplacement</th><th>Garantie</th><th>Consommables</th></tr>
        </thead>
        <tbody>
          ${this.equipements.map((equipement) => html`
            <tr class="ligne">
              <td class="libelle">
                <button class="equipement ouvrir" @click=${() => this.ouvrir(equipement)}>
                  ${equipement.name}
                </button>
              </td>
              <td class="detail">${equipement.location_name ?? 'Sans emplacement'}</td>
              <td class="detail">${garantieLisible(equipement, this.locale)}</td>
              <td class="detail">${equipement.consumable_count || '—'}</td>
            </tr>
          `)}
        </tbody>
      </table>
      </hs-card>
    `;
  }

  render() {
    if (this.fiche) return this.rendreFiche(this.fiche);
    if (this.large) return this.rendreTableau();
    return html`
      ${this.groupes().map(([emplacement, equipements]) => html`
        <section class="section">
          <h2 class="emplacement">${emplacement}</h2>
          <hs-card>
          ${equipements.map((equipement) => html`
            <button class="equipement hs-row" @click=${() => this.ouvrir(equipement)}>
              <span class="libelle">${equipement.name}</span>
              <span class="detail">${garantieLisible(equipement, this.locale)}</span>
              ${equipement.consumable_count
                ? html`<span class="detail">${equipement.consumable_count} consommable(s)</span>`
                : nothing}
            </button>
          `)}
          </hs-card>
        </section>
      `)}
    `;
  }
}
