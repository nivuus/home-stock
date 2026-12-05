import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/panneau';
import type { Hass } from '../src/connexion';
import { PLUS_GROUPS } from '../src/ecrans/plus';

// Each test is a fresh page: jsdom keeps one history for the whole file, and
// an entry left by an earlier test (a pushed depth) would make the first
// navigation unwind through history that is not this test's.
beforeEach(() => { window.history.replaceState(null, '', '/home-stock/list'); });

/** Attend que les microtâches en attente (les .then() de connectedCallback,
 *  notamment celui de l'abonnement) se soient exécutées. */
function laisserPasserLesMicrotaches(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** --- driving the four-tab shell ------------------------------------------
 *
 *  The bar carries four tabs, each to ITS root; Plus lists the other
 *  screens. These helpers are the gestures a user really has — never set
 *  `element.ecran` by hand to navigate, that would test a path nobody takes. */
async function barreDe(element: any): Promise<any> {
  await element.updateComplete;
  const barre = element.shadowRoot!.querySelector('hs-nav-bar');
  expect(barre, 'la barre de navigation').not.toBeNull();
  await barre.updateComplete;
  return barre;
}

async function cliquerOnglet(element: any, onglet: string): Promise<void> {
  const barre = await barreDe(element);
  const bouton = barre.shadowRoot!.querySelector(`[data-tab="${onglet}"]`) as HTMLButtonElement;
  expect(bouton, `onglet ${onglet}`).not.toBeNull();
  bouton.click();
}

/** Plus, then the row of `screen`: the only in-app way to a Plus sub-page. */
async function ouvrirDepuisPlus(element: any, screen: string): Promise<void> {
  await cliquerOnglet(element, 'more');
  // Leaving a pushed sub-page unwinds through history first: popstate is a
  // task away, not a microtask.
  for (let i = 0; i < 10 && !element.shadowRoot!.querySelector('home-stock-plus'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await element.updateComplete;
  }
  const plus = element.shadowRoot!.querySelector('home-stock-plus');
  expect(plus, 'la page Plus').not.toBeNull();
  plus.dispatchEvent(new CustomEvent('ecran-choisi', {
    detail: { screen }, bubbles: true, composed: true }));
}

/** Home Assistant repasse la route au panneau : c'est par là qu'arrivent
 *  aussi le bouton Retour du navigateur et le geste système d'Android. */
function allerA(element: any, chemin: string): void {
  // Home Assistant has the URL in place before it passes the route, with no
  // state of ours; jsdom keeps one history for the whole file, so without
  // this a test would read an entry left by an earlier one.
  window.history.replaceState(null, '', `/home-stock${chemin}`);
  element.route = { prefix: '/home-stock', path: chemin };
}

async function ongletsAffiches(element: any): Promise<string[]> {
  const barre = await barreDe(element);
  return Array.from(barre.shadowRoot!.querySelectorAll('.destination'))
    .map((b: any) => b.querySelector('span').textContent.trim());
}

/** What a fake answers to a message its test does not care about: with no
 *  trip open, or none waiting for its receipt, the server answers `null`. */
function answerByDefault(msg: { type: string }): unknown {
  const nulls = ['home_stock/session/current', 'home_stock/session/last_finished'];
  return nulls.includes(msg.type) ? null : {};
}

function hassFactice(surAbonnement: () => Promise<() => void>): Hass {
  return {
    connection: {
      sendMessagePromise: vi.fn().mockImplementation((msg: { type: string }) =>
        Promise.resolve(answerByDefault(msg))),
      subscribeMessage: vi.fn().mockImplementation(surAbonnement),
    },
    language: 'fr',
    config: { currency: 'EUR' },
  } as unknown as Hass;
}

/** Un hass dont les réponses dépendent du type de message — nécessaire dès
 *  qu'un test doit distinguer `session/current` de `lookup` de
 *  `session/add_line`, ce que le mock à réponse unique ne peut pas faire. */
function hassAvecReponses(reponses: (msg: any) => Promise<unknown>): Hass & {
  connection: { sendMessagePromise: ReturnType<typeof vi.fn> };
} {
  return {
    connection: {
      sendMessagePromise: vi.fn().mockImplementation(reponses),
      subscribeMessage: vi.fn().mockResolvedValue(() => {}),
    },
    language: 'fr',
    config: { currency: 'EUR' },
  } as unknown as Hass & { connection: { sendMessagePromise: ReturnType<typeof vi.fn> } };
}

const RESULTAT_FACTICE = {
  code: '3229820129488', known: true,
  article: { id: 42, label: 'Muesli', brand: null, net_quantity: 500, image: null,
            nutriscore: null, kcal_per_base_unit: null },
  product: { id: 9, name: 'Muesli', base_unit: 'g', default_location_id: 3, default_shelf_life_days: 10 },
  off: null, off_raw: null, off_source: null, candidates: [], preselected_product_id: null,
  price: { price_per_base_unit: 0.004, source: 'last_known', store: null },
  conversion_offer: null, throttled: false, timed_out: false,
};

/** Ce que `home_stock/session/current` répond réellement (voir
 *  `ShoppingService.current`, Task 13) : jamais `{store}` seul — l'enveloppe
 *  complète, ou `null`. */
function sessionOuverte(etat: 'shopping' | 'to_store', store: string | null, lignes: any[] = []) {
  const total = lignes.reduce((s, l) => s + l.quantity * (l.unit_price ?? 0), 0);
  return {
    session: { id: 1, state: etat, store, started_at: '2026-08-19T10:00:00', closed_at: null },
    lines: lignes,
    totals: {
      lines: lignes.length,
      pending: lignes.filter((l) => l.stored_at === null).length,
      total: Math.round(total * 100) / 100,
    },
    stores: store ? [store] : [],
  };
}

const LIGNE_SESSION = {
  id: 100, article_id: 42, quantity: 500, unit_price: 0.005, stored_at: null, batch_id: null,
  product_id: 9, product_name: 'Muesli', base_unit: 'g', default_location_id: 3,
  default_shelf_life_days: 10, days_after_opening: null, article_label: 'Muesli', brand: null,
  image: null, net_quantity: 500, aisle_name: 'Petit-déjeuner', aisle_position: 1,
};

describe('panneau : cycle de vie de l’abonnement au résumé', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('se désabonne quand il quitte le DOM', async () => {
    const desabonner = vi.fn();
    const element = document.createElement('home-stock-panel') as HTMLElement & { hass: Hass };
    element.hass = hassFactice(async () => desabonner);
    document.body.appendChild(element);

    // Laisse connectedCallback recevoir la fonction de désabonnement avant
    // de retirer l'élément — c'est le chemin normal : ouvrir le panneau,
    // puis en sortir.
    await laisserPasserLesMicrotaches();

    element.remove();

    expect(desabonner).toHaveBeenCalledTimes(1);
  });

  it('se désabonne tout de suite si l’élément part avant que l’abonnement ne réponde', async () => {
    const desabonner = vi.fn();
    let resoudre!: (valeur: () => void) => void;
    const abonnementEnVol = new Promise<() => void>((resolve) => { resoudre = resolve; });

    const element = document.createElement('home-stock-panel') as HTMLElement & { hass: Hass };
    element.hass = hassFactice(() => abonnementEnVol);
    document.body.appendChild(element);

    // L'élément part alors que la promesse d'abonnement est encore en vol :
    // disconnectedCallback s'exécute maintenant et ne sera pas rappelé.
    element.remove();
    resoudre(desabonner);
    await laisserPasserLesMicrotaches();

    expect(desabonner).toHaveBeenCalledTimes(1);
  });

  it('ne se désabonne pas tant qu’il reste dans le DOM', async () => {
    const desabonner = vi.fn();
    const element = document.createElement('home-stock-panel') as HTMLElement & { hass: Hass };
    element.hass = hassFactice(async () => desabonner);
    document.body.appendChild(element);

    await laisserPasserLesMicrotaches();

    expect(desabonner).not.toHaveBeenCalled();
    element.remove();
  });
});

describe('panneau : le scan devient une fiche, avec le bon mode', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  function monter(hass: Hass) {
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>;
    };
    element.hass = hass;
    document.body.appendChild(element);
    return element;
  }

  function emettreCodeLu(element: HTMLElement, code: string): void {
    const scanner = element.shadowRoot!.querySelector('home-stock-scanner')!;
    scanner.dispatchEvent(new CustomEvent('code-lu', { detail: { code }, bubbles: true, composed: true }));
  }

  it('appelle home_stock/lookup puis affiche la fiche avec mode panier quand une session « shopping » est ouverte',
     async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(sessionOuverte('shopping', 'Leclerc'));
      if (msg.type === 'home_stock/lookup') return Promise.resolve(RESULTAT_FACTICE);
      return Promise.resolve(answerByDefault(msg));
    });
    const element = monter(hass);
    await laisserPasserLesMicrotaches();

    emettreCodeLu(element, '3229820129488');
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    expect(hass.connection.sendMessagePromise).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'home_stock/lookup', code: '3229820129488' }));
    const fiche = element.shadowRoot!.querySelector('home-stock-fiche') as any;
    expect(fiche).not.toBeNull();
    expect(fiche.mode).toBe('panier');
    expect(fiche.result).toEqual(RESULTAT_FACTICE);
  });

  it('route vers la fiche en mode rangement quand il n’y a pas de session', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(null);
      if (msg.type === 'home_stock/lookup') return Promise.resolve(RESULTAT_FACTICE);
      return Promise.resolve(answerByDefault(msg));
    });
    const element = monter(hass);
    await laisserPasserLesMicrotaches();

    emettreCodeLu(element, '3229820129488');
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    const fiche = element.shadowRoot!.querySelector('home-stock-fiche') as any;
    expect(fiche.mode).toBe('rangement');
  });

  it('route vers la fiche en mode rangement quand la session est « to_store » (passée en caisse)', async () => {
    // Le panier peut se vider (checkout) pendant qu'on est encore devant un
    // rayon : une session « to_store » n'est plus une session de courses
    // ouverte, un nouveau scan ne doit donc plus rejoindre le panier.
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') {
        return Promise.resolve(sessionOuverte('to_store', 'Leclerc', [{ ...LIGNE_SESSION }]));
      }
      if (msg.type === 'home_stock/lookup') return Promise.resolve(RESULTAT_FACTICE);
      return Promise.resolve(answerByDefault(msg));
    });
    const element = monter(hass);
    await laisserPasserLesMicrotaches();

    emettreCodeLu(element, '3229820129488');
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    const fiche = element.shadowRoot!.querySelector('home-stock-fiche') as any;
    expect(fiche.mode).toBe('rangement');
  });
});

