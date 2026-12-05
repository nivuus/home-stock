/** The cart card of the shopping tab. Cases carried over from the former
 *  `panier.test.ts` (the cart of the session screen), which it replaces. */
import { afterEach, describe, expect, it } from 'vitest';
import '../src/ecrans/courses-panier';
import type { SessionData } from '../src/courses-etat';
import { fakeQueue, line, session } from './courses-fixtures';

type Card = HTMLElement & { data: SessionData | null; file?: unknown; updateComplete: Promise<boolean> };

function mount(data: SessionData, file: unknown = fakeQueue()): Card {
  const el = document.createElement('home-stock-courses-panier') as Card;
  (el as unknown as { money: unknown }).money = { locale: 'fr', currency: 'EUR' };
  (el as unknown as { locale: string }).locale = 'fr';
  el.data = data;
  el.file = file;
  document.body.appendChild(el);
  return el;
}

const $ = (el: Card, sel: string) => el.shadowRoot!.querySelector(sel) as HTMLElement;
const $$ = (el: Card, sel: string) => Array.from(el.shadowRoot!.querySelectorAll(sel));

async function openLine(el: Card, id: number): Promise<void> {
  await el.updateComplete;
  ($(el, `.row[data-line="${id}"]`) as HTMLButtonElement).click();
  await el.updateComplete;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('shopping tab: the cart card', () => {
  it('titles the card with the store, like the mockup', async () => {
    const el = mount(session([line({ id: 1 })], 2.5));
    await el.updateComplete;
    expect($(el, '.card-title').textContent).toBe('Courses en cours · Carrefour');
  });

  it('groups by aisle in the order received, never sorting again', async () => {
    // Deliberately NOT alphabetical: a sorted fixture would let a stray
    // .sort() in render() through.
    const el = mount(session([
      line({ id: 1, aisle_name: 'Surgelés', product_name: 'Glace' }),
      line({ id: 2, aisle_name: 'Boissons', product_name: 'Vin' }),
      line({ id: 3, aisle_name: 'Boissons', product_name: 'Eau' }),
    ], 12.5));
    await el.updateComplete;
    expect($$(el, '.aisle').map((n) => n.textContent)).toEqual(['Surgelés', 'Boissons']);
    expect($$(el, '.name').map((n) => n.textContent)).toEqual(['Glace', 'Vin', 'Eau']);
  });

  it('shows the server total, never recomputed from the lines', async () => {
    // 500 × 0.005 = 2.50 on the lines; the server says otherwise on purpose.
    const el = mount(session([line({ id: 1 })], 9.99));
    await el.updateComplete;
    expect($(el, '.total').textContent).toContain('1 article');
    expect($(el, '.total').textContent).toContain('9,99');
  });

  it('steps the quantity by pack, and − after + undoes the intent', async () => {
    const file = fakeQueue();
    const el = mount(session([line({ id: 1, quantity: 1000, net_quantity: 500 })], 5), file);
    await openLine(el, 1);
    ($(el, '.more') as HTMLButtonElement).click();
    expect(file.ajouter).toHaveBeenLastCalledWith('home_stock/session/update_line', { line_id: 1, quantity: 1500 });
    await el.updateComplete;
    ($(el, '.less') as HTMLButtonElement).click();
    expect(file.ajouter).toHaveBeenLastCalledWith('home_stock/session/update_line', { line_id: 1, quantity: 1000 });
  });

  it('adds up offline taps: three + ask for three packs, and the figure moves each time', async () => {
    const file = fakeQueue('en-attente');
    const el = mount(session([line({ id: 1, quantity: 1000, net_quantity: 500 })], 5), file);
    await openLine(el, 1);
    for (const expected of ['1500', '2000', '2500']) {
      ($(el, '.more') as HTMLButtonElement).click();
      await el.updateComplete;
      expect($(el, '.quantity-value').textContent!.replace(/\s/g, '')).toContain(expected);
    }
    expect(file.ajouter).toHaveBeenNthCalledWith(3, 'home_stock/session/update_line', { line_id: 1, quantity: 2500 });
  });

  it('prices the line from the quantity it shows, offline taps included', async () => {
    const el = mount(session([line({ id: 1, quantity: 1000, net_quantity: 500, unit_price: 0.004 })], 4),
                     fakeQueue('en-attente'));
    await openLine(el, 1);
    expect($(el, '.amount').textContent).toContain('4,00');
    ($(el, '.more') as HTMLButtonElement).click();
    await el.updateComplete;
    expect($(el, '.amount').textContent).toContain('6,00');
  });

  it('drops the local intent once the server sends a fresh quantity for the line', async () => {
    const el = mount(session([line({ id: 1, quantity: 1000, net_quantity: 500 })], 5));
    await openLine(el, 1);
    ($(el, '.more') as HTMLButtonElement).click();
    await el.updateComplete;
    el.data = session([line({ id: 1, quantity: 1500, net_quantity: 500 })], 7.5);
    await el.updateComplete;
    expect($(el, '.quantity-value').textContent!.replace(/\s/g, '')).toContain('1500');
  });

  it('converts a pack price into a price per base unit before sending', async () => {
    const file = fakeQueue();
    const el = mount(session([line({ id: 1, net_quantity: 500, unit_price: 0.004 })], 2), file);
    await openLine(el, 1);
    const price = $(el, '.price') as HTMLInputElement;
    price.value = '3,00';
    price.dispatchEvent(new Event('input'));
    price.dispatchEvent(new Event('change'));
    // 3.00 for 500 g → 0.006 per gram.
    expect(file.ajouter).toHaveBeenCalledWith('home_stock/session/update_line', { line_id: 1, unit_price: 0.006 });
  });

  it('shows the pack price and the currency in the person locale (en, USD)', async () => {
    const el = mount(session([line({ id: 1, base_unit: 'piece', quantity: 2, unit_price: 1.5, net_quantity: null })], 3));
    (el as unknown as { money: unknown }).money = { locale: 'en', currency: 'USD' };
    await openLine(el, 1);
    expect(($(el, '.price') as HTMLInputElement).value).toBe('1.50');
    expect($(el, '.price-label').textContent).toContain('($ / unité)');
    expect($(el, '.amount').textContent).toContain('$3.00');
  });

  it('warns instead of silently dropping a price typed on a weighed line with no weight', async () => {
    const file = fakeQueue();
    const el = mount(session([line({ id: 1, net_quantity: null })], 2), file);
    await openLine(el, 1);
    const price = $(el, '.price') as HTMLInputElement;
    price.value = '3,00';
    price.dispatchEvent(new Event('input'));
    price.dispatchEvent(new Event('change'));
    await el.updateComplete;
    expect(file.ajouter).not.toHaveBeenCalled();
    expect($(el, '.error').textContent).toContain('poids du paquet inconnu');
    expect(($(el, '.price') as HTMLInputElement).value).toBe('3,00');
  });

  it('removes a line in two taps, and cancelling writes nothing', async () => {
    const file = fakeQueue();
    const el = mount(session([line({ id: 1 })], 2.5), file);
    await openLine(el, 1);
    ($(el, '.remove') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(file.ajouter).not.toHaveBeenCalled();
    ($(el, '.cancel') as HTMLButtonElement).click();
    await el.updateComplete;
    ($(el, '.remove') as HTMLButtonElement).click();
    await el.updateComplete;
    ($(el, '.confirm') as HTMLButtonElement).click();
    expect(file.ajouter).toHaveBeenCalledTimes(1);
    expect(file.ajouter).toHaveBeenCalledWith('home_stock/session/remove_line', { line_id: 1 });
  });

  it('disarms a pending removal on a data refresh', async () => {
    const file = fakeQueue();
    const el = mount(session([line({ id: 1 })], 2.5), file);
    await openLine(el, 1);
    ($(el, '.remove') as HTMLButtonElement).click();
    await el.updateComplete;
    el.data = session([line({ id: 1 })], 2.5);
    await el.updateComplete;
    expect($(el, '.confirm')).toBeNull();
    expect($(el, '.remove')).not.toBeNull();
  });

  it('disarms a pending removal on another gesture (a quantity step)', async () => {
    const el = mount(session([line({ id: 1, quantity: 1000 })], 2.5));
    await openLine(el, 1);
    ($(el, '.remove') as HTMLButtonElement).click();
    await el.updateComplete;
    ($(el, '.more') as HTMLButtonElement).click();
    await el.updateComplete;
    expect($(el, '.confirm')).toBeNull();
  });

  it('says the estimated share, the unpriced lines, the off-list lines and the list progress', async () => {
    const el = mount(session([line({ id: 1 })], 10, {
      estimated: 2.5, unpriced_lines: 2, off_list_lines: 1, checked_items: 3, list_items: 5,
    }));
    await el.updateComplete;
    const text = $(el, '.breakdown').textContent!;
    expect(text).toContain('dont 2,50');
    expect(text).toContain('2 lignes sans prix');
    expect(text).toContain('1 hors liste');
    expect(text).toContain('3 / 5 de la liste');
  });

  it('stays readable with older totals, without the breakdown keys', async () => {
    const el = mount(session([line({ id: 1 })], 10));
    await el.updateComplete;
    expect($(el, '.breakdown')).toBeNull();
    expect($(el, '.total').textContent).toContain('10,00');
  });
});
