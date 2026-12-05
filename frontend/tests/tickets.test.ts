import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/panneau';
import { dateDuTicket, type ReceiptSummary } from '../src/ecrans/tickets';
import type { Hass } from '../src/connexion';

const RECU: ReceiptSummary = {
  id: 12, captured_at: '2026-08-21T20:00:00', purchased_on: '2026-08-21',
  state: 'read', total: 23.4, store_name: 'Biocoop',
};

const REPONSES: Record<string, unknown> = {
  'home_stock/session/current': null,
  'home_stock/stores/list': { stores: [] },
  'home_stock/list/items': { items: [], store_id: null, store_name: null,
                             estimate: { amount: 0, confidence: 0, priced: 0, total: 0 } },
  'home_stock/receipt/list': { receipts: [RECU, { ...RECU, id: 13, purchased_on: null,
                                                  captured_at: '2026-08-25T09:00:00',
                                                  state: 'pending', total: null, store_name: null }] },
  'home_stock/receipt/get': {
    id: 12, session_id: 1, media_content_id: 'media-source://media_source/local/t.jpg',
    captured_at: '2026-08-21T20:00:00', state: 'read', store_id: 1, purchased_on: '2026-08-21',
    total: 23.4, agent_entity_id: null, read_at: null, attempts: 1, error: null, raw: '{}',
    lines: [], cart_lines: [], lines_total: 0, total_gap: null,
  },
};

type Panneau = HTMLElement & { updateComplete: Promise<unknown>; hass: Hass; route: unknown; ecran: string };

function hassFactice(reponses: Record<string, unknown>): Hass {
  return {
    connection: {
      sendMessagePromise: vi.fn().mockImplementation((msg: { type: string }) =>
        msg.type in reponses ? Promise.resolve(reponses[msg.type])
          : msg.type === 'home_stock/receipt/list' ? Promise.reject(new Error('down'))
          : Promise.resolve({})),
      subscribeMessage: vi.fn().mockResolvedValue(() => {}),
    },
    language: 'fr',
    locale: { language: 'fr' },
    config: { currency: 'EUR' },
  } as unknown as Hass;
}

async function attendre(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !condition(); i++) await new Promise((r) => setTimeout(r, 0));
}

async function monter(path: string, reponses = REPONSES): Promise<Panneau> {
  const el = document.createElement('home-stock-panel') as Panneau;
  el.hass = hassFactice(reponses);
  el.route = { prefix: '/home-stock', path };
  window.history.replaceState(null, '', `/home-stock${path}`);
  document.body.appendChild(el);
  await new Promise((r) => setTimeout(r, 0));
  await el.updateComplete;
  return el;
}

function ecranTickets(el: Panneau): HTMLElement & { updateComplete: Promise<unknown> } {
  return el.shadowRoot!.querySelector('home-stock-tickets')!;
}

async function lignes(el: Panneau): Promise<HTMLElement[]> {
  const tickets = ecranTickets(el);
  await attendre(() => !!tickets.shadowRoot?.querySelector('hs-nav-list'));
  await tickets.updateComplete;
  const liste = tickets.shadowRoot!.querySelector('hs-nav-list') as HTMLElement & { updateComplete: Promise<unknown> };
  await liste.updateComplete;
  return Array.from(liste.shadowRoot!.querySelectorAll<HTMLElement>('[data-id]'));
}

function ongletActif(el: Panneau): string | null {
  const barre = el.shadowRoot!.querySelector('hs-nav-bar')!;
  return barre.shadowRoot!.querySelector('[data-tab][aria-current="page"]')?.getAttribute('data-tab') ?? null;
}

describe('dateDuTicket', () => {
  it('lit la date d’achat comme un jour local, dans la langue de la personne', () => {
    expect(dateDuTicket(RECU, 'fr')).toBe(new Intl.DateTimeFormat('fr', { dateStyle: 'medium' })
      .format(new Date(2026, 7, 21)));
    expect(dateDuTicket(RECU, 'ja')).toBe(new Intl.DateTimeFormat('ja', { dateStyle: 'medium' })
      .format(new Date(2026, 7, 21)));
  });

  it('retombe sur la date de prise quand la lecture n’a pas trouvé de date d’achat', () => {
    const t = { ...RECU, purchased_on: null, captured_at: '2026-08-25T09:00:00' };
    expect(dateDuTicket(t, 'fr')).toBe(new Intl.DateTimeFormat('fr', { dateStyle: 'medium' })
      .format(new Date('2026-08-25T09:00:00')));
  });
});