describe('panel: out of a trip, the item sheet puts the item away itself', () => {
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
  afterEach(() => { document.body.innerHTML = ''; });

  it('sends stock/add with an estimated date, then goes back to the scanner with the news', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(null);
      if (msg.type === 'home_stock/lookup') return Promise.resolve(RESULTAT_FACTICE);
      if (msg.type === 'home_stock/stock/add') return Promise.resolve({ batch_id: 77 });
      return Promise.resolve(answerByDefault(msg));
    });
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>; ecran: string;
    };
    element.hass = hass;
    allerA(element, '/stock');
    document.body.appendChild(element);
    await laisserPasserLesMicrotaches();
    // The floating Scan button: the scanner is pushed over Stock, its opener.
    (await barreDe(element)).dispatchEvent(new CustomEvent('action-primaire'));
    await element.updateComplete;
    element.shadowRoot!.querySelector('home-stock-scanner')!.dispatchEvent(new CustomEvent('code-lu', {
      detail: { code: '3229820129488' }, bubbles: true, composed: true }));
    await laisserPasserLesMicrotaches();
    await element.updateComplete;
    const fiche = element.shadowRoot!.querySelector('home-stock-fiche') as any;
    await fiche.updateComplete;

    (fiche.shadowRoot.querySelector('.action-principale') as HTMLButtonElement).click();
    for (let i = 0; i < 20 && element.ecran !== 'scanner'; i += 1) {
      await laisserPasserLesMicrotaches();
      await element.updateComplete;
    }

    expect(hass.connection.sendMessagePromise).toHaveBeenCalledWith(expect.objectContaining({
      type: 'home_stock/stock/add', article_id: 42, location_id: 3, estimate_best_before: true }));
    expect(element.ecran).toBe('scanner');
    const scanner = element.shadowRoot!.querySelector('home-stock-scanner') as any;
    expect(scanner.derniereFiche).toMatchObject({ nom: 'Muesli', statut: 'Rangé dans le stock.' });
    expect(element.shadowRoot!.querySelector('home-stock-rangement')).toBeNull();
  });
});

