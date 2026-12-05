/** The header's ← : `<ha-icon-button-arrow-prev>` when Home Assistant has
 *  defined it, a look-alike `<button>` otherwise. The element only exists
 *  after a Lovelace visit (`docs/claude/ha-components.md`).
 *
 *  The wrapper emits nothing of its own: the native `click` of either branch
 *  crosses the shadow boundary to whoever listens on `<hs-back-button>`.
 *  Like HA, the fallback arrow points right in a right-to-left document. */
import { LitElement, html, css } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './tokens';
import { iconButtonStyles } from './icon-button-styles';
import { isDefined, whenDefined } from './ha-available';
import './hs-icon';

const HA_ARROW_PREV = 'ha-icon-button-arrow-prev';

@customElement('hs-back-button')
export class HsBackButton extends LitElement {
  @property({ type: String }) label = 'Retour';

  private unsubscribe?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = whenDefined(HA_ARROW_PREV, () => this.requestUpdate());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  static styles = [tokens, iconButtonStyles, css`
    :host { display: inline-flex; }
    .rtl hs-icon { transform: scaleX(-1); }
  `];

  render() {
    if (isDefined(HA_ARROW_PREV)) {
      return html`<ha-icon-button-arrow-prev .label=${this.label}></ha-icon-button-arrow-prev>`;
    }
    // Read the way HA reads it (`document.dir`); `:dir()` is not in Chrome 100.
    const rtl = document.dir === 'rtl';
    return html`
      <button class="icon-button ${rtl ? 'rtl' : ''}" aria-label=${this.label}>
        <hs-icon name="back"></hs-icon>
      </button>`;
  }
}
