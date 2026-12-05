import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/ecrans/feuille-lot';
import { FileAttente } from '../src/file-attente';
import type { Lot, StockLocation } from '../src/stock-groupes';

const TODAY = '2026-12-05';

const LOCATIONS: StockLocation[] = [
  { id: 1, name: 'Frigo', position: 1 },
  { id: 2, name: 'Placard', position: 2 },
  { id: 3, name: 'Congélateur', position: 3 },
];

function batch(partial: Partial<Lot> = {}): Lot {
  return {
    id: 7, remaining: 6, best_before: '2026-12-08', best_before_estimated: 1,
    product_id: 42, product_name: 'Yaourts nature', base_unit: 'piece',
    location_id: 1, location_name: 'Frigo',
    ...partial,
  };
}

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, value); }
  removeItem(key: string) { this.data.delete(key); }
}

type Sheet = HTMLElement & {
  lot?: Lot; emplacements: StockLocation[]; file?: FileAttente;
  today?: string; locale?: string; updateComplete: Promise<boolean>;
};

/** The real queue, with a fake transport: what the sender receives is what
 *  would go on the wire. */
async function mount(lot: Lot = batch(), send = vi.fn().mockResolvedValue({})) {
  const file = new FileAttente(new MemoryStorage() as unknown as Storage, send);
  const el = document.createElement('home-stock-feuille-lot') as Sheet;
  el.lot = lot;
  el.emplacements = LOCATIONS;
  el.file = file;
  el.today = TODAY;
  el.locale = 'fr';
  const closed = vi.fn();
  el.addEventListener('fermee', (e) => closed((e as CustomEvent).detail));
  document.body.appendChild(el);
  await settle(el);
  return { el, send, closed };
}

async function settle(el: Sheet) {
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await el.updateComplete;
  }
}

const root = (el: Sheet) => el.shadowRoot!;
const button = (el: Sheet, selector: string) =>
  root(el).querySelector(selector) as HTMLButtonElement;
const sheetChrome = (el: Sheet) => root(el).querySelector('hs-sheet') as HTMLElement & {
  updateComplete: Promise<boolean>;
};

