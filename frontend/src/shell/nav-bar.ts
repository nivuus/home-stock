/** The four tabs: at the bottom on phone and tablet, and in the header on
 *  desktop, like Home Assistant's own tabbed pages (`hass-tabs-subpage`,
 *  e.g. Settings > Automations): text tabs in the toolbar, the active one
 *  underlined. ALWAYS the four: the old bar hid the current screen's button,
 *  which shifted all the others at each navigation. */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './ui/tokens';
import './ui/hs-icon';
import { TABS, tabOf, type Ecran, type TabId } from './destinations';
import type { IconName } from './ui/icons';

@customElement('hs-nav-bar')
export class HsNavBar extends LitElement {
  @property({ attribute: false }) current: Ecran = 'liste';
  /** The tab to highlight, when it is not the table's tab of `current`: a
   *  contextual screen belongs to the tab it was opened from. */
  @property({ attribute: false }) tab: TabId | null = null;
  /** In the header (desktop): text tabs, no icons, no floating action —
   *  the header carries the scan as an icon button. */
  @property({ type: Boolean }) top = false;
  @property({ attribute: false }) badges: Partial<Record<TabId, number>> = {};
  /** The current tab's primary action — the scan, on Liste, Stock and
   *  Courses. `null` elsewhere. `text` is what is SHOWN; `label` stays the
   *  accessible name, which may be longer. */
  @property({ attribute: false }) action:
    { icon: IconName; label: string; text: string } | null = null;

  static styles = [tokens, css`
    :host { display: block; }
    .barre {
      position: relative;
      display: flex; background: var(--hs-surface);
      border-top: 1px solid var(--hs-divider);
    }
    .barre.top {
      height: 100%; align-items: stretch;
      border-top: none; background: none;
    }
    /* Un bouton flottant NOMMÉ, pas un rond muet. La version ronde ne portait
       son libellé que dans son aria-label : à l'œil, c'était une pastille de
       couleur sans rien qui dise « scanner », et c'est le premier geste de
       l'application. Le texte n'est pas un ornement — c'est la seule chose
       qui distingue ce bouton d'une décoration. */
    .action {
      position: absolute; right: var(--hs-space-4); bottom: 100%;
      margin-bottom: var(--hs-space-3);
      min-width: var(--hs-touch); height: var(--hs-touch);
      padding: 0 var(--hs-space-4); gap: var(--hs-space-2);
      display: inline-flex; align-items: center; justify-content: center;
      border: none; border-radius: 999px;
      font-family: var(--hs-font); font-size: 0.95rem; font-weight: 600;
      background: var(--hs-accent); color: var(--hs-on-accent);
      /* Seule couleur littérale tolérée dans tout le projet (voir la Task
         13) : une ombre n'a pas de jeton et ne participe à aucun contraste
         texte/fond. */
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
      cursor: pointer;
    }
    .destination {
      flex: 1 1 0; position: relative;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: var(--hs-space-1);
      min-height: var(--hs-touch); min-width: var(--hs-touch);
      padding: var(--hs-space-2) var(--hs-space-1);
      border: none; background: none; cursor: pointer;
      font-family: var(--hs-font); font-size: 0.75rem;
      color: var(--hs-text-2);
    }
    /* HA's toolbar tab: the label alone, the active one carried by a bar
       under it. The bar is a fill (no text on it), so the accent needs only
       the 3:1 of a graphical object; the label keeps the plain text colour
       and goes bold, as at the bottom. */
    .barre.top .destination {
      flex: 0 0 auto; flex-direction: row;
      padding: 0 var(--hs-space-4);
      font-size: 0.875rem; font-weight: 500; text-transform: uppercase;
      letter-spacing: 0.06em;
      border-bottom: 2px solid transparent; border-top: 2px solid transparent;
    }
    .barre.top .destination.active {
      font-weight: 600; border-bottom-color: var(--hs-accent);
    }
    .barre.top .badge { position: static; }
    /* L'accent NE PEUT PAS servir de couleur de texte ici : posé sur
       --hs-surface, il donne 3,26:1 sous le thème HA par défaut et 2,38:1
       sous Graphite (en service dans la maison) — les deux sous le seuil de
       4,5:1, relevé par outils/verifier-rendu.mjs dès que la barre a été
       branchée au panneau. L'état actif se dit donc par la GRAISSE du
       libellé, qui garde le contraste du texte ordinaire, et par une pastille
       d'accent derrière l'icône — un aplat, avec sa paire --hs-on-accent
       recalculée par on-color.ts, donc lisible sous n'importe quel thème.
       C'est aussi le motif de la barre de navigation Material 3. */
    .destination.active { color: var(--hs-text); font-weight: 600; }
    .destination.active hs-icon {
      box-sizing: content-box;
      padding: 2px 12px;
      border-radius: 999px;
      background: var(--hs-accent);
      color: var(--hs-on-accent);
    }
    .badge {
      position: absolute; top: var(--hs-space-1);
      /* Décalé vers la droite du centre : la pastille se pose sur l'angle de
         l'icône, pas sur le libellé. */
      left: 56%;
      min-width: 18px; height: 18px; box-sizing: border-box;
      padding: 0 4px; border-radius: 9px;
      background: var(--hs-accent); color: var(--hs-on-accent);
      font-size: 0.7rem; line-height: 18px; text-align: center;
    }
  `];

  private choose(tab: TabId): void {
    this.dispatchEvent(new CustomEvent('onglet-choisi', {
      detail: { tab }, bubbles: true, composed: true,
    }));
  }

  render() {
    const currentTab = this.tab ?? tabOf(this.current);
    return html`
      <nav class="barre ${this.top ? 'top' : ''}">
        ${this.action && !this.top ? html`
          <button class="action" aria-label=${this.action.label}
                  @click=${() => this.dispatchEvent(new CustomEvent('action-primaire',
                    { bubbles: true, composed: true }))}>
            <!-- The accessible name comes from the button, not the icon:
                 without a label hs-icon stays decorative. -->
            <hs-icon name=${this.action.icon}></hs-icon>
            <span class="action-libelle">${this.action.text}</span>
          </button>` : nothing}
        ${TABS.map((tab) => {
          const count = this.badges[tab.id] ?? 0;
          const active = tab.id === currentTab;
          return html`
            <button class="destination ${active ? 'active' : ''}"
                    data-tab=${tab.id}
                    aria-current=${active ? 'page' : nothing}
                    aria-label=${count > 0 ? `${tab.label}, ${count} en attente` : tab.label}
                    @click=${() => this.choose(tab.id)}>
              ${this.top ? nothing : html`<hs-icon name=${tab.icon}></hs-icon>`}
              <span>${tab.label}</span>
              ${count > 0 ? html`<span class="badge">${count}</span>` : nothing}
            </button>`;
        })}
      </nav>`;
  }
}
