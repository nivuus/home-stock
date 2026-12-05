import { describe, expect, it } from 'vitest';
import {
  addDays, filterByName, groupesStock, indexByName, pastilleDate, formatQuantity,
  type StockLocation, type LigneARanger, type Lot,
} from '../src/stock-groupes';

const AUJOURDHUI = '2026-12-05';
const SEUIL = 3;

const EMPLACEMENTS: StockLocation[] = [
  { id: 2, name: 'Placard', position: 2 },
  { id: 1, name: 'Frigo', position: 1 },
  { id: 3, name: 'Congélateur', position: 3 },
];

let prochainId = 1;
function lot(partiel: Partial<Lot>): Lot {
  const id = prochainId++;
  return {
    id, remaining: 1, best_before: null, best_before_estimated: 0,
    product_id: id, product_name: `Produit ${id}`, base_unit: 'piece',
    location_id: 1, location_name: 'Frigo',
    ...partiel,
  };
}

function rtf(locale: string, valeur: number, unite: Intl.RelativeTimeFormatUnit): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' }).format(valeur, unite);
}

describe('groupesStock', () => {
  it('puts a batch expired yesterday in « vite », and not under « Frigo »', () => {
    const creme = lot({ product_name: 'Crème fraîche', best_before: '2026-12-04' });
    const beurre = lot({ product_name: 'Beurre', best_before: '2026-12-26' });
    const g = groupesStock([beurre, creme], EMPLACEMENTS, AUJOURDHUI, SEUIL);
    expect(g.vite.map((l) => l.id)).toEqual([creme.id]);
    const frigo = g.parEmplacement.find((e) => e.emplacement === 'Frigo');
    expect(frigo?.lots.map((l) => l.id)).toEqual([beurre.id]);
  });

  it('takes the threshold inclusively, like the sensors, and sorts « vite » by date', () => {
    const limite = lot({ best_before: '2026-12-08' });
    const auDela = lot({ best_before: '2026-12-09' });
    const aujourdhui = lot({ best_before: '2026-12-05' });
    const perime = lot({ best_before: '2026-11-30' });
    const g = groupesStock([limite, auDela, aujourdhui, perime], EMPLACEMENTS, AUJOURDHUI, SEUIL);
    expect(g.vite.map((l) => l.id)).toEqual([perime.id, aujourdhui.id, limite.id]);
    expect(g.parEmplacement.flatMap((e) => e.lots).map((l) => l.id)).toEqual([auDela.id]);
  });

  it('keeps a batch with no date out of « vite », under its location', () => {
    const sansDate = lot({ best_before: null });
    const g = groupesStock([sansDate], EMPLACEMENTS, AUJOURDHUI, SEUIL);
    expect(g.vite).toEqual([]);
    expect(g.parEmplacement).toEqual([{ locationId: 1, emplacement: 'Frigo', lots: [sansDate] }]);
  });

  it('orders the location cards by position, skips the empty ones, keeps an unknown one', () => {
    const placard = lot({ location_id: 2, location_name: 'Placard', best_before: '2027-03-01' });
    const frigo = lot({ location_id: 1, location_name: 'Frigo', best_before: '2027-01-01' });
    const cave = lot({ location_id: 9, location_name: 'Cave', best_before: '2027-01-01' });
    const g = groupesStock([cave, placard, frigo], EMPLACEMENTS, AUJOURDHUI, SEUIL);
    expect(g.parEmplacement.map((e) => e.emplacement)).toEqual(['Frigo', 'Placard', 'Cave']);
  });

  it('sorts a location by date, undated batches last', () => {
    const tard = lot({ best_before: '2027-02-01' });
    const sansDate = lot({ best_before: null });
    const tot = lot({ best_before: '2027-01-01' });
    const g = groupesStock([tard, sansDate, tot], EMPLACEMENTS, AUJOURDHUI, SEUIL);
    expect(g.parEmplacement[0].lots.map((l) => l.id)).toEqual([tot.id, tard.id, sansDate.id]);
  });

  it('passes the lines to put away through', () => {
    const ligne: LigneARanger = {
      id: 7, product_name: 'Riz', quantity: 1000, base_unit: 'g',
      default_location_id: null, default_shelf_life_days: 365,
    };
    expect(groupesStock([], EMPLACEMENTS, AUJOURDHUI, SEUIL, [ligne]).aRanger).toEqual([ligne]);
  });
});

