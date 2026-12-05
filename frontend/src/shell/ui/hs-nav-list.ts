/** A navigation list in the style of Home Assistant's Settings page:
 *  `<ha-list-nav>` with `<ha-list-item-button>` rows when both are defined,
 *  a look-alike `<nav><ul><li><button>` otherwise.
 *
 *  Both elements are loaded by the sidebar, asynchronously, on a direct open
 *  too (`docs/claude/ha-components.md`); until then the fallback shows. The
 *  rows are data, not slotted children: `ha-list-nav` registers the items
 *  placed directly inside it, which a re-projected slot would not be.
 *
 *  Emits `hs-item-selected` with `{ id }` (bubbles, composed). */
import { LitElement, html, css, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { tokens } from './tokens';
import { isDefined, whenDefined } from './ha-available';
import type { IconName } from './icons';
import './hs-icon';

const HA_LIST_NAV = 'ha-list-nav';
const HA_LIST_ITEM_BUTTON = 'ha-list-item-button';

/** `supporting`: a second, quieter line. `trailing`: a short value at the
 *  end of the row (an amount), before the chevron. */
export type NavListItem = {
  id: string; label: string; icon?: IconName; supporting?: string; trailing?: string;
};

@customElement('hs-nav-list')
export class HsNavList extends LitElement {
  @property({ attribute: false }) items: ReadonlyArray<NavListItem> = [];
  /** Names the navigation landmark. */
  @property({ type: String }) label: string | null = null;

  private unsubscribes: Array<() => void> = [];

  connectedCallback(): void {
    super.connectedCallback();
    this.unsubscribes = [HA_LIST_NAV, HA_LIST_ITEM_BUTTON]
      .map((name) => whenDefined(name, () => this.requestUpdate()));
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes = [];
  }

  static styles = [tokens, css`
    :host { display: block; }
    ul { list-style: none; margin: 0; padding: 0; }
    .row {
      display: flex; align-items: center; gap: var(--hs-space-4);
      width: 100%; min-height: var(--hs-touch);
      padding: 0 var(--hs-space-4);
      border: none; background: none; color: var(--hs-text);
      font-family: var(--hs-font); font-size: 1rem; text-align: start;
      cursor: pointer;
    }
    .row:hover { background: var(--hs-surface-2); }
    .row:focus-visible {
      background: var(--hs-surface-2);
      outline: 2px solid var(--hs-accent); outline-offset: -2px;
    }
    .row .text { flex: 1; display: flex; flex-direction: column; padding: var(--hs-space-2) 0; }
    .row .supporting, .row .trailing { color: var(--hs-text-2); font-size: 0.875rem; }
    .row hs-icon, ha-list-item-button hs-icon { color: var(--hs-text-2); }
    ha-list-item-button { --ha-row-item-min-height: var(--hs-touch); }
  `];

  private select(id: string): void {
    this.dispatchEvent(new CustomEvent('hs-item-selected', {
      detail: { id }, bubbles: true, composed: true,
    }));
  }

  render() {
    if (isDefined(HA_LIST_NAV) && isDefined(HA_LIST_ITEM_BUTTON)) {
      return html`
        <ha-list-nav aria-label=${this.label ?? nothing}>
          ${this.items.map((item) => html`
            <ha-list-item-button data-id=${item.id} headline=${item.label}
              supporting-text=${item.supporting ?? nothing}
              @click=${() => this.select(item.id)}>
              ${item.icon ? html`<hs-icon slot="start" name=${item.icon}></hs-icon>` : nothing}
              ${item.trailing ? html`<span slot="end">${item.trailing}</span>` : nothing}
              <hs-icon slot="end" name="chevron"></hs-icon>
            </ha-list-item-button>`)}
        </ha-list-nav>`;
    }
    return html`
      <nav aria-label=${this.label ?? nothing}>
        <ul>
          ${this.items.map((item) => html`
            <li>
              <button class="row" data-id=${item.id} @click=${() => this.select(item.id)}>
                ${item.icon ? html`<hs-icon name=${item.icon}></hs-icon>` : nothing}
                <span class="text">
                  <span class="label">${item.label}</span>
                  ${item.supporting ? html`<span class="supporting">${item.supporting}</span>` : nothing}
                </span>
                ${item.trailing ? html`<span class="trailing">${item.trailing}</span>` : nothing}
                <hs-icon name="chevron"></hs-icon>
              </button>
            </li>`)}
        </ul>
      </nav>`;
  }
}
