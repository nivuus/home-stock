import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/panneau';
import type { Hass } from '../src/connexion';

/** Des réponses VIDES mais BIEN FORMÉES. Un `null` universel suffirait aux
 *  assertions de ce fichier, mais chaque écran atteint charge ses données au
 *  montage : `null.batteries` part alors en rejet non capturé, et vitest fait
 *  échouer le run entier sur un bruit qui n'a rien à voir avec les routes. */
const REPONSES_VIDES: Record<string, unknown> = {
  'home_stock/session/current': null,
  'home_stock/session/last_finished': null,
  'home_stock/products/list': { products: [] },
  'home_stock/aisles/list': { aisles: [] },
  'home_stock/locations/list': { locations: [] },
  'home_stock/batches/list': { batches: [] },
  'home_stock/stores/list': { stores: [] },
  'home_stock/recurring/list': { recurring: [] },
  'home_stock/batteries/list': { batteries: [] },
  'home_stock/batteries/discover': { sensors: [] },
  'home_stock/equipment/list': { equipment: [] },
  'home_stock/recipes/list': { recipes: [] },
  'home_stock/meals/list': { meals: [] },
  'home_stock/journal/series': { granularity: 'day', buckets: [] },
  'home_stock/journal/day': {
    food_day: '2026-08-21', start: '2026-08-21T02:00:00', end: '2026-08-22T02:00:00',
    entries: [], totals: { kcal: 0, cost: 0, waste_cost: 0, unvalued: 0 },
  },
  'home_stock/recipe/get': {
    recipe: { id: 12, name: 'Gratin', servings: 2, total_minutes: null, utensils: null,
              summary: null, image_url: null, language: 'fr', needs_review: 0 },
    steps: [], ingredients: [],
  },
  'home_stock/receipt/get': {
    id: 12, session_id: 1, media_content_id: 'media-source://media_source/local/t.jpg',
    captured_at: '2026-08-21T20:00:00', state: 'read', store_id: 1, purchased_on: '2026-08-21',
    total: null, agent_entity_id: null, read_at: null, attempts: 1, error: null, raw: '{}',
    lines: [], cart_lines: [], lines_total: 0, total_gap: null,
  },
  'home_stock/list/items': { items: [], store_id: null, store_name: null,
                             estimate: { amount: 0, confidence: 0, priced: 0, total: 0 } },
  'home_stock/lookup': {
    code: '3229820129488', known: true,
    article: { id: 42, label: 'Muesli', brand: null, net_quantity: 500, image: null,
               nutriscore: null, kcal_per_base_unit: null },
    product: { id: 9, name: 'Muesli', base_unit: 'g', default_location_id: 3,
               default_shelf_life_days: 10 },
    off: null, off_raw: null, off_source: null, candidates: [],
    preselected_product_id: null,
    price: { price_per_base_unit: 0.004, source: 'last_known', store: null },
    conversion_offer: null, throttled: false, timed_out: false,
  },
};

function hassFactice(): Hass {
  return {
    connection: {
      sendMessagePromise: vi.fn().mockImplementation((msg: { type: string }) =>
        Promise.resolve(msg.type in REPONSES_VIDES ? REPONSES_VIDES[msg.type] : {})),
      subscribeMessage: vi.fn().mockResolvedValue(() => {}),
    },
    language: 'fr',
    config: { currency: 'EUR' },
  } as unknown as Hass;
}

function choisirOnglet(el: HTMLElement, tab: string): void {
  el.shadowRoot!.querySelector('hs-nav-bar')!.dispatchEvent(new CustomEvent('onglet-choisi', {
    detail: { tab }, bubbles: true, composed: true }));
}