describe('panneau : l’ajout au panier passe par la file hors-ligne', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  /** Amène le panneau jusqu'à la fiche montée (session ouverte, donc mode
   *  panier), pour pouvoir émettre `article-pret` depuis un vrai enfant —
   *  un événement composé sur le panneau lui-même ne traverse pas son
   *  propre DOM interne, il faut passer par l'élément qui l'écoute. */
  async function monterSurLaFiche(hass: Hass & { connection: { sendMessagePromise: ReturnType<typeof vi.fn> } }) {
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>; pendingCount: number;
    };
    element.hass = hass;
    document.body.appendChild(element);
    await laisserPasserLesMicrotaches();

    const scanner = element.shadowRoot!.querySelector('home-stock-scanner')!;
    scanner.dispatchEvent(new CustomEvent('code-lu', {
      detail: { code: '3229820129488' }, bubbles: true, composed: true,
    }));
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    const fiche = element.shadowRoot!.querySelector('home-stock-fiche')!;
    return { element, fiche };
  }

  it('met l’ajout en file et le tient en attente quand le réseau refuse, sans le perdre', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(sessionOuverte('shopping', null));
      if (msg.type === 'home_stock/lookup') return Promise.resolve(RESULTAT_FACTICE);
      if (msg.type === 'home_stock/session/add_line') return Promise.reject(new Error('hors ligne'));
      return Promise.resolve(answerByDefault(msg));
    });
    const { element, fiche } = await monterSurLaFiche(hass);

    fiche.dispatchEvent(new CustomEvent('article-pret', {
      detail: { articleId: 42, quantite: 500, prixUnitaire: 0.005, mode: 'panier', offDroppedFields: [] },
      bubbles: true, composed: true,
    }));
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    // La commande n'a jamais dû partir en appel direct hors file : c'est
    // FileAttente.add qui l'a prise en charge, et elle est restée en
    // attente puisque l'envoi a été refusé.
    const file = JSON.parse(window.localStorage.getItem('home_stock.file') ?? '[]');
    expect(file).toHaveLength(1);
    expect(file[0].type).toBe('home_stock/session/add_line');
    expect(file[0].charge.article_id).toBe(42);
    expect((element as any).pendingCount).toBe(1);
  });

  it('envoie tout de suite quand le réseau répond, et vide la file', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(sessionOuverte('shopping', null));
      if (msg.type === 'home_stock/lookup') return Promise.resolve(RESULTAT_FACTICE);
      return Promise.resolve({ id: 1 });
    });
    const { element, fiche } = await monterSurLaFiche(hass);

    fiche.dispatchEvent(new CustomEvent('article-pret', {
      detail: { articleId: 42, quantite: 500, prixUnitaire: 0.005, mode: 'panier', offDroppedFields: [] },
      bubbles: true, composed: true,
    }));
    await laisserPasserLesMicrotaches();

    expect((element as any).pendingCount).toBe(0);
    expect(hass.connection.sendMessagePromise).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'home_stock/session/add_line', article_id: 42 }));
  });
});


