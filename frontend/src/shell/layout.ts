/** The panel's frame: the Home Assistant style header on top, the content,
 *  the four tabs at the bottom (a rail on the left when wide). Rendered into
 *  the panel's own shadow root, so the header and the bar stay its direct
 *  children. */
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
    </div>`;
}

export const shellStyles = css`
  :host { display: block; height: 100%; background: var(--hs-surface-2); }
  /* DOM order: the bar BEFORE the column, so the rail sits on the left in a
     row. In column-reverse the bar goes back to the bottom without leaving
     its DOM place — tab order intact, and no dvh nor :has(), absent from
     Chrome 100 (the kitchen tablet). */
  .coquille { display: flex; flex-direction: column-reverse; height: 100%; }
  .coquille.large { flex-direction: row; }
  .column { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .contenu { flex: 1; overflow-y: auto; }
  .navigation { flex: 0 0 auto; }
`;
