/** THE source of truth for the panel's structure: the tab bar, the header,
 *  the Plus page, the router and the history policy all read it. No second
 *  table to keep in sync.
 *
 *  Identifiers and URL segments are in ENGLISH; displayed labels stay in
 *  French. */
import type { IconName } from './ui/icons';

export type Ecran =
  | 'liste' | 'stock' | 'courses' | 'plus'
  | 'scanner' | 'fiche' | 'rangement'
  | 'catalogue' | 'reglages' | 'consommation' | 'journal'
  | 'recettes' | 'recette' | 'planning' | 'validation'
  | 'piles' | 'equipements' | 'ticket';

export type TabId = 'list' | 'stock' | 'shopping' | 'more';

export type Destination = {
  screen: Ecran;
  /** Displayed: in French. */
  label: string;
  /** The URL path under `/home-stock/`: one segment, or `more/<segment>` for
   *  a Plus sub-page. */
  segment: string;
  /** What the route carries after the segment, if anything. */
  param?: 'id' | 'code';
  /** The screen opens without its parameter too (a Plus row is a bare tap:
   *  it has no id to pass). Without this flag the parameter is required. */
  paramOptional?: true;
  /** A tab root: the screen the bottom bar reaches. */
  root: boolean;
  /** The screen the back gesture returns to; null for a tab root. */
  parent: Ecran | null;
};

/** The four fixed bottom tabs, in display order. Always the four: a bar that
 *  hides or moves its buttons makes the user lose their bearings. */
export const TABS: ReadonlyArray<{ id: TabId; label: string; icon: IconName; root: Ecran }> = [
  { id: 'list', label: 'Liste', icon: 'list', root: 'liste' },
  { id: 'stock', label: 'Stock', icon: 'package', root: 'stock' },
  { id: 'shopping', label: 'Courses', icon: 'cart', root: 'courses' },
  { id: 'more', label: 'Plus', icon: 'more', root: 'plus' },
];

export const DESTINATIONS: ReadonlyArray<Destination> = [
  { screen: 'liste', label: 'Liste de courses', segment: 'list', root: true, parent: null },
  { screen: 'stock', label: 'Stock', segment: 'stock', root: true, parent: null },
  { screen: 'courses', label: 'Courses', segment: 'shopping', root: true, parent: null },
  { screen: 'plus', label: 'Plus', segment: 'more', root: true, parent: null },

  // Details of a tab.
  { screen: 'scanner', label: 'Scanner', segment: 'scan', root: false, parent: 'stock' },
  { screen: 'fiche', label: 'Article', segment: 'item', param: 'code', root: false, parent: 'stock' },
  { screen: 'rangement', label: 'Rangement', segment: 'put-away', root: false, parent: 'courses' },

  // The Plus sub-pages.
  { screen: 'planning', label: 'Planning', segment: 'more/planner', root: false, parent: 'plus' },
  { screen: 'recettes', label: 'Recettes', segment: 'more/recipes', root: false, parent: 'plus' },
  { screen: 'consommation', label: 'Ce que j’ai mangé', segment: 'more/eat', param: 'id',
    paramOptional: true, root: false, parent: 'plus' },
  { screen: 'piles', label: 'Piles', segment: 'more/batteries', root: false, parent: 'plus' },
  { screen: 'equipements', label: 'Équipements', segment: 'more/equipment', root: false, parent: 'plus' },
  { screen: 'journal', label: 'Journal', segment: 'more/log', root: false, parent: 'plus' },
  { screen: 'ticket', label: 'Ticket', segment: 'more/receipt', param: 'id', paramOptional: true,
    root: false, parent: 'plus' },
  { screen: 'catalogue', label: 'Catalogue', segment: 'more/catalog', root: false, parent: 'plus' },
  { screen: 'reglages', label: 'Réglages', segment: 'more/settings', root: false, parent: 'plus' },

  // Details of a Plus sub-page.
  { screen: 'recette', label: 'Recette', segment: 'recipe', param: 'id', root: false, parent: 'recettes' },
  { screen: 'validation', label: 'Validation du repas', segment: 'validate', param: 'id',
    root: false, parent: 'planning' },
];

const BY_SCREEN = new Map<Ecran, Destination>(DESTINATIONS.map((d) => [d.screen, d]));

export function destinationOf(screen: Ecran): Destination {
  const destination = BY_SCREEN.get(screen);
  // A screen missing from the table would have no title, no route and no
  // tab: better an exception in development than an empty header.
  if (!destination) throw new Error(`Screen missing from the destination table: ${screen}`);
  return destination;
}

/** True when the screen has nothing to show without its parameter. */
export function requiresParam(screen: Ecran): boolean {
  const destination = destinationOf(screen);
  return Boolean(destination.param) && !destination.paramOptional;
}

/** The screen one step up the hierarchy, or null for a tab root. */
export function parentOf(screen: Ecran): Ecran | null {
  return destinationOf(screen).parent;
}

export function isTabRoot(screen: Ecran): boolean {
  return destinationOf(screen).parent === null;
}

/** The tab a screen belongs to: the one whose root its parents lead to. */
export function tabOf(screen: Ecran): TabId {
  let root = screen;
  for (let up = parentOf(root); up !== null; up = parentOf(up)) root = up;
  const tab = TABS.find((t) => t.root === root);
  if (!tab) throw new Error(`No tab has this root: ${root}`);
  return tab.id;
}
