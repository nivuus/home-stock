import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/shell/nav-bar';
import type { TabId } from '../src/shell/destinations';

afterEach(() => { document.body.innerHTML = ''; });

async function monter(props: Record<string, unknown> = {}) {
  const el = document.createElement('hs-nav-bar') as HTMLElement
    & { updateComplete: Promise<unknown> } & Record<string, unknown>;
  Object.assign(el, { current: 'liste', rail: false, badges: {} }, props);
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

describe('barre de navigation', () => {
  it('rend TOUJOURS les quatre onglets, dans l’ordre, y compris celui où l’on est', async () => {
    const el = await monter({ current: 'liste' });
    const boutons = Array.from(el.shadowRoot!.querySelectorAll('.destination'));
    expect(boutons.map((b) => b.getAttribute('data-tab'))).toEqual(['list', 'stock', 'shopping', 'more']);
    expect(boutons.map((b) => b.querySelector('span')!.textContent!.trim()))
      .toEqual(['Liste', 'Stock', 'Courses', 'Plus']);
  });

  it('marque l’onglet courant, et lui seul', async () => {
    const el = await monter({ current: 'stock' });
    const actives = el.shadowRoot!.querySelectorAll('.destination.active');
    expect(actives).toHaveLength(1);
    expect(actives[0].getAttribute('data-tab')).toBe('stock');
    expect(actives[0].getAttribute('aria-current')).toBe('page');
  });

  it('marque l’onglet depuis une SOUS-page, pas seulement depuis la racine', async () => {
    const el = await monter({ current: 'reglages' });
    expect(el.shadowRoot!.querySelector('.destination.active')!
      .getAttribute('data-tab')).toBe('more');
  });

  it('marque l’onglet de l’ouvreur quand on le lui donne : un scan lancé depuis Courses', async () => {
    const el = await monter({ current: 'scanner', tab: 'shopping' });
    const actives = el.shadowRoot!.querySelectorAll('.destination.active');
    expect(actives).toHaveLength(1);
    expect(actives[0].getAttribute('data-tab')).toBe('shopping');
  });

  it('émet l’onglet choisi', async () => {
    const el = await monter({ current: 'liste' });
    const recu = vi.fn();
    el.addEventListener('onglet-choisi', (e) => recu((e as CustomEvent).detail));
    (el.shadowRoot!.querySelector('[data-tab="more"]') as HTMLElement).click();
    expect(recu).toHaveBeenCalledWith({ tab: 'more' });
  });

  it('affiche une pastille de compte, et rien quand le compte est nul', async () => {
    const el = await monter({ badges: { shopping: 3, more: 0 } as Partial<Record<TabId, number>> });
    expect(el.shadowRoot!.querySelector('[data-tab="shopping"] .badge')!.textContent!.trim())
      .toBe('3');
    expect(el.shadowRoot!.querySelector('[data-tab="more"] .badge')).toBeNull();
  });

  it('annonce la pastille aux lecteurs d’écran', async () => {
    const el = await monter({ badges: { shopping: 3 } });
    expect(el.shadowRoot!.querySelector('[data-tab="shopping"]')!
      .getAttribute('aria-label')).toBe('Courses, 3 en attente');
  });

  it('passe en rail quand on le lui demande', async () => {
    const el = await monter({ rail: true });
    expect(el.shadowRoot!.querySelector('.barre')!.classList.contains('rail')).toBe(true);
  });

  it('rend une action primaire quand on lui en donne une', async () => {
    const el = await monter({ action: { icon: 'scan', label: 'Scanner un article', text: 'Scanner' } });
    const bouton = el.shadowRoot!.querySelector('.action') as HTMLElement;
    expect(bouton).not.toBeNull();
    expect(bouton.getAttribute('aria-label')).toBe('Scanner un article');
  });

  it('n’en rend aucune quand il n’y en a pas', async () => {
    const el = await monter({ action: null });
    expect(el.shadowRoot!.querySelector('.action')).toBeNull();
  });

  it('émet l’action primaire', async () => {
    const el = await monter({ action: { icon: 'scan', label: 'Scanner un article', text: 'Scanner' } });
    const recu = vi.fn();
    el.addEventListener('action-primaire', recu);
    (el.shadowRoot!.querySelector('.action') as HTMLElement).click();
    expect(recu).toHaveBeenCalledTimes(1);
  });
});
