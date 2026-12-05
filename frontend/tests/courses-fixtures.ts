/** Shared fixtures of the shopping tab's tests. */
import { vi } from 'vitest';
import type { CartLine, SessionData, Store } from '../src/courses-etat';
import type { LigneListe } from '../src/ecrans/liste'; // policy: allow-fr (existing type)

export function line(part: Partial<CartLine> & { id: number }): CartLine {
  return {
    article_id: part.id, quantity: 500, unit_price: 0.005, stored_at: null,
    batch_id: null, product_id: part.id, product_name: `Product ${part.id}`, base_unit: 'g',
    default_location_id: null, default_shelf_life_days: null, days_after_opening: null,
    article_label: null, brand: null, image: null, net_quantity: 500,
    aisle_name: 'Épicerie', aisle_position: 0,
    ...part,
  };
}

export function session(lines: CartLine[], total: number, extra: Partial<SessionData['totals']> = {},
                        id = 7): SessionData {
  return {
    session: { id, state: 'shopping', store: 'Carrefour', started_at: '2026-12-05T10:00:00', closed_at: null },
    lines,
    totals: { lines: lines.length, pending: lines.length, total, ...extra },
    stores: [],
  };
}

export function store(id: number, name: string): Store {
  return { id, name, position: id, active: 1, observed_sessions: 1, last_seen: null };
}

export function listItem(part: Partial<LigneListe> & { id: number }): LigneListe { // policy: allow-fr
  return {
    product_id: part.id, free_text: null, quantity: null, note: null, added_at: '2026-12-01T10:00:00',
    checked_at: null, removed_at: null, session_id: null, line_id: null,
    product_name: `Item ${part.id}`, base_unit: 'piece', aisle_id: null, aisle_name: 'Fruits',
    aisle_position: 0, claims: [], scanned_quantity: 0,
    ...part,
  };
}

/** A queue whose writes all end the same way. */
export function fakeQueue(outcome: 'envoyee' | 'refusee' | 'en-attente' = 'envoyee') {
  return {
    ajouter: vi.fn().mockReturnValue({
      cle: 'k', sort: Promise.resolve(outcome), refusal: Promise.resolve(null),
      reponse: new Promise(() => {}), settled: new Promise(() => {}),
    }),
    rejouer: vi.fn().mockResolvedValue(undefined),
    taille: vi.fn().mockReturnValue(0),
  };
}

export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
