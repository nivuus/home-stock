/** The header's sidebar toggle: `<ha-menu-button>` when Home Assistant has
 *  defined it, a look-alike `<button>` otherwise.
 *
 *  `ha-menu-button` only exists after a Lovelace visit
 *  (`docs/claude/ha-components.md`), so on the kitchen tablet the fallback IS
 *  the rendering. In HA 2026.11 the element takes no property: it reads the
 *  narrow flag and the sidebar mode from context, and renders nothing unless
 *  the viewport is narrow or the sidebar is set to always hidden, and never
 *  in kiosk mode. The fallback applies the same rule from `narrow`,
 *  `hass.dockedSidebar` and `hass.kioskMode`,
 *  and fires the same `hass-toggle-menu` event (bubbles, composed) that
 *  `home-assistant-main` listens for. */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './tokens';
import { iconButtonStyles } from './icon-button-styles';
import { isDefined, whenDefined } from './ha-available';
import './hs-icon';

const HA_MENU_BUTTON = 'ha-menu-button';

/** What this wrapper reads of `hass`: the sidebar mode and kiosk mode. */
type SidebarHass = { dockedSidebar?: 'docked' | 'always_hidden' | 'auto'; kioskMode?: boolean };

@customElement('hs-menu-button')
export class HsMenuButton extends LitElement {
  @property({ attribute: false }) hass?: SidebarHass;
  @property({ type: Boolean }) narrow = false;
  /** Accessible name of the fallback button. */
  @property({ type: String }) label = 'Barre latérale';

  private unsubscribe?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = whenDefined(HA_MENU_BUTTON, () => this.requestUpdate());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  static styles = [tokens, iconButtonStyles, css`
    :host { display: inline-flex; }
  `];

  private toggle = (): void => {
    this.dispatchEvent(new Event('hass-toggle-menu', { bubbles: true, composed: true }));
  };

  render() {
    if (isDefined(HA_MENU_BUTTON)) {
      // Passed for older frontends that still read them; 2026.11 reads context.
      return html`<ha-menu-button .hass=${this.hass} .narrow=${this.narrow}></ha-menu-button>`;
    }
    const shown = !this.hass?.kioskMode
      && (this.narrow || this.hass?.dockedSidebar === 'always_hidden');
    if (!shown) return nothing;
    return html`
      <button class="icon-button" aria-label=${this.label} @click=${this.toggle}>
        <hs-icon name="menu"></hs-icon>
      </button>`;
  }
}
