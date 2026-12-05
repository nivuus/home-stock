# Le panneau (`frontend/src/`) — structure et règles

Index dans `CLAUDE.md`. Refonte de décembre 2026 (spec
`docs/superpowers/specs/2026-12-05-home-stock-panel-redesign-design.md`).

## Navigation : quatre onglets et Plus

- `shell/destinations.ts` est **la** source de vérité : `TABS` (Liste, Stock, Courses, Plus —
  toujours les quatre, jamais masqués) et une destination par écran (`segment` d'URL en
  anglais, libellé en français, `parent`, `param`, `contextual`).
- Sous Plus (`more/<segment>`) : planning, recettes, piles, équipements, journal, tickets,
  **catalogue** (seulement ici) et réglages. `ecrans/plus.ts` en dresse la liste.
- `shell/router.ts` : `parsePath`/`pathOf`, plus les anciens segments (`catalog`, `log`…)
  redirigés en `replace`.
- `shell/navigation.ts` (`Navigator`) : descendre vers un détail **pousse** une entrée,
  le reste **remplace**, remonter **dépile** quand l'entrée du dessous est le parent. Le geste
  retour du système remonte donc la hiérarchie. Chaque écriture d'URL émet
  `location-changed` (convention du frontend HA), puis HA rend `route` au panneau.
- `NavState` (dans `history.state`, survit au rechargement) : `parentPath`, `depth` (entrées
  poussées au-dessus de l'onglet), `parents` (écrans en dessous).
- **Détails contextuels** (scanner, fiche, manger, ticket, recette, validation du repas) : pas
  de parent fixe, celui qui les ouvre devient leur parent (`parents`), ← y revient et l'onglet
  surligné reste le sien. Le `parent` de la table ne sert qu'à l'ouverture directe (planning →
  recette → ← = planning ; recette → validation → ← = recette).
- **Feuilles** (`hs-sheet`) : une entrée d'historique à elles, même URL, état de l'écran marqué
  `overlay` (`Navigator.pushOverlay`, demandé par l'événement `hs-overlay-open` que le panneau
  écoute). Le retour système ferme la feuille sans quitter l'écran ; toute fermeture (Échap, voile,
  écriture, onglet) rend l'entrée. Ni route ni profondeur : une navigation l'ôte d'abord.

## `panneau.ts` et ses contrôleurs (`panel/`)

`panneau.ts` ne garde que la correspondance route ⇄ écran, le `Navigator`, l'abonnement au
résumé, la largeur mesurée et les couleurs de texte du thème. Le reste est en contrôleurs Lit :

- `panel/queue.ts` (`QueueController`) : la file hors ligne unique, son compteur, la bannière
  de refus ; rejoue à la connexion et au retour du réseau.
- `panel/shopping.ts` (`ShoppingController`) : la session ouverte, la course terminée (en
  mémoire seulement), les scans vers le panier, la pastille « Courses ».
- `panel/details.ts` (`DetailsController`) : données des écrans de détail et événements qui
  les ouvrent (`recette-ouverte`, `manger-produit`, `ticket-ouvert`…), écoutés sur le panneau.

`screens.ts` associe l'écran à son élément, `shell/layout.ts` dessine le cadre.

**Téléphone, tablette, ordinateur.** Deux réglages indépendants :
- `large` = largeur **du panneau lui-même** ≥ 1000 px (ResizeObserver ; la barre latérale de HA
  prend 256 px) et HA pas `narrow`. Il règle le contenu : les quatre écrans d'onglet partagent
  `shell/ui/page-styles.ts` (600 px en étroit ; 1040 px en large, cartes du conteneur `.cards`
  sur une grille de deux colonnes, pas des colonnes CSS qui font sauter les cartes quand on coche).
  L'hôte reflète `large` en attribut pour ce CSS.
- `headerTabs` = HA pas `narrow` **et** souris (`(hover: hover) and (pointer: fine)`). Comme
  `hass-tabs-subpage` de HA : onglets texte soulignés dans l'en-tête (`hs-nav-bar top`, slot
  `tabs` de `hs-header`), titre masqué à la racine d'un onglet, gardé sur une sous-page, scan en
  bouton d'icône au bout de l'en-tête. Sinon (téléphone, tablette cuisine tactile en 1024 px) :
  barre basse et bouton flottant « Scanner » nommé.

Les gros écrans sont découpés de la même façon (contrôleurs rendus dans le shadow root de
l'hôte) : `fiche` (+ `fiche-model`, `fiche-conversion`), `journal` (+ `journal-model`,
`journal-corrections`), `catalogue` (+ `catalogue-model`, `catalogue-edition`), `reglages`
(+ `reglages-model`, `reglages-magasins`, `reglages-maintenance`), `stock` (+ `stock-a-ranger`). **Les littéraux de
commande mis en file** (`file.add('home_stock/…'`, ou les enveloppes `ecrire`, `write`, `send`)
restent au point d'appel, en premier argument : `tests/test_offline_queue_contract.py` les
cherche par regex dans tous les `.ts`.

