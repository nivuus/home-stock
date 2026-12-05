/** The Plus tab: every screen that is not one of the three working tabs,
 *  grouped like Home Assistant's Settings page — one card per group, one
 *  navigation row per screen. Each row opens a sub-page with a ←.
 *
 *  Emits `ecran-choisi` with `{ screen }`; the panel navigates. */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from '../shell/ui/tokens';
import { pageStyles } from '../shell/ui/page-styles';
import type { Ecran } from '../shell/destinations';
import type { IconName } from '../shell/ui/icons';
import '../shell/ui/hs-card';
import '../shell/ui/hs-nav-list';

export type PlusRow = { screen: Ecran; label: string; icon: IconName };
export type PlusGroup = { title: string | null; rows: ReadonlyArray<PlusRow> };

/** « Ce que j'ai mangé » is the journal: what left the stock, day by day.
 *  Saying what one eats now (`consommation`) starts from an item, through
 *  « J'en mange » on its sheet, so it has no row here. */
export const PLUS_GROUPS: ReadonlyArray<PlusGroup> = [
  { title: 'Cuisine', rows: [
    { screen: 'planning', label: 'Planning', icon: 'calendar' },
    { screen: 'recettes', label: 'Recettes', icon: 'recipe' },
    { screen: 'journal', label: 'Ce que j’ai mangé', icon: 'eat' },
  ] },
  { title: 'Maison', rows: [
    { screen: 'piles', label: 'Piles', icon: 'battery' },
    { screen: 'equipements', label: 'Équipements', icon: 'tools' },
  ] },
  { title: 'Historique', rows: [
    { screen: 'tickets', label: 'Tickets', icon: 'receipt' },
    { screen: 'catalogue', label: 'Catalogue', icon: 'catalog' },
  ] },
  { title: null, rows: [
    { screen: 'reglages', label: 'Réglages', icon: 'settings' },
  ] },
];

@customElement('home-stock-plus')
export class EcranPlus extends LitElement {
  /** Desktop: the groups flow in two columns (see `pageStyles`). */
  @property({ type: Boolean, reflect: true }) large = false;

  static styles = [tokens, pageStyles, css`
    :host { padding-bottom: var(--hs-space-6); }
    .groupe { margin-bottom: var(--hs-space-4); }
    .groupe-titre {
      margin: 0 var(--hs-space-2) var(--hs-space-2);
      color: var(--hs-text-2);
      font-size: 0.875rem; font-weight: 500;
    }
  `];

  private choose = (event: CustomEvent<{ id: string }>): void => {
    this.dispatchEvent(new CustomEvent('ecran-choisi', {
      detail: { screen: event.detail.id as Ecran }, bubbles: true, composed: true,
    }));
  };

  render() {
    return html`<div class="cards">${PLUS_GROUPS.map((group) => html`
      <section class="groupe">
        ${group.title ? html`<h2 class="groupe-titre">${group.title}</h2>` : nothing}
        <hs-card>
          <hs-nav-list .label=${group.title ?? group.rows[0].label}
            .items=${group.rows.map((r) => ({ id: r.screen, label: r.label, icon: r.icon }))}
            @hs-item-selected=${this.choose}></hs-nav-list>
        </hs-card>
      </section>`)}</div>`;
  }
}
