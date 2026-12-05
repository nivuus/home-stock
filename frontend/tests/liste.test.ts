import { afterEach, describe, expect, it, vi } from 'vitest';
import '../src/ecrans/liste';
import {
  displayedQuantity, fractionScannee, grouperListeParRayon, type ListData, type ListLine,
} from '../src/ecrans/liste';

function ligne(partiel: Partial<ListLine> & { id: number }): ListLine {
  return {
    product_id: partiel.id, free_text: null, quantity: 500, note: null,
    added_at: '2026-08-21T09:00:00', checked_at: null, removed_at: null,
    session_id: null, line_id: null, product_name: `Produit ${partiel.id}`,
    base_unit: 'g', aisle_id: 1, aisle_name: 'Épicerie', aisle_position: 1,
    claims: [], scanned_quantity: 0,
    ...partiel,
  };
}

function data(lignes: ListLine[], extra: Partial<ListData> = {}): ListData {
  return {
    items: lignes,
    store_id: 1,
    store_name: 'Leclerc',
    estimate: { amount: 62, confidence: 0.8, priced: 4, total: 5 },
    ...extra,
  };
}

function monter(props: { data?: ListData | null;
                         file?: { add: ReturnType<typeof vi.fn>;
                                  rejouer?: ReturnType<typeof vi.fn> };
                         enAttente?: number } = {}) {
  const element = document.createElement('home-stock-list') as HTMLElement & {
    data: ListData | null; file?: unknown; enAttente: number; large: boolean;
    updateComplete: Promise<boolean>;
  };
  (element as unknown as { money: unknown }).money = { locale: 'fr', currency: 'EUR' };
  element.data = props.data ?? null;
  if (props.file) element.file = props.file;
  element.enAttente = props.enAttente ?? 0;
  document.body.appendChild(element);
  return element;
}

function fausseFile() {
  return { add: vi.fn().mockReturnValue({ cle: 'k', sort: Promise.resolve('envoyee') }),
           rejouer: vi.fn().mockResolvedValue(undefined) };
}

describe('grouperListeParRayon', () => {
  it('groupe sans jamais retrier : le serveur a déjà rendu l’ordre du magasin', () => {
    const lignes = [
      ligne({ id: 1, aisle_name: 'Surgelés' }),
      ligne({ id: 2, aisle_name: 'Boissons' }),
      ligne({ id: 3, aisle_name: 'Boissons' }),
    ];
    const groupes = grouperListeParRayon(lignes);
    expect(groupes.map((g) => g.rayon)).toEqual(['Surgelés', 'Boissons']);
    expect(groupes[1].lignes.map((l) => l.id)).toEqual([2, 3]);
  });

  it('range les lignes sans rayon sous un intitulé stable', () => {
    expect(grouperListeParRayon([ligne({ id: 1, aisle_name: null })])[0].rayon)
      .toBe('Sans rayon');
  });
});

