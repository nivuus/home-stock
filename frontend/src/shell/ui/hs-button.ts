/** Un bouton. Trois variantes seulement — c'est assez pour tout le panneau, et
 *  chacune porte SA paire fond/texte : jamais un `#fff` en dur sur une couleur
 *  de thème, qui donnerait 2,38:1 sous Graphite (primaire orange).
 *
 *  Contrairement à `hs-card` et `hs-icon`, PAS d'enveloppe autour de `ha-button`
 *  : vérifié dans le bundle HA 2026.8.2 (chunk `52345.8a897507db31c9f9.js`),
 *  `ha-button` peint son fond sur un `.button` interne à SON shadow DOM, piloté
 *  par ses propres attributs `appearance`/`variant` (défaut `variant = "brand"`)
 *  via des variables `--wa-color-*`/`--button-color-*`. Une classe posée sur
 *  l'hôte ne touche jamais ce `.button` interne : la variante serait invisible
 *  dès que HA est chargé — un bouton « danger » sans rien de dangereux à
 *  l'œil, la même panne silencieuse que le `label` muet de `ha-svg-icon`.
 *  Épouser cette API interne nous lierait à un contrat non public, qui a déjà
 *  changé une fois (mwc → Web Awesome). On rend donc TOUJOURS notre `<button>`
 *  ; il tire ses couleurs des mêmes jetons HA, donc il a déjà l'air natif. */
import { LitElement, html, css } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './tokens';
import { controlStyles } from './control-styles';

@customElement('hs-button')
export class HsButton extends LitElement {
  @property({ type: String }) variant: 'primary' | 'neutral' | 'danger' = 'neutral';
  @property({ type: Boolean, reflect: true }) disabled = false;
  /** Occupe toute la largeur disponible. */
  @property({ type: Boolean }) full = false;

  /** The look is `controlStyles`, the sheet the screens' native buttons
   *  share: one definition of a panel button, not two copies. */
  static styles = [tokens, controlStyles, css`
    :host { display: inline-block; }
    :host([disabled]) { pointer-events: none; opacity: 0.5; }
  `];

  render() {
    const classes = `hs-${this.variant}${this.full ? ' hs-full' : ''}`;
    return html`<button class=${classes} ?disabled=${this.disabled}>
      <slot></slot>
    </button>`;
  }
}
