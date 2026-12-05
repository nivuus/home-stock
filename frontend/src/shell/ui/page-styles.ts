/** The page frame shared by the four tab screens (list, stock, shopping,
 *  more), so that they line up instead of each picking its own width.
 *
 *  Narrow: one column of cards, 600 px at most, centred — Home Assistant's
 *  Settings page. Wide (`large`, reflected by the screen): the frame grows to
 *  1040 px, the width of HA's config pages (`ha-config-section`), and a
 *  `.cards` container flows its cards in two columns instead of leaving two
 *  thirds of the screen empty.
 *
 *  A grid, not CSS columns: columns pack better but rebalance on every
 *  height change, so ticking a line in the list or opening a put-away row
 *  made cards hop from one column to the other under the pointer. A grid
 *  keeps each card in its place; a card moves only when one before it
 *  leaves. Chrome 100 (the kitchen tablet) supports it.
 */
import { css } from 'lit';

export const pageStyles = css`
  :host {
    display: block; box-sizing: border-box;
    max-width: 600px; margin: 0 auto;
    /* Room under the last card for the floating Scan button. */
    padding: var(--hs-space-3) var(--hs-space-3) calc(var(--hs-touch) + var(--hs-space-6));
  }
  /* The bottom padding stays: a wide TOUCH screen (the kitchen tablet in
     landscape) keeps the floating Scan button. */
  :host([large]) {
    max-width: 1040px;
    padding: var(--hs-space-4) var(--hs-space-4) calc(var(--hs-touch) + var(--hs-space-6));
  }
  :host([large]) .cards {
    display: grid; grid-template-columns: 1fr 1fr;
    column-gap: var(--hs-space-4); align-items: start;
  }
  :host([large]) .cards > * { min-width: 0; }
`;