describe('panneau : un refus du serveur sur une écriture en file remonte en français', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('affiche le message du serveur et le retire au clic sur OK', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(sessionOuverte('shopping', null));
      if (msg.type === 'home_stock/lookup') return Promise.resolve(RESULTAT_FACTICE);
      if (msg.type === 'home_stock/session/add_line') {
        return Promise.reject({ code: 'shopping_refused', message: 'Cette ligne est déjà rangée.' });
      }
      return Promise.resolve(answerByDefault(msg));
    });
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>;
    };
    element.hass = hass;
    document.body.appendChild(element);
    await laisserPasserLesMicrotaches();

    const scanner = element.shadowRoot!.querySelector('home-stock-scanner')!;
    scanner.dispatchEvent(new CustomEvent('code-lu', {
      detail: { code: '3229820129488' }, bubbles: true, composed: true,
    }));
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    const fiche = element.shadowRoot!.querySelector('home-stock-fiche')!;
    fiche.dispatchEvent(new CustomEvent('article-pret', {
      detail: { articleId: 42, quantite: 500, prixUnitaire: 0.005, mode: 'panier', offDroppedFields: [] },
      bubbles: true, composed: true,
    }));
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    // La bannière a déménagé dans l'en-tête (Task 10) : même message du
    // serveur, même acquittement, un cran plus bas dans l'arbre.
    const entete = element.shadowRoot!.querySelector('hs-header') as any;
    await entete.updateComplete;
    const banniere = entete.shadowRoot!.querySelector('.erreur');
    expect(banniere).not.toBeNull();
    expect(banniere!.textContent).toContain('Cette ligne est déjà rangée.');

    (entete.shadowRoot!.querySelector('.fermer-erreur') as HTMLButtonElement).click();
    await (element as any).updateComplete;
    await entete.updateComplete;
    expect(entete.shadowRoot!.querySelector('.erreur')).toBeNull();
  });
});

describe('panneau : le catalogue et les réglages sont toujours atteignables', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  function monter(hass: Hass) {
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>; ecran: string;
    };
    element.hass = hass;
    document.body.appendChild(element);
    return element;
  }

  it('l’onglet « Stock » mène à <home-stock-stock>, avec connexion, file et locale', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(null);
      if (msg.type === 'home_stock/products/list') return Promise.resolve({ products: [] });
      if (msg.type === 'home_stock/aisles/list') return Promise.resolve({ aisles: [] });
      if (msg.type === 'home_stock/locations/list') return Promise.resolve({ locations: [] });
      if (msg.type === 'home_stock/batches/list') return Promise.resolve({ batches: [] });
      if (msg.type === 'home_stock/session/unstored') return Promise.resolve({ lines: [] });
      if (msg.type === 'home_stock/stock/view_settings') {
        return Promise.resolve({ expiration_alert_days: 3, today: '2026-12-05' });
      }
      return Promise.resolve(answerByDefault(msg));
    });
    const element = monter(hass);
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    await cliquerOnglet(element, 'stock');
    await (element as any).updateComplete;

    expect(element.ecran).toBe('stock');
    expect(element.shadowRoot!.querySelector('home-stock-catalogue')).toBeNull();
    const stock = element.shadowRoot!.querySelector('home-stock-stock') as any;
    expect(stock).not.toBeNull();
    expect(stock.connexion).toBeDefined();
    expect(stock.file).toBeDefined();
    expect(stock.locale).toBe('fr');
  });

  it('Plus → Réglages mène à <home-stock-reglages>, avec connexion et file', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(null);
      if (msg.type === 'home_stock/aisles/list') return Promise.resolve({ aisles: [] });
      if (msg.type === 'home_stock/locations/list') return Promise.resolve({ locations: [] });
      return Promise.resolve(answerByDefault(msg));
    });
    const element = monter(hass);
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    await ouvrirDepuisPlus(element, 'reglages');
    await (element as any).updateComplete;

    expect(element.ecran).toBe('reglages');
    const reglages = element.shadowRoot!.querySelector('home-stock-reglages') as any;
    expect(reglages).not.toBeNull();
    expect(reglages.connexion).toBeDefined();
    expect(reglages.file).toBeDefined();
  });

});

