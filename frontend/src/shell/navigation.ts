/** History policy for the panel: going DOWN to a detail pushes an entry,
 *  everything else replaces the current one, and going UP pops when the entry
 *  beneath is the parent. The system back gesture (Android, the HA app's back
 *  button) then walks up the screen hierarchy instead of replaying every tab
 *  the user ever touched.
 *
 *  Every URL write is followed by `location-changed` with a matching
 *  `detail.replace`: the Home Assistant frontend convention, after which HA
 *  re-passes `route` to the panel. */
import type { Ecran } from '../panneau';
import { destinationOf, familyOf, familyScreens, parentOf } from './destinations';
import { parsePath, pathOf } from './router';

/** Stored in `history.state` by every entry this module writes.
 *  `parentPath` is the path of the entry BENEATH this one, when known: it is
 *  what lets `back()` tell whether popping lands on the parent. */
export type NavState = { hs: 1; screen: Ecran; parentPath: string | null };

export type HistoryMode = 'push' | 'replace';

function isStrictDescendant(screen: Ecran, ancestor: Ecran): boolean {
  for (let up = parentOf(screen); up !== null; up = parentOf(up)) {
    if (up === ancestor) return true;
  }
  return false;
}

/** A tab pill of the header's secondary row (Magasin, Panier, Journal…):
 *  reached by a sideways tap, so it is a sibling for history purposes even
 *  though the table hangs it under its family root for the ← button. */
function isFamilyTab(screen: Ecran): boolean {
  return familyScreens(familyOf(screen)).some((d) => d.screen === screen);
}

/** `push` iff `to` is a detail screen strictly below `from` — a recipe under
 *  the recipe list or the planner, a receipt under the shop, the scanner under
 *  the list. Sideways (tabs, pills, other family) and upwards: `replace`. */
export function historyModeFor(from: Ecran, to: Ecran): HistoryMode {
  return isStrictDescendant(to, from) && !isFamilyTab(to) ? 'push' : 'replace';
}

function navState(value: unknown): NavState | null {
  const s = value as Partial<NavState> | null;
  return s && s.hs === 1 ? (s as NavState) : null;
}

export class Navigator {
  /** The screen on display, as last told by `go`, `back` or `sync`. */
  private shown: Ecran | null = null;

  /** `onScreen` receives the screen to show and the path just written to the
   *  URL (or expected back from a pop), `null` when the URL was left alone. */
  constructor(private readonly prefix: () => string,
              private readonly onScreen: (screen: Ecran, path: string | null) => void) {}

  /** Records a screen shown without going through this class: a route that
   *  Home Assistant passed in (popstate, typed URL). */
  sync(screen: Ecran): void {
    this.shown = screen;
  }

  /** `replace` forces a replacement: correcting the URL (unknown route, the
   *  put-away guard re-posting its own path) never deserves an entry. */
  go(to: Ecran, param: string | number | null = null,
     options: { replace?: boolean } = {}): void {
    const from = this.shown;
    // Going to one's parent is going back: a plain replace would leave the
    // parent twice in a row in the history.
    if (!options.replace && param === null && from !== null && parentOf(from) === to) {
      this.back(from);
      return;
    }
    const path = destinationOf(to).param && (param === null || param === undefined)
      ? null : pathOf(to, param);
    this.shown = to;
    if (path === null) {
      // A receipt being photographed has no id yet, so no /receipt/<id>.
      this.onScreen(to, null);
      return;
    }
    const mode: HistoryMode = !options.replace && from !== null
      ? historyModeFor(from, to) : 'replace';
    const beneath = mode === 'push'
      ? this.currentPath()
      : navState(window.history.state)?.parentPath ?? null;
    this.write(mode, { hs: 1, screen: to, parentPath: beneath }, path);
    this.onScreen(to, path);
  }

  /** The header ←: up one level, never a push. Pops when the entry beneath is
   *  the parent; otherwise (URL opened directly, entry beneath is a
   *  grandparent) replaces the current entry with the parent. No-op on a tab
   *  root, where the ← is not shown and system back leaves the panel. */
  back(current: Ecran): void {
    const parent = parentOf(current);
    if (parent === null) return;
    const parentPath = pathOf(parent);
    const state = navState(window.history.state);
    this.shown = parent;
    if (state && state.screen === current && state.parentPath === parentPath) {
      // No URL written here: the pop does it, and HA re-passes the route.
      window.history.back();
      this.onScreen(parent, parentPath);
      return;
    }
    // The entry beneath does not change, so neither does what it says of it.
    this.write('replace', { hs: 1, screen: parent, parentPath: state?.parentPath ?? null },
      parentPath);
    this.onScreen(parent, parentPath);
  }

  /** The path of the current entry, if it is one of ours to read. */
  private currentPath(): string | null {
    const prefix = this.prefix();
    const full = window.location.pathname;
    if (!full.startsWith(prefix)) return null;
    const path = full.slice(prefix.length);
    return parsePath(path) ? path : null;
  }

  private write(mode: HistoryMode, state: NavState, path: string): void {
    const url = `${this.prefix()}${path}`;
    if (mode === 'push') window.history.pushState(state, '', url);
    else window.history.replaceState(state, '', url);
    window.dispatchEvent(new CustomEvent('location-changed', {
      detail: { replace: mode === 'replace' }, bubbles: true, composed: true,
    }));
  }
}
