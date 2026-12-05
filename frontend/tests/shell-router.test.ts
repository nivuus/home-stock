import { describe, expect, it } from 'vitest';
import { DEFAULT_PATH, DEFAULT_SCREEN, LEGACY_SEGMENTS, parsePath, pathOf } from '../src/shell/router';
import { DESTINATIONS, requiresParam } from '../src/shell/destinations';

describe('routeur', () => {
  it('lit le segment de chaque onglet', () => {
    expect(parsePath('/list')).toEqual({ screen: 'liste', param: null, legacy: false });
    expect(parsePath('/stock')).toEqual({ screen: 'stock', param: null, legacy: false });
    expect(parsePath('/shopping')).toEqual({ screen: 'courses', param: null, legacy: false });
    expect(parsePath('/more')).toEqual({ screen: 'plus', param: null, legacy: false });
  });

  it('lit une sous-page de Plus sous `more/`', () => {
    expect(parsePath('/more/catalog')).toEqual({ screen: 'catalogue', param: null, legacy: false });
    expect(parsePath('/more/receipt/12')).toEqual({ screen: 'ticket', param: '12', legacy: false });
    expect(parsePath('/more/receipt')).toEqual({ screen: 'ticket', param: null, legacy: false });
    expect(parsePath('/more/receipts')).toEqual({ screen: 'tickets', param: null, legacy: false });
    expect(parsePath('/eat/5')).toEqual({ screen: 'consommation', param: '5', legacy: false });
    expect(parsePath('/eat')).toBeNull();
  });

  it('lit un segment paramétré', () => {
    expect(parsePath('/recipe/12')).toEqual({ screen: 'recette', param: '12', legacy: false });
    expect(parsePath('/item/3229820129488'))
      .toEqual({ screen: 'fiche', param: '3229820129488', legacy: false });
  });

  it('tolère la barre finale et la barre initiale absente', () => {
    expect(parsePath('list')).toEqual({ screen: 'liste', param: null, legacy: false });
    expect(parsePath('/list/')).toEqual({ screen: 'liste', param: null, legacy: false });
  });

  it('rend null sur une route inconnue, ou sur un paramètre exigé manquant', () => {
    expect(parsePath('/nawak')).toBeNull();
    expect(parsePath('')).toBeNull();
    // `recipe` SANS identifiant n'a pas d'écran à montrer : l'écran recette
    // exige un `recipeId`. Mieux vaut retomber sur la racine que rendre du vide.
    expect(parsePath('/recipe')).toBeNull();
  });

  it('ignore un paramètre passé à un écran qui n’en attend pas', () => {
    expect(parsePath('/list/42')).toEqual({ screen: 'liste', param: null, legacy: false });
    // An unknown Plus sub-page is still the Plus page.
    expect(parsePath('/more/nawak')).toEqual({ screen: 'plus', param: null, legacy: false });
  });

  it('fabrique le chemin d’un écran', () => {
    expect(pathOf('liste')).toBe('/list');
    expect(pathOf('reglages')).toBe('/more/settings');
    expect(pathOf('ticket')).toBe('/more/receipt');
    expect(pathOf('ticket', 3)).toBe('/more/receipt/3');
    expect(pathOf('recette', 12)).toBe('/recipe/12');
    expect(pathOf('fiche', '3229820129488')).toBe('/item/3229820129488');
  });

  it('fait l’aller-retour pour chaque destination de la table', () => {
    for (const d of DESTINATIONS) {
      const chemin = pathOf(d.screen, d.param ? '7' : null);
      expect(parsePath(chemin)).toEqual({ screen: d.screen, param: d.param ? '7' : null, legacy: false });
    }
  });

  it('ignore un paramètre surnuméraire à l’écriture aussi : pathOf ne le porte pas', () => {
    expect(pathOf('liste', 42)).toBe('/list');
  });

  it('lève plutôt que de fabriquer un chemin illisible pour un écran au paramètre exigé', () => {
    for (const d of DESTINATIONS.filter((d) => requiresParam(d.screen))) {
      expect(() => pathOf(d.screen)).toThrow();
    }
  });

  it('sait où retomber', () => {
    expect(DEFAULT_PATH).toBe('/list');
    expect(parsePath(DEFAULT_PATH)).toEqual({ screen: 'liste', param: null, legacy: false });
  });

  it('dit le même repli en écran qu’en chemin', () => {
    expect(DEFAULT_SCREEN).toBe(parsePath(DEFAULT_PATH)!.screen);
  });
});

describe('routeur : anciens segments', () => {
  // A bookmark or an automation may still point at the old URLs: each one
  // resolves to the screen it named, marked `legacy` so the panel rewrites it.
  it.each([
    ['/catalog', 'catalogue', null],
    ['/log', 'journal', null],
    ['/planner', 'planning', null],
    ['/recipes', 'recettes', null],
    ['/batteries', 'piles', null],
    ['/equipment', 'equipements', null],
    ['/settings', 'reglages', null],
    ['/receipt/12', 'ticket', '12'],
    ['/cart', 'courses', null],
  ])('%s mène encore à %s', (chemin, screen, param) => {
    expect(parsePath(chemin)).toEqual({ screen, param, legacy: true });
  });

  it('se réécrit vers le chemin actuel du même écran', () => {
    expect(pathOf('journal')).toBe('/more/log');
    const route = parsePath('/receipt/12')!;
    expect(pathOf(route.screen, route.param)).toBe('/more/receipt/12');
  });

  it('ne masque aucun segment actuel', () => {
    const actuels = new Set(DESTINATIONS.map((d) => d.segment.split('/')[0]));
    for (const ancien of Object.keys(LEGACY_SEGMENTS)) expect(actuels.has(ancien), ancien).toBe(false);
  });
});