## Langue, nombres, dates

- Rien n'est écrit pour une seule langue : `nombres.ts` (`formatNumber`, `parseNumber`,
  `formatNumberForInput`) suit la locale HA (`hass.locale.language`) dans les deux sens ;
  `parseNumber` accepte la marque décimale de la locale, le « . » là où il n'est pas séparateur
  de milliers, les chiffres de la locale, et refuse `1,5` en anglais, `1.5` en allemand, `0x10`,
  `1e3`. L'argent passe par `money.ts` (devise HA).
- `dates.ts` : une date civile (`YYYY-MM-DD`) se lit et s'écrit en UTC ; un instant du serveur
  (UTC naïf, `_now()`) s'écrit dans le fuseau HA (`hass.config.time_zone`), jamais celui de
  l'appareil. Les écrans reçoivent `locale`, `money` et `timeZone` de `screens.ts`.

## Composants HA : le repli EST le rendu de la tablette

`docs/claude/ha-components.md` fait foi. À l'ouverture directe (tablette cuisine) seuls
existent `ha-button` (sync), `ha-svg-icon`, `ha-icon`, `ha-icon-button`, `ha-spinner`,
`ha-list-nav`, `ha-list-item-button` ; le reste n'arrive qu'après Lovelace, et `ha-md-*`,
`ha-fab`, `ha-list-item`, `ha-select`, `ha-textarea` jamais.

- Enveloppes `shell/ui/hs-*` : rendent l'élément HA s'il est défini (`ha-available.ts` :
  `isDefined`/`whenDefined`, désabonnement au démontage), sinon un repli HTML **qui doit
  ressembler à HA**. `hs-icon` → `ha-svg-icon`, `hs-icon-button` → `ha-icon-button`,
  `hs-spinner` → `ha-spinner`, `hs-card` → `ha-card`, `hs-nav-list` → `ha-list-nav` /
  `ha-list-item-button`, `hs-back-button` → `ha-icon-button-arrow-prev`, `hs-menu-button` →
  `ha-menu-button`. `hs-button` et `hs-sheet` dessinent toujours leur propre élément.
- N'envelopper que ce qui peut réellement être présent. Les champs Lovelace (`ha-input`,
  `ha-checkbox`, `ha-switch`) ne sont pas enveloppés : leur contrat de valeur et d'événements
  diffère du natif.
- Les contrôles natifs (boutons, champs, listes) composent **une seule** feuille :
  `shell/ui/control-styles.ts` (`controlStyles`, règles `:where()` à spécificité nulle,
  classes `hs-primary`/`hs-neutral`/`hs-danger`/`hs-plain`, `hs-field`, `hs-row`,
  `hs-card-content`…). Le danger est une **bordure**, jamais un fond sous du texte
  (`--error-color` à 4,29:1).
- Contraintes Chrome 100 : pas de `:has()`, `dvh`, `inset`, `<dialog>`, `color-mix()`,
  imbrication CSS ; cibles de `--hs-touch` (62 px) ; propriétés logiques.
- Contrastes testés sous HA clair, HA sombre et Graphite (`tests/aides-style.ts` : `THEMES`,
  `variablesSous`) ; `npm run verifier` balaie aussi les écrans secondaires sous chaque palette.

## Commandes websocket et champs ajoutés par la refonte

- `home_stock/session/finish` (course nommée par `session_id`), `session/store_line` (une
  ligne en stock depuis la carte « À ranger »), `session/unstored` (lecture de cette carte),
  `session/last_finished` (photo du ticket après rechargement) :
  `finish_shopping_surfaces.py`, `last_trip.py`.
- `home_stock/session/close` nomme aussi sa course (`session_id` obligatoire, jamais deviné) :
  un rejeu tardif répond pour elle sans clore celle ouverte depuis. `session/remove_line` sert
  aussi au « Retirer » de la carte « À ranger » (`ecrans/stock-a-ranger.ts`) : aucun mouvement,
  et la course passe à `done` quand plus rien n'est à ranger.
- `home_stock/batch/transfer` (« Déplacer », idempotent) : `transfer_surfaces.py`.
- `home_stock/stock/view_settings` (date civile HA + `expiration_alert_days`, pour que
  l'onglet Stock dise ce que disent les capteurs) : `stock_view_surfaces.py`.
- Champs `estimate_best_before` (date = aujourd'hui + durée de conservation apprise, marquée
  estimée, exclusive d'une `best_before` donnée) et `remember_location` (l'emplacement devient
  celui par défaut du produit, jamais sur un rejeu) : `stock_estimate.py`, colonne
  `batch.best_before_estimated` (m012).
