/** History policy for the panel: going DOWN to a detail pushes an entry,
 *  everything else replaces the current one, and going UP pops when the entry
 *  beneath is the parent. The system back gesture (Android, the HA app's back
 *  button) then walks up the screen hierarchy instead of replaying every tab
 *  the user ever touched.
 *
 *  Contextual screens (scanner, item sheet, « manger », receipt, recipe, meal
 *  validation) have no fixed parent: whoever opens one is its parent. The entry records the
 *  screens beneath it, so ← returns to the opener and the tab bar keeps
 *  highlighting the opener's tab.
 *
 *  Every URL write is followed by `location-changed` with a matching
 *  `detail.replace`: the Home Assistant frontend convention, after which HA
 *  re-passes `route` to the panel.
 *
 *  A sheet over a screen (`pushOverlay`) is one more entry, same URL, its
 *  state the screen's marked `overlay`: the system back closes the sheet
 *  instead of leaving the screen. It is neither a route nor a depth: any
 *  navigation first takes it away, and so does every close of the sheet. */
import { isContextual, parentOf, requiresParam, tabOf, type Ecran, type TabId } from './destinations';
import { parsePath, pathOf } from './router';

/** Stored in `history.state` by every entry this module writes, so it
 *  survives a reload.
 *  - `parentPath`: the path of the entry BENEATH this one, when known.
 *  - `depth`: how many pushed entries sit above the tab-level entry, this
 *    one included. Leaving a pushed detail sideways first pops that many, so
 *    the screens left behind do not stay in the history.
 *  - `parents`: the screens of the entries beneath, the tab-level one first
 *    and the one just beneath last; empty on the tab-level entry. It is
 *    what makes an opener the parent of a contextual screen. */
export type NavState = {
  hs: 1; screen: Ecran; parentPath: string | null; depth: number; parents: Ecran[];
  /** Set on the entry a sheet pushed over the screen (see `pushOverlay`). */
  overlay?: true;
};

/** What the owner of a sheet holds: `close` takes the sheet's entry away
 *  (a no-op once the system back or a navigation already did). */
export type OverlayHandle = { close(): void };

function isOverlayEntry(state: unknown): boolean {
  return (state as { overlay?: unknown } | null)?.overlay === true;
}

export type HistoryMode = 'push' | 'replace';

type Target = { to: Ecran; param: string | number | null; replace: boolean };

function isStrictDescendant(screen: Ecran, ancestor: Ecran): boolean {
  for (let up = parentOf(screen); up !== null; up = parentOf(up)) {
    if (up === ancestor) return true;
  }
  return false;
}

/** `push` iff `to` is below `from`: a contextual detail opened from
 *  anywhere (the scanner from Courses, the receipt from the trip), a Plus
 *  sub-page entered from Plus, a recipe under the recipe list. The four tab
 *  roots have no parent, so moving between them always replaces; so does
 *  every sideways or upward move, and a screen replacing itself. */
export function historyModeFor(from: Ecran, to: Ecran): HistoryMode {
  if (to === from) return 'replace';
  if (isContextual(to)) return 'push';
  return isStrictDescendant(to, from) ? 'push' : 'replace';
}

function navState(value: unknown): NavState | null {
  const s = value as Partial<NavState> | null;
  if (!s || s.hs !== 1) return null;
  // An entry written before `parents` existed reads as having none. The
  // overlay mark belongs to one entry: never copied into the next.
  const { overlay: _overlay, ...rest } = s as NavState;
  return { ...rest, parents: Array.isArray(s.parents) ? s.parents : [] };
}

/** The screen of the entry just beneath, from `parents`, or from its path
 *  for an entry that does not carry them. */
function beneath(state: NavState): Ecran | null {
  if (state.parents.length > 0) return state.parents[state.parents.length - 1];
  return state.parentPath !== null ? parsePath(state.parentPath)?.screen ?? null : null;
}

export class Navigator {
  /** The screen on display, as last told by `go`, `back` or `sync`. */
  private shown: Ecran | null = null;

  /** True while a traversal runs (an unwind, the ← popping to the parent,
   *  a sheet's entry taken away). */
  private moving = false;

  /** Where to go once that traversal lands; null to stay where it lands. */
  private pending: Target | null = null;

  /** True while the running traversal only takes a sheet's entry away (the
   *  URL does not change): a route passed meanwhile is a real one, never the
   *  echo of an unwind. */
  private quiet = false;

  /** The sheet whose entry is on top of the history, if any. */
  private overlay: { dismiss: () => void } | null = null;

  /** The intermediate path an unwind popped to: Home Assistant re-passes it
   *  as a route, and the panel must not show that screen. */
  private transientPath: string | null = null;

