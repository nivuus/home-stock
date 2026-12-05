/** History policy for the panel: going DOWN to a detail pushes an entry,
 *  everything else replaces the current one, and going UP pops when the entry
 *  beneath is the parent. The system back gesture (Android, the HA app's back
 *  button) then walks up the screen hierarchy instead of replaying every tab
 *  the user ever touched.
 *
 *  Every URL write is followed by `location-changed` with a matching
 *  `detail.replace`: the Home Assistant frontend convention, after which HA
 *  re-passes `route` to the panel. */
import { parentOf, requiresParam, type Ecran } from './destinations';
import { parsePath, pathOf } from './router';

/** Stored in `history.state` by every entry this module writes, so it
 *  survives a reload.
 *  - `parentPath`: the path of the entry BENEATH this one, when known. It
 *    lets `back()` tell whether popping lands on the parent.
 *  - `depth`: how many pushed entries sit above the tab-level entry, this
 *    one included. Leaving a pushed detail sideways first pops that many, so
 *    the screens left behind do not stay in the history. */
export type NavState = { hs: 1; screen: Ecran; parentPath: string | null; depth: number };

export type HistoryMode = 'push' | 'replace';

function isStrictDescendant(screen: Ecran, ancestor: Ecran): boolean {
  for (let up = parentOf(screen); up !== null; up = parentOf(up)) {
    if (up === ancestor) return true;
  }
  return false;
}

/** `push` iff `to` is strictly below `from`: a Plus sub-page entered from
 *  Plus, a recipe under the recipe list, the item sheet under the stock.
 *  The four tab roots have no parent, so moving between them always
 *  replaces; so does every sideways or upward move. */
export function historyModeFor(from: Ecran, to: Ecran): HistoryMode {
  return isStrictDescendant(to, from) ? 'push' : 'replace';
}

function navState(value: unknown): NavState | null {
  const s = value as Partial<NavState> | null;
  return s && s.hs === 1 ? (s as NavState) : null;
}

export class Navigator {
  /** The screen on display, as last told by `go`, `back` or `sync`. */
  private shown: Ecran | null = null;

  /** Where to go once a pop (an unwind, or the ← popping to the parent)
   *  lands; null when no traversal is running. */
  private pending: { to: Ecran; param: string | number | null; replace: boolean } | null = null;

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

  /** True for a route that only echoes the intermediate entry of an unwind
   *  (or arrives while a traversal is running): the panel ignores it.
   *  Consumes the remembered path, so a later real visit is not swallowed. */
  consumeUnwindEcho(path: string): boolean {
    if (this.pending) return true;
    const echo = path === this.transientPath;
    this.transientPath = null;
    return echo;
  }

  /** `replace` forces a replacement: correcting the URL (unknown route, the
   *  put-away guard re-posting its own path) never deserves an entry, and
   *  never unwinds. */
  go(to: Ecran, param: string | number | null = null,
     options: { replace?: boolean } = {}): void {
    if (this.pending) {
      // A second request during the pop: the latest one wins.
      this.pending = { to, param, replace: options.replace ?? false };
      return;
    }
    const from = this.shown;
    // Going to one's parent is going back: a plain replace would leave the
    // parent twice in a row in the history.
    if (!options.replace && param === null && from !== null && parentOf(from) === to) {
      this.back(from);
      return;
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
    const current = navState(window.history.state);
    // A depth the history cannot hold was not written by this class: popping
    // that far would fire no popstate and leave navigation pending forever.
    const stored = current?.depth ?? 0;
    const depth = stored < window.history.length ? stored : 0;
    if (!options.replace && mode === 'replace' && depth > 0) {
      // Sideways from a pushed detail: replacing it would leave its ancestors
      // beneath, and system back would walk through screens already left.
      this.traverse(-depth, { to, param, replace: false });
      return;
    }
    this.shown = to;
    const state: NavState = mode === 'push'
      ? { hs: 1, screen: to, parentPath: this.currentPath(), depth: depth + 1 }
      : { hs: 1, screen: to, parentPath: current?.parentPath ?? null, depth };
    this.write(mode, state, path);
    this.onScreen(to, path);
  }

  /** Moves through the history and, once `popstate` lands, goes to the
   *  target from the screen the landed entry holds. For an unwind this pops
   *  to the tab-level entry, so stock → scanner → item sheet still pushes the
   *  item sheet over the stock, while recipes → recipe → Liste leaves only
   *  the list. Nothing is shown and nothing is written until then: a `go`
   *  in the meantime only replaces the target, and `back` waits. */
  private traverse(delta: number, target: NonNullable<Navigator['pending']>): void {
    this.pending = target;
    const landed = (): void => {
      window.removeEventListener('popstate', landed);
      const { to, param, replace } = this.pending!;
      this.pending = null;
      const landedPath = this.currentPath();
      this.shown = navState(window.history.state)?.screen
        ?? (landedPath !== null ? parsePath(landedPath)?.screen : null) ?? null;
      const wanted = requiresParam(to) && param === null ? null : pathOf(to, param);
      if (!replace && wanted !== null && wanted === landedPath) {
        // Landed on the target itself (the ← popping to the parent).
        this.shown = to;
        this.onScreen(to, wanted);
        return;
      }
      this.transientPath = landedPath;
      this.go(to, param, { replace });
    };
    window.addEventListener('popstate', landed);
    window.history.go(delta);
  }

  /** The header ←: up one level, never a push. Pops when the entry beneath is
   *  the parent; otherwise (URL opened directly, entry beneath is a
   *  grandparent) replaces the current entry with the parent. No-op on a tab
   *  root, where the ← is not shown and system back leaves the panel. */
  back(current: Ecran): void {
    const parent = parentOf(current);
    // During an unwind the history is moving: its target already decides.
    if (parent === null || this.pending) return;
    const parentPath = pathOf(parent);
    const state = navState(window.history.state);
    if (state && state.screen === current && state.parentPath === parentPath) {
      // Until the pop lands, history.state is still the child's: a `go` in
      // between must queue behind it, not read that stale entry.
      this.traverse(-1, { to: parent, param: null, replace: false });
      return;
    }
    this.shown = parent;
    // The entry beneath does not change, so neither does what it says of it.
    this.write('replace', { hs: 1, screen: parent, parentPath: state?.parentPath ?? null,
                            depth: state?.depth ?? 0 }, parentPath);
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
