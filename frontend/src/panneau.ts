// policy: allow-long-file -- 713 lines (893 before the shell and the screen switch moved
// to shell/layout.ts and screens.ts). What is left is one controller: route ⇄ state, the
// offline queue, the session and the put-away guard; splitting it further is Task 10's job.
import { LitElement, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { Connexion, type Hass } from './connexion';
import { FileAttente } from './file-attente';
import type { ResumeDerniereFiche } from './ecrans/scanner';
import type { ReadyItem, LookupResult, UniteBase } from './ecrans/fiche';
import type { SessionData } from './ecrans/panier';
import type { ReceiptData } from './ecrans/ticket';
import type { LigneRangement, LigneRangementAutonome, LigneRangementSession } from './ecrans/rangement';
import { renderScreen } from './screens';
import { renderLeaveConfirmation, renderShell, shellStyles } from './shell/layout';
import { appliquerCouleursDeTexte } from './shell/ui/on-color';
import { tokens } from './shell/ui/tokens';
import { TABS, type Ecran, type TabId } from './shell/destinations';
import { Navigator } from './shell/navigation';
import { DEFAULT_SCREEN, parsePath } from './shell/router';
import type { IconName } from './shell/ui/icons';

export type { Ecran } from './shell/destinations';

/** Ce que la bannière et la dernière-fiche affichent : un résumé, pas la
 *  réponse brute de `lookup`. */
function resumeDe(result: LookupResult | null, statut: string, ignores: string[] = []): ResumeDerniereFiche | null {
  if (!result) return null;
  const nom = result.off?.label ?? result.article?.label ?? result.product?.name ?? result.code;
  const marque = result.off?.brand ?? result.article?.brand ?? null;
  const image = result.off?.image ?? result.article?.image ?? null;
  return { nom, marque, image, statut, ignores };
}

/** Un article rapporté seul, hors session : la fiche vient de le créer (ou
 *  de le retrouver) mais aucune ligne serveur n'existe pour lui — c'est le
 *  panneau qui le fabrique, à partir du dernier résultat de `lookup` encore
 *  en main, pour que l'écran de rangement ait un emplacement et une DLC
 *  suggérés comme pour n'importe quelle autre ligne. */
function ligneAutonomeDepuis(result: LookupResult | null, articleId: number, quantite: number,
                              prixUnitaire: number | null): LigneRangementAutonome {
  return {
    source: 'autonome',
    id: `autonome-${crypto.randomUUID()}`,
    article_id: articleId,
    quantity: quantite,
    unit_price: prixUnitaire,
    product_name: result?.product?.name ?? result?.off?.label ?? result?.article?.label
      ?? result?.off?.generic_name ?? 'Article',
    base_unit: (result?.product?.base_unit as UniteBase | undefined) ?? 'piece',
    default_location_id: result?.product?.default_location_id ?? null,
    default_shelf_life_days: result?.product?.default_shelf_life_days ?? null,
    brand: result?.off?.brand ?? result?.article?.brand ?? null,
    image: result?.off?.image ?? result?.article?.image ?? null,
    net_quantity: result?.article?.net_quantity ?? result?.off?.net_quantity ?? null,
  };
}

@customElement('home-stock-panel')
export class PanneauGardeManger extends LitElement {
  @property({ attribute: false }) hass!: Hass;
  @property({ attribute: false }) narrow = false;
  /** Posée par `ha-panel-custom` : `{prefix: '/home-stock', path: '/list'}`.
   *  C'est aussi par elle que revient le bouton Retour du navigateur — HA
   *  écoute `popstate` et nous repasse la route, donc rien à écouter ici. */
  @property({ attribute: false }) route?: { prefix: string; path: string };
  @state() ecran: Ecran = 'scanner';
  @state() pendingCount = 0;
  @state() private session: SessionData | null = null;
  @state() private currentLookup: LookupResult | null = null;
  @state() private lastSheet: ResumeDerniereFiche | null = null;
  /** Articles rapportés seuls, hors session, encore à ranger : rien côté
   *  serveur ne les représente tant qu'ils n'ont pas de lot, donc le panneau
   *  les garde le temps que l'écran de rangement les traite. */
  @state() private enAttenteRangement: LigneRangementAutonome[] = [];
  /** Le dernier refus du serveur, en français — jusqu'à ce qu'on l'accuse
   *  réception ou qu'un nouveau le remplace. Deux sources depuis le lot 7 :
   *  une ÉCRITURE en file refusée (c'est alors déjà le message du serveur),
   *  et une LECTURE que la route a demandée et qui n'a rien rendu (un
   *  `/receipt/<id>` introuvable — voir `chargerTicket`). Le nom garde son
   *  histoire ; la bannière, elle, n'est plus réservée à la file. */
  @state() private queueError: string | null = null;
  /** La cible de navigation en attente de confirmation, quand on quitte le
   *  rangement avec des articles autonomes encore en attente — `null` tant
   *  qu'aucun départ n'est armé (voir `demanderNavigation`). */
  @state() private navigationArmee: Ecran | null = null;
  /** The product of the « manger » screen, set by the item sheet or the
   *  catalogue through `manger-produit`; `null` until one is named, which
   *  the screen then says. */
  @state() private produitAManger: number | null = null;
  /** The batch named with it by the Stock tab's batch sheet; `null` lets
   *  the screen aim at FIFO's. Never in the URL: `/eat/<id>` names the
   *  product only, so a route clears it. */
  @state() private batchToEat: number | null = null;

  private connexion?: Connexion;
  private file?: FileAttente;
  private desabonner?: () => void;

  /** Le dernier `path` déjà appliqué : sans lui, chaque rendu rejouerait la
   *  route et écraserait une navigation faite entre-temps par un événement
   *  métier (`recette-ouverte`, par exemple). Home Assistant repasse un
   *  OBJET `route` neuf à chaque fois qu'il redessine le panneau, même quand
   *  l'URL n'a pas bougé : sans cette comparaison sur la valeur, un simple
   *  changement de thème ramènerait l'utilisateur à l'écran de son URL. */
  private lastAppliedPath: string | null = null;

  /** Every navigation writes the URL through here (push down, replace
   *  sideways, pop up); `lastAppliedPath` is set from what it wrote, so HA's
   *  echo of that route changes nothing. */
  private nav = new Navigator(
    () => this.route?.prefix ?? '/home-stock',
    (screen, path) => {
      if (path !== null) this.lastAppliedPath = path;
      this.ecran = screen;
    });

  /** Shows a screen the route asked for, without writing the URL. */
  private showScreen(screen: Ecran): void {
    this.ecran = screen;
    this.nav.sync(screen);
  }

  willUpdate(changees: PropertyValues): void {
    if (!changees.has('route')) return;
    const path = this.route?.path ?? '';
    // The pop of an unwind lands on an entry about to be replaced: showing
    // it would mount a screen (or arm the put-away guard) for nothing.
    if (this.nav.consumeUnwindEcho(path)) return;
    if (path === this.lastAppliedPath) return;
    this.lastAppliedPath = path;
    this.appliquerChemin(path);
  }

  /** Turns a path handed in by Home Assistant into panel state, through the
   *  put-away guard. */
  private appliquerChemin(chemin: string): void {
    const route = parsePath(chemin);
    // Une route inconnue vaut la racine — mais elle la vaut EN PASSANT PAR LE
    // MÊME GARDE-FOU : c'était le second contournement, aussi silencieux que
    // le premier.
    const cible: Ecran = route ? route.screen : DEFAULT_SCREEN;
    if (this.departARisque(cible)) {
      // On retient le CHEMIN, pas la cible : lui seul porte le paramètre, et
      // le rejouer tel quel évite d'avoir un second endroit qui sait traduire
      // un chemin en état. Sans ça, confirmer un départ vers `/item/<code>`
      // posait l'écran sans jamais faire le `lookup`.
      this.armer(cible, null, chemin);
      // L'URL vient de bouger sous nos pieds (bouton Retour du navigateur,
      // geste système d'Android, URL tapée) et l'écran, lui, ne bouge pas :
      // on repose donc celle du rangement, pour qu'écran et URL ne divergent
      // jamais. `replace`, pas `push` — un départ refusé ne mérite aucune
      // entrée d'historique.
      // The replaced entry keeps what it knew of the one beneath it, which
      // has not moved.
      //
      // NO LOOP, and `lastAppliedPath` is NOT what prevents it: the path we
      // re-post is the put-away one, so the echo Home Assistant sends back
      // parses to `rangement`. The target IS the current screen,
      // `departARisque` is false, nothing re-arms. This lock holds even if
      // HA hands the path back in another form (`/put-away/`, an extra
      // segment); `lastAppliedPath` would only save a render. The test
      // about a route echo naming the put-away screen differently targets
      // exactly this lock, by breaking path equality.
      this.nav.go('rangement', null, { replace: true });
      return;
    }
    if (!route) {
      // `replace` : une route inconnue ne mérite pas une entrée d'historique
      // dans laquelle le bouton Retour viendrait retomber.
      this.nav.go(DEFAULT_SCREEN, null, { replace: true });
      return;
    }
    if (route.legacy) {
      // A pre-four-tabs URL (bookmark, automation): right screen, old path.
      // Rewritten in place, never pushed: the user did not move.
      this.nav.go(route.screen, route.param, { replace: true });
    } else {
      this.showScreen(route.screen);
    }
    this.applyRouteParam(route.screen, route.param);
  }

  /** Chaque écran paramétré range son paramètre là où son composant le lit.
   *  Appelé PAR LA ROUTE seulement : les événements métier
   *  (`recette-ouverte`, `ticket-ouvert`…) posent déjà la donnée eux-mêmes,
   *  et bien mieux que ce qu'un segment d'URL peut en dire — un ticket
   *  arrive en objet complet, un identifiant demande un aller-retour. */
  private applyRouteParam(ecran: Ecran, param: string | null): void {
    if (param === null) {
      // Opened bare from its URL (`/more/receipt`, `/more/eat`): whatever a
      // previous gesture left there is not what this URL names.
      if (ecran === 'ticket') { this.ticketOuvert = null; this.agentTicketConfigure = true; }
      else if (ecran === 'consommation') { this.produitAManger = null; this.batchToEat = null; }
      return;
    }
    if (ecran === 'recette') this.recetteOuverte = Number(param);
    else if (ecran === 'validation') this.repasAValider = Number(param);
    else if (ecran === 'consommation') { this.produitAManger = Number(param); this.batchToEat = null; }
    else if (ecran === 'ticket') void this.chargerTicket(Number(param));
    else if (ecran === 'fiche') void this.chargerFiche(param, false);
  }

  /** `/receipt/12` ne désigne qu'un identifiant : la session, elle, nous
   *  passe le ticket entier. Il faut donc aller le chercher — `ticketOuvert`
   *  est un objet, pas un numéro. */
  private async chargerTicket(id: number): Promise<void> {
    // `agentConfigure` dit si une entité `ai_task` est réglée, ce qui concerne
    // la PHOTO d'un ticket, pas la lecture d'un ticket déjà pris — et aucune
    // route ne le sait, `receipt/get` ne le rend pas. On le repose donc à son
    // défaut : hériter du `false` d'un `ticket-ouvert` précédent cacherait,
    // derrière « aucune entité de lecture n'est configurée », un ticket qui se
    // charge parfaitement.
    this.agentTicketConfigure = true;
    this.ticketOuvert = null;
    try {
      this.ticketOuvert = await this.connexion!.appeler<ReceiptData>(
        'home_stock/receipt/get', { receipt_id: id });
    } catch {
      // Surtout pas un `catch` muet : l'écran resterait vide sans dire
      // pourquoi, et ce lot passe son temps à débusquer des pannes muettes.
      // On le dit par la bannière de l'en-tête, le canal qui existe déjà pour
      // ça — plutôt qu'en reposant l'écran précédent, qui déplacerait
      // l'utilisateur sans expliquer ce qui a échoué juste après qu'il a
      // délibérément demandé CE ticket.
      this.queueError = `Ticket n° ${id} introuvable ou injoignable.`;
    }
  }

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('resize', this.surRedimensionnement);
    // Écoutés sur l'hôte, pas sur chaque enfant : `recette-ouverte` est émis
    // par la liste ET par le planning, et les deux événements remontent
    // (bubbles + composed). Un écouteur ici couvre les deux émetteurs, et
    // rend surtout ces écrans atteignables autrement qu'en câblant chaque
    // parent — c'est ce que fait déjà `manger-produit` au lot 2.
    this.addEventListener('recette-ouverte', this.surRecetteOuverte as EventListener);
    this.addEventListener('valider-repas', this.surValiderRepas as EventListener);
    this.addEventListener('repas-valide', this.surRepasValide as EventListener);
    this.connexion = new Connexion(this.hass);
    this.file = new FileAttente(
      window.localStorage,
      (type, charge) => this.connexion!.appeler(type, charge),
      (_action, message) => { this.queueError = message; },
    );
    this.pendingCount = this.file.size();
    // Rejeu générique de ce qui traînait déjà dans le stockage local (une
    // page précédente, une reconnexion) : aucun appelant précis n'attend le
    // sort d'une action en particulier ici — chaque entrée porte désormais
    // sa propre promesse (voir `FileAttente.ajouter`), donc rien à purger.
    void this.file.rejouer().then(() => {
      this.pendingCount = this.file!.size();
    });
    void this.actualiserSession();
    void this.connexion.abonner(() => {
      // Le panier peut se vider (checkout) ou s'ouvrir depuis un autre
      // appareil pendant qu'on range : la bannière doit suivre.
      void this.actualiserSession();
      this.requestUpdate();
    }).then((desabonner) => {
      // L'élément a pu quitter le DOM pendant que l'abonnement était en vol :
      // disconnectedCallback s'est déjà exécuté et ne sera pas rappelé, donc
      // stocker la fonction ici la laisserait fuiter pour toujours. On s'en
      // sert tout de suite à la place de la garder.
      if (this.isConnected) {
        this.desabonner = desabonner;
      } else {
        desabonner();
      }
    });
    window.addEventListener('online', this.auRetourDuReseau);
    // `manger-produit` peut venir de la fiche comme du catalogue — deux
    // écrans différents, jamais montés ensemble — donc écouté ici, sur
    // l'hôte, plutôt que câblé à chaque enfant qui pourrait l'émettre.
    // Listened to on the panel itself, like `manger-produit`: the receipt
    // is opened from the shopping session, whose emitter is not always a
    // child rendered at that moment.
    this.addEventListener('ticket-ouvert', this.surTicketOuvert as EventListener);
    this.addEventListener('aller-liste', this.surAllerListe);
    this.addEventListener('manger-produit', this.surMangerProduit as EventListener);
    this.addEventListener('consommation-enregistree', this.surConsommationEnregistree);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.desabonner?.();
    this.desabonner = undefined;
    window.removeEventListener('online', this.auRetourDuReseau);
    window.removeEventListener('resize', this.surRedimensionnement);
    this.removeEventListener('recette-ouverte', this.surRecetteOuverte as EventListener);
    this.removeEventListener('valider-repas', this.surValiderRepas as EventListener);
    this.removeEventListener('repas-valide', this.surRepasValide as EventListener);
    this.removeEventListener('manger-produit', this.surMangerProduit as EventListener);
    this.removeEventListener('consommation-enregistree', this.surConsommationEnregistree);
  }

  private auRetourDuReseau = (): void => {
    // Même rejeu générique qu'au démarrage (voir connectedCallback) : ce
    // retour réseau peut faire partir des actions posées par un écran
    // depuis longtemps démonté, personne ne réclamera leur sort — chacune
    // le résout d'elle-même.
    void this.file?.rejouer().then(() => {
      this.pendingCount = this.file!.size();
    });
  };

  /** `session/current` répond `null`, ou l'enveloppe complète
   *  `{session, lines, totals, stores}` — jamais juste `{store}` : c'est
   *  cette enveloppe entière que le panier et le rangement lisent. */
  private async actualiserSession(): Promise<void> {
    try {
      this.session = await this.connexion!.appeler<SessionData | null>('home_stock/session/current');
    } catch {
      // Hors ligne : on garde la dernière bannière connue plutôt que d'en
      // afficher une fausse.
    }
  }

  /** Un code lu (scanner ou clavier) devient une fiche : c'est la commande
   *  home_stock/lookup, jamais une écriture. */
  private surCodeLu = async (evenement: CustomEvent<{ code: string }>): Promise<void> => {
    await this.chargerFiche(evenement.detail.code);
  };

  /** Le `lookup` et l'écran qui va avec. Séparé de l'écouteur parce que la
   *  route `/item/<code>` l'appelle aussi — mais elle, sans repousser une
   *  entrée d'historique pour l'écran où l'on vient déjà d'arriver. */
  private async chargerFiche(code: string, naviguer = true): Promise<void> {
    try {
      const result = await this.connexion!.appeler<LookupResult>(
        'home_stock/lookup', { code });
      this.currentLookup = result;
      if (naviguer) this.nav.go('fiche', code);
      else this.showScreen('fiche');
    } catch {
      this.lastSheet = {
        nom: code, marque: null, image: null,
        statut: 'Connexion indisponible — réessayez.',
      };
      // Un `/item/<code>` que le serveur ne sait pas résoudre n'a rien à
      // montrer : on retombe sur le scanner, où le message ci-dessus
      // s'affiche — en `replace`, pour ne pas piéger le bouton Retour.
      if (!naviguer) this.nav.go('scanner', null, { replace: true });
    }
  }

  /** La fiche a résolu l'article (créé au besoin) et dit ce qu'elle veut en
   *  faire. En session (courses en cours), ajouter au panier ne demande rien
   *  de plus : c'est la file hors-ligne qui l'envoie — c'est tout le sens de
   *  son existence, le rayon d'un magasin est précisément l'endroit où le
   *  réseau lâche. Hors session, l'article vient d'être rapporté seul :
   *  choisir l'emplacement et la DLC revient à l'écran « rangement », vers
   *  lequel on route directement plutôt que de laisser la valeur sur la
   *  bannière du scanner. */
  private surArticlePret = (evenement: CustomEvent<ReadyItem>): void => {
    const { articleId, quantite, prixUnitaire, mode, offDroppedFields } = evenement.detail;
    if (mode === 'panier') {
      // Le refus (s'il y en a un) est déjà annoncé par la bannière French
      // via `surRefus` : cet écran-ci n'a besoin de rien de plus, il ne lit
      // pas le `sort` de `ajouter` — inutile de s'y accrocher pour rien.
      this.file!.ajouter('home_stock/session/add_line', {
        article_id: articleId, quantity: quantite, unit_price: prixUnitaire,
      });
      this.pendingCount = this.file!.size();
      void this.file!.rejouer().then(() => {
        this.pendingCount = this.file!.size();
      });
      this.lastSheet = resumeDe(this.currentLookup, 'Ajouté au panier.', offDroppedFields);
      this.currentLookup = null;
      this.nav.go('scanner');
      return;
    }
    const ligne = ligneAutonomeDepuis(this.currentLookup, articleId, quantite, prixUnitaire);
    this.enAttenteRangement = [...this.enAttenteRangement, ligne];
    this.currentLookup = null;
    this.nav.go('rangement');
  };

  /** L'écran « Courses » vient d'ouvrir ou de clore une session côté
   *  serveur. On relit `session/current` — c'est lui la vérité, pas ce que
   *  le panneau croyait — puis on renvoie au scanner : ouvrir une session
   *  n'a qu'un but, scanner en rayon ; la clore n'en laisse plus aucun. */
  private surSessionChangee = async (): Promise<void> => {
    await this.actualiserSession();
    this.nav.go('scanner');
  };

  /** La fiche ou le catalogue désignent un produit à manger : on le retient
   *  et on bascule dessus — via `demanderNavigation`, pour que quitter un
   *  rangement en attente prévienne d'abord, comme pour toute autre cible. */
  private surMangerProduit = (evenement: CustomEvent<{ product_id: number; batch_id?: number }>): void => {
    this.produitAManger = evenement.detail.product_id;
    this.batchToEat = evenement.detail.batch_id ?? null;
    this.demanderNavigation('consommation', evenement.detail.product_id);
  };

  /** Saved (or queued, offline): the eat screen has said so itself. Back to
   *  whoever opened it, the way the header ← goes: Stock from the batch
   *  sheet, the item sheet or the catalogue from theirs. */
  private surConsommationEnregistree = (): void => {
    this.produitAManger = null;
    this.batchToEat = null;
    this.goUp();
  };

  private surLigneAutonomeRangee = (evenement: CustomEvent<{ id: string }>): void => {
    this.enAttenteRangement = this.enAttenteRangement.filter((l) => l.id !== evenement.detail.id);
  };

  private surRangementTermine = (): void => {
    // La liste s'est vidée d'elle-même (tout a été rangé) : rien à confirmer,
    // mais un départ resté armé d'un geste précédent ne doit pas survivre à
    // un écran qui n'existe plus.
    this.navigationArmee = null;
    this.nav.go('scanner');
  };

  /** Le panier et le rangement écrivent directement dans la file (chacun
   *  leurs propres actions : quantité, prix, suppression, checkout,
   *  store_line…) : c'est ce signal qui tient le compteur affiché à jour,
   *  plutôt qu'un panneau qui devrait connaître le détail de leurs écritures. */
  private surFileChangee = (): void => {
    this.pendingCount = this.file!.size();
  };

  /** Les lignes de la session encore à ranger — vide tant qu'aucune session
   *  n'est en `to_store` (rien à ranger tant qu'on n'est pas passé en
   *  caisse). */
  private get lignesSessionARanger(): LigneRangementSession[] {
    if (!this.session?.session || this.session.session.state !== 'to_store') return [];
    return this.session.lines
      .filter((l) => l.stored_at === null)
      .map((l) => ({ ...l, source: 'session' as const }));
  }

  private get lignesARanger(): LigneRangement[] {
    return [...this.lignesSessionARanger, ...this.enAttenteRangement];
  }

  /** Change d'écran, sauf s'il faut d'abord prévenir : quitter le rangement
   *  alors que des articles autonomes attendent encore les perd pour de bon
   *  — rien côté serveur ne les représente tant qu'ils n'ont pas de lot,
   *  contrairement aux lignes de session qui, elles, survivent dans
   *  `to_store`. Pas de `window.confirm` : ni ses cibles tactiles ni son
   *  contraste ne sont sous notre main, il bloque le fil, ses libellés
   *  suivent la langue du navigateur plutôt que le français de l'appli, et
   *  là où les popups système sont coupées — Fully Kiosk le permet, jsdom
   *  répond « Not implemented » — il rend `undefined`, donc refuse
   *  silencieusement de naviguer plutôt que d'avertir. Même geste à deux
   *  appuis que la suppression d'une ligne : armer, puis confirmer ou
   *  annuler, en boutons, dans l'écran. */
  /** La recette ouverte en vue cuisine, et le repas en cours de validation.
   *  Retenus ici parce que `recette` et `validation` n'ont pas de bouton de
   *  navigation : on y entre depuis une liste ou depuis le planning, comme
   *  `fiche` et `consommation` au lot 2. */
  /** La largeur RÉELLEMENT mesurée : `window.innerWidth >= 1000`, relevée à
   *  chaque `resize`. Mesurée, jamais déduite d'un agent utilisateur — c'est
   *  aussi ce qui la rend vraie hors du panneau Home Assistant, dans le
   *  harnais du vérificateur de rendu, qui ne fournit aucun `narrow`. */
  @state() private largeMesuree = typeof window !== 'undefined' && window.innerWidth >= 1000;

  /** Vrai au-delà de 1000 px de large — sauf si l'hôte affirme être étroit.
   *
   *  Home Assistant fournit `narrow` au panneau depuis toujours et ne s'en
   *  était jamais servi : la barre latérale dépliée sur une tablette large
   *  laisse au panneau bien moins que `innerWidth`, et une mise en page dense
   *  écrasée dans 400 px est pire que la mise en page étroite qu'elle
   *  remplace. L'hôte gagne donc contre la mesure, jamais l'inverse. */
  get large(): boolean {
    return this.largeMesuree && !this.narrow;
  }

  private surRedimensionnement = () => {
    this.largeMesuree = window.innerWidth >= 1000;
  };

  /** The open receipt, and whether a reading entity is set. Opened from
   *  Courses (a new photo, `ticket-ouvert`) or from a row of Plus → Tickets
   *  (`ticket-choisi`, loaded by id). */
  @state() ticketOuvert: ReceiptData | null = null;
  @state() agentTicketConfigure = true;

  private surAllerListe = (): void => {
    this.demanderNavigation('liste');
  };

  private surTicketOuvert = (e: CustomEvent<{ ticket: ReceiptData | null;
                                              agent_configure?: boolean }>): void => {
    this.ticketOuvert = e.detail.ticket;
    this.agentTicketConfigure = e.detail.agent_configure ?? true;
    // `null` when photographing a receipt that does not exist yet: no
    // `/receipt/<id>` names it, so `Navigator.go` leaves the URL alone.
    this.demanderNavigation('ticket', e.detail.ticket?.id ?? null);
  };

  @state() recetteOuverte: number | null = null;
  @state() repasDeLaRecette: number | null = null;
  @state() repasAValider: number | null = null;

  private surRecetteOuverte = (e: CustomEvent) => {
    this.recetteOuverte = e.detail.recipe_id;
    this.repasDeLaRecette = e.detail.meal_id ?? null;
    this.demanderNavigation('recette', e.detail.recipe_id);
  };

  private surValiderRepas = (e: CustomEvent) => {
    this.repasAValider = e.detail.meal_id;
    this.demanderNavigation('validation', e.detail.meal_id);
  };

  private surRepasValide = () => {
    this.repasAValider = null;
    this.demanderNavigation('planning');
  };

  /** Le paramètre de la cible armée, retenu avec elle : sans lui,
   *  confirmer « Quitter quand même » vers `/recipe/12` produirait un chemin
   *  sans identifiant, que `pathOf` refuse. */
  private parametreArme: string | number | null = null;

  /** Le chemin d'URL qui a armé le départ, quand c'est une route qui l'a fait
   *  — `null` pour un geste de l'application. Voir `armer`. */
  private cheminArme: string | null = null;

  /** Vrai quand quitter l'écran courant pour cette cible-là perdrait des
   *  articles rapportés seuls. Partagé par les DEUX portes d'entrée de la
   *  navigation — les gestes de l'application et les routes d'URL — parce
   *  qu'un garde-fou posé sur une seule des deux n'en est pas un. */
  private departARisque(cible: Ecran): boolean {
    return this.ecran === 'rangement' && cible !== 'rangement'
      && this.enAttenteRangement.length > 0;
  }

  /** `chemin` n'est renseigné que pour un départ armé par une ROUTE : c'est
   *  lui qu'on rejouera, parce qu'une route n'a que son chemin pour dire ce
   *  qu'elle veut. Un geste de l'application, lui, a déjà posé sa donnée
   *  (`recetteOuverte`, `ticketOuvert`…) avant d'armer. */
  private armer(cible: Ecran, param: string | number | null,
                chemin: string | null = null): void {
    this.navigationArmee = cible;
    this.parametreArme = param;
    this.cheminArme = chemin;
  }

  /** Changes screen, unless leaving must be confirmed first. The guard arms
   *  BEFORE any navigation: neither the URL, the history nor `ecran` move
   *  until the second tap. The parent of the shown screen is reached by
   *  popping (see `Navigator.go`), so the header back button, closing a
   *  recipe and a validated meal all go up the same way. */
  private demanderNavigation(cible: Ecran, param: string | number | null = null): void {
    if (this.departARisque(cible)) {
      this.armer(cible, param);
      return;
    }
    this.nav.go(cible, param);
  }

  /** A row of Plus → Tickets: load that receipt, and open it. */
  private surTicketChoisi = (e: CustomEvent<{ receipt_id: number }>): void => {
    void this.chargerTicket(e.detail.receipt_id);
    this.demanderNavigation('ticket', e.detail.receipt_id);
  };

  /** The header ←: one level up (to the opener, for a contextual screen),
   *  through the same guard. */
  private goUp = (): void => {
    const parent = this.nav.parentFor(this.ecran);
    if (parent === null) return;
    if (this.departARisque(parent)) this.armer(parent, null);
    else this.nav.back(this.ecran);
  };

  private confirmerNavigation = (): void => {
    const cible = this.navigationArmee;
    const param = this.parametreArme;
    const chemin = this.cheminArme;
    this.navigationArmee = null;
    this.parametreArme = null;
    this.cheminArme = null;
    if (!cible) return;
    if (chemin !== null) {
      // Armed by a ROUTE: the browser had already left this entry and we
      // re-posted the put-away path over it, so the target REPLACES it. The
      // route's parameter is applied by `applyRouteParam`, the one place
      // that reads state from a path; a gesture of the app, below, has
      // already set its own data. No guard here: the second tap lifted it.
      const route = parsePath(chemin);
      const screen = route ? route.screen : DEFAULT_SCREEN;
      this.nav.go(screen, route?.param ?? null, { replace: true });
      if (route) this.applyRouteParam(route.screen, route.param);
      return;
    }
    // Armé par un geste de l'application : l'appelant a déjà posé sa donnée,
    // il ne reste que l'URL et l'écran.
    this.nav.go(cible, param);
  };

  private annulerNavigation = (): void => {
    this.navigationArmee = null;
    this.parametreArme = null;
    this.cheminArme = null;
  };

  /** The bar's badges: one count, on « Courses ». What waits for a gesture
   *  is what was brought back and not put away yet — failing that, the cart
   *  in progress. Never both added: they are different things. */
  private get pastilles(): Partial<Record<TabId, number>> {
    const aRanger = this.lignesARanger.length;
    const enPanier = this.session?.session?.state === 'shopping'
      ? this.session.totals.lines : 0;
    return { shopping: aRanger || enPanier };
  }

  /** The floating Scan button, on the three working tabs (the spec's
   *  structure section): list, stock and shopping. The more tab has nothing
   *  to do with what it would read. */
  private get actionPrimaire(): { icon: IconName; label: string; text: string } | null {
    const offered = this.nav.tabFor(this.ecran) !== 'more' && this.ecran !== 'scanner';
    return offered ? { icon: 'scan', label: 'Scanner un article', text: 'Scanner' } : null;
  }

  /** A tab leads to ITS root, never to the screen one came from: that is
   *  what makes the bar predictable. */
  private surOngletChoisi = (evenement: CustomEvent<{ tab: TabId }>): void => {
    const tab = TABS.find((t) => t.id === evenement.detail.tab);
    if (tab) this.demanderNavigation(tab.root);
  };

  private onErrorAcknowledged = (): void => {
    this.queueError = null;
  };

  static styles = [tokens, shellStyles];

  render() {
    return renderShell({
      current: this.ecran, tab: this.nav.tabFor(this.ecran), hass: this.hass, narrow: this.narrow, large: this.large,
      pending: this.pendingCount, error: this.queueError,
      badges: this.pastilles, action: this.actionPrimaire,
      // The item sheet leaves the screen to the camera: no tab bar. The
      // header stays — `/item/<code>` is a shareable URL and the deliberate
      // target of the leave confirmation, so it needs a way out.
      fullScreen: this.ecran === 'fiche',
      content: renderScreen({
        screen: this.ecran, hass: this.hass, connexion: this.connexion, file: this.file,
        pending: this.pendingCount, large: this.large, session: this.session,
        lookup: this.currentLookup, lastSheet: this.lastSheet,
        linesToStore: this.lignesARanger, productToEat: this.produitAManger,
        batchToEat: this.batchToEat,
        recipe: this.recetteOuverte, recipeMeal: this.repasDeLaRecette,
        mealToValidate: this.repasAValider,
        receipt: this.ticketOuvert, receiptAgentConfigured: this.agentTicketConfigure,
        on: {
          queueChanged: this.surFileChangee, codeRead: this.surCodeLu,
          itemReady: this.surArticlePret, sessionChanged: this.surSessionChangee,
          standaloneStored: this.surLigneAutonomeRangee, putAwayDone: this.surRangementTermine,
          recipeClosed: this.goUp, navigate: (screen) => this.demanderNavigation(screen),
          receiptChosen: this.surTicketChoisi,
        },
      }),
      overlay: this.navigationArmee
        ? renderLeaveConfirmation(this.confirmerNavigation, this.annulerNavigation) : nothing,
      on: {
        tab: this.surOngletChoisi,
        action: () => this.demanderNavigation('scanner'),
        back: this.goUp,
        errorAcknowledged: this.onErrorAcknowledged,
      },
    });
  }

  /** Les références de `hass` qui témoignent d’un changement de THÈME, à la
   *  dernière mesure. Voir `themeAChange`. */
  private empreinteTheme: readonly unknown[] = [];

  /** Home Assistant remplace l’objet `hass` à CHAQUE changement d’état de la
   *  maison — sur la tablette de la cuisine, plusieurs fois par seconde. Or
   *  `appliquerCouleursDeTexte` n’est pas gratuit : il monte une sonde dans
   *  l’hôte et lit son `color` calculé, ce qui force un recalcul de style
   *  synchrone, deux fois (une par paire). Rejouer ça sur chaque état de
   *  lampe était du travail pur perte.
   *
   *  HA, lui, ne remplace `hass.themes` et `hass.selectedTheme` que quand le
   *  thème bouge vraiment : une comparaison de RÉFÉRENCES suffit, et elle ne
   *  coûte rien. `darkMode` est comparé à part parce qu’une bascule
   *  clair/sombre change la valeur sans changer l’objet qui la porte. */
  private themeAChange(): boolean {
    const empreinte = [this.hass?.themes, this.hass?.themes?.darkMode, this.hass?.selectedTheme];
    const change = empreinte.length !== this.empreinteTheme.length
      || empreinte.some((valeur, i) => valeur !== this.empreinteTheme[i]);
    this.empreinteTheme = empreinte;
    return change;
  }

  firstUpdated(): void {
    // Pas dans `connectedCallback` : la sonde de `on-color` a besoin de la
    // feuille adoptée pour résoudre `var(--hs-accent)`, et elle n’existe
    // qu’après le premier rendu.
    appliquerCouleursDeTexte(this);
    // Prend l’empreinte du thème AU MONTAGE : sans ça, le `updated()` du même
    // cycle de vie la verrait vide, la croirait changée, et referait le calcul
    // une seconde fois pour rien.
    this.themeAChange();
  }

  updated(changees: PropertyValues): void {
    // Le thème peut changer sous nos pieds (bascule clair/sombre, changement
    // de thème dans le profil) : HA repasse alors un nouvel objet `hass`. Mais
    // il en repasse un à chaque état de la maison — d’où le filtre.
    // `on-color.ts` ne pose rien s’il ne sait pas lire.
    if (changees.has('hass') && this.themeAChange()) appliquerCouleursDeTexte(this);
  }
}