describe('panneau : le journal et l’écran « manger »', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  // Le brief de cette tâche renvoie à un « helper déjà présent dans ce
  // fichier » nommé `monterPanneau` — il n'existe pas ; chaque describe de
  // ce fichier définit son propre montage local (voir `monter` ci-dessus,
  // dans « le catalogue et les réglages »). Celui-ci en reprend le même
  // schéma : un hass dont `session/current` répond `null`, pour ne pas
  // dépendre d'une session de courses ouverte.
  async function monterPanneau() {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(null);
      // La liste est la racine de « Courses » : toute retombée de route y
      // atterrit, et elle se charge toute seule au montage.
      if (msg.type === 'home_stock/list/items') {
        return Promise.resolve({ items: [], store_id: null, store_name: null,
          estimate: { amount: 0, confidence: 0, priced: 0, total: 0 } });
      }
      // « Ce que j'ai mangé » opens the journal, which loads on mount.
      if (msg.type === 'home_stock/journal/series') return Promise.resolve({ granularity: 'day', buckets: [] });
      if (msg.type === 'home_stock/journal/day') {
        return Promise.resolve({ food_day: '2026-08-21', start: '2026-08-21T02:00:00',
          end: '2026-08-22T02:00:00', entries: [],
          totals: { kcal: 0, cost: 0, waste_cost: 0, unvalued: 0 } });
      }
      return Promise.resolve(answerByDefault(msg));
    });
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>; ecran: string;
    };
    element.hass = hass;
    document.body.appendChild(element);
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;
    return element as any;
  }

  it('« Ce que j’ai mangé » ouvre le journal, et seulement lui', async () => {
    const panneau = await monterPanneau();
    expect(await ongletsAffiches(panneau)).not.toContain('Ce que j’ai mangé');
    const plus = PLUS_GROUPS.flatMap((g) => g.rows);
    expect(plus.find((r) => r.label === 'Ce que j’ai mangé')?.screen).toBe('journal');
    expect(plus.map((r) => r.screen)).not.toContain('consommation');
    await ouvrirDepuisPlus(panneau, 'journal');
    await panneau.updateComplete;
    expect(panneau.ecran).toBe('journal');
    expect(window.location.pathname).toBe('/home-stock/more/log');
  });

  it('ouvre l’écran « manger » sur le produit qu’on lui désigne', async () => {
    const panneau = await monterPanneau();
    panneau.dispatchEvent(new CustomEvent('manger-produit',
      { detail: { product_id: 42 }, bubbles: true, composed: true }));
    await panneau.updateComplete;
    expect(panneau.ecran).toBe('consommation');
    expect(panneau.shadowRoot.querySelector('home-stock-consommation').productId).toBe(42);
  });

  it('remonte à son parent (le Stock, ouvert directement) quand une consommation est enregistrée', async () => {
    const panneau = await monterPanneau();
    panneau.ecran = 'consommation';
    await panneau.updateComplete;
    panneau.shadowRoot.querySelector('home-stock-consommation')
      ?.dispatchEvent(new CustomEvent('consommation-enregistree',
                                      { bubbles: true, composed: true }));
    await panneau.updateComplete;
    expect(panneau.ecran).toBe('stock');
  });

  it('l’URL /log mène à <home-stock-journal>, avec connexion', async () => {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(null);
      if (msg.type === 'home_stock/journal/day') {
        return Promise.resolve({ food_day: '2026-08-21', start: '', end: '', entries: [],
          totals: { kcal: 0, cost: 0, waste_cost: 0, unvalued: 0 } });
      }
      if (msg.type === 'home_stock/journal/series') return Promise.resolve({ granularity: 'day', buckets: [] });
      return Promise.resolve(answerByDefault(msg));
    });
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>; ecran: string;
    };
    element.hass = hass;
    document.body.appendChild(element);
    await laisserPasserLesMicrotaches();
    await (element as any).updateComplete;

    allerA(element, '/log');
    await (element as any).updateComplete;

    expect(element.ecran).toBe('journal');
    const journal = element.shadowRoot!.querySelector('home-stock-journal') as any;
    expect(journal).not.toBeNull();
    expect(journal.connexion).toBeDefined();
  });

});

