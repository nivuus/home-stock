/** `<home-stock-panel>`: the custom panel Home Assistant mounts.
 *
 *  What it still owns: the route ⇄ screen mapping, the Navigator, the
 *  subscription to the server's summary, the measured width and the theme's
 *  text colours. The rest lives along its seams, as Lit controllers:
 *  - `panel/queue.ts`: the offline queue, its count and the error banner;
 *  - `panel/shopping.ts`: the open trip, the finished trip, scans into the
 *    cart, the « Courses » badge;
 *  - `panel/details.ts`: the data of the detail screens (item sheet,
 *    « manger », recipe, meal, receipt) and the gestures that open them.
 *  `screens.ts` maps the screen on display to its element, `shell/layout.ts`
 *  draws the frame around it. */
import { LitElement, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { Connexion, type Hass } from './connexion';
import type { ReadyItem } from './ecrans/fiche';
import type { ReceiptData } from './ecrans/ticket';
import type { FinishedTrip } from './courses-etat';
import type { Settlement } from './file-attente';
import { renderScreen } from './screens';
import { renderShell, shellStyles } from './shell/layout';
import { appliquerCouleursDeTexte } from './shell/ui/on-color';
import { tokens } from './shell/ui/tokens';
import { TABS, type Ecran, type TabId } from './shell/destinations';
import { Navigator } from './shell/navigation';
import type { OverlayRequest } from './shell/ui/hs-sheet';
import { DEFAULT_SCREEN, parsePath } from './shell/router';
import type { IconName } from './shell/ui/icons';
import { QueueController } from './panel/queue';
import { ShoppingController } from './panel/shopping';
import { DetailsController } from './panel/details';

export type { Ecran } from './shell/destinations';

@customElement('home-stock-panel')
export class HomeStockPanel extends LitElement {
  @property({ attribute: false }) hass!: Hass;
  @property({ attribute: false }) narrow = false;
  /** Set by `ha-panel-custom`: `{prefix: '/home-stock', path: '/list'}`. The
   *  browser's Back comes this way too: HA listens to `popstate` and hands
   *  the route back, so there is nothing to listen to here. */
  @property({ attribute: false }) route?: { prefix: string; path: string };
  @state() ecran: Ecran = 'scanner';
  /** The PANEL's own width, measured (ResizeObserver), never guessed from a
   *  user agent nor taken from the window: HA's docked sidebar takes 256 px,
   *  so a 1100 px window leaves the panel about 850 px, too narrow for the
   *  dense layouts. The window width is only the first guess, and the
   *  fallback where there is no ResizeObserver (jsdom). */
  @state() private measuredWide = typeof window !== 'undefined' && window.innerWidth >= 1000;
  private resizeObserver?: ResizeObserver;
  /** A mouse, not a finger. With HA not `narrow`, it puts the tabs in the
   *  header as HA's own tabbed pages do. The kitchen tablet (Fire 7) is
   *  1024 px wide in landscape, as wide as a small desktop, but it is
   *  touched: it keeps the bottom bar and the NAMED Scanner button. */
  @state() private finePointer = hasFinePointer();

  private connexion?: Connexion;
  private unsubscribe?: () => void;

  private readonly call = <T>(type: string, payload: object = {}): Promise<T> =>
    this.connexion!.appeler<T>(type, payload); // policy: allow-fr (existing API)

  private readonly queue = new QueueController(this, (type, payload) => this.call(type, payload));
  private readonly shopping = new ShoppingController(this, this.call, this.queue);

  /** The last `path` applied. Home Assistant passes a NEW `route` object
   *  every time it redraws the panel, URL unchanged: without comparing the
   *  value, a theme switch would send the user back to the screen of the
   *  URL, over a navigation an event made in between. */
  private lastAppliedPath: string | null = null;

  /** Every navigation writes the URL through here (push down, replace
   *  sideways, pop up); `lastAppliedPath` is set from what it wrote, so HA's
   *  echo of that route changes nothing. */
  private readonly nav = new Navigator(
    () => this.route?.prefix ?? '/home-stock',
    (screen, path) => {
      if (path !== null) this.lastAppliedPath = path;
      this.ecran = screen;
    });

  private readonly details = new DetailsController(this, {
    call: this.call, nav: this.nav, show: (screen) => this.showScreen(screen),
    goUp: () => this.goUp(), report: (message) => this.queue.report(message),
  });

  /** Read by tests and the render checker; the state lives in controllers. */
  get pendingCount(): number { return this.queue.pending; }
  get recetteOuverte(): number | null { return this.details.recipe; }
  get repasAValider(): number | null { return this.details.mealToValidate; }
  get ticketOuvert(): ReceiptData | null { return this.details.receipt; }

  /** The panel itself wider than 1000 px (see `measuredWide`), unless the
   *  host says it is narrow: a dense layout squeezed into 400 px is worse
   *  than the narrow one. The host wins over the measure, never the
   *  reverse. */
  get large(): boolean {
    return this.measuredWide && !this.narrow;
  }

  /** Shows a screen the route asked for, without writing the URL. */
  private showScreen(screen: Ecran): void {
    this.ecran = screen;
    this.nav.sync(screen);
  }

  willUpdate(changed: PropertyValues): void {
    if (!changed.has('route')) return;
    const path = this.route?.path ?? '';
    // The pop of an unwind lands on an entry about to be replaced: showing
    // it would mount a screen for nothing.
    if (this.nav.consumeUnwindEcho(path)) return;
    if (path !== this.lastAppliedPath) {
      this.lastAppliedPath = path;
      this.applyPath(path);
    }
    // Reloaded onto the entry of a sheet that is not open: the route is
    // applied first, since the drop changes no URL and no route follows it.
    this.nav.dropStaleOverlay();
  }

  /** Turns a path handed in by Home Assistant into panel state. */
  private applyPath(path: string): void {
    const route = parsePath(path);
    if (!route) {
      // An unknown route lands on the root, replaced: Back must not fall
      // into it again.
      this.nav.go(DEFAULT_SCREEN, null, { replace: true });
      return;
    }
    if (route.legacy) {
      // A pre-four-tabs URL (bookmark, automation): right screen, old path,
      // rewritten in place, never pushed: the user did not move.
      this.nav.go(route.screen, route.param, { replace: true });
    } else {
      this.showScreen(route.screen);
    }
    this.details.applyRouteParam(route.screen, route.param);
  }

  connectedCallback(): void {
    // Before the controllers connect: the queue's first replay sends.
    this.connexion = new Connexion(this.hass);
    super.connectedCallback();
    window.addEventListener('resize', this.onResize);
    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const width = entries[entries.length - 1]?.contentRect.width;
        if (width) this.measuredWide = width >= 1000;
      });
      this.resizeObserver.observe(this);
    }
    this.addEventListener('hs-overlay-open', this.onOverlayOpen as EventListener);
    this.nav.attach();
    void this.connexion.abonner(() => {
      // The cart can change on another device while this one shows it.
      void this.shopping.refresh();
      this.requestUpdate();
    }).then((unsubscribe) => {
      // Left the DOM while subscribing: disconnectedCallback already ran and
      // will not run again, so drop the subscription now.
      if (this.isConnected) this.unsubscribe = unsubscribe;
      else unsubscribe();
    });
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    window.removeEventListener('resize', this.onResize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.removeEventListener('hs-overlay-open', this.onOverlayOpen as EventListener);
    this.nav.detach();
  }

  /** A sheet opened somewhere below: it gets a history entry of its own. */
  private onOverlayOpen = (e: CustomEvent<OverlayRequest>): void => {
    e.detail.handle = this.nav.pushOverlay(e.detail.dismiss);
  };

  private onResize = (): void => {
    if (!this.resizeObserver) this.measuredWide = window.innerWidth >= 1000;
    this.finePointer = hasFinePointer();
  };

  /** The item sheet resolved the article. During a trip it joins the cart,
   *  through the offline queue (a shop's aisle is where the network drops),
   *  and the scanner comes back for the next item; its ← returns to
   *  Courses. Out of a trip the sheet puts the item away itself
   *  (`fiche-rangement.ts`) and says so with `article-range`. */
  private onItemReady = (e: CustomEvent<ReadyItem>): void => {
    const { articleId, quantite, prixUnitaire, mode, offDroppedFields } = e.detail; // policy: allow-fr
    if (mode !== 'panier') return;
    this.shopping.addToCart(articleId, quantite, prixUnitaire); // policy: allow-fr
    this.details.itemDone('Ajouté au panier.', offDroppedFields);
    this.nav.go('scanner');
  };

  /** Courses started or abandoned a trip: read the truth again now, and
   *  again when the write lands if it waited for the network. Stay there. */
  private onSessionChanged = (e: CustomEvent<{ settled: Promise<Settlement> }>): void => {
    void this.shopping.refresh();
    this.shopping.refreshWhenSent(e.detail.settled);
  };

  private onFinish = (e: CustomEvent<FinishedTrip>): void => {
    this.shopping.finish(e.detail);
  };

  /** The header ←: one level up (to the opener, for a contextual screen). */
  private goUp = (): void => {
    this.nav.back(this.ecran);
  };

  /** The floating Scan button, on the three working tabs (list, stock,
   *  shopping). The « more » tab has nothing to do with what it reads. */
  private get primaryAction(): { icon: IconName; label: string; text: string } | null {
    const offered = this.nav.tabFor(this.ecran) !== 'more' && this.ecran !== 'scanner';
    return offered ? { icon: 'scan', label: 'Scanner un article', text: 'Scanner' } : null;
  }

  /** A tab leads to ITS root, never to the screen one came from: that is
   *  what makes the bar predictable. */
  private onTab = (e: CustomEvent<{ tab: TabId }>): void => {
    const tab = TABS.find((t) => t.id === e.detail.tab);
    if (tab) this.nav.go(tab.root);
  };

  static styles = [tokens, shellStyles];

  render() {
    const d = this.details;
    return renderShell({
      current: this.ecran, tab: this.nav.tabFor(this.ecran), hass: this.hass, narrow: this.narrow,
      headerTabs: !this.narrow && this.finePointer,
      pending: this.queue.pending, error: this.queue.error,
      badges: { shopping: this.shopping.badge }, action: this.primaryAction,
      // The item sheet leaves the screen to the camera: no tab bar. The
      // header stays: `/item/<code>` is a shareable URL, it needs a way out.
      fullScreen: this.ecran === 'fiche',
      content: renderScreen({
        screen: this.ecran, hass: this.hass, connexion: this.connexion, file: this.queue.file,
        pending: this.queue.pending, large: this.large, session: this.shopping.openSession,
        shopping: this.shopping.shopping,
        finishedTrip: this.shopping.finished, lookup: d.lookup, lastSheet: d.lastSheet,
        productToEat: d.productToEat, batchToEat: d.batchToEat,
        recipe: d.recipe, recipeMeal: d.recipeMeal, mealToValidate: d.mealToValidate,
        receipt: d.receipt, receiptAgentConfigured: d.receiptAgentConfigured,
        receiptSessionId: d.receiptSessionId,
        on: {
          queueChanged: this.queue.changed, codeRead: d.onCodeRead,
          itemReady: this.onItemReady, sessionChanged: this.onSessionChanged,
          putAway: d.onPutAway, finish: this.onFinish, finishedClosed: this.shopping.close,
          recipeClosed: this.goUp, navigate: (screen) => this.nav.go(screen),
          receiptChosen: d.onReceiptChosen,
        },
      }),
      on: {
        tab: this.onTab,
        action: () => this.nav.go('scanner'),
        back: this.goUp,
        errorAcknowledged: this.queue.acknowledge,
      },
    });
  }

  /** The `hass` references that witness a THEME change, at the last look.
   *  HA replaces `hass` on every state change of the house (several times a
   *  second on the kitchen tablet), but `themes` and `selectedTheme` only
   *  when the theme really moves: comparing references is enough, and free.
   *  `darkMode` is compared on its own: a light/dark switch changes the
   *  value without changing the object that carries it. */
  private themePrint: readonly unknown[] = [];

  private themeChanged(): boolean {
    const print = [this.hass?.themes, this.hass?.themes?.darkMode, this.hass?.selectedTheme];
    const changed = print.length !== this.themePrint.length
      || print.some((value, i) => value !== this.themePrint[i]);
    this.themePrint = print;
    return changed;
  }

  firstUpdated(): void {
    // Not in connectedCallback: the on-color probe needs the adopted sheet
    // to resolve `var(--hs-accent)`, which exists after the first render.
    // The print is taken now, or this cycle's `updated()` would redo it.
    appliquerCouleursDeTexte(this); // policy: allow-fr (existing name)
    this.themeChanged();
  }

  updated(changed: PropertyValues): void {
    // Measuring the text colours forces a synchronous style recalculation:
    // only when the theme moved, not on every lamp's state.
    if (changed.has('hass') && this.themeChanged()) appliquerCouleursDeTexte(this); // policy: allow-fr
  }
}

/** Hover and a fine pointer: what Home Assistant's desktop has and a touch
 *  screen has not. No `matchMedia` (jsdom) reads as touch, the safe side:
 *  the bottom bar works everywhere. */
function hasFinePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}
