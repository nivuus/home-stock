import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Navigator, historyModeFor, type NavState } from '../src/shell/navigation';
import type { Ecran } from '../src/panneau';

const PREFIX = '/home-stock';

/** Puts the browser on `path` with the given state, as Home Assistant would
 *  have left it: jsdom shares one history across the tests of a file, so
 *  every test starts from a known entry instead of the previous test's. */
function arriveAt(path: string, state: NavState | null = null): void {
  window.history.replaceState(state, '', `${PREFIX}${path}`);
}

function newNavigator(start: Ecran | null) {
  const shown: Array<[Ecran, string | null]> = [];
  const nav = new Navigator(() => PREFIX, (screen, path) => { shown.push([screen, path]); });
  if (start) nav.sync(start);
  return { nav, shown };
}

describe('historyModeFor', () => {
  it('remplace entre les onglets frères d’une même famille', () => {
    expect(historyModeFor('liste', 'session')).toBe('replace');
    expect(historyModeFor('session', 'panier')).toBe('replace');
    expect(historyModeFor('catalogue', 'journal')).toBe('replace');
    expect(historyModeFor('piles', 'reglages')).toBe('replace');
  });

  it('remplace en changeant de famille', () => {
    expect(historyModeFor('catalogue', 'liste')).toBe('replace');
    expect(historyModeFor('recette', 'piles')).toBe('replace');
  });

  it('empile en descendant vers un détail', () => {
    expect(historyModeFor('recettes', 'recette')).toBe('push');
    expect(historyModeFor('planning', 'recette')).toBe('push');
    expect(historyModeFor('planning', 'validation')).toBe('push');
    expect(historyModeFor('session', 'ticket')).toBe('push');
    expect(historyModeFor('liste', 'ticket')).toBe('push');
    expect(historyModeFor('catalogue', 'consommation')).toBe('push');
    expect(historyModeFor('liste', 'scanner')).toBe('push');
  });

  it('remplace en remontant, et vers soi-même', () => {
    expect(historyModeFor('recette', 'recettes')).toBe('replace');
    expect(historyModeFor('ticket', 'session')).toBe('replace');
    expect(historyModeFor('recette', 'recette')).toBe('replace');
  });

  it('remplace vers un détail qui n’est pas sous l’écran de départ', () => {
    // A scan from the catalogue opens the item sheet, whose parent is the list.
    expect(historyModeFor('catalogue', 'fiche')).toBe('replace');
    expect(historyModeFor('scanner', 'fiche')).toBe('replace');
  });
});

describe('Navigator', () => {
  let listener: (e: Event) => void;
  let announced: Array<{ replace: boolean }>;

  beforeEach(() => {
    announced = [];
    listener = (e) => announced.push((e as CustomEvent<{ replace: boolean }>).detail);
    window.addEventListener('location-changed', listener);
  });
  afterEach(() => {
    window.removeEventListener('location-changed', listener);
    vi.restoreAllMocks();
  });

  it('Liste → Magasin → Panier → Catalogue n’ajoute aucune entrée d’historique', () => {
    arriveAt('/list');
    const { nav, shown } = newNavigator('liste');
    const lengthBefore = window.history.length;
    const pushState = vi.spyOn(window.history, 'pushState');

    nav.go('session');
    nav.go('panier');
    nav.go('catalogue');

    expect(window.history.length).toBe(lengthBefore);
    expect(pushState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/catalog');
    expect(shown.map(([s]) => s)).toEqual(['session', 'panier', 'catalogue']);
    expect(announced).toEqual([{ replace: true }, { replace: true }, { replace: true }]);
  });

  it('empile la recette, et la ← la dépile sans jamais pousser', () => {
    arriveAt('/recipes');
    const { nav } = newNavigator('recettes');
    const pushState = vi.spyOn(window.history, 'pushState');

    nav.go('recette', 12);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home-stock/recipe/12');
    expect(window.history.state).toEqual({ hs: 1, screen: 'recette', parentPath: '/recipes' });
    expect(announced).toEqual([{ replace: false }]);

    pushState.mockClear();
    // A real jsdom traversal is asynchronous and would leak into the next test.
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const replaceState = vi.spyOn(window.history, 'replaceState');
    nav.back('recette');

    expect(back).toHaveBeenCalledTimes(1);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('remplace par le parent quand l’URL a été ouverte directement (pas de `hs`)', () => {
    arriveAt('/recipe/42');
    const { nav, shown } = newNavigator('recette');
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const pushState = vi.spyOn(window.history, 'pushState');
    const replaceState = vi.spyOn(window.history, 'replaceState');

    nav.back('recette');

    expect(back).not.toHaveBeenCalled();
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home-stock/recipes');
    expect(shown).toEqual([['recettes', '/recipes']]);
    expect(announced).toEqual([{ replace: true }]);
  });

  it('remplace aussi quand l’entrée du dessous n’est pas le parent', () => {
    // Planning → recipe pushes over the planner, not over the recipe list.
    arriveAt('/planner');
    const { nav } = newNavigator('planning');
    nav.go('recette', 7);
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    nav.back('recette');
    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/recipes');
    // The entry beneath is still the planner: one more ← goes back to it.
    expect(window.history.state).toEqual({ hs: 1, screen: 'recettes', parentPath: '/planner' });
    nav.back('recettes');
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('ne se fie pas à un état laissé par un autre écran', () => {
    arriveAt('/item/123', { hs: 1, screen: 'recette', parentPath: '/list' });
    const { nav } = newNavigator('fiche');
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    nav.back('fiche');
    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/list');
  });

  it('garde l’entrée du dessous à travers un remplacement', () => {
    // List → (push) scanner → (replace) item sheet → ← must still pop to the list.
    arriveAt('/list');
    const { nav } = newNavigator('liste');
    nav.go('scanner');
    nav.go('fiche', '3229820129488');
    expect(window.history.state).toEqual({ hs: 1, screen: 'fiche', parentPath: '/list' });
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    nav.back('fiche');
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('aller au parent, c’est revenir : jamais un doublon du parent', () => {
    arriveAt('/recipes');
    const { nav, shown } = newNavigator('recettes');
    nav.go('recette', 12);
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const pushState = vi.spyOn(window.history, 'pushState');

    nav.go('recettes');
    expect(back).toHaveBeenCalledTimes(1);
    expect(pushState).not.toHaveBeenCalled();
    expect(shown[shown.length - 1]).toEqual(['recettes', '/recipes']);
  });

  it('ne fait rien sur une racine d’onglet', () => {
    arriveAt('/catalog');
    const { nav, shown } = newNavigator('catalogue');
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const replaceState = vi.spyOn(window.history, 'replaceState');

    nav.back('catalogue');
    expect(back).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(shown).toEqual([]);
    expect(announced).toEqual([]);
  });

  it('remplace sur demande, même en descendant', () => {
    arriveAt('/list');
    const { nav } = newNavigator('liste');
    const pushState = vi.spyOn(window.history, 'pushState');
    nav.go('scanner', null, { replace: true });
    expect(pushState).not.toHaveBeenCalled();
    expect(announced).toEqual([{ replace: true }]);
  });

  it('montre un écran paramétré sans paramètre sans toucher à l’URL', () => {
    // A receipt about to be photographed does not exist yet: no /receipt/<id>.
    arriveAt('/shopping');
    const { nav, shown } = newNavigator('session');
    const pushState = vi.spyOn(window.history, 'pushState');
    nav.go('ticket', null);
    expect(pushState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/shopping');
    expect(shown).toEqual([['ticket', null]]);
    expect(announced).toEqual([]);
  });
});
