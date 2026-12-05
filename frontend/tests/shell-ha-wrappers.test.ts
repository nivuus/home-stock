import { afterEach, describe, expect, it, vi } from 'vitest';
import { pendingCountForTests, resetForTests } from '../src/shell/ui/ha-available';
import '../src/shell/ui/hs-menu-button';
import '../src/shell/ui/hs-back-button';
import '../src/shell/ui/hs-nav-list';

afterEach(() => {
  document.body.innerHTML = '';
  resetForTests();
});

type Monte = HTMLElement & { updateComplete: Promise<unknown> } & Record<string, unknown>;

async function monter(balise: string, props: Record<string, unknown> = {}): Promise<Monte> {
  const el = document.createElement(balise) as Monte;
  Object.assign(el, props);
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

function styleDe(el: Element): string {
  const ctor = el.constructor as unknown as { styles: Array<{ cssText: string }> };
  return ctor.styles.map((s) => s.cssText).join('');
}

const ITEMS = [
  { id: 'planning', label: 'Planning', icon: 'calendar' },
  { id: 'recettes', label: 'Recettes', icon: 'recipe' },
];

// The fallback tests come FIRST: `customElements.define('ha-…')` below cannot
// be undone, and once defined `whenDefined` short-circuits (see
// shell-enveloppes.test.ts for the same ordering).
describe('replis, sans Home Assistant (la tablette de la cuisine)', () => {
  it('se désabonnent tous au démontage', async () => {
    const avant = pendingCountForTests();
    for (const balise of ['hs-menu-button', 'hs-back-button', 'hs-nav-list']) {
      const el = await monter(balise, { narrow: true, items: ITEMS });
      el.remove();
    }
    expect(pendingCountForTests()).toBe(avant);
  });

  it('hs-menu-button : un bouton qui émet hass-toggle-menu hors du shadow DOM', async () => {
    const el = await monter('hs-menu-button', { narrow: true });
    const recu = vi.fn();
    document.body.addEventListener('hass-toggle-menu', recu);
    try {
      const bouton = el.shadowRoot!.querySelector('button')!;
      expect(bouton.getAttribute('aria-label')).toBeTruthy();
      bouton.click();
      expect(recu).toHaveBeenCalledTimes(1);
      const evenement = recu.mock.calls[0][0] as Event;
      expect(evenement.bubbles).toBe(true);
      expect(evenement.composed).toBe(true);
    } finally {
      document.body.removeEventListener('hass-toggle-menu', recu);
    }
  });

  it('hs-menu-button : caché quand la barre latérale de HA est déjà visible', async () => {
    // Same rule as ha-menu-button: shown when narrow, or when the user set
    // the sidebar to always hidden.
    const large = await monter('hs-menu-button', { narrow: false, hass: { dockedSidebar: 'docked' } });
    expect(large.shadowRoot!.querySelector('button')).toBeNull();
    const masquee = await monter('hs-menu-button',
      { narrow: false, hass: { dockedSidebar: 'always_hidden' } });
    expect(masquee.shadowRoot!.querySelector('button')).not.toBeNull();
    // Kiosk mode hides it, as it hides ha-menu-button.
    const kiosque = await monter('hs-menu-button', { narrow: true, hass: { kioskMode: true } });
    expect(kiosque.shadowRoot!.querySelector('button')).toBeNull();
  });

  it('hs-back-button : un bouton nommé, à la cible tactile de la tablette', async () => {
    const el = await monter('hs-back-button', { label: 'Retour' });
    const bouton = el.shadowRoot!.querySelector('button')!;
    expect(bouton.getAttribute('aria-label')).toBe('Retour');
    expect(styleDe(el)).toContain('min-width: var(--hs-touch)');
    const surClic = vi.fn();
    el.addEventListener('click', surClic);
    bouton.click();
    expect(surClic).toHaveBeenCalledTimes(1);
  });

  it('hs-nav-list : une liste de boutons qui émet l’entrée choisie', async () => {
    const el = await monter('hs-nav-list', { items: ITEMS, label: 'Cuisine' });
    expect(el.shadowRoot!.querySelector('nav')!.getAttribute('aria-label')).toBe('Cuisine');
    const boutons = el.shadowRoot!.querySelectorAll('li > button');
    expect(Array.from(boutons).map((b) => b.textContent!.trim())).toEqual(['Planning', 'Recettes']);
    const recu = vi.fn();
    el.addEventListener('hs-item-selected', (e) => recu((e as CustomEvent).detail));
    (boutons[1] as HTMLButtonElement).click();
    expect(recu).toHaveBeenCalledWith({ id: 'recettes' });
    expect(styleDe(el)).toContain('min-height: var(--hs-touch)');
    // Keyboard focus stays visible, with the panel's icon-button ring.
    expect(styleDe(el)).toContain('outline: 2px solid var(--hs-accent); outline-offset: -2px;');
    expect(styleDe(el)).not.toContain('outline: none');
  });
});

describe('avec les éléments de Home Assistant', () => {
  it('hs-menu-button rend ha-menu-button, qui décide seul de sa visibilité', async () => {
    customElements.define('ha-menu-button', class extends HTMLElement {});
    const el = await monter('hs-menu-button', { narrow: false });
    expect(el.shadowRoot!.querySelector('ha-menu-button')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('button')).toBeNull();
  });

  it('hs-back-button rend ha-icon-button-arrow-prev avec son libellé', async () => {
    customElements.define('ha-icon-button-arrow-prev', class extends HTMLElement {});
    const el = await monter('hs-back-button', { label: 'Retour' });
    const ha = el.shadowRoot!.querySelector('ha-icon-button-arrow-prev') as unknown as { label: string };
    expect(ha).not.toBeNull();
    expect(ha.label).toBe('Retour');
  });

  it('hs-nav-list attend les DEUX éléments de liste avant de les rendre', async () => {
    customElements.define('ha-list-nav', class extends HTMLElement {});
    const seul = await monter('hs-nav-list', { items: ITEMS });
    expect(seul.shadowRoot!.querySelector('ha-list-nav')).toBeNull();

    customElements.define('ha-list-item-button', class extends HTMLElement {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    await seul.updateComplete;
    const rangees = seul.shadowRoot!.querySelectorAll('ha-list-nav > ha-list-item-button');
    expect(Array.from(rangees).map((r) => r.getAttribute('headline'))).toEqual(['Planning', 'Recettes']);
    const recu = vi.fn();
    seul.addEventListener('hs-item-selected', (e) => recu((e as CustomEvent).detail));
    (rangees[0] as HTMLElement).click();
    expect(recu).toHaveBeenCalledWith({ id: 'planning' });
  });
});