describe('pastilleDate', () => {
  it('marks an estimated date with « ~ » before the locale’s relative text', () => {
    const p = pastilleDate(lot({ best_before: '2026-12-08', best_before_estimated: 1 }),
      AUJOURDHUI, 'fr', SEUIL);
    expect(p).toEqual({ texte: `~${rtf('fr', 3, 'day')}`, ton: 'estime' });
  });

  it('says « date ? » for a batch with no date', () => {
    expect(pastilleDate(lot({ best_before: null }), AUJOURDHUI, 'fr', SEUIL))
      .toEqual({ texte: 'date ?', ton: 'inconnu' });
  });

  it('says « périmé » before the relative day of an expired batch, estimated or not', () => {
    expect(pastilleDate(lot({ best_before: '2026-12-04' }), AUJOURDHUI, 'fr', SEUIL))
      .toEqual({ texte: `périmé ${rtf('fr', -1, 'day')}`, ton: 'danger' });
    expect(pastilleDate(lot({ best_before: '2026-12-04', best_before_estimated: 1 }),
      AUJOURDHUI, 'fr', SEUIL)).toEqual({ texte: `~périmé ${rtf('fr', -1, 'day')}`, ton: 'danger' });
    // The day still follows the locale.
    expect(pastilleDate(lot({ best_before: '2026-12-02' }), AUJOURDHUI, 'ja', SEUIL).texte)
      .toBe(`périmé ${rtf('ja', -3, 'day')}`);
  });

  it('warns within the threshold and stays neutral beyond it', () => {
    expect(pastilleDate(lot({ best_before: '2026-12-07' }), AUJOURDHUI, 'fr', SEUIL).ton).toBe('warning');
    expect(pastilleDate(lot({ best_before: '2026-12-09' }), AUJOURDHUI, 'fr', SEUIL).ton).toBe('neutre');
  });

  it('counts in weeks, months and years as the date moves away', () => {
    const texte = (date: string) => pastilleDate(lot({ best_before: date }), AUJOURDHUI, 'fr', SEUIL).texte;
    expect(texte('2026-12-26')).toBe(rtf('fr', 3, 'week'));
    expect(texte('2027-06-05')).toBe(rtf('fr', 6, 'month'));
    expect(texte('2029-12-05')).toBe(rtf('fr', 3, 'year'));
  });

  it('follows the locale it is given, any script', () => {
    for (const locale of ['ja', 'ar', 'en']) {
      expect(pastilleDate(lot({ best_before: '2026-12-07' }), AUJOURDHUI, locale, SEUIL).texte)
        .toBe(rtf(locale, 2, 'day'));
    }
  });

  it('counts civil days across a daylight-saving change', () => {
    // Spring forward in Europe falls on 2027-03-28: still exactly one day.
    expect(pastilleDate(lot({ best_before: '2027-03-29' }), '2027-03-28', 'en', SEUIL).texte)
      .toBe(rtf('en', 1, 'day'));
  });
});

describe('filterByName', () => {
  const lots = [
    lot({ product_name: 'Crème fraîche' }),
    lot({ product_name: 'ヨーグルト' }),
    lot({ product_name: 'Beurre' }),
  ];

  it('ignores accents and case, through fold.ts', () => {
    expect(filterByName(indexByName(lots), 'CREME').map((l) => l.product_name)).toEqual(['Crème fraîche']);
  });

  it('finds a name in another script', () => {
    expect(filterByName(indexByName(lots), 'ヨーグ').map((l) => l.product_name)).toEqual(['ヨーグルト']);
  });

  it('folds each name once, when the index is built, not on every search', () => {
    const index = indexByName(lots);
    expect(index.folded).toEqual(['creme fraiche', 'ヨーグルト', 'beurre']);
    expect(filterByName(index, 'beur')).toEqual([lots[2]]);
  });

  it('keeps everything for an empty search', () => {
    expect(filterByName(indexByName(lots), '  ')).toHaveLength(3);
  });
});

describe('addDays', () => {
  it('adds civil days across a month, a year and a DST change', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
  });
});

describe('formatQuantity', () => {
  it('writes the quantity in the locale, with the unit the locale uses', () => {
    expect(formatQuantity(1500, 'g', 'fr')).toBe(
      new Intl.NumberFormat('fr', { style: 'unit', unit: 'gram', unitDisplay: 'short' }).format(1500));
    expect(formatQuantity(2, 'piece', 'ar')).toBe(new Intl.NumberFormat('ar').format(2));
  });
});
