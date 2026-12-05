/** The panel's frame: the Home Assistant style header on top, the content,
 *  the four tabs at the bottom (a rail on the left when wide), and the
 *  leave-confirmation overlay. Rendered into the panel's own shadow root, so
 *  the header and the bar stay its direct children. */
import { css, html, nothing, type TemplateResult } from 'lit';
import type { Hass } from '../connexion';
import type { Ecran, TabId } from './destinations';
import type { IconName } from './ui/icons';
import './nav-bar';
import './header';

export type ShellView = {
  current: Ecran;
  /** The highlighted tab: the opener's, for a contextual screen. */
  tab: TabId;
  hass: Hass;
  narrow: boolean;
  large: boolean;
  pending: number;
  error: string | null;
  badges: Partial<Record<TabId, number>>;
  action: { icon: IconName; label: string; text: string } | null;
  /** The screen takes the whole height: no tab bar (the item sheet, whose
   *  screen belongs to the camera). The header stays: it is the way out. */
  fullScreen: boolean;
  content: TemplateResult | typeof nothing;
  /** Shown OVER the content, never instead of it (see `shellStyles`). */
  overlay: TemplateResult | typeof nothing;
  on: {
    tab: (e: CustomEvent<{ tab: TabId }>) => void;
    action: () => void;
    back: () => void;
    errorAcknowledged: () => void;
  };
};

export function renderShell(v: ShellView): TemplateResult {
  return html`
    <div class="coquille ${v.large ? 'large' : ''}">
      ${v.fullScreen ? nothing : html`
      <hs-nav-bar class="navigation" .current=${v.current} .tab=${v.tab} .rail=${v.large}
        .badges=${v.badges} .action=${v.action}
        @onglet-choisi=${v.on.tab} @action-primaire=${v.on.action}></hs-nav-bar>`}
      <div class="column">
        <hs-header .current=${v.current} .hass=${v.hass} .narrow=${v.narrow}
          .pending=${v.pending} .error=${v.error}
          @back-requested=${v.on.back} @error-acknowledged=${v.on.errorAcknowledged}></hs-header>
        <main class="contenu">${v.content}</main>
      </div>
      <!-- OVER the content, never instead of it: the screen underneath stays
           MOUNTED, so the put-away screen keeps the locations typed by hand
           (local state of home-stock-rangement) when the user picks « stay ». -->
      ${v.overlay}
    </div>`;
}

// One single-line string per message: French UI text stays out of the
// template's continuation lines.
const LEAVE_WARNING =
  'Des articles rapportés seuls n’ont pas encore été rangés : ils seront perdus si vous quittez maintenant.';
const LEAVE_CONFIRM = 'Quitter quand même';
const LEAVE_CANCEL = 'Rester ici';

/** The two-tap leave confirmation of the put-away screen. Not
 *  `window.confirm`: its touch targets, contrast and language are not ours,
 *  and where system popups are off (Fully Kiosk) it silently returns
 *  `undefined`. */
export function renderLeaveConfirmation(onConfirm: () => void, onCancel: () => void): TemplateResult {
  return html`
    <div class="confirmation-quitter-rangement">
      <p>${LEAVE_WARNING}</p>
      <button class="confirm-leave" @click=${onConfirm}>${LEAVE_CONFIRM}</button>
      <button class="cancel-leave" @click=${onCancel}>${LEAVE_CANCEL}</button>
    </div>`;
}

export const shellStyles = css`
  :host { display: block; height: 100%; background: var(--hs-surface-2); }
  /* DOM order: the bar BEFORE the column, so the rail sits on the left in a
     row. In column-reverse the bar goes back to the bottom without leaving
     its DOM place — tab order intact, and no dvh nor :has(), absent from
     Chrome 100 (the kitchen tablet). position: relative carries the
     overlay. */
  .coquille { position: relative; display: flex; flex-direction: column-reverse; height: 100%; }
  .coquille.large { flex-direction: row; }
  .column { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .contenu { flex: 1; overflow-y: auto; }
  .navigation { flex: 0 0 auto; }
  .ranger { display: block; margin: var(--hs-space-3); }
  /* An opaque overlay that ALSO covers the bar: while a leave is armed, no
     other destination is a tap away. No native dialog (Chrome 100), no
     inset either: the four sides say it just as well. */
  .confirmation-quitter-rangement {
    position: absolute; top: 0; right: 0; bottom: 0; left: 0; z-index: 2;
    display: flex; flex-direction: column; justify-content: center;
    gap: var(--hs-space-2);
    padding: var(--hs-space-3);
    background: var(--hs-surface); color: var(--hs-text);
  }
  .confirmation-quitter-rangement p { margin: 0; }
  .confirm-leave, .cancel-leave {
    min-height: var(--hs-touch); width: 100%;
    border-radius: var(--hs-radius-s); border: none; font-size: 0.95rem;
    font-family: var(--hs-font); cursor: pointer;
  }
  /* A border, not a fill: no text holds 4.5:1 on --hs-danger under the
     default HA theme (spec § 6.1 ter). Two taps protect this gesture, not
     its colour. */
  .confirm-leave {
    background: var(--hs-surface); color: var(--hs-text);
    border: 2px solid var(--hs-danger);
  }
  .cancel-leave { background: var(--hs-accent); color: var(--hs-on-accent); }
`;
