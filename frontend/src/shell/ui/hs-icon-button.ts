/** A round icon button: `<ha-icon-button>` when Home Assistant has defined
 *  it, a look-alike `<button>` otherwise.
 *
 *  `ha-icon-button` is loaded by the sidebar on a direct open too, but
 *  asynchronously (`docs/claude/ha-components.md`): the kitchen tablet first
 *  paints the fallback, then switches. In HA 2026.11 (frontend 20261028.8)
 *  the element takes `path`, `label` and `disabled`, draws the path with
 *  `ha-svg-icon` and sizes itself from `--ha-icon-button-size` (48 px by
 *  default), set here to the tablet's 62 px touch target.
 *
 *  The icon is drawn in `currentColor` in both branches, so an owner tints
 *  it by setting `color` on the host. The wrapper emits nothing of its own:
 *  the native `click` of either branch crosses the shadow boundary. */
import { LitElement, html, css } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './tokens';
import { iconButtonStyles } from './icon-button-styles';
import { ICON_PATHS, type IconName } from './icons';
import { isDefined, whenDefined } from './ha-available';
import './hs-icon';

const HA_ICON_BUTTON = 'ha-icon-button';

@customElement('hs-icon-button')
export class HsIconButton extends LitElement {
  @property({ type: String }) icon: IconName = 'more';
  /** The accessible name: an icon alone says nothing to a screen reader. */
  @property({ type: String }) label = '';
  @property({ type: Boolean, reflect: true }) disabled = false;

  private unsubscribe?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = whenDefined(HA_ICON_BUTTON, () => this.requestUpdate());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  static styles = [tokens, iconButtonStyles, css`
    :host { display: inline-flex; color: var(--hs-text); }
    /* As hs-button: a disabled host lets no tap through to its listeners. */
    :host([disabled]) { pointer-events: none; }
    ha-icon-button { --ha-icon-button-size: var(--hs-touch); }
    .icon-button:hover { background: var(--hs-surface-2); }
    .icon-button:disabled { opacity: 0.5; cursor: default; }
  `];

  render() {
    if (isDefined(HA_ICON_BUTTON)) {
      return html`<ha-icon-button .path=${ICON_PATHS[this.icon]} .label=${this.label}
        .disabled=${this.disabled}></ha-icon-button>`;
    }
    return html`
      <button class="icon-button" aria-label=${this.label} ?disabled=${this.disabled}>
        <hs-icon name=${this.icon}></hs-icon>
      </button>`;
  }
}
