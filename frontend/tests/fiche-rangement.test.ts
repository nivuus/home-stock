import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/ecrans/fiche-rangement';
import { FileAttente } from '../src/file-attente';
import type { ArticlePret } from '../src/ecrans/fiche';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, value); }
  removeItem(key: string) { this.data.delete(key); }
}

const ITEM: ArticlePret = {
  articleId: 42, quantite: 500, prixUnitaire: 0.004, mode: 'rangement', offDroppedFields: ['image'],
};

type Step = HTMLElement & { updateComplete: Promise<boolean> };

async function settle(el: Step) {
  for (let i = 0; i < 4; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await el.updateComplete;
  }
}

async function mount(defaultLocationId: number | null, send: (type: string, payload: object) => Promise<unknown>) {
  const file = new FileAttente(new MemoryStorage() as unknown as Storage, send);
  const connexion = {
    appeler: vi.fn().mockResolvedValue({ locations: [
      { id: 1, name: 'Frigo', position: 1, kind: 'fridge' },
      { id: 2, name: 'Placard', position: 2, kind: 'pantry' }] }),
  };
  const el = document.createElement('home-stock-fiche-rangement') as Step & Record<string, unknown>;
  Object.assign(el, { item: ITEM, defaultLocationId, file, connexion });
  const done = vi.fn();
  el.addEventListener('article-range', (e) => done((e as CustomEvent).detail));
  document.body.appendChild(el);
  await settle(el);
  return { el, done, connexion };
}

const pills = (el: Step) => Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.location-choice button'));

describe('out-of-trip put-away from the item sheet', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('sends stock/add at once to the product’s default location, date estimated', async () => {
    const send = vi.fn().mockResolvedValue({ batch_id: 5 });
    const { el, done } = await mount(3, send);

    expect(send).toHaveBeenCalledTimes(1);
    const [type, payload] = send.mock.calls[0];
    expect(type).toBe('home_stock/stock/add');
    expect(payload).toMatchObject({ article_id: 42, quantity: 500, location_id: 3,
      price_per_base_unit: 0.004, estimate_best_before: true });
    expect(payload).not.toHaveProperty('best_before');
    // The default location is already the product's: nothing to remember.
    expect(payload).not.toHaveProperty('remember_location');
    expect(done).toHaveBeenCalledWith({ queued: false, offDroppedFields: ['image'] });
    expect(pills(el)).toHaveLength(0);
  });

  it('asks with location pills when the product has no default location', async () => {
    const send = vi.fn().mockResolvedValue({ batch_id: 5 });
    const { el, done } = await mount(null, send);

    expect(send).not.toHaveBeenCalled();
    expect(pills(el).map((b) => b.textContent!.trim())).toEqual(['Frigo', 'Placard']);
    expect(el.shadowRoot!.textContent).toContain('Où le ranger ?');

    pills(el)[1].click();
    await settle(el);
    // Picked by hand: it becomes the product's default, as « À ranger » does.
    expect(send.mock.calls[0][1]).toMatchObject({ location_id: 2, estimate_best_before: true,
                                                  remember_location: true });
    expect(done).toHaveBeenCalledWith({ queued: false, offDroppedFields: ['image'] });
  });

  it('counts a put-away queued offline as done: the queue replays it', async () => {
    const send = vi.fn().mockRejectedValue(new Error('offline'));
    const { done } = await mount(3, send);

    expect(done).toHaveBeenCalledWith({ queued: true, offDroppedFields: ['image'] });
  });

  it('shows the server’s refusal and the pills, and retries with the same key', async () => {
    const send = vi.fn()
      .mockRejectedValueOnce({ code: 'not_found', message: 'Cet emplacement n’existe pas.' })
      .mockResolvedValue({ batch_id: 5 });
    const { el, done } = await mount(3, send);

    expect(done).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector('.error')!.textContent).toContain('Cet emplacement n’existe pas.');
    pills(el)[0].click();
    await settle(el);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1].idempotency_key).toBe(send.mock.calls[0][1].idempotency_key);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
