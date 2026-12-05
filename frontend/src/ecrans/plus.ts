/** The Plus tab: every screen that is not one of the three working tabs,
 *  grouped like Home Assistant's Settings page — one card per group, one
 *  navigation row per screen. Each row opens a sub-page with a ←.
 *
 *  Emits `ecran-choisi` with `{ screen }`; the panel navigates. */
import { LitElement, html, css, nothing } from 'lit';
import { customElement } from 'lit/decorators.js';
import { tokens } from '../shell/ui/tokens';
import type { Ecran } from '../shell/destinations';
import type { IconName } from '../shell/ui/icons';
import '../shell/ui/hs-card';
import '../shell/ui/hs-nav-list';

export type PlusRow = { screen: Ecran; label: string; icon: IconName };
export type PlusGroup = { title: string | null; rows: ReadonlyArray<PlusRow> };

/** Row labels are the Plus page's own: « Tickets » names the receipts as a
 *  whole, while the sub-page title says « Ticket » for the one on screen. */
export const PLUS_GROUPS: ReadonlyArray<PlusGroup> = [
  { title: 'Cuisine', rows: [
    { screen: 'planning', label: 'Planning', icon: 'calendar' },
    { screen: 'recettes', label: 'Recettes', icon: 'recipe' },
    { screen: 'consommation', label: 'Ce que j’ai mangé', icon: 'eat' },
  ] },
  { title: 'Maison', rows: [
    { screen: 'piles', label: 'Piles', icon: 'battery' },
    { screen: 'equipements', label: 'Équipements', icon: 'tools' },
  ] },
  { title: 'Historique', rows: [
    { screen: 'journal', label: 'Journal', icon: 'history' },
    { screen: 'ticket', label: 'Tickets', icon: 'receipt' },
    { screen: 'catalogue', label: 'Catalogue', icon: 'catalog' },
  ] },
  { title: null, rows: [
    { screen: 'reglages', label: 'Réglages', icon: 'settings' },
  ] },
];

@customElement('home-stock-plus')
export class EcranPlus extends LitElement {
  static styles = [tokens, css`
    :host {
      display: block;
      max-width: 600px; margin: 0 auto;
      padding: var(--hs-space-4) var(--hs-space-3) var(--hs-space-6);
    }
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
    return PLUS_GROUPS.map((group) => html`
      <section class="groupe">
        ${group.title ? html`<h2 class="groupe-titre">${group.title}</h2>` : nothing}
        <hs-card>
          <hs-nav-list .label=${group.title ?? group.rows[0].label}
            .items=${group.rows.map((r) => ({ id: r.screen, label: r.label, icon: r.icon }))}
            @hs-item-selected=${this.choose}></hs-nav-list>
        </hs-card>
      </section>`);
  }
}
