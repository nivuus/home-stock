# Refonte du panneau Garde-manger — design

Date : 2026-12-05. Statut : soumis à validation du propriétaire.

## Pourquoi

Trois reproches du propriétaire, qui est aussi le seul utilisateur quotidien :

1. **La navigation casse le retour de Home Assistant sur mobile.** Le geste retour d'Android
   et le bouton retour de l'appli HA déroulent tout l'historique, écran par écran, au lieu de
   remonter au parent. Cause relevée dans le code : `panneau.ts` fait un `history.pushState` à
   chaque déplacement (changement de famille, de pastille, et même la flèche ← de l'en-tête,
   `surRetour` → `demanderNavigation`), donc l'historique est chronologique, jamais
   hiérarchique.
2. **Trop d'écrans, « je ne sais jamais où aller ».** 17 écrans, 4 familles (Courses, Stock,
   Cuisine, Maison), une ligne d'onglets différente par famille.
3. **Le panneau ne se fond pas dans HA.** Coquille maison (`hs-header`, `hs-nav-bar`,
   `tokens.ts`) au lieu de l'en-tête et des composants HA.

Usage réel, dans ses mots : « ajouter les courses, voir ce qui périme, cocher la liste ».
« Ajouter les courses » = **scanner en magasin**, pas remplir la liste.

## Buts

- Quatre onglets fixes en bas : **Liste · Stock · Courses · Plus**. Les trois gestes
  quotidiens sont chacun à un appui.
- Retour hiérarchique, identique entre le geste système, le bouton de l'appli HA et la ←.
- Apparence HA : en-tête HA (☰ via `ha-menu-button`), cartes, listes, feuille du bas, en
  **utilisant au maximum les composants HA** (décision du propriétaire).
- Les courses scannées en magasin entrent **directement en stock** à « Terminer », avec une
  date estimée ; plus d'étape de rangement article par article.

## Non-buts

- **Aucune fonctionnalité retirée.** Planning, recettes, validation de repas, « ce que j'ai
  mangé », piles, équipements, journal, tickets, catalogue, réglages restent, derrière Plus.
- Pas de refonte interne de ces écrans secondaires : ils sont rehabillés (style HA, en-tête de
  sous-page), pas redessinés.
- Pas de tableau de bord Lovelace ni de cartes personnalisées (approche 3 écartée).

## Anti-buts (échec même si « ça marche »)

- Un retour qui repasse par un écran déjà quitté, ou qui fait sortir de HA depuis un détail.
- Un panneau qui s'affiche cassé sur la tablette cuisine parce qu'un composant `ha-*` n'est
  pas chargé (elle ouvre `/home-stock` directement, Chrome 100, Fire 7).
- « Terminer les courses » qui bloque en caisse sur un produit sans emplacement ou sans durée
  de conservation connue.
- Perdre le fonctionnement hors-ligne en magasin (`file-attente.ts`).
- Un texte, un tri ou un format figé sur le français : les libellés affichés restent en
  français comme aujourd'hui, mais dates, nombres et monnaies suivent la locale HA
  (`money.ts`, `nombres.ts`), et aucune logique ne dépend de la langue.

## Approches envisagées

1. **Garder le panneau, refaire sa coquille et sa navigation, rehabiller les écrans** —
   **retenue**, avec la consigne d'utiliser au maximum les composants HA. Garde le scan, la file
   hors-ligne, les tests. Risque : HA charge ses composants à la demande, d'où le mécanisme
   existant `shell/ui/ha-available.ts` (rendu de repli tant que l'élément n'est pas défini).
2. Construire le panneau entièrement sur les composants internes HA — proposée par le
   propriétaire puis abandonnée : pas d'interface publique, absents sur ouverture directe
   (tablette), cassables à chaque version HA. Elle survit sous forme de consigne dans 1.
3. Tableau de bord HA (entité `todo` + cartes) pour le quotidien, panneau pour le reste —
   écartée : scan en magasin et file hors-ligne mal servis par une carte, navigation éclatée en
   deux endroits, à rebours de « je ne sais jamais où aller ».

## Ce qui a été décidé

### Structure (maquettes validées : `structure.html` option A, `onglets.html`)

```
┌──────────────────────────────┐
│ ☰  Garde-manger           ⋮  │  en-tête HA (ha-menu-button : ouvre la barre latérale)
├──────────────────────────────┤
│        contenu de l'onglet   │
│                  [⌸ Scanner] │  bouton flottant sur Liste, Stock, Courses
├───────┬───────┬───────┬──────┤
│ Liste │ Stock │Courses│ Plus │  toujours en bas, toujours les quatre
└───────┴───────┴───────┴──────┘
```

