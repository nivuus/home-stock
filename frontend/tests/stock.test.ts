import { afterEach, describe, expect, it, vi } from 'vitest';
// Wraps the pure grouping in a spy, to count how often the screen recomputes it.
vi.mock('../src/stock-groupes', async (original) => {
  const module = await original<typeof import('../src/stock-groupes')>();
  return { ...module, groupesStock: vi.fn(module.groupesStock) };
});
import '../src/ecrans/stock';
import { groupesStock } from '../src/stock-groupes';
import type { Connexion } from '../src/connexion';
import type { StockLocation, LigneARanger, Lot } from '../src/stock-groupes';
import { tokens } from '../src/shell/ui/tokens';
import { contraste, meilleureCouleurDeTexte, parseRgb } from '../src/shell/ui/on-color';
import { feuilleDeLaBalise, regleDe, resolveVar, declarationValue, hostVariables } from './aides-style';

const AUJOURDHUI = '2026-12-05';

const EMPLACEMENTS: StockLocation[] = [
  { id: 1, name: 'Frigo', position: 1 },
  { id: 2, name: 'Placard', position: 2 },
];

function lot(partiel: Partial<Lot> & { id: number }): Lot {
  return {
    remaining: 1, best_before: null, best_before_estimated: 0,
    product_id: partiel.id, product_name: `Produit ${partiel.id}`, base_unit: 'piece',
    location_id: 1, location_name: 'Frigo',
    ...partiel,
  };
}

const LOTS: Lot[] = [
  lot({ id: 1, product_name: 'Crème fraîche', best_before: '2026-12-04' }),
  lot({ id: 2, product_name: 'Beurre', best_before: '2026-12-26' }),
  lot({ id: 3, product_name: 'Pâtes', location_id: 2, location_name: 'Placard' }),
];

const A_RANGER: LigneARanger[] = [
  { id: 41, product_name: 'Riz', quantity: 1000, base_unit: 'g',
    default_location_id: null, default_shelf_life_days: 365 },
  { id: 42, product_name: 'Sel', quantity: 1, base_unit: 'piece',
    default_location_id: null, default_shelf_life_days: null },
];

function connexionFactice(reponses: Partial<Record<string, unknown>> = {}): Connexion {
  const defauts: Record<string, unknown> = {
    'home_stock/batches/list': { batches: LOTS },
    'home_stock/locations/list': { locations: EMPLACEMENTS },
    'home_stock/session/unstored': { lines: A_RANGER },
    'home_stock/stock/view_settings': { expiration_alert_days: 3, today: AUJOURDHUI },
    ...reponses,
  };
  return {
    appeler: vi.fn((type: string) => Promise.resolve(defauts[type])),
    abonner: vi.fn().mockResolvedValue(() => {}),
  } as unknown as Connexion;
}

/** A connexion whose summary pushes the test triggers by hand. */
function connexionAbonnee(reponses: Record<string, unknown>) {
  let pousser: () => void = () => {};
  const desabonner = vi.fn();
  const connexion = {
    appeler: vi.fn((type: string) => Promise.resolve(reponses[type])),
    abonner: vi.fn((rappel: () => void) => { pousser = rappel; return Promise.resolve(desabonner); }),
  } as unknown as Connexion;
  return { connexion, pousser: () => pousser(), desabonner };
}

type Ecran = HTMLElement & {
  connexion?: Connexion; file?: unknown; locale: string; updateComplete: Promise<boolean>;
};

async function monter(connexion: Connexion, file?: unknown): Promise<Ecran> {
  const element = document.createElement('home-stock-stock') as Ecran;
  element.connexion = connexion;
  element.locale = 'fr';
  if (file) element.file = file;
  document.body.appendChild(element);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await element.updateComplete;
  return element;
}

function fileFactice(sort = 'envoyee') {
  return {
    ajouter: vi.fn().mockReturnValue({ cle: 'k', sort: Promise.resolve(sort), reponse: Promise.resolve(null) }),
    rejouer: vi.fn().mockResolvedValue(undefined),
  };
}