/** Lot 3 — les points d'entrée FONT PARTIE du livrable.
 *
 *  Sans eux, les écrans des tâches 18 à 20 sont des composants que rien
 *  n'ouvre : exactement le défaut qui a échappé aux dix-sept revues du lot 1,
 *  où `session/start` n'était appelé par personne et emportait avec lui le
 *  panier, deux capteurs et tout le parcours en magasin.
 */
describe('<home-stock-panel> — navigation du lot 3', () => {
  beforeEach(() => { document.body.innerHTML = ''; });
  afterEach(() => { document.body.innerHTML = ''; });

  function monterPanneau() {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/locations/list') return Promise.resolve({ locations: [] });
      if (msg.type === 'home_stock/recipes/list') return Promise.resolve({ recipes: [] });
      if (msg.type === 'home_stock/meals/list') return Promise.resolve({ meals: [] });
      if (msg.type === 'home_stock/recipe/get') {
        return Promise.resolve({
          recipe: { id: 4, name: 'Gratin', servings: 2, total_minutes: null,
                    utensils: null, summary: null, image_url: null,
                    language: 'fr', needs_review: 0 },
          steps: [], ingredients: [],
        });
      }
      if (msg.type === 'home_stock/meal/preview') {
        return Promise.resolve({
          meal_id: 12, day: '2026-08-21', slot_key: 'dinner', recipe: null,
          servings: 1, factor: 1, lines: [], by_hand: [], dish: null,
          blocking: [],
        });
      }
      return Promise.resolve(answerByDefault(msg));
    });
    const element = document.createElement('home-stock-panel') as any;
    element.hass = hass;
    document.body.appendChild(element);
    return element;
  }

  async function stabiliser(element: any) {
    await laisserPasserLesMicrotaches();
    await element.updateComplete;
    await element.updateComplete;
  }

  it('atteint le planning et les recettes par la page Plus', async () => {
    const element = monterPanneau();
    await stabiliser(element);
    await ouvrirDepuisPlus(element, 'planning');
    await stabiliser(element);
    expect(element.ecran).toBe('planning');
    await ouvrirDepuisPlus(element, 'recettes');
    await stabiliser(element);
    expect(element.ecran).toBe('recettes');
  });

  it('n’affiche que les quatre onglets, jamais un bouton par écran', async () => {
    const element = monterPanneau();
    await stabiliser(element);
    expect(await ongletsAffiches(element)).toEqual(['Liste', 'Stock', 'Courses', 'Plus']);
  });

  it('ouvre l’écran Recettes par son URL', async () => {
    const element = monterPanneau();
    await stabiliser(element);
    allerA(element, '/recipes');
    await stabiliser(element);
    expect(element.shadowRoot.querySelector('home-stock-recettes')).not.toBeNull();
  });

  it('ouvre le planning depuis Plus', async () => {
    const element = monterPanneau();
    await stabiliser(element);
    await ouvrirDepuisPlus(element, 'planning');
    await stabiliser(element);
    expect(element.shadowRoot.querySelector('home-stock-planning')).not.toBeNull();
  });

  it('ouvre la vue cuisine sur « recette-ouverte » et retient l’identifiant',
     async () => {
    const element = monterPanneau();
    await stabiliser(element);
    allerA(element, '/recipes');
    await stabiliser(element);

    element.shadowRoot.querySelector('home-stock-recettes')!.dispatchEvent(
      new CustomEvent('recette-ouverte', {
        detail: { recipe_id: 4 }, bubbles: true, composed: true }));
    await stabiliser(element);

    expect(element.recetteOuverte).toBe(4);
    expect(element.shadowRoot.querySelector('home-stock-recette')).not.toBeNull();
  });

  it('n’ouvre pas la vue cuisine sans recetteOuverte', async () => {
    const element = monterPanneau();
    await stabiliser(element);
    element.ecran = 'recette';
    await stabiliser(element);
    expect(element.shadowRoot.querySelector('home-stock-recette')).toBeNull();
    expect(element.shadowRoot.querySelector('home-stock-scanner')).not.toBeNull();
  });

  it('ouvre la validation sur « valider-repas »', async () => {
    const element = monterPanneau();
    await stabiliser(element);
    await ouvrirDepuisPlus(element, 'planning');
    await stabiliser(element);

    element.shadowRoot.querySelector('home-stock-planning')!.dispatchEvent(
      new CustomEvent('valider-repas', {
        detail: { meal_id: 12 }, bubbles: true, composed: true }));
    await stabiliser(element);

    expect(element.repasAValider).toBe(12);
    expect(element.shadowRoot.querySelector('home-stock-validation')).not.toBeNull();
  });

  it('revient au planning après « repas-valide »', async () => {
    const element = monterPanneau();
    await stabiliser(element);
    // Par l'URL, comme un lien vers le repas à valider : elle pose l'écran ET
    // son identifiant.
    allerA(element, '/validate/12');
    await stabiliser(element);
    expect(element.repasAValider).toBe(12);

    element.shadowRoot.querySelector('home-stock-validation')!.dispatchEvent(
      new CustomEvent('repas-valide', {
        detail: { meal_id: 12 }, bubbles: true, composed: true }));
    await stabiliser(element);

    expect(element.ecran).toBe('planning');
    expect(element.repasAValider).toBeNull();
  });
});

