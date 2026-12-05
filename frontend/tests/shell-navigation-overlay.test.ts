import { afterEach, describe, expect, it, vi } from 'vitest';
import { Navigator, type NavState } from '../src/shell/navigation';
import type { Ecran } from '../src/panneau';

/** A sheet over a screen is a history entry of its own (same URL), so the
 *  system back closes the sheet instead of leaving the screen. The entry is
 *  the Navigator's business: a route change or a depth change never counts
 *  it, and every way of closing the sheet takes it away. */

const PREFIX = '/home-stock';

/** Resolves once the pending traversal has fired `popstate` and every
 *  listener registered before this one has run. */
function popped(): Promise<void> {
  return new Promise((resolve) => window.addEventListener('popstate',
    () => setTimeout(resolve, 0), { once: true }));
}

/** A browser outside the panel, then the panel on `path`: the first entry
 *  tells whether a back left the panel. */
function openPanelOn(path: string, state: NavState | null = null): void {
  window.history.replaceState(null, '', '/lovelace/0');
  window.history.pushState(state, '', `${PREFIX}${path}`);
}

function newNavigator(start: Ecran) {
  const shown: Array<[Ecran, string | null]> = [];
  const nav = new Navigator(() => PREFIX, (screen, path) => { shown.push([screen, path]); });
  nav.sync(start);
  return { nav, shown };
}

const STOCK: NavState = { hs: 1, screen: 'stock', parentPath: null, depth: 0, parents: [] };

describe('Navigator: a sheet is a history entry', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('pushes one entry with the same URL, its state the screen’s, marked', () => {
    openPanelOn('/stock', STOCK);
    const { nav } = newNavigator('stock');
    const length = window.history.length;
    const announced = vi.fn();
    window.addEventListener('location-changed', announced);

    nav.pushOverlay(() => {});

    window.removeEventListener('location-changed', announced);
    expect(window.history.length).toBe(length + 1);
    expect(window.location.pathname).toBe('/home-stock/stock');
    expect(window.history.state).toEqual({ ...STOCK, overlay: true });
    // No route change: Home Assistant has nothing to hear about.
    expect(announced).not.toHaveBeenCalled();
    // The screen under the sheet still answers for itself.
    expect(nav.tabFor('stock')).toBe('stock');
  });

  it('the system back closes the sheet and stays on the screen', async () => {
    openPanelOn('/stock', STOCK);
    const { nav, shown } = newNavigator('stock');
    const dismiss = vi.fn();
    nav.pushOverlay(dismiss);

    const landed = popped();
    window.history.back();
    await landed;

    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home-stock/stock');
    expect(window.history.state).toEqual(STOCK);
    expect(shown).toEqual([]);

    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');
  });

  it('closing the sheet (Escape, scrim, a write) takes its entry away, once', async () => {
    openPanelOn('/stock', STOCK);
    const { nav, shown } = newNavigator('stock');
    const dismiss = vi.fn();
    const handle = nav.pushOverlay(dismiss);

    const landed = popped();
    handle.close();
    handle.close();
    await landed;

    // The owner closed it: nothing to tell it back.
    expect(dismiss).not.toHaveBeenCalled();
    expect(window.history.state).toEqual(STOCK);
    expect(shown).toEqual([]);
    expect(nav.consumeUnwindEcho('/stock')).toBe(false);

    // No stray entry: the next back leaves the panel.
    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');
  });

  it('a close after the system back already took the entry does not pop again', async () => {
    openPanelOn('/stock', STOCK);
    const { nav } = newNavigator('stock');
    const handle = nav.pushOverlay(() => handle.close());
    const back = vi.spyOn(window.history, 'go');

    const landed = popped();
    window.history.back();
    await landed;

    expect(back).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home-stock/stock');
  });

  it('a tab with the sheet open closes it, then switches, with no entry left behind', async () => {
    openPanelOn('/stock', STOCK);
    const { nav, shown } = newNavigator('stock');
    const dismiss = vi.fn();
    nav.pushOverlay(dismiss);

    const landed = popped();
    nav.go('liste');
    expect(dismiss).toHaveBeenCalledTimes(1);
    await landed;

    expect(window.location.pathname).toBe('/home-stock/list');
    expect(window.history.state).toEqual({ ...STOCK, screen: 'liste' });
    expect(shown).toEqual([['liste', '/list']]);

    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');
  });

  it('a detail opened from the sheet sits on the screen, not on the sheet’s entry', async () => {
    openPanelOn('/stock', STOCK);
    const { nav, shown } = newNavigator('stock');
    nav.pushOverlay(() => {});

    const landed = popped();
    nav.go('consommation', 7);           // « J'en mange »
    await landed;

    expect(window.location.pathname).toBe('/home-stock/eat/7');
    expect(window.history.state).toEqual({
      hs: 1, screen: 'consommation', parentPath: '/stock', depth: 1, parents: ['stock'],
    });
    expect(shown).toEqual([['consommation', '/eat/7']]);

    const up = popped();
    nav.back('consommation');
    await up;
    expect(window.location.pathname).toBe('/home-stock/stock');
    expect(window.history.state).toEqual(STOCK);
  });

  it('a second sheet replaces the first without a second entry', async () => {
    openPanelOn('/stock', STOCK);
    const { nav } = newNavigator('stock');
    const first = vi.fn();
    const length = window.history.length;
    nav.pushOverlay(first);
    const second = nav.pushOverlay(() => {});

    expect(first).toHaveBeenCalledTimes(1);
    expect(window.history.length).toBe(length + 1);

    const landed = popped();
    second.close();
    await landed;
    expect(window.history.state).toEqual(STOCK);
  });

  it('an entry marked by a sheet that no longer exists (a reload) is taken away', async () => {
    openPanelOn('/stock', STOCK);
    window.history.pushState({ ...STOCK, overlay: true }, '', `${PREFIX}/stock`);
    const { nav, shown } = newNavigator('stock');   // the reload: sync with no sheet

    const landed = popped();
    nav.dropStaleOverlay();
    await landed;

    expect(window.history.state).toEqual(STOCK);
    expect(shown).toEqual([]);
  });

  it('a route passed while a sheet’s entry is taken away is a real one, never an echo', () => {
    openPanelOn('/stock', STOCK);
    window.history.pushState({ ...STOCK, overlay: true }, '', `${PREFIX}/stock`);
    const { nav } = newNavigator('stock');

    nav.dropStaleOverlay();

    // The drop changes no URL: nothing it does can come back as a route.
    expect(nav.consumeUnwindEcho('/stock')).toBe(false);
  });

  it('attached, Forward onto a closed sheet’s entry takes it away with no route', async () => {
    openPanelOn('/stock', STOCK);
    const { nav } = newNavigator('stock');
    nav.attach();
    const handle = nav.pushOverlay(() => {});
    const closed = popped();
    handle.close();
    await closed;

    let pops = 0;
    const count = (): void => { pops += 1; };
    window.addEventListener('popstate', count);
    window.history.forward();
    // Forward onto the marked entry, then the drop's own pop back off it.
    await vi.waitFor(() => expect(pops).toBe(2), { timeout: 1000 });
    window.removeEventListener('popstate', count);
    nav.detach();

    expect(window.history.state).toEqual(STOCK);
  });
});