function deepActive(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

describe('<home-stock-feuille-lot>', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('date', () => {
    it('confirms an estimated date as shown, sending it unchanged', async () => {
      const { el, send, closed } = await mount();
      const confirm = button(el, '.date-confirm');
      expect(confirm.textContent).toContain('Confirmer');
      expect(confirm.textContent).toContain('~');
      confirm.click();
      await settle(el);
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith('home_stock/batch/set_best_before', {
        batch_id: 7, best_before: '2026-12-08', idempotency_key: expect.any(String),
      });
      expect(closed).toHaveBeenCalledWith({ changed: true });
    });

    it('shows a confirmed date as the current choice, and keeping it sends it unchanged', async () => {
      const { el, send } = await mount(batch({ best_before_estimated: 0 }));
      const current = button(el, '.date-confirm');
      expect(current.textContent).not.toContain('Confirmer');
      expect(current.getAttribute('aria-pressed')).toBe('true');
      current.click();
      await settle(el);
      expect(send.mock.calls[0][1]).toMatchObject({ batch_id: 7, best_before: '2026-12-08' });
    });

    it('offers nothing to confirm when the batch has no date', async () => {
      const { el } = await mount(batch({ best_before: null, best_before_estimated: 0 }));
      expect(root(el).querySelector('.date-confirm')).toBeNull();
      expect(root(el).textContent).toContain('Sans date');
    });

    it('counts « +1 sem » and « +1 mois » as 7 and 31 days from the household date', async () => {
      const { el, send } = await mount();
      expect(button(el, '.date-plus-7').textContent).toContain('+1 sem');
      button(el, '.date-plus-7').click();
      await settle(el);
      expect(send.mock.calls[0][1]).toMatchObject({ batch_id: 7, best_before: '2026-12-12' });

      const second = await mount();
      expect(button(second.el, '.date-plus-31').textContent).toContain('+1 mois');
      button(second.el, '.date-plus-31').click();
      await settle(second.el);
      expect(second.send.mock.calls[0][1]).toMatchObject({ batch_id: 7, best_before: '2027-01-05' });
    });

    it('shows under each shortcut the absolute date it would set, in the locale', async () => {
      const { el } = await mount();
      const expected = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'short', timeZone: 'UTC' })
        .format(new Date(Date.UTC(2026, 11, 12)));
      expect(button(el, '.date-plus-7').textContent).toContain(expected);
    });

    it('« Choisir… » is a native date input; a picked date is sent, an emptied one is not', async () => {
      const { el, send } = await mount();
      const input = root(el).querySelector('input[type="date"]') as HTMLInputElement;
      expect(input).not.toBeNull();
      expect(root(el).querySelector('.date-choose')!.textContent).toContain('Choisir…');
      input.value = '';
      input.dispatchEvent(new Event('change'));
      await settle(el);
      expect(send).not.toHaveBeenCalled();
      input.value = '2026-12-20';
      input.dispatchEvent(new Event('change'));
      await settle(el);
      expect(send).toHaveBeenCalledWith('home_stock/batch/set_best_before', {
        batch_id: 7, best_before: '2026-12-20', idempotency_key: expect.any(String),
      });
    });
  });

  it('an undated batch can be given today\'s date from the picker', async () => {
    const { el, send } = await mount(batch({ best_before: null, best_before_estimated: 0 }));
    const input = root(el).querySelector('input[type="date"]') as HTMLInputElement;
    expect(input.value).toBe('');
    input.value = TODAY;
    input.dispatchEvent(new Event('change'));
    await settle(el);
    expect(send).toHaveBeenCalledWith('home_stock/batch/set_best_before', {
      batch_id: 7, best_before: TODAY, idempotency_key: expect.any(String),
    });
    expect(input.value).toBe('');
  });

  it('« J’en mange » opens the eat screen on THIS batch and writes nothing', async () => {
    const { el, send, closed } = await mount();
    const eat = vi.fn();
    document.body.addEventListener('manger-produit', (e) => eat((e as CustomEvent).detail));
    button(el, '.eat').click();
    await settle(el);
    expect(eat).toHaveBeenCalledWith({ product_id: 42, batch_id: 7 });
    expect(send).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledWith({ changed: false });
  });

  describe('discard', () => {
    it('needs two taps, then throws the whole batch away as waste', async () => {
      const { el, send } = await mount(batch({ remaining: 333.5, base_unit: 'g' }));
      button(el, '.discard').click();
      await settle(el);
      expect(send).not.toHaveBeenCalled();
      const confirm = button(el, '.confirm-discard');
      expect(confirm).not.toBeNull();
      expect(deepActive()).toBe(confirm);
      confirm.click();
      await settle(el);
      expect(send).toHaveBeenCalledWith('home_stock/stock/consume', {
        product_id: 42, batch_id: 7, quantity: 333.5, reason: 'waste',
        idempotency_key: expect.any(String),
      });
    });

    it('can be cancelled after the first tap', async () => {
      const { el, send } = await mount();
      button(el, '.discard').click();
      await settle(el);
      button(el, '.cancel-discard').click();
      await settle(el);
      expect(root(el).querySelector('.confirm-discard')).toBeNull();
      expect(button(el, '.discard')).not.toBeNull();
      expect(send).not.toHaveBeenCalled();
    });
  });

  it('« Déplacer » lists the other locations and moves the batch to the one chosen', async () => {
    const { el, send, closed } = await mount();
    expect(root(el).querySelector('.move-choice')).toBeNull();
    button(el, '.move').click();
    await settle(el);
    expect(button(el, '.move').getAttribute('aria-expanded')).toBe('true');
    const targets = Array.from(root(el).querySelectorAll('.move-choice button')) as HTMLButtonElement[];
    expect(targets.map((b) => b.textContent?.trim())).toEqual(['Placard', 'Congélateur']);
    targets[1].click();
    await settle(el);
    expect(send).toHaveBeenCalledWith('home_stock/batch/transfer', {
      batch_id: 7, location_id: 3, idempotency_key: expect.any(String),
    });
    expect(closed).toHaveBeenCalledWith({ changed: true });
  });

  it('stays open and says so when the server refuses, and ignores a second tap meanwhile', async () => {
    let refuse!: (error: unknown) => void;
    const send = vi.fn(() => new Promise((_, reject) => { refuse = reject; }));
    const { el, closed } = await mount(batch(), send);
    button(el, '.date-plus-7').click();
    button(el, '.date-plus-31').click();
    await settle(el);
    expect(send).toHaveBeenCalledTimes(1);
    refuse({ code: 'not_found', message: 'Ce lot n’est plus en stock.' });
    await settle(el);
    expect(closed).not.toHaveBeenCalled();
    // The server's own reason, the one the panel banner (hidden behind the
    // scrim) receives — not a generic line.
    expect(root(el).querySelector('[role="alert"]')!.textContent?.trim()).toBe('Ce lot n’est plus en stock.');
  });

  it('keeps the action queued and says so when the network is down', async () => {
    const send = vi.fn().mockRejectedValue(new Error('socket closed'));
    const { el, closed } = await mount(batch(), send);
    button(el, '.date-plus-7').click();
    await settle(el);
    expect(closed).not.toHaveBeenCalled();
    expect(root(el).querySelector('[role="alert"]')!.textContent).toContain('réseau');
    expect(button(el, '.date-plus-31').disabled).toBe(true);
  });

  describe('as a dialog', () => {
    it('is a modal dialog named after the product', async () => {
      const { el } = await mount();
      const dialog = sheetChrome(el).shadowRoot!.querySelector('[role="dialog"]')!;
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(dialog.getAttribute('aria-label')).toBe('Yaourts nature');
    });

    it('takes the focus when it opens', async () => {
      const { el } = await mount();
      expect(root(el).contains(deepActive())).toBe(true);
    });

    it('closes on Escape and on a tap on the scrim, having changed nothing', async () => {
      const { el, closed } = await mount();
      expect(root(el).contains(deepActive())).toBe(true);
      deepActive()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
      expect(closed).toHaveBeenCalledWith({ changed: false });

      const second = await mount();
      (sheetChrome(second.el).shadowRoot!.querySelector('.scrim') as HTMLElement).click();
      expect(second.closed).toHaveBeenCalledWith({ changed: false });
    });

    it('traps the focus: Tab on the last control goes back to the first, Shift+Tab the other way', async () => {
      const { el } = await mount();
      const controls = Array.from(root(el).querySelectorAll('button, input')) as HTMLElement[];
      const first = controls[0];
      const last = controls[controls.length - 1];
      last.focus();
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true, cancelable: true });
      last.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(true);
      expect(deepActive()).toBe(first);
      const back = new KeyboardEvent('keydown', {
        key: 'Tab', shiftKey: true, bubbles: true, composed: true, cancelable: true,
      });
      first.dispatchEvent(back);
      expect(deepActive()).toBe(last);
    });
  });
});