describe('panneau : les deux écrans du lot 5', () => {
  beforeEach(() => { window.localStorage.clear(); });
  afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

  async function monterPanneauLot5() {
    const hass = hassAvecReponses((msg: any) => {
      if (msg.type === 'home_stock/session/current') return Promise.resolve(null);
      if (msg.type === 'home_stock/batteries/list') return Promise.resolve({ batteries: [] });
      if (msg.type === 'home_stock/batteries/discover') return Promise.resolve({ sensors: [] });
      if (msg.type === 'home_stock/equipment/list') return Promise.resolve({ equipment: [] });
      return Promise.resolve(answerByDefault(msg));
    });
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; updateComplete: Promise<boolean>; ecran: string;
    };
    element.hass = hass;
    document.body.appendChild(element);
    await laisserPasserLesMicrotaches();
    await element.updateComplete;
    return element;
  }

  it('ouvre l’écran Piles et l’écran Équipements', async () => {
    const element = await monterPanneauLot5();
    await ouvrirDepuisPlus(element, 'piles');
    await laisserPasserLesMicrotaches();
    await element.updateComplete;
    expect(element.ecran).toBe('piles');
    expect(element.shadowRoot!.querySelector('home-stock-piles')).not.toBeNull();

    // Its old URL still leads there.
    allerA(element, '/equipment');
    await laisserPasserLesMicrotaches();
    await element.updateComplete;
    expect(element.ecran).toBe('equipements');
    expect(element.shadowRoot!.querySelector('home-stock-equipements')).not.toBeNull();
  });
});

describe('la navigation du lot 4', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  function monterPanneau() {
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; ecran: string; updateComplete: Promise<boolean>;
    };
    element.hass = hassAvecReponses(async () => null);
    document.body.appendChild(element);
    return element;
  }

  it('expose l’onglet « Courses »', async () => {
    const element = monterPanneau();
    await element.updateComplete;

    expect(await ongletsAffiches(element)).toContain('Courses');
  });

  it('bascule sur l’écran Liste et GARDE les quatre onglets en place', async () => {
    const element = monterPanneau();
    await element.updateComplete;

    await cliquerOnglet(element, 'list');
    await element.updateComplete;

    expect(element.ecran).toBe('liste');
    expect(element.shadowRoot!.querySelector('home-stock-list')).not.toBeNull();
    // L'ancienne barre retirait le bouton de l'écran courant, ce qui décalait
    // tous les autres à chaque navigation. Les quatre onglets ne bougent
    // plus jamais — c'est le repère.
    expect(await ongletsAffiches(element)).toEqual(['Liste', 'Stock', 'Courses', 'Plus']);
  });
});

// --- lot 6 : le socle de la vue dense ---------------------------------------
//
// `large` est MESURÉ (`window.innerWidth >= 1000`), jamais déduit d'un agent
// utilisateur : c'est ce qui le rend testable sans navigateur, et c'est aussi
// pourquoi il vaut hors du panneau Home Assistant, dans le harnais du
// vérificateur de rendu, qui ne fournit aucun `narrow`.

/** Les écrans que la largeur sert. */
const ECRANS_DENSES = ['catalogue', 'journal', 'liste', 'reglages', 'ticket',
                       'equipements', 'piles', 'planning', 'stock', 'courses', 'plus'] as const;

/** Les autres. Une main, debout, ou un magasin : la largeur ne leur
 *  apporte rien, et une mise en page conditionnelle est une seconde mise en
 *  page à tenir. */
// Stock, Courses and Plus came back to the dense list with the header tabs:
// the four tab screens share one page frame (shell/ui/page-styles.ts), two
// columns of cards when wide.
const ECRANS_ETROITS = ['scanner', 'fiche',
                        'recettes', 'recette', 'validation', 'consommation'] as const;

/** De quoi laisser CHAQUE écran se charger sans lever : ce bloc les monte
 *  tous les dix-sept pour vérifier qui reçoit `large`, et un écran qui
 *  explose au chargement produirait un rejet non capturé — du bruit qui n'a
 *  rien à voir avec ce qu'on mesure ici, et qui fait sortir vitest en erreur. */
