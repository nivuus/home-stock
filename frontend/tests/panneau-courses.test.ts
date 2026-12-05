/** One whole trip through the panel, with the gestures a user has: start
 *  from Courses, scan from Courses (the scanner opens over it), « Au
 *  panier », back to Courses with the cart refreshed, finish, photograph
 *  the receipt of THAT trip. The server is in memory and answers like the
 *  real one (`session/current` is `null` with no trip open). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/panneau';
import type { Hass } from '../src/connexion';

const LOOKUP = {
  code: '3229820129488', known: true,
  article: { id: 42, label: 'Muesli', brand: null, net_quantity: 500, image: null,
             nutriscore: null, kcal_per_base_unit: null },
  product: { id: 9, name: 'Muesli', base_unit: 'g', default_location_id: 3, default_shelf_life_days: 10 },
  off: null, off_raw: null, off_source: null, candidates: [], preselected_product_id: null,
  price: { price_per_base_unit: 0.004, source: 'last_known', store: null },
  conversion_offer: null, throttled: false, timed_out: false,
};

function tripServer(options: { finishOffline?: boolean } = {}) {
  const stores = [{ id: 1, name: 'Carrefour', position: 0, active: 1, observed_sessions: 2, last_seen: null }];
  const lines: Record<string, unknown>[] = [];
  let trip: { id: number; state: string; store: string | null } | null = null;
  const totals = () => ({ lines: lines.length, pending: lines.length,
                          total: lines.reduce((s, l) => s + (l.quantity as number) * (l.unit_price as number), 0) });
  const answer = async (msg: Record<string, any>): Promise<unknown> => {
    switch (msg.type) {
      case 'home_stock/stores/list': return { stores };
      case 'home_stock/list/items':
        return { items: [], store_id: 1, store_name: 'Carrefour', estimate: { amount: 0, confidence: 0, priced: 0 } };
      case 'home_stock/lookup': return LOOKUP;
      case 'home_stock/session/last_finished': return null;
      case 'home_stock/session/current':
        return trip && trip.state === 'shopping'
          ? { session: { ...trip, started_at: '2026-12-05T10:00:00', closed_at: null }, lines, totals: totals(), stores }
          : null;
      case 'home_stock/session/start':
        trip = { id: 7, state: 'shopping', store: stores.find((s) => s.id === msg.store_id)?.name ?? null };
        return trip;
      case 'home_stock/session/add_line':
        lines.push({ id: 100 + lines.length, article_id: msg.article_id, quantity: msg.quantity,
                     unit_price: msg.unit_price, stored_at: null, batch_id: null, product_id: 9,
                     product_name: 'Muesli', base_unit: 'g', default_location_id: 3,
                     default_shelf_life_days: 10, days_after_opening: null, article_label: 'Muesli',
                     brand: null, image: null, net_quantity: 500, aisle_name: 'Épicerie', aisle_position: 0 });
        return lines[lines.length - 1];
      case 'home_stock/session/finish':
        if (options.finishOffline) throw new Error('network');
        trip = { ...trip!, state: 'done' };
        return { session_id: msg.session_id, stored: lines.map((l) => ({ line_id: l.id, batch_id: 1 })),
                 to_store: [], unticked_removed: 0, total: totals().total };
      default: return {};
    }
  };
  return { answer };
}

type Panel = HTMLElement & { hass: Hass; route: unknown; ecran: string; updateComplete: Promise<boolean> };

async function settle(el: Panel, until?: () => boolean): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
    await el.updateComplete;
    if (until?.()) return;
  }
}

async function child(el: Panel, tag: string): Promise<any> {
  const found = el.shadowRoot!.querySelector(tag) as any;
  expect(found, tag).not.toBeNull();
  await found.updateComplete;
  return found;
}

describe('panel: one trip, from the Courses tab to its receipt', () => {
  let onPop: () => void;
  // A trip is a phone in a shop: the scan is the floating button of the
  // bottom bar. jsdom's 1024 px would be desktop, where it is in the header.
  const initialWidth = window.innerWidth;
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: 412, configurable: true, writable: true });
  });
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: initialWidth, configurable: true, writable: true });
  });
  beforeEach(() => { window.localStorage.clear(); });
  afterEach(() => {
    window.removeEventListener('popstate', onPop);
    document.body.innerHTML = '';
  });

  it('starts, scans into the cart, comes back to Courses, finishes and opens the receipt', async () => {
    const server = tripServer();
    const send = vi.fn(server.answer);
    const el = document.createElement('home-stock-panel') as Panel;
    el.hass = { connection: { sendMessagePromise: send, subscribeMessage: vi.fn().mockResolvedValue(() => {}) },
                language: 'fr', config: { currency: 'EUR' } } as unknown as Hass;
    // Home Assistant hands the route back on the browser's history moves.
    onPop = () => { el.route = { prefix: '/home-stock', path: window.location.pathname.slice('/home-stock'.length) }; };
    window.addEventListener('popstate', onPop);
    window.history.replaceState(null, '', '/home-stock/shopping');
    el.route = { prefix: '/home-stock', path: '/shopping' };
    document.body.appendChild(el);
    await settle(el);
    expect(el.ecran).toBe('courses');

    // avant: the last store preselected, one button.
    let courses = await child(el, 'home-stock-courses');
    await settle(el);
    courses.shadowRoot.querySelector('.start').click();
    await settle(el, () => !!courses.shadowRoot.querySelector('home-stock-courses-panier'));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'home_stock/session/start', store_id: 1 }));

    // The floating Scan button: the scanner opens over Courses.
    (await child(el, 'hs-nav-bar')).dispatchEvent(new CustomEvent('action-primaire'));
    await el.updateComplete;
    expect(el.ecran).toBe('scanner');
    (await child(el, 'home-stock-scanner')).dispatchEvent(new CustomEvent('code-lu', {
      detail: { code: '3229820129488' }, bubbles: true, composed: true }));
    await settle(el, () => el.ecran === 'fiche');
    const sheet = await child(el, 'home-stock-fiche');
    sheet.shadowRoot.querySelector('.action-principale').click();
    await settle(el, () => el.ecran === 'scanner');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'home_stock/session/add_line', article_id: 42 }));
    expect((await child(el, 'home-stock-scanner')).derniereFiche).toMatchObject({ statut: 'Ajouté au panier.' });

    // The scanner's ← returns to Courses, the cart refreshed.
    (await child(el, 'hs-header')).dispatchEvent(new CustomEvent('back-requested', { bubbles: true, composed: true }));
    await settle(el, () => el.ecran === 'courses');
    expect(el.ecran).toBe('courses');
    courses = await child(el, 'home-stock-courses');
    const cart = courses.shadowRoot.querySelector('home-stock-courses-panier');
    await cart.updateComplete;
    expect(cart.shadowRoot.querySelector('.total').textContent).toContain('1 article');

    // Finish: the recap, then the receipt tied to trip 7.
    courses.shadowRoot.querySelector('.finish').click();
    await settle(el, () => !!courses.shadowRoot.querySelector('.photo:not([disabled])'));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'home_stock/session/finish', session_id: 7 }));
    expect(courses.shadowRoot.querySelector('.card-done').textContent).toContain('1 article mis en stock');
    courses.shadowRoot.querySelector('.photo').click();
    await settle(el, () => el.ecran === 'ticket');
    const receipt = await child(el, 'home-stock-ticket');
    expect(receipt.sessionId).toBe(7);
    expect(receipt.shadowRoot.querySelector('.photo')).not.toBeNull();
  });

  it('after an offline « Terminer », a scan offers to put the item away, not to add it to the closed cart', async () => {
    const server = tripServer({ finishOffline: true });
    const send = vi.fn(server.answer);
    const el = document.createElement('home-stock-panel') as Panel;
    el.hass = { connection: { sendMessagePromise: send, subscribeMessage: vi.fn().mockResolvedValue(() => {}) },
                language: 'fr', config: { currency: 'EUR' } } as unknown as Hass;
    onPop = () => { el.route = { prefix: '/home-stock', path: window.location.pathname.slice('/home-stock'.length) }; };
    window.addEventListener('popstate', onPop);
    window.history.replaceState(null, '', '/home-stock/shopping');
    el.route = { prefix: '/home-stock', path: '/shopping' };
    document.body.appendChild(el);
    await settle(el);
    const courses = await child(el, 'home-stock-courses');
    await settle(el);
    courses.shadowRoot.querySelector('.start').click();
    await settle(el, () => !!courses.shadowRoot.querySelector('.finish'));
    courses.shadowRoot.querySelector('.finish').click();
    await settle(el, () => !!courses.shadowRoot.querySelector('.pending'));

    (await child(el, 'hs-nav-bar')).dispatchEvent(new CustomEvent('action-primaire'));
    await el.updateComplete;
    (await child(el, 'home-stock-scanner')).dispatchEvent(new CustomEvent('code-lu', {
      detail: { code: '3229820129488' }, bubbles: true, composed: true }));
    await settle(el, () => el.ecran === 'fiche');
    const sheet = await child(el, 'home-stock-fiche');
    expect(sheet.mode).toBe('rangement');
    expect(sheet.shadowRoot.querySelector('.action-principale').textContent.trim()).toBe('Ranger');
  });
});