- **Liste** : la liste de courses à cocher (« À acheter », puis « Dans le panier » cochés).
  **Chaque ligne affiche sa quantité** (exigence du propriétaire). Ajout d'un article depuis
  cet onglet. Cocher n'est qu'une marque : **seuls les articles scannés entrent en stock**
  (décision du propriétaire). Un article coché à la main sans être scanné est retiré de la
  liste à « Terminer », sans créer de stock. Un scan en magasin d'un article de la liste le
  coche et décompte sa quantité (« Yaourts 2/8 » tant qu'il en manque) — lecture de « il doit
  y avoir la quantité », à confirmer en relisant.
- **Stock** : champ de recherche ; carte « À consommer vite » (périmé et proche de la
  péremption, triés par date) ; puis une carte par emplacement. Chaque ligne affiche une
  pastille de date ; « ~ » devant = date estimée non vérifiée ; « date ? » = sans date.
  Une carte « À ranger » en tête quand des lignes de courses n'ont pas pu entrer en stock
  (voir plus bas).
- **Courses** : trois états.
  - aucune session : un bouton « Commencer les courses », magasin le plus probable
    présélectionné, changeable ;
  - en magasin : le panier qui se remplit au scan (quantité, prix, total), « Encore sur la
    liste » trié par rayon, bouton « Terminer les courses » ;
  - juste terminé : récapitulatif (articles mis en stock, articles « À ranger », total) et
    bouton **« Photographier le ticket »** (le propriétaire s'en sert). Le ticket est rattaché
    **aux courses qu'on vient de terminer**, par leur identifiant passé explicitement, et non à
    une « session courante » qui n'existe plus ; le rapprochement ticket ↔ panier
    (`apply_receipt`) corrige ensuite les prix des lots créés. Cet état reste affiché jusqu'au
    prochain « Commencer » ou jusqu'à ce qu'on le ferme ; le ticket reste aussi accessible
    depuis Plus → Tickets ;
  - le scan ajoute au panier ; hors session, il ouvre la fiche article (comportement actuel).
- **Plus** : liste groupée façon Paramètres HA — Cuisine (Planning, Recettes, Ce que j'ai
  mangé), Maison (Piles, Équipements), Historique (Journal, Tickets, Catalogue), Réglages.
  Chaque ligne ouvre une sous-page avec ←.
- **Toucher une ligne du Stock** ouvre une feuille du bas (comme une fenêtre d'entité HA) :
  date (estimée, +1 sem, +1 mois, choisir…), « J'en mange », « Jeter », « Déplacer ». Ces
  gestes existent côté serveur : `home_stock/batch/set_best_before`, `home_stock/stock/consume`
  (avec `reason`), service `transfer_batch` (à exposer en websocket s'il ne l'est pas, avec la
  parité service/websocket exigée par `tests/test_surface_parity.py`).
- Large écran (bureau) : même structure ; la barre peut devenir un rail à gauche comme
  aujourd'hui, au choix du constructeur, tant que l'ordre et le nombre d'entrées sont les mêmes.

### Navigation et historique

Niveaux : **onglet** (racine) → **sous-page** (écran de Plus, ou détail : article, recette,
ticket, validation) → éventuellement un détail de sous-page.

- Changer d'onglet **remplace** l'entrée d'historique (`replaceState`), ne l'empile pas.
- Entrer dans une sous-page ou un détail **empile** une entrée (`pushState`).
- La ← de l'en-tête d'une sous-page fait `history.back()` quand l'entrée précédente est son
  parent, sinon remplace par le parent (cas d'une URL ouverte directement). Elle ne pousse
  jamais.
- À la racine d'un onglet, il n'y a pas de ← ; le retour système quitte le panneau, comme
  partout dans HA.
- Les URL restent lisibles et profondes (`/home-stock/stock`, `/home-stock/more/recipes`,
  `/home-stock/recipe/42`…) ; les segments actuels peuvent être conservés ou renommés, avec
  redirection des anciens si une automatisation ou un favori y pointe.
- La table unique `shell/destinations.ts` reste la source de vérité ; elle porte désormais le
  parent de chaque écran au lieu de la famille.
- Le garde-fou existant « des articles rapportés ne sont pas rangés » perd sa raison d'être
  avec la mise en stock directe, sauf pour la carte « À ranger » : le constructeur décide s'il
  survit.

### Mise en stock à « Terminer les courses » (serveur)

- « Terminer » = `checkout` puis, pour chaque ligne du panier, `store_line` avec :
  - emplacement = `default_location_id` du produit ;
  - date = aujourd'hui + `default_shelf_life_days` du produit (déjà appris par
    `_learn_shelf_life`), ou pas de date s'il n'en a pas ;
  - la date est marquée **estimée** sur le lot (nouvelle colonne, migration `m012`), effacée
    dès que la date est confirmée ou changée par `set_best_before`.
- Une ligne dont le produit n'a **pas d'emplacement par défaut** ne peut pas devenir un lot
  (`batch.location_id NOT NULL`) : elle reste non rangée et apparaît dans la carte « À ranger »
  du Stock, où un appui choisit l'emplacement (et l'apprend comme emplacement par défaut).
  Terminer ne bloque donc jamais.
- **Ces restes ne bloquent pas les courses suivantes** (décision de conception, notée comme
  telle, amendée le 2026-12-05 à la revue de la tâche 4) : à « Terminer », la session reste
  `to_store` tant qu'il reste des lignes non rangées, et passe à `done` quand la dernière est
  rangée (fermeture automatique de `store_line`). `ShoppingService.start()` ne refuse plus
  qu'une session `shopping` ouverte : plusieurs sessions `to_store` peuvent coexister, et
  rien ne déplace le blocage de « Terminer » à « Commencer ». « À ranger » = les lignes sans
  `stored_at` des sessions `to_store` ; les lignes d'une session `done` (voyage abandonné par
  `close`) n'y reviennent jamais. Ces restes bloquent la conversion d'unité de leur produit,
  comme toute ligne pas encore rangée. « Terminer » nomme sa session (`session_id`) : un
  rejeu de la file hors ligne ne tombe jamais sur la session ouverte entre-temps.
- La fermeture passe par la logique de `close()` : l'**apprentissage de l'ordre des rayons**
  du magasin y a lieu et ne doit pas être court-circuité par la fermeture automatique de
  `store_line`. Il a lieu UNE fois, à la sortie du magasin (« Terminer », `closed_at` posé) ;
  la fermeture après le dernier reste rangé ne réapprend pas.
- Les **dates estimées ne nourrissent pas l'apprentissage** de la durée de conservation
  (`recent_shelf_lives`) : sinon le défaut s'auto-alimente. Seules les dates confirmées ou
  saisies comptent.
- Cette mise en stock passe par `StockManager`/`shopping.py`, seule voie d'écriture, et reste
  idempotente (`shopping_line:{id}`) pour la file hors-ligne qui rejoue en ordre.
- Faut-il une commande serveur unique (« terminer et ranger ») ou une suite d'appels du
  panneau ? Choix du constructeur ; une commande unique est préférable pour la file
  hors-ligne (une seule écriture à rejouer) et pour l'atomicité.

### Composants HA

Consigne : **utiliser au maximum les composants HA**, avec un repli maison pour chacun tant
qu'il n'est pas défini (mécanisme `ha-available.ts`, déjà en place pour `ha-card` et
`ha-svg-icon`). Candidats : `ha-menu-button`, `ha-icon-button-arrow-prev`, `ha-card`,
`ha-svg-icon`, listes (`ha-md-list`/`ha-list-item` ou leur successeur), `ha-check-list-item`,
cases à cocher, `ha-fab`, feuille du bas / dialogue adaptatif, champ de recherche, onglets.

À faire en premier dans le plan : **inventorier** sur la version HA de production quels
composants existent, sous quel nom, et s'il existe un moyen documenté ou éprouvé de les faire
charger sur ouverture directe de `/home-stock` (la tablette). Ne retenir que ceux qui ont un
repli ; ne jamais conditionner le fonctionnement à leur présence. Les jetons `tokens.ts`
continuent de lire les variables du thème HA (avec repli) pour ce qui reste maison.

## Contraintes

- Tablette cuisine : Chrome 100, Fire 7, ouverture directe ; cible tactile 62 px
  (`--hs-touch`) ; pas de `:has()`, `dvh`, `<dialog>`.
- Fichiers ≤ 500 lignes : `panneau.ts` (907) doit être découpé le long de vraies coutures
  (routage, coquille, état de session), pas aggravé.
- `npm run build` déploie : n'être lancé que pour livrer. Vérifier avec `npm run verifier`.
- Parité service/websocket ; services toujours sous `vol.Schema`.
- Une suite de tests à la fois sur ce serveur (gel mémoire déjà subi).
- PR en Conventional Commits anglais, merge en squash.

## Laissé au constructeur

- Découpage en étapes livrables (suggestion : 1. navigation/historique seule, qui règle le
  retour tout de suite ; 2. coquille et onglets ; 3. Stock et feuille ; 4. Courses et mise en
  stock ; 5. rehabillage des écrans de Plus).
- Noms exacts des segments d'URL, des composants, de la colonne « estimée ».
- Seuil « À consommer vite » (proposition : périmé ou ≤ 3 jours, ou le seuil déjà utilisé par
  les capteurs/événements de péremption s'il existe).
- Choix du magasin présélectionné (proposition : le dernier utilisé).