describe('écran Tickets', () => {
  beforeEach(() => { window.localStorage.clear(); });
  afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

  it('s’ouvre depuis Plus, sous Plus, sans entrée « nouvelle photo »', async () => {
    const el = await monter('/more');
    el.shadowRoot!.querySelector('home-stock-plus')!.dispatchEvent(new CustomEvent('ecran-choisi', {
      detail: { screen: 'tickets' }, bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.ecran).toBe('tickets');
    expect(window.location.pathname).toBe('/home-stock/more/receipts');
    const rendues = await lignes(el);
    expect(rendues.map((l) => l.dataset.id)).toEqual(['12', '13']);
    expect(ecranTickets(el).shadowRoot!.textContent).not.toMatch(/photo/i);
    expect(ongletActif(el)).toBe('more');
  });

  it('montre la date, le magasin, l’état et le total quand il est connu', async () => {
    const el = await monter('/more/receipts');
    const [lu, enAttente] = await lignes(el);
    const jour = new Intl.DateTimeFormat('fr', { dateStyle: 'medium' }).format(new Date(2026, 7, 21));
    expect(lu.textContent).toContain(`${jour} · Biocoop`);
    expect(lu.textContent).toContain('Ticket lu');
    expect(lu.textContent).toContain(new Intl.NumberFormat('fr', { style: 'currency', currency: 'EUR' })
      .format(23.4));
    expect(enAttente.textContent).toContain('Lecture en cours…');
    expect(enAttente.querySelector('.trailing')).toBeNull();
  });

  it('dit quand il n’y a aucun ticket, et quand la liste ne se charge pas', async () => {
    const vide = await monter('/more/receipts', { ...REPONSES, 'home_stock/receipt/list': { receipts: [] } });
    await attendre(() => !!ecranTickets(vide).shadowRoot?.querySelector('.empty'));
    expect(ecranTickets(vide).shadowRoot!.querySelector('.empty')).not.toBeNull();
    document.body.innerHTML = '';
    const sansListe = { ...REPONSES };
    delete sansListe['home_stock/receipt/list'];
    const panne = await monter('/more/receipts', sansListe);
    await attendre(() => !!ecranTickets(panne).shadowRoot?.querySelector('.error'));
    expect(ecranTickets(panne).shadowRoot!.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('une ligne ouvre son ticket en empilant, et la ← revient à la liste', async () => {
    const el = await monter('/more/receipts');
    const pushState = vi.spyOn(window.history, 'pushState');
    (await lignes(el))[0].click();
    await el.updateComplete;
    expect(el.ecran).toBe('ticket');
    expect(pushState).toHaveBeenCalledWith(expect.objectContaining({ screen: 'ticket', parents: ['tickets'] }),
                                           '', '/home-stock/more/receipt/12');
    await attendre(() => (el as unknown as { ticketOuvert: unknown }).ticketOuvert !== null);
    expect((el as unknown as { ticketOuvert: { id: number } }).ticketOuvert.id).toBe(12);
    expect(ongletActif(el)).toBe('more');

    const landed = new Promise((r) => window.addEventListener('popstate', () => setTimeout(r, 0), { once: true }));
    el.shadowRoot!.querySelector('hs-header')!.dispatchEvent(
      new CustomEvent('back-requested', { bubbles: true, composed: true }));
    await landed;
    await el.updateComplete;
    expect(el.ecran).toBe('tickets');
    expect(window.location.pathname).toBe('/home-stock/more/receipts');
  });

  it('un ticket ouvert depuis Courses reste sous Courses, et la ← y revient', async () => {
    const el = await monter('/shopping');
    el.dispatchEvent(new CustomEvent('ticket-ouvert', {
      detail: { ticket: null, agent_configure: true }, bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.ecran).toBe('ticket');
    expect(window.history.state).toEqual(expect.objectContaining({ parents: ['courses'], depth: 1 }));
    expect(ongletActif(el)).toBe('shopping');
  });
});
