/** Which component renders the screen on display, and with what. The panel
 *  owns the state and the navigation; this module only maps a screen to its
 *  element, so adding a screen never touches the panel's controller code.
 *
 *  Interim render until Task 10 replaces it: the Courses tab shows the
 *  existing session screen, its cart while shopping, and a way to the
 *  put-away screen when lines wait. */
import { html, nothing, type TemplateResult } from 'lit';
import type { Connexion, Hass } from './connexion';
import type { FileAttente } from './file-attente';
import type { Ecran } from './shell/destinations';
import type { ResumeDerniereFiche } from './ecrans/scanner';
import type { ReadyItem, LookupResult } from './ecrans/fiche';
import type { SessionData } from './ecrans/panier';
import type { ReceiptData } from './ecrans/ticket';
import type { LigneRangement } from './ecrans/rangement';
import './ecrans/scanner';
import './ecrans/fiche';
import './ecrans/panier';
import './ecrans/session';
import './ecrans/rangement';
import './ecrans/catalogue';
import './ecrans/stock';
import './ecrans/reglages';
import './ecrans/consommation';
import './ecrans/journal';
import './ecrans/recettes';
import './ecrans/recette';
import './ecrans/validation';
import './ecrans/planning';
import './ecrans/piles';
import './ecrans/equipements';
import './ecrans/liste';
import './ecrans/ticket';
import './ecrans/tickets';
import './ecrans/plus';
import './shell/ui/hs-button';

/** Everything a screen may read, and the panel handlers it may call. */
export type ScreenContext = {
  screen: Ecran;
  hass: Hass;
  connexion?: Connexion;
  file?: FileAttente;
  pending: number;
  large: boolean;
  session: SessionData | null;
  lookup: LookupResult | null;
  lastSheet: ResumeDerniereFiche | null;
  linesToStore: LigneRangement[];
  productToEat: number | null;
  /** The batch the batch sheet named, or `null` for FIFO's. */
  batchToEat: number | null;
  recipe: number | null;
  recipeMeal: number | null;
  mealToValidate: number | null;
  receipt: ReceiptData | null;
  receiptAgentConfigured: boolean;
  on: {
    queueChanged: () => void;
    codeRead: (e: CustomEvent<{ code: string }>) => void;
    itemReady: (e: CustomEvent<ReadyItem>) => void;
    sessionChanged: () => void;
    standaloneStored: (e: CustomEvent<{ id: string }>) => void;
    putAwayDone: () => void;
    recipeClosed: () => void;
    navigate: (screen: Ecran) => void;
    receiptChosen: (e: CustomEvent<{ receipt_id: number }>) => void;
  };
};