const titres = (el: Ecran) =>
  Array.from(el.shadowRoot!.querySelectorAll('.card-title')).map((t) => t.textContent?.trim());

describe('<home-stock-stock>', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows « À ranger » first, then « À consommer vite », then one card per location', async () => {
    const el = await monter(connexionFactice());
    expect(titres(el)).toEqual(['À ranger', 'À consommer vite', 'Frigo', 'Placard']);
    const vite = el.shadowRoot!.querySelector('.card-soon')!;
    expect(vite.textContent).toContain('Crème fraîche');
    const frigo = el.shadowRoot!.querySelector('[data-location="1"]')!;
    expect(frigo.textContent).not.toContain('Crème fraîche');
    expect(frigo.textContent).toContain('Beurre');
  });

  it('dates by the server’s civil date, never the device clock', async () => {
    // The server says it is the 24th: the butter (26th) is within three days.
    const el = await monter(connexionFactice({
      'home_stock/stock/view_settings': { expiration_alert_days: 3, today: '2026-12-24' },
    }));
    const vite = el.shadowRoot!.querySelector('.card-soon')!;
    expect(vite.textContent).toContain('Beurre');
  });

  it('filters by name, accents and case aside', async () => {
    const el = await monter(connexionFactice());
    const champ = el.shadowRoot!.querySelector('input.search') as HTMLInputElement;
    expect(champ.getAttribute('aria-label')).toBe('Chercher dans le stock');
    champ.value = 'PATES';
    champ.dispatchEvent(new Event('input'));
    await el.updateComplete;
    const noms = Array.from(el.shadowRoot!.querySelectorAll('.name')).map((n) => n.textContent?.trim());
    expect(noms).toEqual(['Pâtes']);
  });

  it('opens the batch sheet when a stock line is tapped, with the household date and locations', async () => {
    const connexion = connexionFactice();
    const file = fileFactice();
    const el = await monter(connexion, file);
    expect(el.shadowRoot!.querySelector('home-stock-feuille-lot')).toBeNull();
    const appels = (connexion.appeler as ReturnType<typeof vi.fn>).mock.calls.length;
    (el.shadowRoot!.querySelector('[data-batch="2"]') as HTMLButtonElement).click();
    await el.updateComplete;
    const sheet = el.shadowRoot!.querySelector('home-stock-feuille-lot') as HTMLElement & {
      lot: Lot; emplacements: StockLocation[]; today: string; file: unknown; locale: string;
    };
    expect(sheet).not.toBeNull();
    expect(sheet.lot).toEqual(LOTS[1]);
    expect(sheet.emplacements).toEqual(EMPLACEMENTS);
    expect(sheet.today).toBe(AUJOURDHUI);
    expect(sheet.file).toBe(file);
    expect(sheet.locale).toBe('fr');
    // Opening reads nothing more from the server.
    expect((connexion.appeler as ReturnType<typeof vi.fn>).mock.calls.length).toBe(appels);
  });

  it('closes the sheet on « fermee » and gives the focus back to the row', async () => {
    const el = await monter(connexionFactice(), fileFactice());
    const row = el.shadowRoot!.querySelector('[data-batch="2"]') as HTMLButtonElement;
    row.click();
    await el.updateComplete;
    const sheet = el.shadowRoot!.querySelector('home-stock-feuille-lot')!;
    sheet.dispatchEvent(new CustomEvent('fermee', { detail: { changed: false }, bubbles: true, composed: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('home-stock-feuille-lot')).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(el.shadowRoot!.querySelector('[data-batch="2"]'));
  });

  it('reloads after a write and, when the batch is gone, focuses the row now at its place', async () => {
    const reponses: Record<string, unknown> = {
      'home_stock/batches/list': { batches: LOTS },
      'home_stock/locations/list': { locations: EMPLACEMENTS },
      'home_stock/session/unstored': { lines: [] },
      'home_stock/stock/view_settings': { expiration_alert_days: 3, today: AUJOURDHUI },
    };
    const { connexion } = connexionAbonnee(reponses);
    const el = await monter(connexion, fileFactice());
    (el.shadowRoot!.querySelector('[data-batch="2"]') as HTMLButtonElement).click();
    await el.updateComplete;
    // The butter was thrown away: the next read no longer lists it.
    reponses['home_stock/batches/list'] = { batches: [LOTS[0], LOTS[2]] };
    el.shadowRoot!.querySelector('home-stock-feuille-lot')!.dispatchEvent(
      new CustomEvent('fermee', { detail: { changed: true }, bubbles: true, composed: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await el.updateComplete;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(el.shadowRoot!.querySelector('[data-batch="2"]')).toBeNull();
    // Rows: Crème fraîche (soon card), Beurre (gone), Pâtes. Never the search
    // field while a row remains: it would open the tablet's keyboard.
    expect(el.shadowRoot!.activeElement).toBe(el.shadowRoot!.querySelector('[data-batch="3"]'));
  });

  it('closes the sheet by itself when a reload no longer lists its batch', async () => {
    const reponses: Record<string, unknown> = {
      'home_stock/batches/list': { batches: LOTS },
      'home_stock/locations/list': { locations: EMPLACEMENTS },
      'home_stock/session/unstored': { lines: [] },
      'home_stock/stock/view_settings': { expiration_alert_days: 3, today: AUJOURDHUI },
    };
    const { connexion, pousser } = connexionAbonnee(reponses);
    const el = await monter(connexion, fileFactice());
    (el.shadowRoot!.querySelector('[data-batch="2"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('home-stock-feuille-lot')).not.toBeNull();
    // Eaten from the phone meanwhile: the server pushes, the list shrinks.
    reponses['home_stock/batches/list'] = { batches: [LOTS[0], LOTS[2]] };
    pousser(); pousser();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('home-stock-feuille-lot')).toBeNull();
  });

  it('opens a location choice on a line to put away, then stores it there and remembers it', async () => {
    const file = fileFactice();
    const el = await monter(connexionFactice(), file);
    expect(el.shadowRoot!.querySelector('.location-choice')).toBeNull();
    (el.shadowRoot!.querySelector('[data-line="41"]') as HTMLButtonElement).click();
    await el.updateComplete;
    const choix = Array.from(el.shadowRoot!.querySelectorAll('.location-choice button'));
    expect(choix.map((b) => b.textContent?.trim())).toEqual(['Frigo', 'Placard']);
    (choix[1] as HTMLButtonElement).click();
    // The server dates it, marked estimated, by the rule « Terminer » uses:
    // the panel sends no date of its own.
    expect(file.ajouter).toHaveBeenCalledWith('home_stock/session/store_line', {
      line_id: 41, location_id: 2, estimate_best_before: true, remember_location: true,
      idempotency_key: 'stock-store-line:41',
    });
  });

  it('asks the same estimate when the product has no known shelf life', async () => {
    const file = fileFactice();
    const el = await monter(connexionFactice(), file);
    (el.shadowRoot!.querySelector('[data-line="42"]') as HTMLButtonElement).click();
    await el.updateComplete;
    (el.shadowRoot!.querySelector('.location-choice button') as HTMLButtonElement).click();
    const charge = file.ajouter.mock.calls[0][1];
    expect(charge).not.toHaveProperty('best_before');
    expect(charge).toMatchObject({ estimate_best_before: true });
  });

  it('reloads once the put-away went through', async () => {
    const connexion = connexionFactice();
    const el = await monter(connexion, fileFactice());
    const appeler = connexion.appeler as ReturnType<typeof vi.fn>;
    appeler.mockClear();
    (el.shadowRoot!.querySelector('[data-line="41"]') as HTMLButtonElement).click();
    await el.updateComplete;
    (el.shadowRoot!.querySelector('.location-choice button') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(appeler.mock.calls.map(([type]) => type)).toContain('home_stock/session/unstored');
  });

  it('reloads on each summary push after the first, so an open tab moves to the new day', async () => {
    const reponses: Record<string, unknown> = {
      'home_stock/batches/list': { batches: LOTS },
      'home_stock/locations/list': { locations: EMPLACEMENTS },
      'home_stock/session/unstored': { lines: [] },
      'home_stock/stock/view_settings': { expiration_alert_days: 3, today: AUJOURDHUI },
    };
    const { connexion, pousser, desabonner } = connexionAbonnee(reponses);
    const el = await monter(connexion);
    const appeler = connexion.appeler as ReturnType<typeof vi.fn>;
    const vite = () => el.shadowRoot!.querySelector('.card-soon')!.textContent;
    expect(vite()).not.toContain('Beurre');

    // The server answers the subscription at once with what it holds: the
    // mount already read that, so no second round of reads.
    appeler.mockClear();
    pousser();
    expect(appeler).not.toHaveBeenCalled();

    // Later pushes follow a write or the periodic refresh: read again.
    reponses['home_stock/stock/view_settings'] = { expiration_alert_days: 3, today: '2026-12-24' };
    pousser();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await el.updateComplete;
    expect(vite()).toContain('Beurre');

    el.remove();
    expect(desabonner).toHaveBeenCalledTimes(1);
  });

  it('regroups only when the batches, locations, settings or search change', async () => {
    const el = await monter(connexionFactice());
    const spy = groupesStock as unknown as ReturnType<typeof vi.fn>;
    spy.mockClear();
    // Opening a line's location choice re-renders without touching the inputs.
    (el.shadowRoot!.querySelector('[data-line="41"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(spy).not.toHaveBeenCalled();

    const champ = el.shadowRoot!.querySelector('input.search') as HTMLInputElement;
    champ.value = 'beurre';
    champ.dispatchEvent(new Event('input'));
    await el.updateComplete;
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('never lets an older answer overwrite a newer one', async () => {
    // The mount's reads are held; a later reload answers first with a newer
    // date; the mount's answers then arrive, stale, and must be dropped.
    let libererAncien: () => void = () => {};
    const ancien = new Promise<void>((resolve) => { libererAncien = resolve; });
    let tour = 0;
    let pousser: () => void = () => {};
    const reponse = (type: string, today: string): unknown => ({
      'home_stock/batches/list': { batches: LOTS },
      'home_stock/locations/list': { locations: EMPLACEMENTS },
      'home_stock/session/unstored': { lines: [] },
      'home_stock/stock/view_settings': { expiration_alert_days: 3, today },
    })[type];
    const connexion = {
      appeler: vi.fn((type: string) => {
        if (tour === 0) return ancien.then(() => reponse(type, AUJOURDHUI));
        return Promise.resolve(reponse(type, '2026-12-24'));
      }),
      abonner: vi.fn((rappel: () => void) => { pousser = rappel; return Promise.resolve(() => {}); }),
    } as unknown as Connexion;
    const el = await monter(connexion);
    // Every read of the mount is issued (four calls) before the reload starts.
    tour = 1;
    pousser();
    pousser();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await el.updateComplete;
    libererAncien();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await el.updateComplete;
    // The newer date (24th) puts the butter (26th) on the eat-soon card.
    expect(el.shadowRoot!.querySelector('.card-soon')!.textContent).toContain('Beurre');
  });

  it('marks an expired batch with the word and an alert icon, not colour alone', async () => {
    const el = await monter(connexionFactice());
    const pill = el.shadowRoot!.querySelector('[data-batch="1"] .pill.danger')!;
    expect(pill.textContent).toContain('périmé');
    expect(pill.querySelector('hs-icon')?.getAttribute('name')).toBe('alert');
  });

  it('says so when the stock cannot be read, instead of an empty screen', async () => {
    const connexion = { appeler: vi.fn().mockRejectedValue(new Error('down')),
                        abonner: vi.fn().mockResolvedValue(() => {}) } as unknown as Connexion;
    const el = await monter(connexion);
    expect(el.shadowRoot!.querySelector('.error')?.textContent).toBeTruthy();
  });

  it('reports an empty answer (no settings, no lists) without throwing', async () => {
    const connexion = { appeler: vi.fn().mockResolvedValue(null),
                        abonner: vi.fn().mockResolvedValue(() => {}) } as unknown as Connexion;
    const el = await monter(connexion);
    expect(el.shadowRoot!.querySelector('.error')?.textContent).toBeTruthy();
  });
});

/** Review Focus 5: a pill's text stays readable on its own background under
 *  the theme in service in the house (Graphite: an ORANGE primary, a pale
 *  pink error, a pale yellow warning) and under HA's dark theme. The colours
 *  are read from the pill rules and resolved through `tokens.ts`; the
 *  `--hs-computed-on-*` values are what `on-color.ts` would set. */
const THEMES: Record<string, Record<string, string>> = {
  'Graphite (orange accent)': {
    '--secondary-background-color': 'rgb(245, 245, 245)',
    '--card-background-color': 'rgb(255, 255, 255)',
    '--primary-text-color': 'rgb(19, 21, 54)',
    '--secondary-text-color': 'rgba(19, 21, 54, 0.96)',
    '--primary-color': 'rgb(238, 147, 0)',
    '--error-color': 'rgb(234, 114, 135)',
    '--warning-color': 'rgb(255, 219, 117)',
  },
  'HA dark': {
    '--secondary-background-color': '#282828',
    '--card-background-color': '#1c1c1c',
    '--primary-text-color': '#e1e1e1',
    '--secondary-text-color': '#9b9b9b',
    '--primary-color': '#009ac7',
    '--error-color': '#db4437',
    '--warning-color': '#ffa600',
  },
};

function variablesSous(theme: Record<string, string>): Record<string, string> {
  const variables = { ...hostVariables(tokens.cssText), ...theme };
  for (const [fond, cible] of [['--hs-accent', '--hs-computed-on-accent'],
                               ['--hs-warning', '--hs-computed-on-warning']]) {
    variables[cible] = meilleureCouleurDeTexte(parseRgb(resolveVar(`var(${fond})`, variables))!);
  }
  return variables;
}

describe('pill contrast', () => {
  const feuille = feuilleDeLaBalise('home-stock-stock');
  for (const [nom, theme] of Object.entries(THEMES)) {
    for (const ton of ['danger', 'warning', 'neutre', 'estime', 'inconnu']) {
      it(`${ton} reaches 4.5:1 under ${nom}`, () => {
        const regle = regleDe(feuille, `.pill.${ton}`);
        expect(regle, `no .pill.${ton} rule`).not.toBe('');
        const variables = variablesSous(theme);
        const texte = parseRgb(resolveVar(declarationValue(regle, 'color'), variables));
        const fond = parseRgb(resolveVar(declarationValue(regle, 'background'), variables));
        expect(texte, 'pill text colour').not.toBeNull();
        expect(fond, 'pill background').not.toBeNull();
        expect(contraste(texte!, fond!)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  for (const [nom, theme] of Object.entries(THEMES)) {
    // WCAG 1.4.11: the alert icon of an expired pill is drawn in the pill's
    // text colour (currentColor), so it must reach 3:1 on the pill.
    it(`the expired pill's icon reaches 3:1 under ${nom}`, () => {
      const regle = regleDe(feuille, '.pill.danger');
      const variables = variablesSous(theme);
      const icone = regleDe(feuille, '.pill hs-icon');
      expect(declarationValue(icone, 'color') || 'currentColor').toBe('currentColor');
      const trait = parseRgb(resolveVar(declarationValue(regle, 'color'), variables));
      const fond = parseRgb(resolveVar(declarationValue(regle, 'background'), variables));
      expect(contraste(trait!, fond!)).toBeGreaterThanOrEqual(3);
    });
  }

  it('never fills a pill with the danger colour', () => {
    expect(declarationValue(regleDe(feuille, '.pill.danger'), 'background')).not.toContain('--hs-danger');
  });

  it('gives each tappable row the touch target', () => {
    for (const selecteur of ['.row', '.location-choice button']) {
      expect(declarationValue(regleDe(feuille, selecteur), 'min-height')).toBe('var(--hs-touch)');
    }
  });
});
