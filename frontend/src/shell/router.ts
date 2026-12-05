/** `path` ⇄ screen, both ways, from the ONE destination table. Home Assistant
 *  hands us `route.path` (see `ha-panel-custom`): everything after
 *  `/home-stock`. */
import { DESTINATIONS, destinationOf, requiresParam, type Destination, type Ecran } from './destinations';

/** `legacy`: the path used a segment from before the four tabs. The screen
 *  is the right one, but the panel rewrites the URL (replace) to the
 *  current path. */
export type Route = { screen: Ecran; param: string | null; legacy: boolean };

/** The fallback path: where an unknown route lands, and what the panel
 *  writes when nothing asked for anything. */
export const DEFAULT_PATH = '/list';

/** Segments of the old 17-screen bar, still reached by bookmarks and
 *  automations. Written out rather than derived from the current table: they
 *  are history, and must keep resolving whatever the current segments
 *  become. `shopping` and `eat` are absent: they are current segments. */
export const LEGACY_SEGMENTS: Readonly<Record<string, Ecran>> = {
  catalog: 'catalogue',
  log: 'journal',
  planner: 'planning',
  recipes: 'recettes',
  batteries: 'piles',
  equipment: 'equipements',
  settings: 'reglages',
  receipt: 'ticket',
  cart: 'courses',
  // The put-away screen is gone: what a trip leaves is on the Stock tab's
  // « À ranger » card. policy: allow-fr (a displayed card title)
  'put-away': 'stock',
};

const BY_SEGMENT = new Map(DESTINATIONS.map((d) => [d.segment, d]));

/** The destination named by the leading pieces, and how many it used:
 *  `more/<segment>` is tried before its first piece alone. */
function match(pieces: string[]): { destination: Destination; used: number; legacy: boolean } | null {
  if (pieces.length >= 2) {
    const deep = BY_SEGMENT.get(`${pieces[0]}/${pieces[1]}`);
    if (deep) return { destination: deep, used: 2, legacy: false };
  }
  const flat = BY_SEGMENT.get(pieces[0]);
  if (flat) return { destination: flat, used: 1, legacy: false };
  const old = LEGACY_SEGMENTS[pieces[0]];
  if (old) return { destination: destinationOf(old), used: 1, legacy: true };
  return null;
}

export function parsePath(path: string): Route | null {
  const pieces = path.split('/').filter((m) => m.length > 0);
  if (pieces.length === 0) return null;
  const found = match(pieces);
  if (!found) return null;
  const { destination, used, legacy } = found;
  const param = pieces[used] ?? null;
  if (!destination.param) {
    // A surplus piece is ignored, not rejected: `/list/42` is still the list.
    // Rejecting would send the user to the root for a URL that names the
    // screen they wanted without ambiguity.
    return { screen: destination.screen, param: null, legacy };
  }
  // A screen whose parameter is required has nothing to show without it:
  // `recette` without a `recipeId` would render empty. Fall back to the root.
  if (param === null && requiresParam(destination.screen)) return null;
  return { screen: destination.screen, param, legacy };
}

/** The SAME fallback, as a screen — derived from the path, never written a
 *  second time, so changing `DEFAULT_PATH` really changes where the panel
 *  lands, and a value naming no screen fails at module load. */
export const DEFAULT_SCREEN: Ecran = fallbackScreen();

function fallbackScreen(): Ecran {
  const route = parsePath(DEFAULT_PATH);
  if (!route) throw new Error(`DEFAULT_PATH names no screen: ${DEFAULT_PATH}`);
  return route.screen;
}

export function pathOf(screen: Ecran, param: string | number | null = null): string {
  const destination = destinationOf(screen);
  if (!destination.param) return `/${destination.segment}`;
  if (param === null || param === undefined) {
    // A required parameter missing would make a path `parsePath` reads as
    // null: a URL that silently falls back to the root. Same stance as
    // `destinationOf`: an exception rather than a silent failure.
    if (requiresParam(screen)) {
      throw new Error(`Screen "${screen}" requires a parameter: pathOf(${screen}, …)`);
    }
    return `/${destination.segment}`;
  }
  return `/${destination.segment}/${param}`;
}