describe('<home-stock-list>', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('groupe les lignes par rayon, dans l’ordre du magasin', async () => {
    const element = monter({ data: data([
      ligne({ id: 1, aisle_name: 'Surgelés', product_name: 'Glace' }),
      ligne({ id: 2, aisle_name: 'Boissons', product_name: 'Eau' }),
    ]) });
    await element.updateComplete;

    const titres = Array.from(element.shadowRoot!.querySelectorAll('.rayon-nom'))
      .map((n) => n.textContent);
    expect(titres).toEqual(['Surgelés', 'Boissons']);
  });

  it('affiche l’origine de chaque ligne en clair', async () => {
    const element = monter({ data: data([ligne({ id: 1, claims: [
      { origin: 'shortage', quantity: 500, detail: 'sous le seuil' },
      { origin: 'meal_plan', quantity: 300, detail: 'dîner de jeudi' },
    ] })]) });
    await element.updateComplete;

    expect(element.shadowRoot!.querySelector('.origines')!.textContent)
      .toContain('sous le seuil · dîner de jeudi');
  });

  it('affiche « ce qu’il faut » quand aucune quantité n’est connue', async () => {
    const element = monter({ data: data([ligne({ id: 1, quantity: null })]) });
    await element.updateComplete;
    expect(element.shadowRoot!.querySelector('.quantite')!.textContent)
      .toContain('ce qu’il faut');
  });

  it('coche une ligne en un seul appui', async () => {
    const file = fausseFile();
    const element = monter({ data: data([ligne({ id: 7 })]), file });
    await element.updateComplete;

    (element.shadowRoot!.querySelector('.cocher') as HTMLButtonElement).click();

    expect(file.add).toHaveBeenCalledWith('home_stock/list/check', { item_id: 7 });
  });

  it('replie les lignes cochées en bas et les garde décochables', async () => {
    const file = fausseFile();
    const element = monter({ data: data([
      ligne({ id: 1, product_name: 'Lait' }),
      ligne({ id: 2, product_name: 'Pain', checked_at: '2026-08-21T10:00:00' }),
    ]), file });
    await element.updateComplete;

    const cochees = element.shadowRoot!.querySelector('.cochees')!;
    expect(cochees.textContent).toContain('Pain');
    expect(cochees.textContent).not.toContain('Lait');

    (cochees.querySelector('.decocher') as HTMLButtonElement).click();
    expect(file.add).toHaveBeenCalledWith('home_stock/list/uncheck', { item_id: 2 });
  });

  it('ajoute un texte libre', async () => {
    const file = fausseFile();
    const element = monter({ data: data([]), file });
    await element.updateComplete;

    const champ = element.shadowRoot!.querySelector('.champ-ajout') as HTMLInputElement;
    champ.value = 'Piles télécommande salon';
    champ.dispatchEvent(new Event('input'));
    await element.updateComplete;
    (element.shadowRoot!.querySelector('.ajouter') as HTMLButtonElement).click();

    expect(file.add).toHaveBeenCalledWith('home_stock/list/add',
      { free_text: 'Piles télécommande salon' });
  });

  it('n’ajoute rien sur un champ vide', async () => {
    const file = fausseFile();
    const element = monter({ data: data([]), file });
    await element.updateComplete;
    (element.shadowRoot!.querySelector('.ajouter') as HTMLButtonElement).click();
    expect(file.add).not.toHaveBeenCalled();
  });

  it('retire une ligne sans la supprimer', async () => {
    const file = fausseFile();
    const element = monter({ data: data([ligne({ id: 3 })]), file });
    await element.updateComplete;

    (element.shadowRoot!.querySelector('.retirer') as HTMLButtonElement).click();

    expect(file.add).toHaveBeenCalledWith('home_stock/list/remove', { item_id: 3 });
  });

  it('affiche le bandeau « n lignes, ≈ 62 € » et dit que c’est une estimation', async () => {
    const element = monter({ data: data([ligne({ id: 1 }), ligne({ id: 2 })]) });
    await element.updateComplete;

    const bandeau = element.shadowRoot!.querySelector('.bandeau')!.textContent!;
    expect(bandeau).toContain('2 lignes');
    expect(bandeau).toContain('≈');
    expect(bandeau).toContain('62,00\u00a0€');
    expect(bandeau).toContain('estimation sur 4 lignes sur 5');
  });

  it('n’affiche jamais deux fois la même donnée sur le même écran', async () => {
    const element = monter({ data: data([ligne({ id: 1, product_name: 'Lait' })]) });
    await element.updateComplete;
    const texte = element.shadowRoot!.textContent!;
    expect(texte.split('Lait').length - 1).toBe(1);
  });

  it('passe toutes ses écritures par la file hors ligne, avec une clé', async () => {
    const file = fausseFile();
    const element = monter({ data: data([ligne({ id: 1 })]), file });
    await element.updateComplete;

    (element.shadowRoot!.querySelector('.cocher') as HTMLButtonElement).click();
    (element.shadowRoot!.querySelector('.retirer') as HTMLButtonElement).click();

    expect(file.add).toHaveBeenCalledTimes(2);
    expect(file.rejouer).toHaveBeenCalled();
  });

  it('reste utilisable hors ligne : une ligne cochée le reste à l’écran', async () => {
    const file = fausseFile();
    const element = monter({ data: data([ligne({ id: 1, product_name: 'Lait' })]),
                             file, enAttente: 1 });
    await element.updateComplete;

    (element.shadowRoot!.querySelector('.cocher') as HTMLButtonElement).click();
    await element.updateComplete;

    expect(element.shadowRoot!.querySelector('.cochees')!.textContent).toContain('Lait');
    expect(element.shadowRoot!.querySelector('.en-attente')!.textContent)
      .toContain('1 envoi');
  });

  it('affiche une liste vide sans erreur et dit quoi faire', async () => {
    const element = monter({ data: data([]) });
    await element.updateComplete;
    const vide = element.shadowRoot!.querySelector('.vide')!.textContent!;
    expect(vide).toContain('Rien à acheter');
  });

  it('affiche le magasin dont l’ordre est utilisé', async () => {
    const element = monter({ data: data([ligne({ id: 1 })]) });
    await element.updateComplete;
    expect(element.shadowRoot!.querySelector('.magasin')!.textContent).toContain('Leclerc');
  });

  it('n’affiche rien de cassé sans données', async () => {
    const element = monter({ data: null });
    await element.updateComplete;
    expect(element.shadowRoot!.textContent).toContain('Liste indisponible');
  });
});