  /** `onScreen` receives the screen to show and the path just written to the
   *  URL (or expected back from a pop), `null` when the URL was left alone. */
  constructor(private readonly prefix: () => string,
              private readonly onScreen: (screen: Ecran, path: string | null) => void) {}

  /** Records a screen shown without going through this class: a route that
   *  Home Assistant passed in (popstate, typed URL). */
  sync(screen: Ecran): void {
    this.shown = screen;
  }

  /** The current entry's state, when it is the one of `screen`. */
  private ownState(screen: Ecran): NavState | null {
    const state = navState(window.history.state);
    return state && state.screen === screen ? state : null;
  }

  /** Where ← leads from `screen`: the opener of a contextual screen when the
   *  history knows it, the table's parent otherwise (a direct open). */
  parentFor(screen: Ecran): Ecran | null {
    const own = this.ownState(screen);
    if (isContextual(screen) && own && own.depth > 0) {
      const opener = beneath(own);
      if (opener !== null) return opener;
    }
    return parentOf(screen);
  }

  /** The tab to highlight for `screen`: the tab of the entry the user
   *  started from, so a scan opened from Courses stays under Courses. */
  tabFor(screen: Ecran): TabId {
    const own = this.ownState(screen);
    return tabOf(own && own.depth > 0 && own.parents.length > 0 ? own.parents[0] : screen);
  }

  /** True for a route that only echoes the intermediate entry of an unwind
   *  (or arrives while a traversal is running): the panel ignores it.
   *  Consumes the remembered path, so a later real visit is not swallowed. */
  consumeUnwindEcho(path: string): boolean {
    if (this.moving && !this.quiet) return true;
    const echo = path === this.transientPath;
    this.transientPath = null;
    return echo;
  }

  /** `replace` forces a replacement: correcting the URL (an unknown or a
   *  legacy route) never deserves an entry, and never unwinds. */
  go(to: Ecran, param: string | number | null = null,
     options: { replace?: boolean } = {}): void {
    if (this.moving) {
      // A second request during the pop: the latest one wins; from then on
      // the pop is an unwind of its own, whose landing echoes.
      this.pending = { to, param, replace: options.replace ?? false };
      this.quiet = false;
      return;
    }
    if (this.overlay || isOverlayEntry(window.history.state)) {
      // A sheet is open: it goes first, with its entry, so whatever comes
      // next is written over the screen's entry, never over the sheet's.
      this.releaseOverlay()?.dismiss();
      this.traverse(-1, { to, param, replace: options.replace ?? false });
      return;
    }
    const from = this.shown;
    const current = navState(window.history.state);
    // A depth the history cannot hold was not written by this class: popping
    // that far would fire no popstate and leave navigation pending forever.
    const stored = current?.depth ?? 0;
    const trusted = stored < window.history.length;
    const depth = trusted ? stored : 0;
    const parents = trusted && current ? current.parents : [];
    if (!options.replace && param === null && from !== null) {
      // Going to a screen already beneath is going back to it: the opener of
      // a scan, the list of a recipe. A plain move would leave it twice in
      // the history.
      const own = current && current.screen === from ? parents : [];
      const index = own.lastIndexOf(to);
      if (index >= 0 && own.length - index <= depth) {
        this.traverse(index - own.length, { to, param: null, replace: false });
        return;
      }
      if (this.parentFor(from) === to) {
        this.back(from);
        return;
      }
    }
    const path = requiresParam(to) && (param === null || param === undefined)
      ? null : pathOf(to, param);
    if (path === null) {
      // A screen whose parameter is required has no URL without it.
      // history.state.screen keeps the previous screen: harmless, since
      // back() then finds screen !== current and replaces with the parent,
      // whose path the URL still shows.
      this.shown = to;
      this.onScreen(to, null);
      return;
    }
    const mode: HistoryMode = !options.replace && from !== null
      ? historyModeFor(from, to) : 'replace';
    if (!options.replace && mode === 'replace' && depth > 0) {
      // Sideways from a pushed detail: replacing it would leave its ancestors
      // beneath, and system back would walk through screens already left.
      this.traverse(-depth, { to, param, replace: false });
      return;
    }
    this.shown = to;
    const state: NavState = mode === 'push'
      ? { hs: 1, screen: to, parentPath: this.currentPath(), depth: depth + 1,
          parents: [...parents, from as Ecran] }
      : { hs: 1, screen: to, parentPath: current?.parentPath ?? null, depth, parents };
    this.write(mode, state, path);
    this.onScreen(to, path);
  }

