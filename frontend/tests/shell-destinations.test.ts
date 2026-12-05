import { describe, expect, it } from 'vitest';
import { DESTINATIONS, TABS, destinationOf, isContextual, isTabRoot, parentOf, requiresParam, tabOf }
  from '../src/shell/destinations';
import type { Ecran } from '../src/panneau';

const TOUS_LES_ECRANS: Ecran[] = ['liste', 'stock', 'courses', 'plus',
  'scanner', 'fiche', 'catalogue', 'reglages', 'consommation', 'journal',
  'recettes', 'recette', 'planning', 'validation', 'piles', 'equipements', 'ticket', 'tickets'];

/** The Plus sub-pages, in the order of the Plus page (spec « Structure »). */
const SOUS_PAGES_PLUS: Ecran[] = ['planning', 'recettes', 'journal', 'piles',
  'equipements', 'tickets', 'catalogue', 'reglages'];

describe('table des destinations', () => {
  it('couvre tous les écrans, sans trou ni doublon', () => {
    const declares = DESTINATIONS.map((d) => d.screen).sort();
    expect(declares).toEqual([...TOUS_LES_ECRANS].sort());
  });

  it('donne un segment d’URL unique à chaque écran', () => {
    const segments = DESTINATIONS.map((d) => d.segment);
    expect(new Set(segments).size).toBe(segments.length);
  });

  it('n’emploie que des segments anglais en minuscules, un niveau sous `more/` au plus', () => {
    for (const d of DESTINATIONS) expect(d.segment).toMatch(/^[a-z][a-z-]*(\/[a-z][a-z-]*)?$/);
  });

  it('range chaque sous-page de Plus sous `more/`, et rien qui soit hors de Plus', () => {
    for (const d of DESTINATIONS) {
      if (d.parent === 'plus') expect(d.segment.startsWith('more/'), d.screen).toBe(true);
      if (d.segment.startsWith('more/')) expect(tabOf(d.screen), d.screen).toBe('more');
    }
  });

  it('garde un libellé français pour l’utilisateur', () => {
    expect(destinationOf('liste').label).toBe('Liste de courses');
    expect(destinationOf('courses').label).toBe('Courses');
  });
});

describe('les quatre onglets', () => {
  it('sont Liste, Stock, Courses, Plus, dans cet ordre', () => {
    expect(TABS.map((t) => t.id)).toEqual(['list', 'stock', 'shopping', 'more']);
    expect(TABS.map((t) => t.label)).toEqual(['Liste', 'Stock', 'Courses', 'Plus']);
    expect(TABS.map((t) => t.root)).toEqual(['liste', 'stock', 'courses', 'plus']);
  });

  it('ont pour racines exactement les écrans sans parent', () => {
    const racines = DESTINATIONS.filter((d) => d.parent === null).map((d) => d.screen);
    expect(racines.sort()).toEqual(TABS.map((t) => t.root).sort());
  });

  it('rattachent chaque écran à son onglet en remontant ses parents', () => {
    expect(tabOf('liste')).toBe('list');
    expect(tabOf('fiche')).toBe('stock');
    expect(tabOf('courses')).toBe('shopping');
    expect(tabOf('recette')).toBe('more');
    expect(tabOf('validation')).toBe('more');
    expect(tabOf('reglages')).toBe('more');
  });
});

describe('hiérarchie des écrans', () => {
  it('donne à chaque écran le parent voulu', () => {
    for (const s of SOUS_PAGES_PLUS) expect(parentOf(s), s).toBe('plus');
    expect(parentOf('recette')).toBe('recettes');
    expect(parentOf('validation')).toBe('planning');
  });

  it('laisse les détails ouverts de partout sans parent fixe : un défaut, pour une ouverture directe', () => {
    expect(DESTINATIONS.filter((d) => d.contextual).map((d) => d.screen).sort())
      .toEqual(['consommation', 'fiche', 'recette', 'scanner', 'ticket', 'validation']);
    for (const s of ['scanner', 'fiche', 'consommation'] as Ecran[]) {
      expect(isContextual(s)).toBe(true);
      expect(parentOf(s), s).toBe('stock');
    }
    expect(parentOf('ticket')).toBe('tickets');
    // A recipe opens from the list and from the planner; a meal to validate
    // from the planner and from its recipe: ← returns to whichever it was.
    expect(isContextual('recette')).toBe(true);
    expect(isContextual('validation')).toBe(true);
    expect(isContextual('recettes')).toBe(false);
  });

  it('a exactement huit sous-pages sous Plus', () => {
    const sousPlus = DESTINATIONS.filter((d) => d.parent === 'plus').map((d) => d.screen);
    expect(sousPlus.sort()).toEqual([...SOUS_PAGES_PLUS].sort());
  });

  it('laisse les racines d’onglet sans parent', () => {
    for (const t of TABS) {
      expect(parentOf(t.root)).toBeNull();
      expect(isTabRoot(t.root)).toBe(true);
    }
    expect(isTabRoot('fiche')).toBe(false);
  });

  it('atteint une racine en trois pas au plus, sans cycle', () => {
    for (const d of DESTINATIONS) {
      let ecran: Ecran = d.screen;
      let pas = 0;
      while (parentOf(ecran) !== null) {
        ecran = parentOf(ecran) as Ecran;
        pas += 1;
        expect(pas).toBeLessThanOrEqual(3);
      }
      expect(isTabRoot(ecran)).toBe(true);
    }
  });

  it('ne dit jamais deux choses différentes avec `root` et `parent`', () => {
    // `root` and `parent` encode the same fact; this keeps them from drifting.
    for (const d of DESTINATIONS) expect(d.root, d.screen).toBe(d.parent === null);
  });
});

describe('paramètres', () => {
  it('exige un paramètre pour un détail, jamais pour une ligne de Plus', () => {
    // A Plus row is a bare tap: it has no id to pass.
    for (const s of SOUS_PAGES_PLUS) expect(requiresParam(s), s).toBe(false);
    expect(requiresParam('recette')).toBe(true);
    expect(requiresParam('validation')).toBe(true);
    expect(requiresParam('fiche')).toBe(true);
    expect(requiresParam('consommation')).toBe(true);
    // A receipt opens with its id from the list, or bare to photograph one.
    expect(destinationOf('ticket').param).toBe('id');
    expect(requiresParam('ticket')).toBe(false);
  });

  it('laisse un geste de l’application à chaque écran sans paramètre exigé', () => {
    // No screen reachable by a tap may become URL-only. Every screen that
    // needs no parameter is a tab root, a Plus row, or one of the in-app
    // actions named here with where they live — never silently skipped.
    const actions: Partial<Record<Ecran, string>> = {
      scanner: 'the floating Scan button of Liste, Stock and Courses',
      ticket: '« Photographier le ticket » in Courses (with an id: a row of Tickets)',
    };
    const atteints = new Set<Ecran>([...TABS.map((t) => t.root), ...SOUS_PAGES_PLUS,
      ...(Object.keys(actions) as Ecran[])]);
    for (const d of DESTINATIONS.filter((d) => !requiresParam(d.screen))) {
      expect(atteints.has(d.screen), d.screen).toBe(true);
    }
  });
});