// --- lot 6 : les rayons en colonnes au-delà de 1000 px ----------------------

const QUATRE_RAYONS = [
  ligne({ id: 1, aisle_id: 1, aisle_name: 'Épicerie', aisle_position: 1 }),
  ligne({ id: 2, aisle_id: 1, aisle_name: 'Épicerie', aisle_position: 1 }),
  ligne({ id: 3, aisle_id: 2, aisle_name: 'Frais', aisle_position: 2 }),
  ligne({ id: 4, aisle_id: 3, aisle_name: 'Surgelés', aisle_position: 3 }),
  ligne({ id: 5, aisle_id: null, aisle_name: null, aisle_position: 9 }),
];

function monterListe(large: boolean, lignes = QUATRE_RAYONS) {
  const element = monter({ data: data(lignes) }) as HTMLElement & {
    large: boolean; updateComplete: Promise<boolean>;
  };
  element.large = large;
  return element;
}

describe('<home-stock-list> : la vue dense (lot 6)', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  it('range les rayons en colonnes au-delà de 1000 px : une carte par rayon, l’hôte marqué large', async () => {
    const e = monterListe(true);
    await e.updateComplete;
    // The columns are CSS (pageStyles, `:host([large]) .cards`): the hook is
    // the reflected attribute, the cards sit in the `.cards` container.
    expect(e.hasAttribute('large')).toBe(true);
    expect(e.shadowRoot!.querySelectorAll('.cards > hs-card.rayon')).toHaveLength(4);
  });

  it('reste empilée en étroit', async () => {
    const e = monterListe(false);
    await e.updateComplete;
    expect(e.hasAttribute('large')).toBe(false);
    expect(e.shadowRoot!.querySelectorAll('.rayon')).toHaveLength(4);
  });

  it("n'affiche pas une donnée de plus qu'en étroit", async () => {
    // Élargir n'ajoute rien : c'est la MÊME liste, mieux disposée. Un prix ou
    // une estimation de plus en large serait une seconde vérité à tenir.
    const etroit = monterListe(false);
    await etroit.updateComplete;
    const texteEtroit = etroit.shadowRoot!.textContent!.replace(/\s+/g, ' ').trim();
    document.body.innerHTML = '';

    const large = monterListe(true);
    await large.updateComplete;
    const texteLarge = large.shadowRoot!.textContent!.replace(/\s+/g, ' ').trim();

    expect(texteLarge).toBe(texteEtroit);
  });

  it('coche une ligne par la file dans les deux mises en page', async () => {
    const file = fausseFile();
    const element = monter({ data: data([ligne({ id: 7 })]), file }) as any;
    element.large = true;
    await element.updateComplete;

    (element.shadowRoot!.querySelector('.cocher') as HTMLButtonElement).click();
    expect(file.add).toHaveBeenCalledWith('home_stock/list/check',
      expect.objectContaining({ item_id: 7 }));
  });
});