function laisserPasserLesMicrotaches(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function largeurFenetre(px: number): void {
  Object.defineProperty(window, 'innerWidth', { value: px, configurable: true, writable: true });
}

async function monter(path: string) {
  const el = document.createElement('home-stock-panel') as HTMLElement
    & { updateComplete: Promise<unknown>; hass: Hass; route: unknown; ecran: string };
  el.hass = hassFactice();
  el.route = { prefix: '/home-stock', path };
  // What Home Assistant does before handing us the route: the URL is already
  // there, with no state of ours (jsdom keeps one history for the whole file).
  window.history.replaceState(null, '', `/home-stock${path}`);
  document.body.appendChild(el);
  await laisserPasserLesMicrotaches();
  await el.updateComplete;
  return el;
}

const LARGEUR_INITIALE = window.innerWidth;

describe('panneau : routes d’URL', () => {
  beforeEach(() => { window.localStorage.clear(); });
  afterEach(() => {
    document.body.innerHTML = ''; vi.restoreAllMocks(); largeurFenetre(LARGEUR_INITIALE);
  });

  it('ouvre l’écran que l’URL désigne', async () => {
    const el = await monter('/catalog');
    expect(el.ecran).toBe('catalogue');
  });

  it('ouvre un écran paramétré avec son paramètre', async () => {
    const el = await monter('/recipe/12');
    expect(el.ecran).toBe('recette');
    expect(el.shadowRoot!.querySelector('home-stock-recette')).not.toBeNull();
  });

  it('retombe sur la liste devant une route inconnue', async () => {
    const el = await monter('/nawak');
    expect(el.ecran).toBe('liste');
  });

  it('suit un changement de route venu de Home Assistant (bouton Retour)', async () => {
    const el = await monter('/catalog');
    el.route = { prefix: '/home-stock', path: '/batteries' };
    await el.updateComplete;
    expect(el.ecran).toBe('piles');
  });

  it('remplace l’URL et prévient Home Assistant quand on change d’onglet', async () => {
    const el = await monter('/list');
    const pushState = vi.spyOn(window.history, 'pushState');
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const evenements: string[] = [];
    window.addEventListener('location-changed', () => evenements.push('vu'));

    choisirOnglet(el, 'more');
    await el.updateComplete;

    expect(el.ecran).toBe('plus');
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith(
      { hs: 1, screen: 'plus', parentPath: null, depth: 0, parents: [] }, '', '/home-stock/more');
    expect(evenements).toHaveLength(1);
  });

  it('Liste → Stock → Courses → Plus n’empile rien : un Retour quitte le panneau', async () => {
    // The mobile bug: every tab used to push, so the system back gesture
    // replayed each visited screen instead of leaving.
    const el = await monter('/list');
    const pushState = vi.spyOn(window.history, 'pushState');
    const lengthBefore = window.history.length;
    for (const tab of ['stock', 'shopping', 'more']) {
      choisirOnglet(el, tab);
      await el.updateComplete;
    }
    expect(el.ecran).toBe('plus');
    expect(window.location.pathname).toBe('/home-stock/more');
    expect(pushState).not.toHaveBeenCalled();
    expect(window.history.length).toBe(lengthBefore);
  });

  it('Plus → Réglages empile une entrée, et la ← revient à Plus', async () => {
    const el = await monter('/more');
    const pushState = vi.spyOn(window.history, 'pushState');
    el.shadowRoot!.querySelector('home-stock-plus')!.dispatchEvent(new CustomEvent('ecran-choisi', {
      detail: { screen: 'reglages' }, bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.ecran).toBe('reglages');
    expect(pushState).toHaveBeenCalledWith(
      { hs: 1, screen: 'reglages', parentPath: '/more', depth: 1, parents: ['plus'] }, '', '/home-stock/more/settings');

    const landed = new Promise((resolve) => window.addEventListener('popstate',
      () => setTimeout(resolve, 0), { once: true }));
    el.shadowRoot!.querySelector('hs-header')!.dispatchEvent(
      new CustomEvent('back-requested', { bubbles: true, composed: true }));
    await landed;
    await el.updateComplete;
    expect(el.ecran).toBe('plus');
    expect(window.location.pathname).toBe('/home-stock/more');
  });

  it('réécrit un ancien segment vers le nouveau chemin, sans empiler', async () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const el = await monter('/catalog');
    expect(el.ecran).toBe('catalogue');
    expect(window.location.pathname).toBe('/home-stock/more/catalog');
    expect(replaceState).toHaveBeenLastCalledWith(
      { hs: 1, screen: 'catalogue', parentPath: null, depth: 0, parents: [] }, '', '/home-stock/more/catalog');
    expect(pushState).not.toHaveBeenCalled();
    // HA's echo of the rewritten path changes nothing.
    el.route = { prefix: '/home-stock', path: '/more/catalog' };
    await el.updateComplete;
    expect(el.ecran).toBe('catalogue');
  });

  it('réécrit un ancien segment paramétré en gardant son paramètre', async () => {
    const el = await monter('/recipes');
    expect(el.ecran).toBe('recettes');
    expect(window.location.pathname).toBe('/home-stock/more/recipes');
    document.body.innerHTML = '';
    const ticket = await monter('/receipt/12');
    expect(ticket.ecran).toBe('ticket');
    expect((ticket as any).ticketOuvert?.id).toBe(12);
    expect(window.location.pathname).toBe('/home-stock/more/receipt/12');
  });

  it('empile une recette ouverte depuis Recettes, et la ← la dépile', async () => {
    const el = await monter('/more/recipes');
    const pushState = vi.spyOn(window.history, 'pushState');
    el.dispatchEvent(new CustomEvent('recette-ouverte', {
      detail: { recipe_id: 12 }, bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.ecran).toBe('recette');
    expect(pushState).toHaveBeenCalledWith(
      { hs: 1, screen: 'recette', parentPath: '/more/recipes', depth: 1, parents: ['recettes'] }, '', '/home-stock/recipe/12');

    const historyGo = vi.spyOn(window.history, 'go');
    const landed = new Promise((resolve) => window.addEventListener('popstate',
      () => setTimeout(resolve, 0), { once: true }));
    el.shadowRoot!.querySelector('hs-header')!.dispatchEvent(
      new CustomEvent('back-requested', { bubbles: true, composed: true }));
    await landed;
    await el.updateComplete;
    expect(historyGo).toHaveBeenCalledWith(-1);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/home-stock/more/recipes');
    expect(el.ecran).toBe('recettes');
    // The pop's echo: HA re-passes the parent's route, which changes nothing.
    el.route = { prefix: '/home-stock', path: '/more/recipes' };
    await el.updateComplete;
    expect(el.ecran).toBe('recettes');
  });

  it('Recettes → recette → Liste : l’écho de Recettes n’est jamais montré', async () => {
    const el = await monter('/more/recipes');
    // Home Assistant re-passes the route on every popstate, reading the URL.
    const haRoute = () => {
      el.route = { prefix: '/home-stock', path: window.location.pathname.slice('/home-stock'.length) };
    };
    window.addEventListener('popstate', haRoute);
    try {
      el.dispatchEvent(new CustomEvent('recette-ouverte', {
        detail: { recipe_id: 12 }, bubbles: true, composed: true }));
      await el.updateComplete;
      const landed = new Promise((resolve) => window.addEventListener('popstate',
        () => setTimeout(resolve, 0), { once: true }));
      choisirOnglet(el, 'list');
      await landed;
      await el.updateComplete;

      expect(el.ecran).toBe('liste');
      expect(window.location.pathname).toBe('/home-stock/list');
      expect(el.shadowRoot!.querySelector('home-stock-recettes')).toBeNull();
      expect(window.history.state).toEqual({ hs: 1, screen: 'liste', parentPath: null, depth: 0, parents: [] });
    } finally {
      window.removeEventListener('popstate', haRoute);
    }
  });

  it('rend la barre et l’en-tête sur un écran ordinaire', async () => {
    const el = await monter('/list');
    expect(el.shadowRoot!.querySelector('hs-nav-bar')).not.toBeNull();
    expect(el.shadowRoot!.querySelector('hs-header')).not.toBeNull();
  });

  /** Amène le panneau sur la fiche par son URL, et rend son en-tête rendu. */
  async function enteteDeLaFiche(el: Awaited<ReturnType<typeof monter>>) {
    await laisserPasserLesMicrotaches();
    await el.updateComplete;
    expect(el.ecran).toBe('fiche');
    expect(el.shadowRoot!.querySelector('home-stock-fiche')).not.toBeNull();
    const entete = el.shadowRoot!.querySelector('hs-header') as HTMLElement
      & { updateComplete: Promise<unknown> };
    expect(entete, 'l’en-tête de la fiche').not.toBeNull();
    await entete.updateComplete;
    return entete;
  }

  it('laisse une SORTIE sur la fiche : en-tête oui, barre non', async () => {
    // `/item/<code>` est une URL partageable, et la cible délibérée de
    // « Quitter quand même » : on y arrive sans être passé par le scanner.
    // L'écran, lui, n'émet que `article-pret` et `manger-produit` — jamais un
    // retour. Sans en-tête, et sous la contrainte « aucun geste de
    // navigation », on y entrait sans pouvoir en sortir.
    const el = await monter('/item/3229820129488');
    const entete = await enteteDeLaFiche(el);

    // La caméra garde l'essentiel : pas de barre.
    expect(el.shadowRoot!.querySelector('hs-nav-bar')).toBeNull();
    // Mais le titre et la sortie sont là.
    expect(entete.shadowRoot!.querySelector('.titre')!.textContent!.trim()).toBe('Article');
    expect(entete.shadowRoot!.querySelector('hs-back-button')).not.toBeNull();
  });

  /** Pushes « manger » from `path` with `detail`, saves, and waits for the
   *  pop back to the opener. */
  async function mangerPuisEnregistrer(path: string, detail: Record<string, number>) {
    const el = await monter(path);
    el.dispatchEvent(new CustomEvent('manger-produit', { detail, bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.ecran).toBe('consommation');
    const ecran = el.shadowRoot!.querySelector('home-stock-consommation') as HTMLElement
      & { productId: number; batchId: number | null };
    const vu = { productId: ecran.productId, batchId: ecran.batchId };
    const landed = new Promise((resolve) => window.addEventListener('popstate',
      () => setTimeout(resolve, 0), { once: true }));
    ecran.dispatchEvent(new CustomEvent('consommation-enregistree', { bubbles: true, composed: true }));
    await landed;
    await el.updateComplete;
    return { el, vu };
  }

  it('Stock → feuille de lot → manger ce lot → enregistrer : retour au Stock', async () => {
    const { el, vu } = await mangerPuisEnregistrer('/stock', { product_id: 9, batch_id: 5 });
    expect(vu).toEqual({ productId: 9, batchId: 5 });
    expect(el.ecran).toBe('stock');
    expect(window.location.pathname).toBe('/home-stock/stock');
  });

  it('Catalogue → manger → enregistrer : retour au Catalogue, lot FIFO', async () => {
    const { el, vu } = await mangerPuisEnregistrer('/more/catalog', { product_id: 9 });
    expect(vu).toEqual({ productId: 9, batchId: null });
    expect(el.ecran).toBe('catalogue');
    expect(window.location.pathname).toBe('/home-stock/more/catalog');
  });

  it('ramène au Stock, son parent, depuis la fiche', async () => {
    const el = await monter('/item/3229820129488');
    const entete = await enteteDeLaFiche(el);

    const retour = entete.shadowRoot!.querySelector('hs-back-button') as HTMLElement
      & { updateComplete: Promise<unknown> };
    await retour.updateComplete;
    (retour.shadowRoot!.querySelector('button') as HTMLButtonElement).click();
    await el.updateComplete;

    expect(el.ecran).toBe('stock');
  });

  it('sends an old put-away URL to the Stock tab, rewritten in place', async () => {
    // The put-away screen is gone; what a trip leaves is on Stock's « À ranger ».
    const pushState = vi.spyOn(window.history, 'pushState');
    const el = await monter('/put-away');

    expect(el.ecran).toBe('stock');
    expect(window.location.pathname).toBe('/home-stock/stock');
    expect(pushState).not.toHaveBeenCalled();
  });

  it('dit à voix haute qu’un ticket désigné par l’URL est introuvable', async () => {
    // Un `catch` muet laisserait un écran vide sans dire pourquoi. Le refus
    // remonte par la bannière de l'en-tête, le canal qui existe déjà.
    const el = document.createElement('home-stock-panel') as HTMLElement
      & { updateComplete: Promise<unknown>; hass: Hass; route: unknown; ecran: string };
    el.hass = {
      connection: {
        sendMessagePromise: vi.fn().mockImplementation((msg: { type: string }) => {
          if (msg.type === 'home_stock/receipt/get') {
            return Promise.reject({ code: 'not_found', message: 'unknown receipt 999' });
          }
          return Promise.resolve(msg.type in REPONSES_VIDES ? REPONSES_VIDES[msg.type] : {});
        }),
        subscribeMessage: vi.fn().mockResolvedValue(() => {}),
      },
      language: 'fr',
      config: { currency: 'EUR' },
    } as unknown as Hass;
    el.route = { prefix: '/home-stock', path: '/receipt/999' };
    document.body.appendChild(el);
    await laisserPasserLesMicrotaches();
    await el.updateComplete;

    const entete = el.shadowRoot!.querySelector('hs-header') as any;
    await entete.updateComplete;
    expect(entete.shadowRoot!.querySelector('.erreur')!.textContent)
      .toContain('Ticket n° 999');
  });

  it('remonte au retour de l’en-tête vers Plus depuis une URL ouverte directement', async () => {
    const el = await monter('/more/settings');
    const entete = el.shadowRoot!.querySelector('hs-header')!;
    entete.dispatchEvent(new CustomEvent('back-requested', { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.ecran).toBe('plus');
    expect(window.location.pathname).toBe('/home-stock/more');
  });

  it('atteint Réglages par la page Plus, sans URL tapée à la main', async () => {
    const el = await monter('/more');
    const plus = el.shadowRoot!.querySelector('home-stock-plus') as HTMLElement
      & { updateComplete: Promise<unknown> };
    await plus.updateComplete;
    const listes = plus.shadowRoot!.querySelectorAll('hs-nav-list');
    const derniere = listes[listes.length - 1] as HTMLElement & { updateComplete: Promise<unknown> };
    await derniere.updateComplete;
    (derniere.shadowRoot!.querySelector('li > button') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(el.ecran).toBe('reglages');
    expect(window.location.pathname).toBe('/home-stock/more/settings');
  });

  // Every tab, not a sample: the scan belongs to the three working tabs.
  // On a phone (412 px) it is the floating button of the bottom bar.
  it('propose le scan sur Liste, Stock et Courses, jamais sur Plus ni ses sous-pages', async () => {
    largeurFenetre(412);
    const attendu: Array<[string, boolean]> = [
      ['/list', true], ['/stock', true], ['/shopping', true],
      ['/more', false], ['/more/planner', false], ['/more/batteries', false],
    ];
    for (const [chemin, offert] of attendu) {
      document.body.innerHTML = '';
      const el = await monter(chemin);
      const action = el.shadowRoot!.querySelector('hs-nav-bar')!
        .shadowRoot!.querySelector('.action');
      if (offert) expect(action, chemin).not.toBeNull();
      else expect(action, chemin).toBeNull();
    }
  });

  // Le rond bleu muet : son seul libellé vivait dans aria-label, donc à l'œil
  // rien ne disait « scanner ». C'est le premier geste de l'application.
  it('le bouton de scan porte son nom À L’ÉCRAN, pas seulement aux lecteurs d’écran', async () => {
    largeurFenetre(412);
    const el = await monter('/list');
    const action = el.shadowRoot!.querySelector('hs-nav-bar')!
      .shadowRoot!.querySelector('.action') as HTMLElement;
    expect(action.textContent!.trim()).toContain('Scanner');
    expect(action.getAttribute('aria-label')).toBe('Scanner un article');
  });

  it('l’action primaire conduit au scanner, avec son URL', async () => {
    const el = await monter('/list');
    const barre = el.shadowRoot!.querySelector('hs-nav-bar')!;
    barre.dispatchEvent(new CustomEvent('action-primaire', { bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.ecran).toBe('scanner');
    expect(window.location.pathname).toBe('/home-stock/scan');
  });
});

// Desktop: Home Assistant's tabbed pages (`hass-tabs-subpage`) put the tabs
// in the toolbar and the actions at its end. No bottom bar, no second rail
// beside HA's own sidebar.
/** What a desktop answers to `(hover: hover) and (pointer: fine)`. jsdom
 *  has no `matchMedia`: the panel then reads touch. */
function pointeurSouris(souris: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true, writable: true,
    value: (query: string) => ({ matches: souris, media: query,
      addEventListener: () => {}, removeEventListener: () => {} }),
  });
}

describe('panneau : sur ordinateur, les onglets dans l’en-tête', () => {
  beforeEach(() => { window.localStorage.clear(); largeurFenetre(1280); pointeurSouris(true); });
  afterEach(() => {
    document.body.innerHTML = ''; vi.restoreAllMocks(); largeurFenetre(LARGEUR_INITIALE);
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  // The kitchen tablet: 1024 px in landscape, but touched. Header tabs and
  // an unnamed icon would take its first gesture's label away.
  it('garde la barre basse et le Scanner nommé sur un grand écran TACTILE', async () => {
    pointeurSouris(false);
    largeurFenetre(1024);
    const el = await monter('/list');
    const barre = el.shadowRoot!.querySelector('hs-nav-bar')!;
    expect(barre.getAttribute('slot')).toBeNull();
    await (barre as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
    expect(barre.shadowRoot!.querySelector('.action')!.textContent).toContain('Scanner');
    expect(enTete(el).shadowRoot.querySelector('hs-icon-button.action')).toBeNull();
  });

  function enTete(el: HTMLElement): HTMLElement & { shadowRoot: ShadowRoot } {
    return el.shadowRoot!.querySelector('hs-header') as HTMLElement & { shadowRoot: ShadowRoot };
  }

  it('met la seule barre d’onglets dans l’en-tête, sans barre basse', async () => {
    const el = await monter('/stock');
    const barres = el.shadowRoot!.querySelectorAll('hs-nav-bar');
    expect(barres).toHaveLength(1);
    expect(barres[0].parentElement!.tagName).toBe('HS-HEADER');
    expect(barres[0].getAttribute('slot')).toBe('tabs');
    await (barres[0] as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
    expect(barres[0].shadowRoot!.querySelector('.barre.top')).not.toBeNull();
  });

  it('ne répète pas le titre à la racine d’un onglet, le garde sur une sous-page', async () => {
    const racine = await monter('/stock');
    expect(enTete(racine).shadowRoot.querySelector('.titre')).toBeNull();
    document.body.innerHTML = '';
    const sousPage = await monter('/more/settings');
    expect(enTete(sousPage).shadowRoot.querySelector('.titre')!.textContent!.trim()).toBe('Réglages');
    expect(sousPage.shadowRoot!.querySelector('hs-nav-bar')).not.toBeNull();
  });

  it('porte le scan en bouton d’icône dans l’en-tête, sur les trois onglets de travail seulement', async () => {
    const attendu: Array<[string, boolean]> = [
      ['/list', true], ['/stock', true], ['/shopping', true], ['/more', false], ['/more/settings', false],
    ];
    for (const [chemin, offert] of attendu) {
      document.body.innerHTML = '';
      const el = await monter(chemin);
      const action = enTete(el).shadowRoot.querySelector('hs-icon-button.action');
      if (offert) {
        expect(action, chemin).not.toBeNull();
        expect(action!.getAttribute('title'), chemin).toBe('Scanner un article');
      } else {
        expect(action, chemin).toBeNull();
      }
    }
  });

  it('le bouton de l’en-tête conduit au scanner', async () => {
    const el = await monter('/list');
    (enTete(el).shadowRoot.querySelector('hs-icon-button.action') as HTMLElement).click();
    await el.updateComplete;
    expect(el.ecran).toBe('scanner');
    expect(window.location.pathname).toBe('/home-stock/scan');
  });

  it('un onglet de l’en-tête mène à sa racine', async () => {
    const el = await monter('/more/settings');
    choisirOnglet(el, 'stock');
    await el.updateComplete;
    expect(el.ecran).toBe('stock');
    expect(window.location.pathname).toBe('/home-stock/stock');
  });
});
