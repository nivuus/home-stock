import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/ecrans/stock';
import type { Connexion } from '../src/connexion';
import type { Settlement } from '../src/file-attente';
import type { LigneARanger } from '../src/stock-groupes';

/** The « À ranger » card of the Stock tab: a line is put away, or dismissed
 *  (« Retirer », two taps), always through the offline queue; a write that
 *  waits for the network shows as waiting, and no second gesture is taken
 *  on that line meanwhile. */

const A_RANGER: LigneARanger[] = [
  { id: 41, product_name: 'Riz', quantity: 1000, base_unit: 'g',
    default_location_id: null, default_shelf_life_days: 365 },
  { id: 42, product_name: 'Sel', quantity: 1, base_unit: 'piece',
    default_location_id: null, default_shelf_life_days: null },
];

function connexionFactice(): Connexion {
  const answers: Record<string, unknown> = {
    'home_stock/batches/list': { batches: [] },
    'home_stock/locations/list': { locations: [{ id: 1, name: 'Frigo', position: 1 }] },
    'home_stock/session/unstored': { lines: A_RANGER },
    'home_stock/stock/view_settings': { expiration_alert_days: 3, today: '2026-12-05' },
  };
  return {
    appeler: vi.fn((type: string) => Promise.resolve(answers[type])),
    abonner: vi.fn().mockResolvedValue(() => {}),
  } as unknown as Connexion;
}

/** A queue whose outcome the test decides; `settle` ends a waiting write. */
function fileFactice(sort: 'envoyee' | 'refusee' | 'en-attente') {
  let settle: (s: Settlement) => void = () => {};
  const settled = new Promise<Settlement>((resolve) => { settle = resolve; });
  return {
    add: vi.fn().mockReturnValue({
      cle: 'k', sort: Promise.resolve(sort), reponse: Promise.resolve(null),
      refusal: Promise.resolve(null), settled,
    }),
    rejouer: vi.fn().mockResolvedValue(undefined),
    settle: (s: Settlement) => settle(s),
  };
}

type Screen = HTMLElement & { connexion?: Connexion; file?: unknown; locale: string;
  updateComplete: Promise<boolean> };

async function mount(connexion: Connexion, file: unknown): Promise<Screen> {
  const el = document.createElement('home-stock-stock') as Screen;
  el.connexion = connexion;
  el.locale = 'fr';
  el.file = file;
  document.body.appendChild(el);
  await flush(el);
  return el;
}

async function flush(el: Screen): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await el.updateComplete;
}

const $ = (el: Screen, selector: string) => el.shadowRoot!.querySelector(selector) as HTMLButtonElement | null;

async function openLine(el: Screen, id: number): Promise<void> {
  $(el, `[data-line="${id}"]`)!.click();
  await el.updateComplete;
}

describe('« À ranger »: dismissing a line', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('« Retirer » arms, then « Confirmer le retrait » queues session/remove_line', async () => {
    const file = fileFactice('envoyee');
    const el = await mount(connexionFactice(), file);
    await openLine(el, 42);

    $(el, '.remove-line')!.click();
    await el.updateComplete;
    expect(file.add).not.toHaveBeenCalled();
    expect($(el, '.confirm-remove-line')).not.toBeNull();

    $(el, '.confirm-remove-line')!.click();
    expect(file.add).toHaveBeenCalledWith('home_stock/session/remove_line', {
      line_id: 42, idempotency_key: 'stock-remove-line:42',
    });
  });

  it('« Annuler » disarms and writes nothing', async () => {
    const file = fileFactice('envoyee');
    const el = await mount(connexionFactice(), file);
    await openLine(el, 42);
    $(el, '.remove-line')!.click();
    await el.updateComplete;

    $(el, '.cancel-remove-line')!.click();
    await el.updateComplete;

    expect(file.add).not.toHaveBeenCalled();
    expect($(el, '.confirm-remove-line')).toBeNull();
    expect($(el, '.remove-line')).not.toBeNull();
  });

  it('reloads once the removal went through', async () => {
    const connexion = connexionFactice();
    const el = await mount(connexion, fileFactice('envoyee'));
    const appeler = connexion.appeler as ReturnType<typeof vi.fn>;
    await openLine(el, 42);
    $(el, '.remove-line')!.click();
    await el.updateComplete;
    appeler.mockClear();

    $(el, '.confirm-remove-line')!.click();
    await flush(el);

    expect(appeler.mock.calls.map(([type]) => type)).toContain('home_stock/session/unstored');
  });
});

describe('« À ranger »: a write waiting for the network', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('a put-away queued offline shows « En attente », not a spinner, and takes no second tap', async () => {
    const file = fileFactice('en-attente');
    const el = await mount(connexionFactice(), file);
    await openLine(el, 41);
    (el.shadowRoot!.querySelector('.location-choice button') as HTMLButtonElement).click();
    await flush(el);

    const row = $(el, '[data-line="41"]')!;
    expect(row.querySelector('.pill')!.textContent!.trim()).toBe('En attente');
    expect(row.disabled).toBe(true);
    expect(el.shadowRoot!.querySelector('.location-choice')).toBeNull();
    row.click();
    await el.updateComplete;
    expect(file.add).toHaveBeenCalledTimes(1);
  });

  it('once finally sent, the waiting line reloads and can be tapped again', async () => {
    const connexion = connexionFactice();
    const file = fileFactice('en-attente');
    const el = await mount(connexion, file);
    await openLine(el, 41);
    (el.shadowRoot!.querySelector('.location-choice button') as HTMLButtonElement).click();
    await flush(el);
    const appeler = connexion.appeler as ReturnType<typeof vi.fn>;
    appeler.mockClear();

    file.settle({ sent: true, response: null });
    await flush(el);

    expect(appeler.mock.calls.map(([type]) => type)).toContain('home_stock/session/unstored');
    expect($(el, '[data-line="41"]')!.disabled).toBe(false);
  });
});
