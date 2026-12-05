/** What the detail screens show, and the gestures that open them: the item
 *  sheet (a scanned code), « manger », a recipe, a meal to validate and a
 *  receipt. Each gesture sets its data, then navigates; a route sets the
 *  same data from its parameter (`applyRouteParam`).
 *
 *  The events are listened to on the panel itself, not on each child:
 *  `recette-ouverte` comes from the recipe list (Plus → Recettes) and from
 *  the planner, which also names the meal; `valider-repas` from the planner
 *  and the recipe; `manger-produit` from the item sheet, the catalogue and
 *  the Stock tab's batch sheet; `ticket-ouvert` and `aller-liste` from
 *  Courses. The recipe and the validation are contextual screens: ← goes
 *  back to whichever opened them. They all bubble and are composed. */
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import type { Ecran } from '../shell/destinations';
import type { Navigator } from '../shell/navigation';
import type { ResumeDerniereFiche } from '../ecrans/scanner';
import type { LookupResult } from '../ecrans/fiche';
import type { ReceiptData as Receipt } from '../ecrans/ticket';
import type { PutAwayDone } from '../ecrans/fiche-rangement';

type Call = <T>(type: string, payload?: object) => Promise<T>;

export type DetailsDeps = {
  call: Call;
  nav: Navigator;
  /** Shows a screen the route asked for, without writing the URL. */
  show: (screen: Ecran) => void;
  /** The header ←, from the screen on display. */
  goUp: () => void;
  report: (message: string) => void;
};

/** The summary the scanner's banner shows, not the raw `lookup` answer. */
export function summaryOf(found: LookupResult | null, status: string,
                          dropped: string[] = []): ResumeDerniereFiche | null {
  if (!found) return null;
  const name = found.off?.label ?? found.article?.label ?? found.product?.name ?? found.code;
  return {
    nom: name, marque: found.off?.brand ?? found.article?.brand ?? null,
    image: found.off?.image ?? found.article?.image ?? null, statut: status, ignores: dropped,
  };
}

const HOST_EVENTS = [
  'recette-ouverte', 'valider-repas', 'repas-valide', 'manger-produit',
  'consommation-enregistree', 'ticket-ouvert', 'aller-liste',
] as const;

export class DetailsController implements ReactiveController {
  /** The `lookup` answer the item sheet shows. */
  lookup: LookupResult | null = null;
  /** What the scanner's banner says about the last sheet. */
  lastSheet: ResumeDerniereFiche | null = null;
  recipe: number | null = null;
  recipeMeal: number | null = null;
  mealToValidate: number | null = null;
  /** The product of « manger », and the batch the batch sheet named with
   *  it (`null`: FIFO's). The batch is never in the URL. */
  productToEat: number | null = null;
  batchToEat: number | null = null;
  receipt: Receipt | null = null;
  receiptAgentConfigured = true;
  /** The finished trip a new receipt photo belongs to; `null` offers none. */
  receiptSessionId: number | null = null;

  private readonly handlers: Record<(typeof HOST_EVENTS)[number], (e: CustomEvent) => void>;

  constructor(private readonly host: ReactiveControllerHost & HTMLElement,
              private readonly deps: DetailsDeps) {
    host.addController(this);
    this.handlers = {
      'recette-ouverte': (e) => this.set(() => {
        this.recipe = e.detail.recipe_id;
        this.recipeMeal = e.detail.meal_id ?? null;
      }, 'recette', e.detail.recipe_id),
      'valider-repas': (e) => this.set(() => { this.mealToValidate = e.detail.meal_id; },
                                       'validation', e.detail.meal_id),
      'repas-valide': () => this.set(() => { this.mealToValidate = null; }, 'planning'),
      'manger-produit': (e) => this.set(() => {
        this.productToEat = e.detail.product_id;
        this.batchToEat = e.detail.batch_id ?? null;
      }, 'consommation', e.detail.product_id),
      // Saved (or queued): back to whoever opened « manger ».
      'consommation-enregistree': () => {
        this.productToEat = null;
        this.batchToEat = null;
        this.deps.goUp();
      },
      'ticket-ouvert': (e) => this.set(() => {
        this.receipt = e.detail.ticket;
        this.receiptAgentConfigured = e.detail.agent_configure ?? true;
        this.receiptSessionId = e.detail.session_id ?? null;
        // `null` for a photo not taken yet: no `/receipt/<id>` names it.
      }, 'ticket', e.detail.ticket?.id ?? null),
      'aller-liste': () => this.deps.nav.go('liste'),
    };
  }