  /** Moves through the history and, once `popstate` lands, goes to the
   *  target from the screen the landed entry holds. For an unwind this pops
   *  to the tab-level entry, so recipes → recipe → the list tab leaves only
   *  the list. Nothing is shown and nothing is written until then: a `go` in the
   *  meantime only replaces the target, and `back` waits. */
  private traverse(delta: number, target: Target | null): void {
    this.moving = true;
    this.pending = target;
    this.quiet = target === null;
    const landed = (): void => {
      window.removeEventListener('popstate', landed);
      const next = this.pending;
      this.moving = false;
      this.pending = null;
      this.quiet = false;
      if (next === null) {
        // A sheet's entry taken away: the screen beneath is the one on
        // display (applied from the route, or shown all along), and the URL
        // did not change. Nothing to show, nothing to record.
        return;
      }
      const landedPath = this.currentPath();
      const landedScreen = navState(window.history.state)?.screen
        ?? (landedPath !== null ? parsePath(landedPath)?.screen : null) ?? null;
      const { to, param, replace } = next;
      this.shown = landedScreen;
      const wanted = requiresParam(to) && param === null ? null : pathOf(to, param);
      if (!replace && landedScreen === to && (wanted === null || wanted === landedPath)) {
        // Landed on the target itself (← popping to the opener or parent).
        this.onScreen(to, landedPath);
        return;
      }
      this.transientPath = landedPath;
      this.go(to, param, { replace });
    };
    window.addEventListener('popstate', landed);
    window.history.go(delta);
  }

  /** The header ←: up one level, never a push. Pops when the entry beneath is
   *  the parent (or the opener); otherwise (URL opened directly, entry beneath
   *  is a grandparent) replaces the current entry with the parent. No-op on a
   *  tab root, where the ← is not shown and system back leaves the panel. */
  back(current: Ecran): void {
    const parent = this.parentFor(current);
    // During an unwind the history is moving: its target already decides.
    if (parent === null || this.moving) return;
    if (this.overlay || isOverlayEntry(window.history.state)) {
      // The sheet's entry goes first; landing on the screen, `go` to its
      // parent is this same ←.
      this.releaseOverlay()?.dismiss();
      this.traverse(-1, { to: parent, param: null, replace: false });
      return;
    }
    const own = this.ownState(current);
    if (own && own.depth > 0 && beneath(own) === parent) {
      // Until the pop lands, history.state is still the child's: a `go` in
      // between must queue behind it, not read that stale entry.
      this.traverse(-1, { to: parent, param: null, replace: false });
      return;
    }
    const parentPath = pathOf(parent);
    const state = navState(window.history.state);
    this.shown = parent;
    // The entry beneath does not change, so neither does what it says of it.
    this.write('replace', { hs: 1, screen: parent, parentPath: state?.parentPath ?? null,
                            depth: state?.depth ?? 0, parents: state?.parents ?? [] }, parentPath);
    this.onScreen(parent, parentPath);
  }

  /** Opens a sheet over the screen as its own history entry: same URL, the
   *  screen's state marked `overlay`, no `location-changed` (no route
   *  changed). The system back then pops it, and `dismiss` tells the owner
   *  to close the sheet. One sheet at a time: a second one takes over the
   *  entry of the first, whose owner is dismissed. */
  pushOverlay(dismiss: () => void): OverlayHandle {
    const entry = { dismiss };
    const previous = this.releaseOverlay();
    if (previous) previous.dismiss();
    else if (!isOverlayEntry(window.history.state)) {
      const state = (window.history.state ?? {}) as object;
      window.history.pushState({ ...state, overlay: true }, '', window.location.href);
    }
    this.overlay = entry;
    window.addEventListener('popstate', this.onOverlayPopped);
    return {
      close: () => {
        if (this.overlay !== entry) return;
        this.releaseOverlay();
        if (!this.moving && isOverlayEntry(window.history.state)) this.traverse(-1, null);
      },
    };
  }

  /** A marked entry with no sheet over it (the page was reloaded with a
   *  sheet open, or Forward came back onto it): a back would do nothing
   *  visible, so it is taken away now. Call it once the route is applied:
   *  the drop changes no URL, so no route follows it. */
  dropStaleOverlay(): void {
    if (this.overlay || this.moving || !isOverlayEntry(window.history.state)) return;
    this.traverse(-1, null);
  }

  /** Watches every arrival on an entry while the panel is mounted: Forward
   *  onto a closed sheet's entry passes no route (same URL), so the drop
   *  cannot wait for one. */
  attach(): void {
    window.addEventListener('popstate', this.onArrival);
  }

  detach(): void {
    window.removeEventListener('popstate', this.onArrival);
  }

  private onArrival = (): void => {
    this.dropStaleOverlay();
  };

  /** The system back popped the sheet's entry. */
  private onOverlayPopped = (): void => {
    if (isOverlayEntry(window.history.state)) return;
    this.releaseOverlay()?.dismiss();
  };

  /** Forgets the open sheet and stops listening for it; returns it. */
  private releaseOverlay(): { dismiss: () => void } | null {
    const overlay = this.overlay;
    this.overlay = null;
    window.removeEventListener('popstate', this.onOverlayPopped);
    return overlay;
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
