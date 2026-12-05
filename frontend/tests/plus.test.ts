import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLUS_GROUPS } from '../src/ecrans/plus';
import '../src/ecrans/plus';
import { TABS, parentOf } from '../src/shell/destinations';

afterEach(() => { document.body.innerHTML = ''; });

async function monter() {
  const el = document.createElement('home-stock-plus') as HTMLElement
    & { updateComplete: Promise<unknown> };
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

/** Every row label, as rendered (fallback lists: no Home Assistant here). */
async function libelles(el: HTMLElement): Promise<string[]> {
  const listes = Array.from(el.shadowRoot!.querySelectorAll('hs-nav-list'));
  const tous: string[] = [];
  for (const liste of listes) {
    await (liste as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete;
    for (const b of Array.from(liste.shadowRoot!.querySelectorAll('li > button'))) {
      tous.push(b.textContent!.trim());
    }
  }
  return tous;
}

describe('page Plus', () => {
  it('groupe ses lignes comme la spec : Cuisine, Maison, Historique, puis Réglages', () => {
    expect(PLUS_GROUPS.map((g) => g.title)).toEqual(['Cuisine', 'Maison', 'Historique', null]);
    expect(PLUS_GROUPS.map((g) => g.rows.map((r) => r.label))).toEqual([
      ['Planning', 'Recettes', 'Ce que j’ai mangé'],
      ['Piles', 'Équipements'],
      ['Journal', 'Tickets', 'Catalogue'],
      ['Réglages'],
    ]);
  });

  it('liste exactement neuf entrées, sans doublon avec la barre', async () => {
    const el = await monter();
    const rendues = await libelles(el);
    expect(rendues).toHaveLength(9);
    expect(new Set(rendues).size).toBe(9);
    const ecrans = PLUS_GROUPS.flatMap((g) => g.rows.map((r) => r.screen));
    for (const tab of TABS) expect(ecrans).not.toContain(tab.root);
  });

  it('ne mène qu’à des sous-pages de Plus', () => {
    for (const g of PLUS_GROUPS) for (const r of g.rows) expect(parentOf(r.screen), r.screen).toBe('plus');
  });

  it('titre ses groupes', async () => {
    const el = await monter();
    const titres = Array.from(el.shadowRoot!.querySelectorAll('.groupe-titre'))
      .map((t) => t.textContent!.trim());
    expect(titres).toEqual(['Cuisine', 'Maison', 'Historique']);
  });

  it('émet l’écran choisi', async () => {
    const el = await monter();
    const recu = vi.fn();
    el.addEventListener('ecran-choisi', (e) => recu((e as CustomEvent).detail));
    const listes = el.shadowRoot!.querySelectorAll('hs-nav-list');
    const reglages = listes[listes.length - 1];
    (reglages.shadowRoot!.querySelector('li > button') as HTMLButtonElement).click();
    expect(recu).toHaveBeenCalledWith({ screen: 'reglages' });
  });
});
