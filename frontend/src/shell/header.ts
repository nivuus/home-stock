/** The Home Assistant style header: the sidebar menu button at a tab root,
 *  the ← on a sub-page, the title, and the two indicators — writes waiting
 *  in the offline queue, and the server's last refusal. */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './ui/tokens';
import './ui/hs-icon';
import './ui/hs-menu-button';
import './ui/hs-back-button';
import { destinationOf, type Ecran } from './destinations';
import type { Hass } from '../connexion';

@customElement('hs-header')
export class HsHeader extends LitElement {
  @property({ attribute: false }) current: Ecran = 'liste';
  /** Passed through to the menu button, which reads the sidebar mode. */
  @property({ attribute: false }) hass?: Hass;
  @property({ type: Boolean }) narrow = false;
  @property({ type: Number }) pending = 0;
  /** The server's message, already in French: never reworded. */
  @property({ attribute: false }) error: string | null = null;

  static styles = [tokens, css`
    :host { display: block; }
    /* HA's toolbar: --app-header-* with the card colours as fallback, so a
       theme that styles HA's own header styles this one too. */
    .barre {
      display: flex; align-items: center; gap: var(--hs-space-1);
      min-height: var(--hs-touch);
      padding: 0 var(--hs-space-1);
      background: var(--app-header-background-color, var(--hs-surface));
      color: var(--app-header-text-color, var(--hs-text));
      border-bottom: var(--app-header-border-bottom, 1px solid var(--hs-divider));
    }
    .titre {
      flex: 1; margin-inline-start: var(--hs-space-3);
      font-size: 1.25rem; font-weight: 400;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .attente {
      display: inline-flex; align-items: center; gap: var(--hs-space-1);
      padding-inline-end: var(--hs-space-3);
      font-size: 0.85rem;
    }
    /* No red fill under this text: --error-color is #db4437 under the
       default HA theme, where white and black text both give 4.29:1 —
       under the threshold. Danger goes through the border and the icon;
       the text keeps 17:1. See spec § 6.1 ter. */
    .erreur {
      display: flex; align-items: center; gap: var(--hs-space-2);
      margin: 0; padding: var(--hs-space-2) var(--hs-space-3);
      background: var(--hs-surface); color: var(--hs-text);
      border-left: 4px solid var(--hs-danger);
      border-bottom: 1px solid var(--hs-divider);
      font-size: 0.9rem;
    }
    .erreur hs-icon { color: var(--hs-danger); flex: 0 0 auto; }
    .message-erreur { flex: 1; }
    .fermer-erreur {
      min-height: var(--hs-touch); min-width: var(--hs-touch);
      border: 1px solid var(--hs-divider); border-radius: var(--hs-radius-s);
      background: var(--hs-surface-2); color: var(--hs-text);
      font-weight: 600; cursor: pointer;
      font-family: var(--hs-font);
    }
  `];

  private back = (): void => {
    this.dispatchEvent(new CustomEvent('back-requested', { bubbles: true, composed: true }));
  };

  render() {
    const destination = destinationOf(this.current);
    return html`
      <div class="barre">
        ${destination.root
          ? html`<hs-menu-button .hass=${this.hass} .narrow=${this.narrow}></hs-menu-button>`
          : html`<hs-back-button label="Retour" @click=${this.back}></hs-back-button>`}
        <span class="titre">${destination.label}</span>
        ${this.pending > 0 ? html`
          <span class="attente">
            <hs-icon name="clock"></hs-icon>${this.pending} en attente
          </span>` : nothing}
      </div>
      ${this.error ? html`
        <p class="erreur" role="alert">
          <hs-icon name="alert"></hs-icon>
          <span class="message-erreur">${this.error}</span>
          <button class="fermer-erreur" @click=${() => this.dispatchEvent(
            new CustomEvent('error-acknowledged', { bubbles: true, composed: true }))}>OK</button>
        </p>` : nothing}`;
  }
}
