/** A loading indicator: `<ha-spinner>` when Home Assistant has defined it,
 *  a CSS ring otherwise.
 *
 *  `ha-spinner` is loaded by the sidebar on a direct open too, but
 *  asynchronously (`docs/claude/ha-components.md`), so the fallback shows
 *  first. Its colours are the ones HA gives `ha-spinner`: the primary colour
 *  on a divider-coloured track.
 *
 *  The accessible name lives on the HOST (`role="progressbar"` and
 *  `aria-label`), the one node the accessibility tree sees whichever branch
 *  renders; HA's own inner progress bar is hidden so it is not announced
 *  twice. */
import { LitElement, html, css } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './tokens';
import { isDefined, whenDefined } from './ha-available';

const HA_SPINNER = 'ha-spinner';

@customElement('hs-spinner')
export class HsSpinner extends LitElement {
  @property({ type: String }) label = 'Chargement…';

  private unsubscribe?: () => void;

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribe = whenDefined(HA_SPINNER, () => this.requestUpdate());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  willUpdate(): void {
    this.setAttribute('role', 'progressbar');
    this.setAttribute('aria-label', this.label);
  }

  static styles = [tokens, css`
    :host { display: inline-flex; width: 28px; height: 28px; }
    ha-spinner { --ha-spinner-size: 28px; }
    .repli {
      box-sizing: border-box; width: 100%; height: 100%;
      border-radius: 50%;
      border: 4px solid var(--hs-divider);
      border-block-start-color: var(--hs-accent);
      animation: spin 1s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .repli { animation-duration: 3s; } }
  `];

  render() {
    if (isDefined(HA_SPINNER)) {
      return html`<ha-spinner size="small" aria-hidden="true"></ha-spinner>`;
    }
    return html`<span class="repli"></span>`;
  }
}
