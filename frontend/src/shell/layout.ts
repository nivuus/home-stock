/** The panel's frame: the Home Assistant style header on top, the content,
 *  the four tabs at the bottom — in the header on desktop, as HA does. Rendered into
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
  /** Desktop (HA not narrow, and a mouse): the tabs go in the header, the
   *  scan becomes its icon button. A wide touch screen keeps the bottom bar.
   *  Independent of `large`, which is the content's width. */
  headerTabs: boolean;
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
    <div class="coquille">
      ${v.fullScreen || v.headerTabs ? nothing : html`
      <hs-nav-bar class="navigation" .current=${v.current} .tab=${v.tab}
        .badges=${v.badges} .action=${v.action}
        @onglet-choisi=${v.on.tab} @action-primaire=${v.on.action}></hs-nav-bar>`}
      <div class="column">
        <hs-header .current=${v.current} .hass=${v.hass} .narrow=${v.narrow}
          .wide=${v.headerTabs} .action=${v.fullScreen ? null : v.action}
          .pending=${v.pending} .error=${v.error}
          @action-primaire=${v.on.action}
          @back-requested=${v.on.back} @error-acknowledged=${v.on.errorAcknowledged}>
          ${v.headerTabs && !v.fullScreen ? html`
          <hs-nav-bar slot="tabs" top .current=${v.current} .tab=${v.tab}
            .badges=${v.badges} @onglet-choisi=${v.on.tab}></hs-nav-bar>` : nothing}
        </hs-header>
        <main class="contenu">${v.content}</main>
      </div>
    </div>`;
}

export const shellStyles = css`
  :host { display: block; height: 100%; background: var(--hs-surface-2); }
  /* DOM order: the bar BEFORE the column; column-reverse puts it back at the
     bottom without leaving its DOM place — no dvh nor :has(), absent from
     Chrome 100 (the kitchen tablet). */
  .coquille { display: flex; flex-direction: column-reverse; height: 100%; }
  .column { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .contenu { flex: 1; overflow-y: auto; }
  .navigation { flex: 0 0 auto; }
`;