export function renderScreen(c: ScreenContext): TemplateResult | typeof nothing {
  const money = c.connexion?.money();
  switch (c.screen) {
    case 'fiche':
      if (!c.lookup) break;
      return html`
        <home-stock-fiche .result=${c.lookup}
          .mode=${c.session?.session?.state === 'shopping' ? 'panier' : 'rangement'}
          .connexion=${c.connexion} .file=${c.file} @article-pret=${c.on.itemReady}>
        </home-stock-fiche>`;
    case 'courses':
      return renderShopping(c);
    case 'rangement':
      return html`
        <home-stock-rangement .lignes=${c.linesToStore} .connexion=${c.connexion} .file=${c.file}
          .enAttente=${c.pending}
          @ligne-autonome-rangee=${c.on.standaloneStored} @termine=${c.on.putAwayDone}
          @file-changee=${c.on.queueChanged}>
        </home-stock-rangement>`;
    case 'stock':
      // The batch sheet is the screen's own; `manger-produit` bubbles out of it.
      return html`
        <home-stock-stock .connexion=${c.connexion} .file=${c.file}
          .locale=${money?.locale ?? c.hass.language} @file-changee=${c.on.queueChanged}>
        </home-stock-stock>`;
    case 'catalogue':
      return html`
        <home-stock-catalogue .connexion=${c.connexion} .file=${c.file} .enAttente=${c.pending}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-catalogue>`;
    case 'plus':
      return html`
        <home-stock-plus @ecran-choisi=${(e: CustomEvent<{ screen: Ecran }>) =>
          c.on.navigate(e.detail.screen)}></home-stock-plus>`;
    case 'reglages':
      return html`
        <home-stock-reglages .connexion=${c.connexion} .file=${c.file} .enAttente=${c.pending}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-reglages>`;
    case 'consommation':
      return html`
        <home-stock-consommation .connexion=${c.connexion} .file=${c.file}
          .productId=${c.productToEat} .batchId=${c.batchToEat}>
        </home-stock-consommation>`;
    case 'journal':
      return html`
        <home-stock-journal .connexion=${c.connexion} .file=${c.file} .money=${money}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-journal>`;
    case 'recettes':
      return html`
        <home-stock-recettes .connexion=${c.connexion} .file=${c.file}
          .enAttente=${c.pending} @file-changee=${c.on.queueChanged}>
        </home-stock-recettes>`;
    case 'recette':
      if (c.recipe === null) break;
      return html`
        <home-stock-recette .connexion=${c.connexion} .file=${c.file}
          .recipeId=${c.recipe} .mealId=${c.recipeMeal} @recette-fermee=${c.on.recipeClosed}>
        </home-stock-recette>`;
    case 'validation':
      if (c.mealToValidate === null) break;
      return html`
        <home-stock-validation .connexion=${c.connexion} .file=${c.file}
          .mealId=${c.mealToValidate} @file-changee=${c.on.queueChanged}>
        </home-stock-validation>`;
    case 'planning':
      return html`
        <home-stock-planning .connexion=${c.connexion} .file=${c.file} .hass=${c.hass}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-planning>`;
    case 'piles':
      return html`
        <home-stock-piles .connexion=${c.connexion} .file=${c.file}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-piles>`;
    case 'equipements':
      return html`
        <home-stock-equipements .connexion=${c.connexion} .file=${c.file}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-equipements>`;
    case 'liste':
      return html`
        <home-stock-list .connexion=${c.connexion} .file=${c.file} .money=${money}
          .enAttente=${c.pending} .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-list>`;
    case 'ticket':
      return html`
        <home-stock-ticket .connexion=${c.connexion} .file=${c.file} .money=${money}
          .enAttente=${c.pending} .ticket=${c.receipt}
          .agentConfigure=${c.receiptAgentConfigured} .large=${c.large}
          @file-changee=${c.on.queueChanged}>
        </home-stock-ticket>`;
    case 'tickets':
      return html`
        <home-stock-tickets .connexion=${c.connexion} .money=${money}
          @ticket-choisi=${c.on.receiptChosen}></home-stock-tickets>`;
    case 'scanner':
      break;
  }
  // The scanner, and the fallback of a detail whose data is not there yet
  // (an item sheet whose lookup failed): the camera is never a dead end.
  return html`
    <home-stock-scanner .session=${c.session?.session ? { store: c.session.session.store } : null}
      .money=${money} .derniereFiche=${c.lastSheet} .enAttente=${c.pending}
      @code-lu=${c.on.codeRead}>
    </home-stock-scanner>`;
}

/** Courses, until Task 10: the session screen (open / close / receipt), the
 *  cart under it while shopping, and the put-away entry when lines wait. */
function renderShopping(c: ScreenContext): TemplateResult {
  const shopping = c.session?.session?.state === 'shopping';
  const toStore = c.linesToStore.length;
  return html`
    <home-stock-session .data=${c.session} .connexion=${c.connexion}
      .money=${c.connexion?.money()} .file=${c.file} .enAttente=${c.pending}
      @session-changee=${c.on.sessionChanged} @file-changee=${c.on.queueChanged}>
    </home-stock-session>
    ${toStore > 0 ? html`
      <hs-button class="ranger" variant="primary" full
        @click=${() => c.on.navigate('rangement')}>
        ${`Ranger ${toStore} article${toStore > 1 ? 's' : ''}`}
      </hs-button>` : nothing}
    ${shopping && c.session ? html`
      <home-stock-panier .data=${c.session} .connexion=${c.connexion}
        .money=${c.connexion?.money()} .file=${c.file} .enAttente=${c.pending}
        @file-changee=${c.on.queueChanged}>
      </home-stock-panier>` : nothing}`;
}
