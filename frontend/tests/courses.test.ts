/** The shopping tab, in its three states, and the panel's shopping
 *  controller. Cases carried over from the former `session.test.ts` (the
 *  start/close screen) live in « avant » and « en-magasin » below. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/ecrans/courses';
import type { Connexion } from '../src/connexion';
import { FileAttente } from '../src/file-attente';
import { ShoppingController } from '../src/panel/shopping';
import type { QueueController } from '../src/panel/queue';
import {
  finishedDay, groupByAisle, packStep, preselectedStore, recapOf, shoppingState, stillOnList,
  type FinishedTrip, type SessionData,
} from '../src/courses-etat';
import { fakeQueue, line, listItem, session, settle, store } from './courses-fixtures';

type Screen = HTMLElement & {
  session: SessionData | null; finished: FinishedTrip | null; connexion?: Connexion; file?: unknown;
  updateComplete: Promise<boolean>;
};

function connexion(answers: { stores?: string[]; lastStore?: number | null; items?: unknown[];
                              storesFail?: boolean; lastFinished?: unknown } = {}): Connexion {
  const stores = (answers.stores ?? ['Leclerc', 'Carrefour', 'Lidl']).map((n, i) => store(i + 1, n));
  return {
    appeler: vi.fn((type: string) => {
      if (type === 'home_stock/stores/list') {
        return answers.storesFail ? Promise.reject(new Error('offline')) : Promise.resolve({ stores });
      }
      if (type === 'home_stock/session/last_finished') return Promise.resolve(answers.lastFinished ?? null);
      if (type === 'home_stock/list/items') {
        return Promise.resolve({ items: answers.items ?? [], store_id: answers.lastStore ?? null,
                                 store_name: null, estimate: { amount: 0, confidence: 0, priced: 0 } });
      }
      return Promise.reject(new Error(`unexpected ${type}`));
    }),
  } as unknown as Connexion;
}

function mount(p: { session?: SessionData | null; finished?: FinishedTrip | null;
                    connexion?: Connexion; file?: unknown } = {}): Screen {
  const el = document.createElement('home-stock-courses') as Screen;
  (el as unknown as { money: unknown }).money = { locale: 'fr', currency: 'EUR' };
  el.session = p.session ?? null;
  el.finished = p.finished ?? null;
  el.connexion = p.connexion ?? connexion();
  el.file = p.file ?? fakeQueue();
  document.body.appendChild(el);
  return el;
}

const $ = (el: Screen, sel: string) => el.shadowRoot!.querySelector(sel) as HTMLElement;
const $$ = (el: Screen, sel: string) => Array.from(el.shadowRoot!.querySelectorAll(sel));

async function ready(el: Screen): Promise<void> {
  await el.updateComplete;
  await settle();
  await el.updateComplete;
}

function events(el: Screen, name: string): CustomEvent[] {
  const seen: CustomEvent[] = [];
  el.addEventListener(name, (e) => seen.push(e as CustomEvent));
  return seen;
}

const trip = (result: FinishedTrip['result'] = null): FinishedTrip =>
  ({ sessionId: 7, store: 'Carrefour', cartLines: 3, cartTotal: 6.6, result });

afterEach(() => { document.body.innerHTML = ''; });

describe('shopping tab: which state shows', () => {
  it('shows the start with no trip, the cart while shopping, the recap once finished', () => {
    const open = session([], 0);
    expect(shoppingState(null, null)).toBe('avant');
    expect(shoppingState({ ...open, session: { ...open.session, state: 'to_store' } }, null)).toBe('avant');
    expect(shoppingState(open, null)).toBe('en-magasin');
    expect(shoppingState(open, trip())).toBe('termine');
  });

  it('preselects the last store used, else the first', () => {
    const stores = [store(1, 'Leclerc'), store(2, 'Carrefour')];
    expect(preselectedStore(stores, 2)?.name).toBe('Carrefour');
    expect(preselectedStore(stores, null)?.name).toBe('Leclerc');
    expect(preselectedStore([], 2)).toBeNull();
  });

  it('groups contiguous aisles in the order received, unnamed under one heading', () => {
    const groups = groupByAisle([{ aisle_name: 'B' }, { aisle_name: 'B' }, { aisle_name: null },
                                 { aisle_name: 'A' }, { aisle_name: 'B' }], 'Sans rayon');
    expect(groups.map((g) => [g.aisle, g.items.length])).toEqual(
      [['B', 2], ['Sans rayon', 1], ['A', 1], ['B', 1]]);
    expect(groupByAisle([], 'x')).toEqual([]);
  });

  it('steps a pack: one piece, else the pack weight, else one unit', () => {
    expect(packStep(line({ id: 1, base_unit: 'piece', net_quantity: 6 }))).toBe(1);
    expect(packStep(line({ id: 1, net_quantity: 250 }))).toBe(250);
    expect(packStep(line({ id: 1, net_quantity: null }))).toBe(1);
  });

  it('keeps on the list only the items neither ticked nor removed', () => {
    const items = [listItem({ id: 1 }), listItem({ id: 2, checked_at: 'x' }), listItem({ id: 3, removed_at: 'x' })];
    expect(stillOnList(items).map((i) => i.id)).toEqual([1]);
  });

  it('dates a finished trip by its day, in the person locale (stored naive UTC)', () => {
    const at = '2026-12-04T10:00:00';
    expect(finishedDay(at, 'fr')).toBe(new Intl.DateTimeFormat('fr', { dateStyle: 'medium' })
      .format(new Date('2026-12-04T10:00:00Z')));
    expect(finishedDay(at, 'en')).toContain('Dec');
    expect(finishedDay(at, 'ja')).toContain('2026');
  });

  it('recaps a finish from the server result, or from the cart while pending', () => {
    expect(recapOf(trip())).toEqual({ pending: true, lines: 3, total: 6.6 });
    expect(recapOf(trip({ session_id: 7, stored: [{ line_id: 1, batch_id: 9 }], to_store: [2, 3],
                          unticked_removed: 1, total: 6.4 })))
      .toEqual({ pending: false, stored: 1, toStore: 2, untickedRemoved: 1, total: 6.4 });
  });
});

describe('shopping tab: avant', () => {
  it('offers the known stores as pills, the last one used preselected', async () => {
    const el = mount({ connexion: connexion({ lastStore: 2 }) });
    await ready(el);
    expect($$(el, '.pill').map((p) => p.textContent!.trim())).toEqual(['Leclerc', 'Carrefour', 'Lidl']);
    expect($(el, '.pill.on').textContent!.trim()).toBe('Carrefour');
    expect($(el, '.start').textContent!.trim()).toBe('Commencer les courses');
  });

  it('starts at the preselected store, by id, then tells the panel', async () => {
    const file = fakeQueue();
    const el = mount({ connexion: connexion({ lastStore: 2 }), file });
    const changed = events(el, 'session-changee');
    await ready(el);
    ($(el, '.start') as HTMLButtonElement).click();
    await ready(el);
    expect(file.add).toHaveBeenCalledWith('home_stock/session/start', { store_id: 2 });
    expect(changed).toHaveLength(1);
  });

  it('a typed store wins over the chosen pill', async () => {
    const file = fakeQueue();
    const el = mount({ file });
    await ready(el);
    const input = $(el, '.other-store') as HTMLInputElement;
    input.value = '  Biocoop ';
    input.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect($(el, '.pill.on')).toBeNull();
    ($(el, '.start') as HTMLButtonElement).click();
    expect(file.add).toHaveBeenCalledWith('home_stock/session/start', { store: 'Biocoop' });
  });

  it('starts with no store when none is known nor typed', async () => {
    const file = fakeQueue();
    const el = mount({ connexion: connexion({ stores: [] }), file });
    await ready(el);
    ($(el, '.start') as HTMLButtonElement).click();
    expect(file.add).toHaveBeenCalledWith('home_stock/session/start', {});
  });

  it('says so when the start waits for the network, rather than pretending', async () => {
    const el = mount({ file: fakeQueue('en-attente') });
    const changed = events(el, 'session-changee');
    await ready(el);
    ($(el, '.start') as HTMLButtonElement).click();
    await ready(el);
    expect($(el, '.message').textContent).toContain('en attente de réseau');
    // Handed to the panel with its outcome, so the trip is read again once
    // the start lands, even if this tab is gone by then.
    expect(changed).toHaveLength(1);
    expect(changed[0].detail.settled).toBeInstanceOf(Promise);
  });

  it('drops the « waiting » message once the trip changes state', async () => {
    const el = mount({ file: fakeQueue('en-attente') });
    await ready(el);
    ($(el, '.start') as HTMLButtonElement).click();
    await ready(el);
    expect($(el, '.message')).not.toBeNull();
    el.session = session([], 0);
    await ready(el);
    expect($(el, '.message')).toBeNull();
  });

  it('offers the receipt photo of the last finished trip, tied to it, after a reload', async () => {
    const el = mount({ connexion: connexion({ lastFinished: {
      session_id: 12, store: 'Leclerc', finished_at: '2026-12-04T10:00:00', total: 18.4 } }) });
    const opened = events(el, 'ticket-ouvert');
    await ready(el);
    const card = $(el, '.card-last');
    expect(card.querySelector('.card-title')!.textContent).toBe(
      `Dernières courses · Leclerc · ${finishedDay('2026-12-04T10:00:00', 'fr')}`);
    expect(card.textContent).toContain('18,40');
    (card.querySelector('.last-photo') as HTMLButtonElement).click();
    expect(opened[0].detail).toEqual({ ticket: null, agent_configure: true, session_id: 12 });
  });

  it('offers no such card when no finished trip waits for its receipt', async () => {
    const el = mount();
    await ready(el);
    expect($(el, '.card-last')).toBeNull();
  });

  it('keeps the free text open when the stores cannot be read', async () => {
    const el = mount({ connexion: connexion({ storesFail: true }) });
    await ready(el);
    expect($(el, '.error').textContent).toContain('magasins');
    expect($(el, '.other-store')).not.toBeNull();
  });
});

describe('shopping tab: en-magasin', () => {
  const items = [listItem({ id: 1, product_name: 'Pommes', aisle_name: 'Fruits' }),
                 listItem({ id: 2, checked_at: '2026-12-05T10:10:00' })];

  it('shows the cart, what is still on the list, and « Terminer les courses »', async () => {
    const el = mount({ session: session([line({ id: 1 })], 2.5), connexion: connexion({ items }) });
    await ready(el);
    expect($(el, 'home-stock-courses-panier')).not.toBeNull();
    expect($(el, '.card-list .card-title').textContent).toBe('Encore sur la liste · 1');
    expect($(el, '.card-list').textContent).toContain('Pommes');
    expect($(el, '.card-list').textContent).toContain('Fruits');
    expect($(el, '.finish').textContent!.trim()).toBe('Terminer les courses');
  });

  it('« Terminer » hands the trip to the panel, with the cart as tapped', async () => {
    const el = mount({ session: session([line({ id: 1 }), line({ id: 2 })], 6.6) });
    const finish = events(el, 'terminer-courses');
    await ready(el);
    ($(el, '.finish') as HTMLButtonElement).click();
    expect(finish[0].detail).toEqual({ sessionId: 7, store: 'Carrefour', cartLines: 2, cartTotal: 6.6, result: null });
  });

  it('abandons in two taps, and cancelling writes nothing', async () => {
    const file = fakeQueue();
    const el = mount({ session: session([line({ id: 1 })], 2.5), file });
    await ready(el);
    ($(el, '.abandon') as HTMLButtonElement).click();
    await el.updateComplete;
    expect($(el, '.warning').textContent).toContain('Rien de ce panier');
    ($(el, '.quiet') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(file.add).not.toHaveBeenCalled();
    ($(el, '.abandon') as HTMLButtonElement).click();
    await el.updateComplete;
    ($(el, '.confirm-abandon') as HTMLButtonElement).click();
    // The trip is named, like a finish: a late replay never closes another.
    expect(file.add).toHaveBeenCalledWith('home_stock/session/close', { session_id: 7 });
  });

  it('an armed abandon does not survive a refresh of the trip', async () => {
    const file = fakeQueue();
    const el = mount({ session: session([line({ id: 1 })], 2.5), file });
    await ready(el);
    ($(el, '.abandon') as HTMLButtonElement).click();
    await el.updateComplete;
    el.session = session([line({ id: 1 }), line({ id: 2 })], 5);
    await el.updateComplete;
    expect($(el, '.confirm-abandon')).toBeNull();
  });
});

describe('shopping tab: termine', () => {
  it('while the finish waits, says so and keeps the photo disabled', async () => {
    const el = mount({ session: session([], 0), finished: trip() });
    await ready(el);
    expect($(el, '.card-done').textContent).toContain('3 articles');
    expect($(el, '.pending').textContent).toContain('En attente d’envoi');
    expect(($(el, '.photo') as HTMLButtonElement).disabled).toBe(true);
    // Scans queued offline land after the tap: the recap says they are
    // not in its figures yet.
    expect($(el, '.pending').textContent).toContain('pas encore comptés');
    expect($(el, '.close')).not.toBeNull();
  });

  it('once the result is in, recaps it and ties the receipt to THIS trip', async () => {
    const el = mount({ finished: trip({ session_id: 7, stored: [{ line_id: 1, batch_id: 9 }, { line_id: 2, batch_id: 10 }],
                                        to_store: [3], unticked_removed: 1, total: 6.6 }) });
    const opened = events(el, 'ticket-ouvert');
    const closed = events(el, 'courses-fermees');
    await ready(el);
    const text = $(el, '.card-done').textContent!;
    expect(text).toContain('2 articles mis en stock');
    expect(text).toContain('1 à ranger');
    expect(text).toContain('1 article coché à la main retiré de la liste');
    expect(text).toContain('6,60');
    ($(el, '.photo') as HTMLButtonElement).click();
    expect(opened[0].detail).toEqual({ ticket: null, agent_configure: true, session_id: 7 });
    ($(el, '.close') as HTMLButtonElement).click();
    expect(closed).toHaveLength(1);
  });
});

describe('panel shopping controller: the finish', () => {
  function controller(send: (type: string, payload: object) => Promise<unknown>) {
    const host = { addController: vi.fn(), removeController: vi.fn(), requestUpdate: vi.fn(),
                   updateComplete: Promise.resolve(true) };
    const file = new FileAttente(window.localStorage, send);
    const queue = { file, changed: vi.fn() } as unknown as QueueController;
    const call = vi.fn().mockResolvedValue(null);
    return { shopping: new ShoppingController(host, call as never, queue), file };
  }

  afterEach(() => window.localStorage.clear());

  it('an offline finish shows pending, then the result once replayed, sent once', async () => {
    let online = false;
    const result = { session_id: 7, stored: [], to_store: [1], unticked_removed: 0, total: 6.6 };
    const send = vi.fn(async () => {
      if (!online) throw new Error('network');
      return result;
    });
    const { shopping, file } = controller(send);
    shopping.finish(trip());
    await settle();
    expect(shopping.finished).toEqual(trip());
    expect(send).toHaveBeenCalledWith('home_stock/session/finish', expect.objectContaining({ session_id: 7 }));

    online = true;
    await file.rejouer(); // policy: allow-fr (existing queue API)
    await settle();
    expect(shopping.finished?.result).toEqual(result);
    // One failed attempt, one delivery; a later replay sends nothing again.
    expect(send).toHaveBeenCalledTimes(2);
    await file.rejouer(); // policy: allow-fr
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a scan queued offline reads the cart again once a replay sends it', async () => {
    let online = false;
    const send = vi.fn(async () => { if (!online) throw new Error('network'); return { id: 1 }; });
    const host = { addController: vi.fn(), removeController: vi.fn(), requestUpdate: vi.fn(),
                   updateComplete: Promise.resolve(true) };
    const file = new FileAttente(window.localStorage, send);
    const queue = { file, changed: vi.fn() } as unknown as QueueController;
    const call = vi.fn().mockResolvedValue(null);
    const shopping = new ShoppingController(host, call as never, queue);
    shopping.addToCart(42, 500, 0.004);
    await settle();
    expect(call).not.toHaveBeenCalled();
    online = true;
    await file.rejouer(); // policy: allow-fr (existing queue API)
    await settle();
    expect(call).toHaveBeenCalledWith('home_stock/session/current');
  });

  it('once « Terminer » is tapped the trip is over for the panel: no badge, scans are not cart adds', async () => {
    const { shopping } = controller(vi.fn(async () => { throw new Error('network'); }));
    shopping.session = session([line({ id: 1 })], 2.5);
    expect(shopping.shopping).toBe(true);
    expect(shopping.badge).toBe(1);
    shopping.finish(trip());
    expect(shopping.shopping).toBe(false);
    expect(shopping.badge).toBe(0);
  });

  it('closing a pending recap does not reopen the cart while the finish is in flight', async () => {
    let release!: (v: unknown) => void;
    const { shopping } = controller(vi.fn(() => new Promise((r) => { release = r; })));
    shopping.session = session([line({ id: 1 })], 2.5);
    shopping.finish(trip());
    shopping.close();
    expect(shopping.finished).toBeNull();
    expect(shopping.shopping).toBe(false);
    expect(shopping.openSession).toBeNull();
    release({ session_id: 7, stored: [], to_store: [], unticked_removed: 0, total: 0 });
    await settle();
    // Landed: the trip is read again from the server, which says it is done.
    shopping.session = null;
    expect(shopping.openSession).toBeNull();
  });

  it('a refused finish puts the cart back', async () => {
    const refusal = Object.assign(new Error('gone'), { code: 'not_found' });
    const { shopping } = controller(vi.fn().mockRejectedValue(refusal));
    shopping.finish(trip());
    await settle();
    await settle();
    expect(shopping.finished).toBeNull();
  });

  it('a late result for a trip closed in between is not shown', async () => {
    let release!: (v: unknown) => void;
    const { shopping } = controller(vi.fn(() => new Promise((r) => { release = r; })));
    shopping.finish(trip());
    shopping.close();
    release({ session_id: 7, stored: [], to_store: [], unticked_removed: 0, total: 0 });
    await settle();
    expect(shopping.finished).toBeNull();
  });
});
