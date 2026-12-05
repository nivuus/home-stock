/** Which component renders the screen on display, and with what. The panel
 *  owns the state and the navigation; this module only maps a screen to its
 *  element, so adding a screen never touches the panel's controller code. */
import { html, nothing, type TemplateResult } from 'lit';
import type { Connexion, Hass } from './connexion';
import type { FileAttente } from './file-attente';
import type { Ecran } from './shell/destinations';
import type { ResumeDerniereFiche } from './ecrans/scanner';
import type { ReadyItem, LookupResult } from './ecrans/fiche';
import type { FinishedTrip, SessionData } from './courses-etat';
import type { Settlement } from './file-attente';
import type { ReceiptData } from './ecrans/ticket';
import type { PutAwayDone } from './ecrans/fiche-rangement';
import './ecrans/scanner';
import './ecrans/fiche';
import './ecrans/courses';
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

/** Everything a screen may read, and the panel handlers it may call. */
export type ScreenContext = {
  screen: Ecran;
  hass: Hass;
  connexion?: Connexion;
  file?: FileAttente;
  pending: number;
  large: boolean;
  session: SessionData | null;
  /** In the shop: the item sheet adds to the cart (`ShoppingController.shopping`). */
  shopping: boolean;
  /** The trip finished from Courses, until « Fermer ». */
  finishedTrip: FinishedTrip | null;
  lookup: LookupResult | null;
  lastSheet: ResumeDerniereFiche | null;
  productToEat: number | null;
  /** The batch the batch sheet named, or `null` for FIFO's. */
  batchToEat: number | null;
  recipe: number | null;
  recipeMeal: number | null;
  mealToValidate: number | null;
  receipt: ReceiptData | null;
  receiptAgentConfigured: boolean;
  /** The finished trip a new receipt photo is tied to; `null`: no photo. */
  receiptSessionId: number | null;
  on: {
    queueChanged: () => void;
    codeRead: (e: CustomEvent<{ code: string }>) => void;
    itemReady: (e: CustomEvent<ReadyItem>) => void;
    sessionChanged: (e: CustomEvent<{ settled: Promise<Settlement> }>) => void;
    putAway: (e: CustomEvent<PutAwayDone>) => void;
    finish: (e: CustomEvent<FinishedTrip>) => void;
    finishedClosed: () => void;
    recipeClosed: () => void;
    navigate: (screen: Ecran) => void;
    receiptChosen: (e: CustomEvent<{ receipt_id: number }>) => void;
  };
};

export function renderScreen(c: ScreenContext): TemplateResult | typeof nothing {
  const money = c.connexion?.money();
  /** The person's locale (`hass.locale.language`): numbers and dates. */
  const locale = money?.locale ?? c.hass.language;
  switch (c.screen) {
    case 'fiche':
      if (!c.lookup) break;
      return html`
        <home-stock-fiche .result=${c.lookup}
          .mode=${c.shopping ? 'panier' : 'rangement'} .money=${money}
          .connexion=${c.connexion} .file=${c.file} @article-pret=${c.on.itemReady}
          @article-range=${c.on.putAway} @file-changee=${c.on.queueChanged}>
        </home-stock-fiche>`;
    case 'courses':
      return html`
        <home-stock-courses .connexion=${c.connexion} .file=${c.file} .money=${money}
          .locale=${locale} .timeZone=${c.hass.config.time_zone}
          .session=${c.session} .finished=${c.finishedTrip} .large=${c.large}
          @session-changee=${c.on.sessionChanged} @terminer-courses=${c.on.finish}
          @courses-fermees=${c.on.finishedClosed} @file-changee=${c.on.queueChanged}>
        </home-stock-courses>`;
    case 'stock':
      // The batch sheet is the screen's own; `manger-produit` bubbles out of it.
      return html`
        <home-stock-stock .connexion=${c.connexion} .file=${c.file}
          .locale=${locale} .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-stock>`;
    case 'catalogue':
      return html`
        <home-stock-catalogue .connexion=${c.connexion} .file=${c.file} .enAttente=${c.pending}
          .locale=${locale}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-catalogue>`;
    case 'plus':
      return html`
        <home-stock-plus .large=${c.large} @ecran-choisi=${(e: CustomEvent<{ screen: Ecran }>) =>
          c.on.navigate(e.detail.screen)}></home-stock-plus>`;
    case 'reglages':
      return html`
        <home-stock-reglages .connexion=${c.connexion} .file=${c.file} .enAttente=${c.pending}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-reglages>`;
    case 'consommation':
      return html`
        <home-stock-consommation .connexion=${c.connexion} .file=${c.file} .locale=${locale}
          .productId=${c.productToEat} .batchId=${c.batchToEat}>
        </home-stock-consommation>`;
    case 'journal':
      return html`
        <home-stock-journal .connexion=${c.connexion} .file=${c.file} .money=${money}
          .timeZone=${c.hass.config.time_zone}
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
        <home-stock-recette .connexion=${c.connexion} .file=${c.file} .locale=${locale}
          .recipeId=${c.recipe} .mealId=${c.recipeMeal} @recette-fermee=${c.on.recipeClosed}>
        </home-stock-recette>`;
    case 'validation':
      if (c.mealToValidate === null) break;
      return html`
        <home-stock-validation .connexion=${c.connexion} .file=${c.file} .money=${money}
          .mealId=${c.mealToValidate} @file-changee=${c.on.queueChanged}>
        </home-stock-validation>`;
    case 'planning':
      return html`
        <home-stock-planning .connexion=${c.connexion} .file=${c.file} .hass=${c.hass}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-planning>`;
    case 'piles':
      return html`
        <home-stock-piles .connexion=${c.connexion} .file=${c.file} .locale=${locale}
          .timeZone=${c.hass.config.time_zone}
          .large=${c.large} @file-changee=${c.on.queueChanged}>
        </home-stock-piles>`;
    case 'equipements':
      return html`
        <home-stock-equipements .connexion=${c.connexion} .file=${c.file} .locale=${locale}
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
          .agentConfigure=${c.receiptAgentConfigured} .sessionId=${c.receiptSessionId}
          .large=${c.large}
          @file-changee=${c.on.queueChanged}>
        </home-stock-ticket>`;
    case 'tickets':
      return html`
        <home-stock-tickets .connexion=${c.connexion} .money=${money}
          .timeZone=${c.hass.config.time_zone}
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
