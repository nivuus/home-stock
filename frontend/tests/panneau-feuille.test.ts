import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/panneau';
import type { Hass } from '../src/connexion';

/** The batch sheet over the Stock tab, inside the whole panel: the system
 *  back closes it and stays on Stock, and no way of closing it leaves an
 *  entry behind. */

const LOT = {
  id: 7, remaining: 1, best_before: '2026-12-20', best_before_estimated: 0,
  product_id: 3, product_name: 'Beurre', base_unit: 'piece', location_id: 1, location_name: 'Frigo',
};

const ANSWERS: Record<string, unknown> = {
  'home_stock/session/current': null,
  'home_stock/session/last_finished': null,
  'home_stock/batches/list': { batches: [LOT] },
  'home_stock/locations/list': { locations: [{ id: 1, name: 'Frigo', position: 1 }] },
  'home_stock/session/unstored': { lines: [] },
  'home_stock/list/items': { items: [], store_id: null, store_name: null,
    estimate: { amount: 0, confidence: 1, priced: 0, total: 0 } },
  'home_stock/stock/view_settings': { expiration_alert_days: 3, today: '2026-12-05' },
};

function hass(): Hass {
  return {
    connection: {
      sendMessagePromise: vi.fn((msg: { type: string }) =>
        Promise.resolve(msg.type in ANSWERS ? ANSWERS[msg.type] : {})),
      subscribeMessage: vi.fn().mockResolvedValue(() => {}),
    },
    language: 'fr',
    config: { currency: 'EUR', time_zone: 'Europe/Paris' },
  } as unknown as Hass;
}

type Panel = HTMLElement & { hass: Hass; route: unknown; ecran: string; updateComplete: Promise<boolean> };

async function settle(panel: Panel): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await panel.updateComplete;
    const stock = panel.shadowRoot!.querySelector('home-stock-stock') as (HTMLElement & {
      updateComplete: Promise<boolean> }) | null;
    await stock?.updateComplete;
  }
}

/** The browser outside the panel, then HA opening it on Stock. */
async function openOnStock(): Promise<Panel> {
  window.history.replaceState(null, '', '/lovelace/0');
  window.history.pushState(null, '', '/home-stock/stock');
  const panel = document.createElement('home-stock-panel') as Panel;
  panel.hass = hass();
  panel.route = { prefix: '/home-stock', path: '/stock' };
  document.body.appendChild(panel);
  await settle(panel);
  return panel;
}

function stockOf(panel: Panel): HTMLElement {
  return panel.shadowRoot!.querySelector('home-stock-stock') as HTMLElement;
}

function sheetOf(panel: Panel): Element | null {
  return stockOf(panel)?.shadowRoot!.querySelector('home-stock-feuille-lot') ?? null;
}

async function openSheet(panel: Panel): Promise<void> {
  const row = stockOf(panel).shadowRoot!.querySelector<HTMLButtonElement>('[data-batch="7"]');
  expect(row, 'the batch row').not.toBeNull();
  row!.click();
  await settle(panel);
  expect(sheetOf(panel), 'the sheet').not.toBeNull();
}

function popped(): Promise<void> {
  return new Promise((resolve) => window.addEventListener('popstate',
    () => setTimeout(resolve, 0), { once: true }));
}

describe('panel: the batch sheet and the system back', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('back closes the sheet and stays on Stock', async () => {
    const panel = await openOnStock();
    await openSheet(panel);
    expect(window.location.pathname).toBe('/home-stock/stock');

    const landed = popped();
    window.history.back();
    await landed;
    await settle(panel);

    expect(sheetOf(panel)).toBeNull();
    expect(panel.ecran).toBe('stock');
    expect(window.location.pathname).toBe('/home-stock/stock');
  });

  it('Escape, then back, leaves the panel: no stray entry', async () => {
    const panel = await openOnStock();
    await openSheet(panel);

    const landed = popped();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await landed;
    await settle(panel);
    expect(sheetOf(panel)).toBeNull();
    expect((window.history.state as { overlay?: true } | null)?.overlay).toBeUndefined();

    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');
  });

  it('a tab tapped with the sheet open goes there, and back then leaves the panel', async () => {
    const panel = await openOnStock();
    await openSheet(panel);

    const bar = panel.shadowRoot!.querySelector('hs-nav-bar')!;
    (bar.shadowRoot!.querySelector('[data-tab="list"]') as HTMLButtonElement).click();
    await popped();
    await settle(panel);

    expect(panel.ecran).toBe('liste');
    expect(window.location.pathname).toBe('/home-stock/list');

    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');
  });
});

describe('panel: an overlay entry with no sheet over it', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  const STOCK_STATE = { hs: 1, screen: 'stock', parentPath: null, depth: 0, parents: [] };

  it('a reload on the sheet’s entry lands on Stock, the camera stays closed, the entry goes', async () => {
    window.history.replaceState(null, '', '/lovelace/0');
    window.history.pushState(STOCK_STATE, '', '/home-stock/stock');
    window.history.pushState({ ...STOCK_STATE, overlay: true }, '', '/home-stock/stock');
    const panel = document.createElement('home-stock-panel') as Panel;
    panel.hass = hass();
    panel.route = { prefix: '/home-stock', path: '/stock' };
    const landed = popped();
    document.body.appendChild(panel);
    await landed;
    await settle(panel);

    expect(panel.ecran).toBe('stock');
    expect(panel.shadowRoot!.querySelector('home-stock-scanner')).toBeNull();
    expect(window.history.state).toEqual(STOCK_STATE);

    const left = popped();
    window.history.back();
    await left;
    expect(window.location.pathname).toBe('/lovelace/0');
  });

  it('Forward back onto a closed sheet’s entry takes it away, with no route passed', async () => {
    const panel = await openOnStock();
    await openSheet(panel);
    const closed = popped();
    window.history.back();
    await closed;
    await settle(panel);

    // Home Assistant passes no route: the URL did not change.
    const forward = popped();
    window.history.forward();
    await forward;
    await new Promise((resolve) => setTimeout(resolve, 0));
    await settle(panel);

    expect((window.history.state as { overlay?: true } | null)?.overlay).toBeUndefined();
    expect(panel.ecran).toBe('stock');
    expect(sheetOf(panel)).toBeNull();
  });
});