const REPONSES_VIDES: Record<string, unknown> = {
  'home_stock/session/unstored': { lines: [] },
  'home_stock/stock/view_settings': { expiration_alert_days: 3, today: '2026-08-21' },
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
  'home_stock/list/items': { items: [], store_id: null, store_name: null,
                             estimate: { amount: 0, confidence: 0, priced: 0, total: 0 } },
};

const BALISE_ECRAN: Record<string, string> = {
  scanner: 'home-stock-scanner', fiche: 'home-stock-fiche', stock: 'home-stock-stock',
  courses: 'home-stock-courses', plus: 'home-stock-plus',
  catalogue: 'home-stock-catalogue', reglages: 'home-stock-reglages',
  consommation: 'home-stock-consommation', journal: 'home-stock-journal',
  recettes: 'home-stock-recettes', recette: 'home-stock-recette',
  planning: 'home-stock-planning', validation: 'home-stock-validation',
  piles: 'home-stock-piles', equipements: 'home-stock-equipements',
  liste: 'home-stock-list', ticket: 'home-stock-ticket',
};

describe('panneau : le socle de la vue dense (lot 6)', () => {
  const largeurInitiale = window.innerWidth;

  beforeEach(() => { window.localStorage.clear(); });
  afterEach(() => {
    document.body.innerHTML = '';
    redimensionner(largeurInitiale);
  });

  function redimensionner(largeur: number): void {
    Object.defineProperty(window, 'innerWidth', { value: largeur, configurable: true, writable: true });
    window.dispatchEvent(new Event('resize'));
  }

  async function monterLarge(options: { largeurFenetre: number; narrow?: boolean }) {
    redimensionner(options.largeurFenetre);
    const element = document.createElement('home-stock-panel') as HTMLElement & {
      hass: Hass; narrow: boolean; large: boolean; ecran: string;
      updateComplete: Promise<boolean>;
    };
    element.hass = hassAvecReponses(async (msg: any) =>
      (msg.type in REPONSES_VIDES ? REPONSES_VIDES[msg.type] : {}) as any);
    if (options.narrow !== undefined) element.narrow = options.narrow;
    document.body.appendChild(element);
    await element.updateComplete;
    return element;
  }

  it('bascule large sur resize, dans les deux sens', async () => {
    const p = await monterLarge({ largeurFenetre: 412 });
    expect(p.large).toBe(false);
    redimensionner(1280); await p.updateComplete;
    expect(p.large).toBe(true);
    redimensionner(999); await p.updateComplete;
    expect(p.large).toBe(false);        // le retour compte autant que l'aller
  });

  it('un hôte qui se dit étroit gagne contre la largeur mesurée', async () => {
    // Barre latérale Home Assistant dépliée sur une tablette large :
    // `innerWidth` ment sur la place réellement laissée au panneau, et une
    // mise en page dense écrasée dans 400 px est pire que l'étroite.
    const p = await monterLarge({ largeurFenetre: 1280, narrow: true });
    expect(p.large).toBe(false);
  });

  it('passe large aux écrans denses et à eux seuls', async () => {
    // Le garde-fou de la décision « dix écrans ne changent pas » : si demain
    // quelqu'un branche `large` sur le scanner, ce test le dit tout de suite.
    const p = await monterLarge({ largeurFenetre: 1280 });
    for (const ecran of ECRANS_DENSES) {
      p.ecran = ecran;
      await p.updateComplete;
      const enfant = p.shadowRoot!.querySelector(BALISE_ECRAN[ecran]) as any;
      expect(enfant, ecran).not.toBeNull();
      expect(enfant.large, ecran).toBe(true);
    }
    for (const ecran of ECRANS_ETROITS) {
      p.ecran = ecran;
      await p.updateComplete;
      const enfant = p.shadowRoot!.querySelector(BALISE_ECRAN[ecran]) as any;
      // `fiche`, `recette` et `validation` n'ont rien à montrer sans leur
      // donnée : absents, ils ne reçoivent rien non plus, ce qui est le
      // verdict attendu.
      if (enfant === null) continue;
      expect(enfant.large ?? false, ecran).toBe(false);
    }
  });

  it('ne casse aucun écran étroit', async () => {
    // Chaque écran atteignable se monte et se démonte à 412 px, comme avant
    // le lot : le câblage seul ne doit rien changer à ce qui se voit.
    const p = await monterLarge({ largeurFenetre: 412 });
    for (const ecran of [...ECRANS_DENSES, ...ECRANS_ETROITS]) {
      p.ecran = ecran;
      await p.updateComplete;
      const enfant = p.shadowRoot!.querySelector(BALISE_ECRAN[ecran]) as any;
      if (enfant === null) continue;
      expect(enfant.large ?? false, ecran).toBe(false);
    }
  });
});
