import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/shell/header';

afterEach(() => { document.body.innerHTML = ''; });

async function monter(props: Record<string, unknown> = {}) {
  const el = document.createElement('hs-header') as HTMLElement
    & { updateComplete: Promise<unknown> } & Record<string, unknown>;
  // `narrow`: the phone and the kitchen tablet, where Home Assistant hides
  // its sidebar and the menu button is what opens it.
  Object.assign(el, { current: 'liste', pending: 0, error: null, narrow: true }, props);
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

async function rendu(el: Element): Promise<ShadowRoot> {
  await (el as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
  return el.shadowRoot!;
}

describe('en-tête', () => {
  it('porte le titre de l’écran, en français', async () => {
    const el = await monter({ current: 'equipements' });
    expect(el.shadowRoot!.querySelector('.titre')!.textContent!.trim()).toBe('Équipements');
  });

  it('montre le bouton de menu à la racine d’un onglet, et pas de ←', async () => {
    for (const current of ['liste', 'stock', 'courses', 'plus']) {
      document.body.innerHTML = '';
      const el = await monter({ current });
      expect(el.shadowRoot!.querySelector('hs-menu-button'), current).not.toBeNull();
      expect(el.shadowRoot!.querySelector('hs-back-button'), current).toBeNull();
    }
  });

  it('montre la ← sur une sous-page, et pas de menu', async () => {
    for (const current of ['reglages', 'recette', 'fiche']) {
      document.body.innerHTML = '';
      const el = await monter({ current });
      expect(el.shadowRoot!.querySelector('hs-back-button'), current).not.toBeNull();
      expect(el.shadowRoot!.querySelector('hs-menu-button'), current).toBeNull();
    }
  });

  it('émet la demande de retour', async () => {
    const el = await monter({ current: 'reglages' });
    const recu = vi.fn();
    el.addEventListener('back-requested', recu);
    const retour = el.shadowRoot!.querySelector('hs-back-button')!;
    (await rendu(retour)).querySelector('button')!.click();
    expect(recu).toHaveBeenCalledTimes(1);
  });

  it('passe hass et narrow au bouton de menu', async () => {
    const hass = { dockedSidebar: 'docked' };
    const el = await monter({ current: 'liste', hass, narrow: true });
    const menu = el.shadowRoot!.querySelector('hs-menu-button') as unknown as Record<string, unknown>;
    expect(menu.hass).toBe(hass);
    expect(menu.narrow).toBe(true);
  });

  it('n’a plus de ligne secondaire de famille', async () => {
    const el = await monter({ current: 'reglages' });
    expect(el.shadowRoot!.querySelector('.sous-nav')).toBeNull();
    expect(el.shadowRoot!.querySelectorAll('nav')).toHaveLength(0);
  });

  it('montre le nombre d’écritures en attente, et rien à zéro', async () => {
    const avec = await monter({ pending: 2 });
    expect(avec.shadowRoot!.querySelector('.attente')!.textContent).toContain('2');
    document.body.innerHTML = '';
    const sans = await monter({ pending: 0 });
    expect(sans.shadowRoot!.querySelector('.attente')).toBeNull();
  });

  it('porte la bannière de refus et son accusé de réception', async () => {
    const el = await monter({ error: 'Stock insuffisant' });
    expect(el.shadowRoot!.querySelector('.erreur')!.textContent)
      .toContain('Stock insuffisant');
    const recu = vi.fn();
    el.addEventListener('error-acknowledged', recu);
    (el.shadowRoot!.querySelector('.fermer-erreur') as HTMLElement).click();
    expect(recu).toHaveBeenCalledTimes(1);
  });

  it('annonce la bannière comme une alerte', async () => {
    const el = await monter({ error: 'Stock insuffisant' });
    expect(el.shadowRoot!.querySelector('.erreur')!.getAttribute('role')).toBe('alert');
  });
});