  hostConnected(): void {
    for (const name of HOST_EVENTS) this.host.addEventListener(name, this.handlers[name] as EventListener);
  }

  hostDisconnected(): void {
    for (const name of HOST_EVENTS) this.host.removeEventListener(name, this.handlers[name] as EventListener);
  }

  private set(apply: () => void, screen: Ecran, param: string | number | null = null): void {
    apply();
    this.host.requestUpdate();
    this.deps.nav.go(screen, param);
  }

  /** A route's parameter, put where the screen reads it. Gestures set their
   *  own data (a receipt arrives whole, an id needs a round trip). */
  applyRouteParam(screen: Ecran, param: string | null): void {
    if (param === null) {
      // Opened bare from its URL: what an earlier gesture left is not what
      // this URL names. A bare receipt offers no photo: no trip is named.
      if (screen === 'ticket') {
        this.receipt = null;
        this.receiptAgentConfigured = true;
        this.receiptSessionId = null;
      } else if (screen === 'consommation') {
        this.productToEat = null;
        this.batchToEat = null;
      }
      return;
    }
    if (screen === 'recette') this.recipe = Number(param);
    else if (screen === 'validation') this.mealToValidate = Number(param);
    else if (screen === 'consommation') { this.productToEat = Number(param); this.batchToEat = null; }
    else if (screen === 'ticket') void this.loadReceipt(Number(param));
    else if (screen === 'fiche') void this.loadItem(param, false);
    this.host.requestUpdate();
  }

  /** A row of Plus → Tickets: load that receipt, and open it. */
  onReceiptChosen = (e: CustomEvent<{ receipt_id: number }>): void => {
    void this.loadReceipt(e.detail.receipt_id);
    this.deps.nav.go('ticket', e.detail.receipt_id);
  };

  /** `/receipt/12` names an id; the screen needs the receipt itself. A
   *  failure is said on the banner, never left as an empty screen. */
  async loadReceipt(id: number): Promise<void> {
    // Reading a receipt already taken does not depend on a reading entity,
    // and no route knows whether one is set: back to the default.
    this.receiptAgentConfigured = true;
    this.receiptSessionId = null;
    this.receipt = null;
    this.host.requestUpdate();
    try {
      this.receipt = await this.deps.call<Receipt>('home_stock/receipt/get', { receipt_id: id });
      this.host.requestUpdate();
    } catch {
      this.deps.report(`Ticket n° ${id} introuvable ou injoignable.`);
    }
  }

  /** A code read by the scanner (or typed) becomes an item sheet. */
  onCodeRead = (e: CustomEvent<{ code: string }>): void => {
    void this.loadItem(e.detail.code);
  };

  /** `lookup`, then the sheet. The route `/item/<code>` calls it too, but
   *  without pushing an entry for the screen it already shows. A code the
   *  server cannot answer for falls back to the scanner, which says so. */
  async loadItem(code: string, navigate = true): Promise<void> {
    try {
      this.lookup = await this.deps.call<LookupResult>('home_stock/lookup', { code });
      if (navigate) this.deps.nav.go('fiche', code);
      else this.deps.show('fiche');
    } catch {
      this.lastSheet = { nom: code, marque: null, image: null, statut: 'Connexion indisponible — réessayez.' };
      if (!navigate) this.deps.nav.go('scanner', null, { replace: true });
    }
    this.host.requestUpdate();
  }

  /** The sheet is done with the scanned item (joined the cart, or put
   *  away): the banner says so, and the next scan starts clean. */
  itemDone(status: string, dropped: string[]): void {
    this.lastSheet = summaryOf(this.lookup, status, dropped);
    this.lookup = null;
    this.host.requestUpdate();
  }

  /** Put away from the item sheet, out of a trip: back to its opener. */
  onPutAway = (e: CustomEvent<PutAwayDone>): void => {
    this.itemDone(e.detail.queued ? 'Rangement en attente de réseau.' : 'Rangé dans le stock.',
                  e.detail.offDroppedFields);
    this.deps.goUp();
  };
}
