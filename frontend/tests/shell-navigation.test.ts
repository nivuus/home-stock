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

/** Resolves once the pending traversal has fired `popstate` and every
 *  listener registered before this one has run. */
function popped(): Promise<void> {
  return new Promise((resolve) => window.addEventListener('popstate',
    () => setTimeout(resolve, 0), { once: true }));
}

function newNavigator(start: Ecran | null) {
  const shown: Array<[Ecran, string | null]> = [];
  const nav = new Navigator(() => PREFIX, (screen, path) => { shown.push([screen, path]); });
  if (start) nav.sync(start);
  return { nav, shown };
}

describe('historyModeFor', () => {
  it('remplace entre les quatre onglets', () => {
    const racines: Ecran[] = ['liste', 'stock', 'courses', 'plus'];
    for (const from of racines) {
      for (const to of racines) expect(historyModeFor(from, to), `${from} → ${to}`).toBe('replace');
    }
  });

  it('empile en entrant dans une sous-page de Plus', () => {
    for (const to of ['planning', 'recettes', 'consommation', 'piles', 'equipements',
                      'journal', 'ticket', 'catalogue', 'reglages'] as Ecran[]) {
      expect(historyModeFor('plus', to), to).toBe('push');
    }
  });

  it('empile un détail depuis son parent', () => {
    expect(historyModeFor('recettes', 'recette')).toBe('push');
    expect(historyModeFor('planning', 'validation')).toBe('push');
    expect(historyModeFor('stock', 'fiche')).toBe('push');
    expect(historyModeFor('stock', 'scanner')).toBe('push');
    expect(historyModeFor('courses', 'rangement')).toBe('push');
    // Two levels down at once still pushes: Plus → recipe.
    expect(historyModeFor('plus', 'recette')).toBe('push');
  });

  it('remplace entre deux sous-pages de Plus, et d’un onglet vers la sous-page d’un autre', () => {
    expect(historyModeFor('planning', 'recettes')).toBe('replace');
    expect(historyModeFor('planning', 'recette')).toBe('replace');
    expect(historyModeFor('liste', 'reglages')).toBe('replace');
    expect(historyModeFor('liste', 'scanner')).toBe('replace');
  });

  it('remplace en remontant, et vers soi-même', () => {
    expect(historyModeFor('recette', 'recettes')).toBe('replace');
    expect(historyModeFor('ticket', 'plus')).toBe('replace');
    expect(historyModeFor('recette', 'recette')).toBe('replace');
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

  it('Liste → Stock → Courses → Plus n’ajoute aucune entrée d’historique', () => {
    arriveAt('/list');
    const { nav, shown } = newNavigator('liste');
    const lengthBefore = window.history.length;
    const pushState = vi.spyOn(window.history, 'pushState');

    nav.go('stock');
    nav.go('courses');
    nav.go('plus');

    expect(window.history.length).toBe(lengthBefore);
    expect(pushState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/more');
    expect(shown.map(([s]) => s)).toEqual(['stock', 'courses', 'plus']);
    expect(announced).toEqual([{ replace: true }, { replace: true }, { replace: true }]);
  });

  it('Plus → Réglages empile une entrée, et la ← revient à Plus', async () => {
    arriveAt('/more');
    const { nav, shown } = newNavigator('plus');
    const pushState = vi.spyOn(window.history, 'pushState');
    nav.go('reglages');
    expect(pushState).toHaveBeenCalledWith(
      { hs: 1, screen: 'reglages', parentPath: '/more', depth: 1 }, '', '/home-stock/more/settings');
    const landed = popped();
    nav.back('reglages');
    await landed;
    expect(window.location.pathname).toBe('/home-stock/more');
    expect(shown[shown.length - 1]).toEqual(['plus', '/more']);
  });

  it('empile la recette, et la ← la dépile sans jamais pousser', async () => {
    arriveAt('/more/recipes');
    const { nav, shown } = newNavigator('recettes');
    const pushState = vi.spyOn(window.history, 'pushState');

    nav.go('recette', 12);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home-stock/recipe/12');
    expect(window.history.state).toEqual({ hs: 1, screen: 'recette', parentPath: '/more/recipes', depth: 1 });
    expect(announced).toEqual([{ replace: false }]);

    pushState.mockClear();
    const historyGo = vi.spyOn(window.history, 'go');
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const landed = popped();
    nav.back('recette');
    // Nothing is shown until the pop has landed.
    expect(shown).toEqual([['recette', '/recipe/12']]);
    await landed;

    expect(historyGo).toHaveBeenCalledWith(-1);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/more/recipes');
    expect(shown[shown.length - 1]).toEqual(['recettes', '/more/recipes']);
  });

  it('remplace par le parent quand l’URL a été ouverte directement (pas de `hs`)', () => {
    arriveAt('/recipe/42');
    const { nav, shown } = newNavigator('recette');
    const historyGo = vi.spyOn(window.history, 'go');
    const pushState = vi.spyOn(window.history, 'pushState');
    const replaceState = vi.spyOn(window.history, 'replaceState');

    nav.back('recette');

    expect(historyGo).not.toHaveBeenCalled();
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home-stock/more/recipes');
    expect(shown).toEqual([['recettes', '/more/recipes']]);
    expect(announced).toEqual([{ replace: true }]);
  });

  it('remplace aussi quand l’entrée du dessous n’est pas le parent', async () => {
    // Plus → Planning → recipe: the recipe is not under the planner, so the
    // planner is unwound and the recipe pushed over Plus, not over Recettes.
    arriveAt('/more');
    const { nav } = newNavigator('plus');
    nav.go('planning');
    const unwound = popped();
    nav.go('recette', 7);
    await unwound;
    expect(window.history.state).toEqual({ hs: 1, screen: 'recette', parentPath: '/more', depth: 1 });
    const historyGo = vi.spyOn(window.history, 'go');

    nav.back('recette');
    expect(historyGo).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/more/recipes');
    // The entry beneath is still Plus: one more ← goes back to it.
    expect(window.history.state).toEqual({ hs: 1, screen: 'recettes', parentPath: '/more', depth: 1 });
    const landed = popped();
    nav.back('recettes');
    await landed;
    expect(historyGo).toHaveBeenCalledWith(-1);
    expect(window.location.pathname).toBe('/home-stock/more');
  });

  it('ne se fie pas à un état laissé par un autre écran', () => {
    arriveAt('/item/123', { hs: 1, screen: 'recette', parentPath: '/list', depth: 0 });
    const { nav } = newNavigator('fiche');
    const historyGo = vi.spyOn(window.history, 'go');

    nav.back('fiche');
    expect(historyGo).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/stock');
  });

  it('Stock → Scanner → Fiche : la fiche finit empilée sur le Stock', async () => {
    // Scanner → item sheet is sideways from a pushed entry: unwind to the
    // stock, then the sheet is a detail of the stock and is pushed over it.
    arriveAt('/stock');
    const { nav } = newNavigator('stock');
    nav.go('scanner');
    const landed = popped();
    nav.go('fiche', '3229820129488');
    await landed;
    expect(window.location.pathname).toBe('/home-stock/item/3229820129488');
    expect(window.history.state)
      .toEqual({ hs: 1, screen: 'fiche', parentPath: '/stock', depth: 1 });

    const back = popped();
    nav.back('fiche');
    await back;
    expect(window.location.pathname).toBe('/home-stock/stock');
  });

  it('aller au parent, c’est revenir : jamais un doublon du parent', async () => {
    arriveAt('/more/recipes');
    const { nav, shown } = newNavigator('recettes');
    nav.go('recette', 12);
    const historyGo = vi.spyOn(window.history, 'go');
    const pushState = vi.spyOn(window.history, 'pushState');
    const replaceState = vi.spyOn(window.history, 'replaceState');

    const landed = popped();
    nav.go('recettes');
    await landed;
    expect(historyGo).toHaveBeenCalledWith(-1);
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(shown[shown.length - 1]).toEqual(['recettes', '/more/recipes']);
  });

  it('ne fait rien sur une racine d’onglet', () => {
    arriveAt('/stock');
    const { nav, shown } = newNavigator('stock');
    const historyGo = vi.spyOn(window.history, 'go');
    const replaceState = vi.spyOn(window.history, 'replaceState');

    nav.back('stock');
    expect(historyGo).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(shown).toEqual([]);
    expect(announced).toEqual([]);
  });

  it('remplace sur demande, même en descendant', () => {
    arriveAt('/stock');
    const { nav } = newNavigator('stock');
    const pushState = vi.spyOn(window.history, 'pushState');
    nav.go('scanner', null, { replace: true });
    expect(pushState).not.toHaveBeenCalled();
    expect(announced).toEqual([{ replace: true }]);
  });

  it('montre un écran paramétré sans paramètre sans toucher à l’URL', () => {
    // A screen whose parameter is REQUIRED has no URL without it.
    arriveAt('/more/planner');
    const { nav, shown } = newNavigator('planning');
    const pushState = vi.spyOn(window.history, 'pushState');
    nav.go('validation', null);
    expect(pushState).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/more/planner');
    expect(shown).toEqual([['validation', null]]);
    expect(announced).toEqual([]);
  });

  // --- leaving a pushed detail sideways unwinds it first ---------------------

  it('Recettes → recette → Courses : un Retour quitte le panneau, sans Recettes', async () => {
    window.history.replaceState(null, '', '/lovelace/0');
    window.history.pushState(null, '', `${PREFIX}/more/recipes`);   // HA opens the panel
    const { nav, shown } = newNavigator('recettes');
    nav.go('recette', 12);

    const landed = popped();
    nav.go('liste');
    // Nothing is shown until the pop has landed.
    expect(shown).toEqual([['recette', '/recipe/12']]);
    await landed;

    expect(window.location.pathname).toBe('/home-stock/list');
    expect(window.history.state).toEqual({ hs: 1, screen: 'liste', parentPath: null, depth: 0 });
    expect(shown[shown.length - 1]).toEqual(['liste', '/list']);
    expect(announced[announced.length - 1]).toEqual({ replace: true });

    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');
  });

  it('d’une recette à une autre : la seconde remplace la première, sur Recettes', async () => {
    arriveAt('/more/recipes');
    const { nav } = newNavigator('recettes');
    nav.go('recette', 12);
    const lengthAfterFirst = window.history.length;
    const landed = popped();
    nav.go('recette', 13);
    await landed;
    expect(window.location.pathname).toBe('/home-stock/recipe/13');
    expect(window.history.state)
      .toEqual({ hs: 1, screen: 'recette', parentPath: '/more/recipes', depth: 1 });
    expect(window.history.length).toBe(lengthAfterFirst);
  });

  it('une entrée sans `hs` (URL ouverte directement) vaut une profondeur nulle', () => {
    arriveAt('/recipe/42');
    const { nav, shown } = newNavigator('recette');
    const go = vi.spyOn(window.history, 'go');
    nav.go('liste');
    expect(go).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/list');
    expect(shown).toEqual([['liste', '/list']]);
  });

  it('la profondeur survit à un rechargement : elle vit dans history.state', async () => {
    window.history.replaceState(null, '', `${PREFIX}/more/recipes`);
    window.history.pushState({ hs: 1, screen: 'recette', parentPath: '/more/recipes', depth: 1 },
      '', `${PREFIX}/recipe/12`);
    const { nav } = newNavigator('recette');          // a fresh page, same history
    const landed = popped();
    nav.go('stock');
    await landed;
    expect(window.location.pathname).toBe('/home-stock/stock');
    expect(window.history.state).toEqual({ hs: 1, screen: 'stock', parentPath: null, depth: 0 });
  });

  it('pendant le dépilement, la dernière demande gagne et ← attend', async () => {
    arriveAt('/more/recipes');
    const { nav, shown } = newNavigator('recettes');
    nav.go('recette', 12);
    const landed = popped();
    nav.go('liste');
    const back = vi.spyOn(window.history, 'back');
    const historyGo = vi.spyOn(window.history, 'go');
    nav.go('stock');
    nav.back('recette');
    expect(back).not.toHaveBeenCalled();
    expect(historyGo).not.toHaveBeenCalled();
    expect(shown).toEqual([['recette', '/recipe/12']]);
    await landed;
    expect(window.location.pathname).toBe('/home-stock/stock');
    expect(shown.slice(1)).toEqual([['stock', '/stock']]);
  });

  it('← puis un geste de côté avant le popstate : la cible, sans quitter le panneau', async () => {
    window.history.replaceState(null, '', '/lovelace/0');
    window.history.pushState(null, '', `${PREFIX}/more/recipes`);   // HA opens the panel
    const { nav } = newNavigator('recettes');
    nav.go('recette', 12);
    const historyGo = vi.spyOn(window.history, 'go');
    const historyBack = vi.spyOn(window.history, 'back');

    const landed = popped();
    nav.back('recette');
    nav.go('liste');               // the tab bar, tapped right after ←
    await landed;

    // jsdom collapses two queued traversals, a browser may not: count what
    // was REQUESTED. A second -1 on top of the in-flight pop nets -2 and
    // leaves the panel.
    const requested = historyGo.mock.calls.reduce((sum, [delta]) => sum + (delta ?? 0), 0)
      - historyBack.mock.calls.length;
    expect(requested).toBe(-1);
    expect(window.location.pathname).toBe('/home-stock/list');
    expect(window.history.state).toEqual({ hs: 1, screen: 'liste', parentPath: null, depth: 0 });

    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');   // the initial entry is intact
  });

  it('une profondeur que l’historique ne peut contenir n’est pas dépilée', () => {
    arriveAt('/recipe/12', { hs: 1, screen: 'recette', parentPath: '/more/recipes', depth: 999 });
    const { nav, shown } = newNavigator('recette');
    const historyGo = vi.spyOn(window.history, 'go');
    nav.go('liste');
    expect(historyGo).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/list');
    expect(window.history.state).toEqual({ hs: 1, screen: 'liste', parentPath: '/more/recipes', depth: 0 });
    expect(shown).toEqual([['liste', '/list']]);
  });

  it('reconnaît l’écho de l’entrée intermédiaire, une seule fois', async () => {
    arriveAt('/more/recipes');
    const { nav } = newNavigator('recettes');
    nav.go('recette', 12);
    const landed = popped();
    nav.go('liste');
    expect(nav.consumeUnwindEcho('/recipe/12')).toBe(true);   // still popping
    await landed;
    expect(nav.consumeUnwindEcho('/more/recipes')).toBe(true);
    expect(nav.consumeUnwindEcho('/more/recipes')).toBe(false);
  });
});
