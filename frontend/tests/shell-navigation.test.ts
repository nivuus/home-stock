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

  it('empile la recette, et la ← la dépile sans jamais pousser', async () => {
    arriveAt('/recipes');
    const { nav, shown } = newNavigator('recettes');
    const pushState = vi.spyOn(window.history, 'pushState');

    nav.go('recette', 12);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home-stock/recipe/12');
    expect(window.history.state).toEqual({ hs: 1, screen: 'recette', parentPath: '/recipes', depth: 1 });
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
    expect(window.location.pathname).toBe('/home-stock/recipes');
    expect(shown[shown.length - 1]).toEqual(['recettes', '/recipes']);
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
    expect(window.location.pathname).toBe('/home-stock/recipes');
    expect(shown).toEqual([['recettes', '/recipes']]);
    expect(announced).toEqual([{ replace: true }]);
  });

  it('remplace aussi quand l’entrée du dessous n’est pas le parent', async () => {
    // Planning → recipe pushes over the planner, not over the recipe list.
    arriveAt('/planner');
    const { nav } = newNavigator('planning');
    nav.go('recette', 7);
    const historyGo = vi.spyOn(window.history, 'go');

    nav.back('recette');
    expect(historyGo).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/recipes');
    // The entry beneath is still the planner: one more ← goes back to it.
    expect(window.history.state).toEqual({ hs: 1, screen: 'recettes', parentPath: '/planner', depth: 1 });
    const landed = popped();
    nav.back('recettes');
    await landed;
    expect(historyGo).toHaveBeenCalledWith(-1);
    expect(window.location.pathname).toBe('/home-stock/planner');
  });

  it('ne se fie pas à un état laissé par un autre écran', () => {
    arriveAt('/item/123', { hs: 1, screen: 'recette', parentPath: '/list', depth: 0 });
    const { nav } = newNavigator('fiche');
    const historyGo = vi.spyOn(window.history, 'go');

    nav.back('fiche');
    expect(historyGo).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/list');
  });

  it('Liste → Scanner → Fiche : la fiche finit empilée sur la liste', async () => {
    // Scanner → item sheet is sideways from a pushed entry: unwind to the
    // list, then the sheet is a detail of the list and is pushed over it.
    arriveAt('/list');
    const { nav } = newNavigator('liste');
    nav.go('scanner');
    const landed = popped();
    nav.go('fiche', '3229820129488');
    await landed;
    expect(window.location.pathname).toBe('/home-stock/item/3229820129488');
    expect(window.history.state)
      .toEqual({ hs: 1, screen: 'fiche', parentPath: '/list', depth: 1 });

    const back = popped();
    nav.back('fiche');
    await back;
    expect(window.location.pathname).toBe('/home-stock/list');
  });

  it('aller au parent, c’est revenir : jamais un doublon du parent', async () => {
    arriveAt('/recipes');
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
    expect(shown[shown.length - 1]).toEqual(['recettes', '/recipes']);
  });

  it('ne fait rien sur une racine d’onglet', () => {
    arriveAt('/catalog');
    const { nav, shown } = newNavigator('catalogue');
    const historyGo = vi.spyOn(window.history, 'go');
    const replaceState = vi.spyOn(window.history, 'replaceState');

    nav.back('catalogue');
    expect(historyGo).not.toHaveBeenCalled();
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

  // --- leaving a pushed detail sideways unwinds it first ---------------------

  it('Recettes → recette → Courses : un Retour quitte le panneau, sans Recettes', async () => {
    window.history.replaceState(null, '', '/lovelace/0');
    window.history.pushState(null, '', `${PREFIX}/recipes`);   // HA opens the panel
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
    arriveAt('/recipes');
    const { nav } = newNavigator('recettes');
    nav.go('recette', 12);
    const lengthAfterFirst = window.history.length;
    const landed = popped();
    nav.go('recette', 13);
    await landed;
    expect(window.location.pathname).toBe('/home-stock/recipe/13');
    expect(window.history.state)
      .toEqual({ hs: 1, screen: 'recette', parentPath: '/recipes', depth: 1 });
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
    window.history.replaceState(null, '', `${PREFIX}/recipes`);
    window.history.pushState({ hs: 1, screen: 'recette', parentPath: '/recipes', depth: 1 },
      '', `${PREFIX}/recipe/12`);
    const { nav } = newNavigator('recette');          // a fresh page, same history
    const landed = popped();
    nav.go('catalogue');
    await landed;
    expect(window.location.pathname).toBe('/home-stock/catalog');
    expect(window.history.state).toEqual({ hs: 1, screen: 'catalogue', parentPath: null, depth: 0 });
  });

  it('pendant le dépilement, la dernière demande gagne et ← attend', async () => {
    arriveAt('/recipes');
    const { nav, shown } = newNavigator('recettes');
    nav.go('recette', 12);
    const landed = popped();
    nav.go('liste');
    const back = vi.spyOn(window.history, 'back');
    const historyGo = vi.spyOn(window.history, 'go');
    nav.go('catalogue');
    nav.back('recette');
    expect(back).not.toHaveBeenCalled();
    expect(historyGo).not.toHaveBeenCalled();
    expect(shown).toEqual([['recette', '/recipe/12']]);
    await landed;
    expect(window.location.pathname).toBe('/home-stock/catalog');
    expect(shown.slice(1)).toEqual([['catalogue', '/catalog']]);
  });

  it('← puis un geste de côté avant le popstate : la cible, sans quitter le panneau', async () => {
    window.history.replaceState(null, '', '/lovelace/0');
    window.history.pushState(null, '', `${PREFIX}/recipes`);   // HA opens the panel
    const { nav } = newNavigator('recettes');
    nav.go('recette', 12);
    const historyGo = vi.spyOn(window.history, 'go');
    const historyBack = vi.spyOn(window.history, 'back');

    const landed = popped();
    nav.back('recette');
    nav.go('liste');               // the family bar, tapped right after ←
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
    arriveAt('/recipe/12', { hs: 1, screen: 'recette', parentPath: '/recipes', depth: 999 });
    const { nav, shown } = newNavigator('recette');
    const historyGo = vi.spyOn(window.history, 'go');
    nav.go('liste');
    expect(historyGo).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/list');
    expect(window.history.state).toEqual({ hs: 1, screen: 'liste', parentPath: '/recipes', depth: 0 });
    expect(shown).toEqual([['liste', '/list']]);
  });

  it('reconnaît l’écho de l’entrée intermédiaire, une seule fois', async () => {
    arriveAt('/recipes');
    const { nav } = newNavigator('recettes');
    nav.go('recette', 12);
    const landed = popped();
    nav.go('liste');
    expect(nav.consumeUnwindEcho('/recipe/12')).toBe(true);   // still popping
    await landed;
    expect(nav.consumeUnwindEcho('/recipes')).toBe(true);
    expect(nav.consumeUnwindEcho('/recipes')).toBe(false);
  });
});
