/** The native controls of the panel, drawn like Home Assistant's.
 *
 *  `docs/claude/ha-components.md` decides it: on a direct open (the kitchen
 *  tablet) no HA form field, checkbox, list or alert exists — `ha-input`,
 *  `ha-checkbox`, `ha-switch`, `ha-alert` arrive only with Lovelace, and
 *  `ha-select`, `ha-textarea`, `ha-list-item` never. The native element IS
 *  the rendering there, so it must look like HA's, in every theme. This is
 *  the one sheet that does it; every screen composes it as
 *  `static styles = [tokens, controlStyles, css…]` instead of keeping its
 *  own copy, and `hs-button` draws its own `<button>` with the same rules.
 *
 *  Element rules are wrapped in `:where()`: zero specificity, so a screen's
 *  own class always wins without `!important`. Chrome 100 (the tablet) has
 *  `:where()`, selector lists in `:not()` and `accent-color`; it has neither
 *  `color-mix()`, nor CSS nesting, nor `:has()`, none of which appear here.
 *  Logical properties only, for right-to-left text.
 *
 *  Colour pairs, all checked by `tests/control-styles.test.ts` under HA
 *  light, HA dark and Graphite: text on `--hs-surface-2` (neutral button,
 *  field), `--hs-on-accent` on `--hs-accent` (primary button), text on
 *  `--hs-surface` (danger button, error line: the danger colour is a BORDER,
 *  never a fill under text — `--error-color` sits at 4.29:1 on both sides). */
import { css } from 'lit';

export const controlStyles = css`
  /* --- buttons: HA's filled button metrics, the tablet's touch target --- */
  :where(button) {
    display: inline-flex; align-items: center; justify-content: center;
    gap: var(--hs-space-2);
    box-sizing: border-box;
    min-height: var(--hs-touch);
    padding: 0 var(--hs-space-4);
    border-radius: var(--hs-radius-s);
    border: 1px solid var(--hs-divider);
    background: var(--hs-surface-2); color: var(--hs-text);
    font-family: var(--hs-font); font-size: 1rem; font-weight: 500;
    cursor: pointer;
  }
  :where(button):focus-visible { outline: 2px solid var(--hs-accent); outline-offset: 2px; }
  :where(button):disabled { opacity: 0.5; cursor: default; }
  .hs-primary { background: var(--hs-accent); color: var(--hs-on-accent); border-color: transparent; }
  .hs-neutral { background: var(--hs-surface-2); color: var(--hs-text); border-color: var(--hs-divider); }
  .hs-danger {
    background: var(--hs-surface); color: var(--hs-text);
    border-color: var(--hs-danger); border-width: 2px;
  }
  /* HA's plain button: text only, for secondary actions inside a card. */
  .hs-plain { background: none; color: var(--hs-text); border-color: transparent; }
  .hs-full { width: 100%; }

  /* --- fields: the filled look of HA's text field --- */
  :where(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea) {
    box-sizing: border-box;
    min-height: var(--hs-touch);
    padding: 0 var(--hs-space-3);
    border: none;
    border-block-end: 1px solid var(--hs-text-2);
    border-radius: var(--hs-radius-s) var(--hs-radius-s) 0 0;
    background: var(--hs-surface-2); color: var(--hs-text);
    font-family: var(--hs-font); font-size: 1rem;
  }
  :where(textarea) { padding-block: var(--hs-space-2); }
  :where(input, select, textarea)::placeholder { color: var(--hs-text-2); opacity: 1; }
  :where(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea):focus-visible {
    outline: none;
    border-block-end: 2px solid var(--hs-accent);
  }
  :where(input[type="checkbox"], input[type="radio"]) {
    accent-color: var(--hs-accent);
    width: 20px; height: 20px; margin: 0;
  }
  /* A labelled field: the label above, quieter, as in HA's forms. */
  .hs-field {
    display: flex; flex-direction: column; gap: var(--hs-space-1);
    color: var(--hs-text-2); font-size: 0.875rem;
  }

  /* --- lists inside a card: HA's list rows --- */
  .hs-list { list-style: none; margin: 0; padding: 0; }
  .hs-row {
    display: flex; align-items: center; gap: var(--hs-space-3);
    box-sizing: border-box;
    min-height: var(--hs-touch);
    padding: var(--hs-space-2) var(--hs-space-4);
  }
  .hs-row + .hs-row { border-block-start: 1px solid var(--hs-divider); }
  .hs-secondary { color: var(--hs-text-2); font-size: 0.875rem; }

  /* --- headings, cards' insides, messages --- */
  .hs-section-title {
    margin: var(--hs-space-4) var(--hs-space-2) var(--hs-space-2);
    color: var(--hs-text-2);
    font-size: 0.875rem; font-weight: 500;
  }
  .hs-card-content { padding: var(--hs-space-4); }
  .hs-card-actions {
    display: flex; flex-wrap: wrap; gap: var(--hs-space-2); justify-content: flex-end;
    padding: var(--hs-space-2) var(--hs-space-4);
    border-block-start: 1px solid var(--hs-divider);
  }
  .hs-error {
    color: var(--hs-text);
    border-inline-start: 3px solid var(--hs-danger);
    padding-inline-start: var(--hs-space-2);
  }
  .hs-empty { color: var(--hs-text-2); text-align: center; padding: var(--hs-space-5) var(--hs-space-4); }
`;