describe('<home-stock-list> scanned over needed', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  async function rendu(partiel: Partial<ListLine>, locale = 'fr') {
    const element = monter({ data: data([ligne({ id: 1, ...partiel })]) });
    (element as unknown as { money: unknown }).money = { locale, currency: 'EUR' };
    await element.updateComplete;
    return element.shadowRoot!;
  }

  it('shows « scanned/needed » once something is scanned', async () => {
    const racine = await rendu({ quantity: 8, scanned_quantity: 2, base_unit: 'piece' });
    const fraction = racine.querySelector('.fraction')!;
    expect(fraction.textContent).toContain('2/8');
    expect(fraction.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('2 sur 8');
    expect(fraction.classList.contains('fraction-complete')).toBe(false);
  });

  it('shows no fraction without a needed quantity', async () => {
    const racine = await rendu({ quantity: null, scanned_quantity: 2 });
    expect(racine.querySelector('.fraction')).toBeNull();
    expect(racine.querySelector('.quantite')!.textContent).toContain('ce qu’il faut');
  });

  it('shows the plain quantity while nothing is scanned', async () => {
    for (const scanned of [0, null]) {
      const racine = await rendu({ quantity: 8, scanned_quantity: scanned as number,
                                   base_unit: 'piece' });
      expect(racine.querySelector('.fraction')).toBeNull();
      expect(racine.querySelector('.quantite')!.textContent!.trim()).toBe('8');
    }
  });

  it('marks a complete fraction without ticking the row', async () => {
    const file = fausseFile();
    const element = monter({ data: data([
      ligne({ id: 1, quantity: 8, scanned_quantity: 8, base_unit: 'piece' })]), file });
    await element.updateComplete;
    const racine = element.shadowRoot!;
    expect(racine.querySelector('.fraction')!.classList.contains('fraction-complete')).toBe(true);
    expect(racine.querySelector('.cochees')).toBeNull();
    expect(file.add).not.toHaveBeenCalled();
  });

  it('writes both numbers in the locale, each with its unit', async () => {
    const fr = await rendu({ quantity: 1.5, scanned_quantity: 0.5, base_unit: 'kg' }, 'fr');
    expect(fr.querySelector('.fraction')!.textContent).toContain('0,5/1,5 kg');
    expect(fr.querySelector('.fraction [role="img"]')!.getAttribute('aria-label'))
      .toBe('0,5 sur 1,5 kg');
    const en = await rendu({ quantity: 1.5, scanned_quantity: 0.5, base_unit: 'kg' }, 'en');
    expect(en.querySelector('.fraction')!.textContent).toContain('0.5/1.5 kg');
  });

  it('shows the plain quantity when the server sends no scanned field', async () => {
    const racine = await rendu({ quantity: 8, scanned_quantity: undefined as unknown as null,
                                 base_unit: 'piece' });
    expect(racine.querySelector('.fraction')).toBeNull();
    expect(racine.querySelector('.quantite')!.textContent!.trim()).toBe('8');
  });

  it('ticking by hand sends only list/check', async () => {
    const file = fausseFile();
    const element = monter({ data: data([
      ligne({ id: 7, quantity: 8, scanned_quantity: 2 })]), file });
    await element.updateComplete;
    (element.shadowRoot!.querySelector('.cocher') as HTMLButtonElement).click();
    expect(file.add).toHaveBeenCalledTimes(1);
    expect(file.add).toHaveBeenCalledWith('home_stock/list/check', { item_id: 7 });
  });
});

describe('list quantities: locale and completeness', () => {
  const ligne = (quantity: number | null, scanned: number | null) => ({
    quantity, scanned_quantity: scanned, base_unit: 'g',
  }) as unknown as ListLine;

  it('writes the quantities the person’s locale’s way, never a fixed one', () => {
    expect(displayedQuantity(ligne(1500.5, null), 'en')).toBe('1,500.5 g');
    expect(displayedQuantity(ligne(1500.5, null), 'de')).toBe('1.500,5 g');
    expect(fractionScannee(ligne(1000, 250.5), 'en')!.text).toBe('250.5/1,000 g');
  });

  it('is complete as the server ticks it: equal within math.isclose’s tolerance', () => {
    // 0.7 + 0.1 scanned (0.7999999999999999) against 0.8 needed: the
    // server's math.isclose (rel_tol 1e-9) ticks the item; the row must not
    // say it is short.
    expect(fractionScannee(ligne(0.8, 0.7 + 0.1), 'fr')!.complete).toBe(true);
    expect(fractionScannee(ligne(1000, 999.99), 'fr')!.complete).toBe(false);
  });
});
