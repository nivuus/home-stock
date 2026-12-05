/** The round, borderless icon button of the Home Assistant header
 *  (`ha-icon-button`), drawn with our tokens for the wrappers' fallbacks.
 *  62 px rather than HA's 48: the kitchen tablet's touch target wins. */
import { css } from 'lit';

export const iconButtonStyles = css`
  .icon-button {
    display: inline-flex; align-items: center; justify-content: center;
    min-height: var(--hs-touch); min-width: var(--hs-touch);
    padding: 0; border: none; border-radius: 50%;
    background: none; color: inherit; cursor: pointer;
    font-family: var(--hs-font);
  }
  .icon-button:focus-visible { outline: 2px solid var(--hs-accent); outline-offset: -2px; }
`;
