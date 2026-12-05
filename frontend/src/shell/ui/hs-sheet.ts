/** A bottom sheet, modal, like the entity dialog Home Assistant opens on a
 *  phone: a scrim over the whole page and a panel anchored at the bottom.
 *
 *  Always our own markup, never `ha-bottom-sheet` / `ha-adaptive-dialog`.
 *  `docs/claude/ha-components.md` lists both as defined only after a
 *  Lovelace visit, so the kitchen tablet, which opens `/home-stock`
 *  directly, never has them. Where they exist they wrap Web Awesome's
 *  `wa-drawer`, a native `<dialog>` driven by private state and a `@consume`d
 *  HA context (source at tag 20261028.8): the same non-public contract
 *  `hs-button` declines to marry, and `<dialog>` is ruled out for Chrome 100
 *  anyway. The colours and radius read HA's own sheet variables, so it looks
 *  like theirs under any theme.
 *
 *  Positioned with `position: fixed` and four sides (no `inset`, no `dvh`:
 *  Chrome 100). Covers the whole viewport, the navigation bar and the Scan
 *  button included, as HA's dialogs do.
 *
 *  Keyboard and screen readers: `role="dialog"` with `aria-modal`, named by
 *  `label`; the first control takes the focus on open; Tab and Shift+Tab
 *  cycle inside (no `inert` on Chrome 100, so the trap is ours); Escape and
 *  a tap on the scrim emit `sheet-close`. The owner decides what closing
 *  means and where the focus goes back.
 *
 *  History: on connect the sheet asks the panel for an entry of its own
 *  (`hs-overlay-open`, answered with `Navigator.pushOverlay`), so the
 *  system back closes it (`sheet-close` again) instead of leaving the
 *  screen. Whatever unmounts it (Escape, the scrim, a write, a navigation)
 *  gives that entry back on disconnect. With no panel above (a test, the
 *  render checker), nobody answers and the sheet works as before. */
import { LitElement, html, css } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { tokens } from './tokens';
import type { OverlayHandle } from '../navigation';

/** `hs-overlay-open`'s detail: the panel sets `handle`, the sheet keeps it. */
export type OverlayRequest = { dismiss: () => void; handle?: OverlayHandle };

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]),'
  + ' textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** The element that really holds the focus, through every shadow root. */
function deepActiveElement(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

@customElement('hs-sheet')
export class HsSheet extends LitElement {
  /** The dialog's accessible name. */
  @property({ type: String }) label = '';

  @query('slot') private slotElement!: HTMLSlotElement;

  /** The sheet's history entry, while it has one. */
  private overlay?: OverlayHandle;

  connectedCallback(): void {
    super.connectedCallback();
    const request: OverlayRequest = {
      // The system back already took the entry: only the sheet is left.
      dismiss: () => { this.overlay = undefined; this.close(); },
    };
    this.dispatchEvent(new CustomEvent<OverlayRequest>('hs-overlay-open', {
      detail: request, bubbles: true, composed: true,
    }));
    this.overlay = request.handle;
    // On the document, not on the sheet: a control that disappears (the
    // first tap of a two-tap gesture replaced by its confirmation) leaves
    // the focus on <body>, and the next Tab must still come back inside.
    document.addEventListener('keydown', this.onKeydown);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener('keydown', this.onKeydown);
    this.overlay?.close();
    this.overlay = undefined;
  }

  protected firstUpdated(): void {
    this.focusables()[0]?.focus();
  }

  /** The slotted controls, in document order. Plain elements only: a
   *  control inside another component's shadow root is not seen, so the
   *  sheet's content uses native buttons and inputs. */
  private focusables(): HTMLElement[] {
    const found: HTMLElement[] = [];
    for (const element of this.slotElement?.assignedElements({ flatten: true }) ?? []) {
      if (element.matches(FOCUSABLE)) found.push(element as HTMLElement);
      found.push(...Array.from(element.querySelectorAll<HTMLElement>(FOCUSABLE)));
    }
    return found;
  }

  private close(): void {
    this.dispatchEvent(new CustomEvent('sheet-close'));
  }

  private onKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = this.focusables();
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const active = deepActiveElement();
    const inside = active !== null && items.includes(active as HTMLElement);
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  };

  static styles = [tokens, css`
    .scrim {
      position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 10;
      background: var(--ha-bottom-sheet-scrim-color,
        var(--mdc-dialog-scrim-color, rgba(0, 0, 0, 0.32)));
      touch-action: none;
    }
    .panel {
      position: fixed; right: 0; bottom: 0; left: 0; z-index: 11;
      box-sizing: border-box;
      max-width: var(--ha-bottom-sheet-max-width, 600px);
      max-height: 90vh;
      margin: 0 auto;
      overflow-y: auto; overscroll-behavior: contain;
      padding: var(--hs-space-2) var(--hs-space-4)
        calc(var(--hs-space-4) + env(safe-area-inset-bottom, 0px));
      border-radius: var(--ha-bottom-sheet-border-radius, 28px)
        var(--ha-bottom-sheet-border-radius, 28px) 0 0;
      background: var(--ha-bottom-sheet-surface-background,
        var(--ha-dialog-surface-background, var(--hs-surface)));
      color: var(--hs-text);
      box-shadow: 0 -2px 10px rgba(0, 0, 0, 0.2);
      animation: rise 200ms ease-out;
    }
    .handle {
      width: 32px; height: 4px; margin: 0 auto var(--hs-space-3);
      border-radius: 2px; background: var(--hs-text-2); opacity: 0.4;
    }
    @keyframes rise {
      from { transform: translateY(100%); }
      to { transform: translateY(0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .panel { animation: none; }
    }
  `];

  render() {
    return html`
      <div class="scrim" @click=${() => this.close()}></div>
      <div class="panel" role="dialog" aria-modal="true" aria-label=${this.label}>
        <div class="handle" aria-hidden="true"></div>
        <slot></slot>
      </div>`;
  }
}
