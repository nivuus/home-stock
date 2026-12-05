# Refonte du panneau Garde-manger — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remplacer les 17 écrans en 4 familles par quatre onglets HA (Liste · Stock · Courses · Plus), un retour hiérarchique, et une mise en stock directe à « Terminer les courses ».

**Architecture:** On garde le panneau Lit et son noyau (connexion, file hors-ligne, écrans secondaires). La navigation sort de `panneau.ts` dans un contrôleur dédié qui décide push/replace d'après la table des destinations. Côté serveur, une commande `session/finish` met en stock d'un coup, avec une date marquée « estimée ». Les composants `ha-*` sont utilisés partout où ils existent, toujours derrière le repli de `ha-available.ts`.

**Tech Stack:** TypeScript + Lit 3, vitest/jsdom, rollup ; intégration HA en Python 3.14, SQLite, pytest dans Docker (`scripts/test.sh`, image HA 2026.8.2).

**Spec:** `docs/superpowers/specs/2026-12-05-home-stock-panel-redesign-design.md` — à lire avant toute tâche.

## Global Constraints

- Code, identifiants, commentaires, commits, branches en anglais ; textes affichés en français (règle du dépôt, `CONTRIBUTING.md`). Dates, nombres, monnaies : locale HA via `money.ts` / `nombres.ts`, jamais un format figé.
- Aucun fichier source > 500 lignes. `panneau.ts` (907) doit DIMINUER à chaque phase qui le touche ; `application.py`, `websocket_api.py`, `services.py`, `sensor.py` ne grossissent pas : toute nouvelle surface va dans un module `*_surfaces.py` (modèle : `best_before_surfaces.py`).
- Tablette cuisine : Chrome 100, ouverture directe de `/home-stock`, cible tactile `--hs-touch` (62 px). Interdits : `:has()`, `dvh`, `<dialog>`, `inset`.
- Tout composant `ha-*` est rendu via `isDefined()`/`whenDefined()` de `shell/ui/ha-available.ts` avec un repli maison fonctionnel.
- Parité service ⇄ websocket pour toute écriture nouvelle (`tests/test_surface_parity.py`) ; règles communes dans `validators.py` ; services sous `vol.Schema`, handlers en `partial`/coroutine.
- Écritures du panneau via `FileAttente` avec `idempotency_key` ; le serveur reste idempotent au rejeu.
- `npm run build` DÉPLOIE (écrit `custom_components/home_stock/panel/`) : seulement au dernier pas de chaque phase, bundle commité avec elle. Vérifier avant avec `npm run verifier`.
- Une seule suite de tests à la fois sur ce serveur. Python : `./scripts/test.sh -q tests/<fichier>` ; front : `cd frontend && npm test -- <fichier>` puis `npm run typecheck`.
- Une PR par phase, titre Conventional Commits anglais, merge en squash, depuis une branche tirée de `origin/main`. La PR 1 embarque la spec et ce plan (branche `docs/panel-redesign-spec`).

## Review Focus

1. **URL ouverte directement sur une sous-page** (favori, notification, `/home-stock/recipe/42` sur la tablette) : la ← doit mener au parent sans sortir de HA, et le retour système ensuite quitter le panneau — pas boucler. → test en Tâche 2.
2. **« Terminer » rejoué par la file hors-ligne** après une coupure en caisse : aucun lot en double, aucune ligne perdue. → test en Tâche 4.
3. **Produit sans emplacement ni durée par défaut** au milieu d'un panier : les autres lignes entrent en stock, celle-ci passe « À ranger », la session est close. → test en Tâche 4.
4. **Ticket photographié après « Terminer »**, session déjà `done` : il se rattache à CETTE session et à son magasin. → test en Tâche 5.
5. **Thème sombre / thème Graphite** sur les nouveaux écrans : texte lisible sur l'accent (paires `--hs-accent`/`--hs-on-accent`). → test en Tâche 8.

---

## Phase 1 — Le retour suit la hiérarchie (PR 1, livrable seule)

Règle le reproche n° 1 sur la structure ACTUELLE (4 familles) ; la Phase 3 ne fera que changer la table.

### Task 1: Parents dans la table des destinations

**Files:**
- Modify: `frontend/src/shell/destinations.ts`
- Test: `frontend/tests/shell-destinations.test.ts`

**Interfaces:**
- Produces: `Destination.parent: Ecran | null` (null = racine d'onglet) ; `parentOf(screen: Ecran): Ecran | null` ; `isTabRoot(screen: Ecran): boolean`.

- [ ] **Step 1: Write the failing tests**
  - `parentOf('recette') === 'recettes'`, `parentOf('validation') === 'planning'`, `parentOf('ticket') === 'session'`, `parentOf('fiche') === 'liste'`, `parentOf('consommation') === 'catalogue'`.
  - Les écrans de ligne secondaire ont pour parent la racine de leur famille : `parentOf('journal') === 'catalogue'`, `parentOf('reglages') === 'piles'`.
  - `parentOf('liste') === null` et `isTabRoot(r)` vrai pour chaque `FAMILIES[i].root`.
  - Invariant : en remontant `parentOf` depuis n'importe quel écran on atteint une racine en ≤ 3 pas (pas de cycle).
- [ ] **Step 2:** `cd frontend && npm test -- shell-destinations` → FAIL (`parentOf` absent).
- [ ] **Step 3:** Ajouter `parent` à chaque entrée de `DESTINATIONS` (valeurs ci-dessus ; les racines à `null`), exporter `parentOf` et `isTabRoot`.
- [ ] **Step 4:** Même commande → PASS ; `npm run typecheck` → 0 erreur.
- [ ] **Step 5:** `git commit -m "feat(panel): give every screen a parent in the destination table"`

### Task 2: Contrôleur de navigation (push pour descendre, replace sinon)

**Files:**
- Create: `frontend/src/shell/navigation.ts`
- Modify: `frontend/src/panneau.ts` (retirer `pousserUrl`, `naviguerVers`, `surRetour`, `surFamilleChoisie` au profit du contrôleur)
- Test: `frontend/tests/shell-navigation.test.ts`, `frontend/tests/panneau-routes.test.ts`

**Interfaces:**
- Consumes: `parentOf`, `isTabRoot`, `pathOf`, `parsePath`.
- Produces:
  - `type NavState = { hs: 1; screen: Ecran; parentPath: string | null }` (posé dans `history.state`).
  - `historyModeFor(from: Ecran, to: Ecran): 'push' | 'replace'` — `push` si et seulement si `to` est un descendant strict de `from` ; sinon `replace`.
  - `class Navigator { constructor(prefix: () => string, onScreen: (s: Ecran) => void); go(to: Ecran, param?: string | number | null): void; back(current: Ecran): void; }`
  - `back()` : si `history.state?.hs === 1` et `history.state.parentPath` égale le chemin du parent → `history.back()` ; sinon `replaceState` vers le parent. Jamais de `pushState`. Sur une racine : no-op (la ← n'y est pas affichée).
  - Chaque écriture d'URL est suivie de `location-changed` avec `detail.replace` cohérent (convention HA).

- [ ] **Step 1: Write the failing tests** (`shell-navigation.test.ts`, `history` de jsdom espionné)
  - `historyModeFor('liste','session') === 'replace'` (onglets frères), `('catalogue','liste') === 'replace'` (autre famille), `('recettes','recette') === 'push'`, `('recette','recettes') === 'replace'`.
  - Liste → Magasin → Panier → Catalogue : `history.length` inchangé depuis l'entrée (aucun push).
  - Recettes → recette 12 puis `back('recette')` : `history.back` appelé une fois, `pushState` jamais.
  - **Review Focus 1** : état initial sans `hs` (URL ouverte directement sur `/recipe/42`), `back('recette')` → `replaceState` vers `/recipes`, `history.back` non appelé.
- [ ] **Step 2:** `npm test -- shell-navigation` → FAIL.
- [ ] **Step 3:** Implémenter `navigation.ts` ; brancher `panneau.ts` dessus (le garde-fou du rangement passe par `Navigator.go`, il continue d'utiliser `replace` pour reposer l'URL). Retirer le commentaire `policy: allow-long-file` si `panneau.ts` repasse sous 500 lignes, sinon le garder avec le compte à jour.
- [ ] **Step 4:** `npm test` (toute la suite front) → PASS ; `npm run typecheck` → 0 ; `wc -l src/panneau.ts` plus petit qu'avant.
- [ ] **Step 5:** Vérif manuelle avec `npm run verifier` : naviguer Liste → Magasin → Catalogue → Journal, puis retour navigateur ×1 → sortie du panneau factice (aucun écran intermédiaire).
- [ ] **Step 6:** `npm run build`, commit du bundle : `git commit -m "fix(panel): make back follow the screen hierarchy instead of the visit history"` ; PR 1.

---

## Phase 2 — Mise en stock à « Terminer » (PR 2, serveur seul)

### Task 3: Dates estimées sur les lots

**Files:**
- Create: `custom_components/home_stock/storage/migrations/m012_batch_best_before_estimated.py`
- Modify: `storage/repositories.py` (`BATCH_COLUMNS_SQL`, `insert_batch`, `recent_shelf_lives`), `application.py` (`add_stock` : paramètre seulement), `best_before.py` (`set_best_before`)
- Test: `tests/test_best_before.py`, `tests/test_application.py`

**Interfaces:**
- Produces: colonne `batch.best_before_estimated INTEGER NOT NULL DEFAULT 0` ; `add_stock(..., best_before_estimated: bool = False)` ; `BATCH_COLUMNS_SQL` inclut `b.best_before_estimated` ; `set_best_before` remet la colonne à 0 (date changée, confirmée ou effacée).

- [ ] **Step 1: Write the failing tests**
  - `add_stock(best_before="2026-12-10", best_before_estimated=True)` → lot relu avec `best_before_estimated == 1`.
  - `set_best_before` sur ce lot (même date) → `best_before_estimated == 0`.
  - `recent_shelf_lives` ignore un lot estimé : deux lots confirmés à 7 j + un estimé à 30 j → `[7, 7]`.
  - Migration : une base m011 existante gagne la colonne, lots existants à 0.
- [ ] **Step 2:** `./scripts/test.sh -q tests/test_best_before.py tests/test_application.py` → FAIL.
- [ ] **Step 3:** Migration (modèle : `m011_script_neutral_keys.py`), puis les trois modifications.
- [ ] **Step 4:** Même commande → PASS.
- [ ] **Step 5:** `git commit -m "feat(stock): mark estimated best-before dates and keep them out of shelf-life learning"`

### Task 4: `session/finish` — tout mettre en stock, ne jamais bloquer

**Files:**
- Create: `custom_components/home_stock/finish_shopping.py` (logique, appelle `ShoppingManager`), `custom_components/home_stock/finish_shopping_surfaces.py` (websocket `home_stock/session/finish` + service `home_stock.finish_shopping`)
- Modify: `shopping.py` (`start` : ne refuse plus que `shopping` ; `store_line` : accepte une ligne d'une session `done`), `storage/repositories.py` (`current_session` : seulement `shopping` ; nouveau `unstored_lines`), `__init__.py` (enregistrer les surfaces), `services.yaml`, `translations/*.json`
- Test: `tests/test_finish_shopping.py`, `tests/test_surface_parity.py`

**Interfaces:**
- Produces:
  - `finish_shopping(manager, *, today: date) -> dict` → `{"session_id": int, "stored": [{"line_id", "batch_id"}], "to_store": [line_id, ...], "unticked_removed": int}`.
  - Websocket `{"type": "home_stock/session/finish", "idempotency_key"?: str}` → même dict ; service `home_stock.finish_shopping` avec `supports_response`.
  - `repo.unstored_lines(conn) -> list[dict]` : lignes de sessions `done` avec `stored_at IS NULL`, avec `product_name`, `default_location_id`, `default_shelf_life_days`.
  - Websocket en lecture `{"type": "home_stock/session/unstored"}` → `{"lines": [...]}` (dans `finish_shopping_surfaces.py`).
- Ordre : `checkout` → pour chaque ligne : emplacement = `default_location_id` du produit ; s'il existe, `store_line(best_before=today + default_shelf_life_days or None, best_before_estimated=default_shelf_life_days is not None)` ; sinon la ligne va dans `to_store` → articles de liste cochés à la main (sans `line_id`) passés en `removed_at` → `close()` (apprentissage des rayons inclus). Idempotent : appelé sur une session déjà `done`, renvoie le même résultat sans rien recréer (clés `shopping_line:{id}` existantes).

- [ ] **Step 1: Write the failing tests**
  - Panier de 3 lignes dont une sans emplacement par défaut → 2 lots, `to_store == [id_sans_emplacement]`, session `done`.
  - Produit avec `default_shelf_life_days=5`, `today=2026-12-05` → lot `best_before == "2026-12-10"`, estimé. Produit sans durée → `best_before is None`, non estimé.
  - **Review Focus 2** : deux appels successifs avec la même `idempotency_key` → même `stored`, nombre de lots inchangé.
  - **Review Focus 3** : `start()` réussit juste après un `finish` qui a laissé une ligne `to_store` ; `unstored_lines` la rend ; `store_line(line_id, location_id=…)` la range ensuite.
  - `session/unstored` rend la ligne laissée `to_store`.
  - Un article de liste coché à la main sans scan est `removed_at` après `finish` ; un article scanné l'est aussi.
  - L'ordre des rayons du magasin est appris (même assertion que le test de `close()` existant).
  - Parité : `session/finish` et `finish_shopping` refusent pareil quand aucune session n'est ouverte.
- [ ] **Step 2:** `./scripts/test.sh -q tests/test_finish_shopping.py tests/test_surface_parity.py` → FAIL.
- [ ] **Step 3:** Implémenter. `current_session` ne rendant plus `to_store`, chercher ses appelants (`grep -rn current_session custom_components`) et adapter chacun ; le docstring de `start()` est réécrit pour dire la nouvelle règle.
- [ ] **Step 4:** Même commande → PASS, puis `./scripts/test.sh -q tests/test_shopping.py tests/test_websocket_session.py tests/test_websocket_receipts.py` → PASS.
- [ ] **Step 5:** `git commit -m "feat(shopping): finish a trip by stocking every line with an estimated date"`

### Task 5: Ticket rattaché à une session terminée ; quantité scannée sur la liste ; déplacer un lot

**Files:**
- Modify: `websocket_receipts.py` (`_record`), `shopping.py` (`_check_list_line`), `storage/repositories.py` (`list_items` : `scanned_quantity`), `websocket_stock.py` ou nouveau `transfer_surfaces.py` (websocket `home_stock/batch/transfer`)
- Test: `tests/test_websocket_receipts.py`, `tests/test_shopping.py`, `tests/test_surface_parity.py`

**Interfaces:**
- Produces:
  - `receipt/submit` avec `session_id` : `store_id` lu sur CETTE session, plus sur la courante.
  - `list/items` : chaque item porte `scanned_quantity: float` (somme des lignes de la session ouverte pour ce produit, même unité de base que `quantity`).
  - `_check_list_line` ne coche que quand `scanned_quantity >= quantity` ; `quantity is None` → coché au premier scan (comportement actuel).
  - Websocket `{"type": "home_stock/batch/transfer", "batch_id": int, "location_id": int, "idempotency_key"?: str}` → `{"batch_id": int}`, même validation que le service `transfer_batch`.
- [ ] **Step 1: Write the failing tests**
  - **Review Focus 4** : session A (`store_id=2`) terminée, aucune session ouverte, `receipt/submit` avec `session_id=A` → reçu `session_id == A`, `store_id == 2`.
  - Liste « Yaourts » quantité 8 ; scan de 2 → `scanned_quantity == 2`, non coché ; scans jusqu'à 8 → coché.
  - `batch/transfer` et `transfer_batch` : même refus pour un emplacement inconnu (parité).
- [ ] **Step 2:** `./scripts/test.sh -q tests/test_websocket_receipts.py tests/test_shopping.py tests/test_surface_parity.py` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Même commande → PASS ; puis la suite complète une fois (`./scripts/test.sh -q`, ~14 min, seule).
- [ ] **Step 5:** `git commit -m "feat(shopping): attach receipts to a finished trip, tick list items by scanned quantity, move a batch over websocket"` ; PR 2.

---

## Phase 3 — Coquille HA et quatre onglets (PR 3)

### Task 6: Inventaire des composants HA de production

**Files:**
- Create: `docs/claude/ha-components.md` (inventaire, ≤ 80 lignes) ; lien depuis `CLAUDE.md`.

- [ ] **Step 1:** Avec l'accord du propriétaire (lecture seule dans le conteneur `homeassistant`), relever la version HA et, dans `hass_frontend/frontend_latest/*.js`, la présence de : `ha-menu-button`, `ha-icon-button-arrow-prev`, `ha-card`, `ha-svg-icon`, `ha-md-list`, `ha-md-list-item`, `ha-list-item`, `ha-check-list-item`, `ha-checkbox`, `ha-fab`, `ha-bottom-sheet`, `ha-adaptive-dialog`, `ha-dialog`, `ha-search-input`, `ha-tab-group`. Pour chacun : défini au chargement de `/home-stock` en ouverture directe ? (vérifier dans un navigateur headless contre l'instance, `customElements.get`), et après `primeHaComponents()` ?
- [ ] **Step 2:** Chercher sur le web et dans le dépôt `home-assistant/frontend` une méthode documentée ou éprouvée pour charger ces éléments depuis un panneau custom ; consigner la source et la décision (adoptée / écartée) en une ligne.
- [ ] **Step 3:** Écrire `docs/claude/ha-components.md` : tableau nom → disponible directement / après amorçage / jamais → repli prévu. Les Tâches 7–10 n'utilisent que les composants de ce tableau.
- [ ] **Step 4:** `git commit -m "docs: inventory the Home Assistant components the panel can rely on"`

### Task 7: Table à quatre onglets, en-tête HA, barre du bas

**Files:**
- Modify: `frontend/src/shell/destinations.ts` (`FAMILIES` → `TABS`), `shell/router.ts` (anciens segments redirigés), `shell/header.ts`, `shell/nav-bar.ts`, `panneau.ts`
- Create: `frontend/src/ecrans/plus.ts`
- Test: `shell-destinations.test.ts`, `shell-router.test.ts`, `shell-header.test.ts`, `shell-nav-bar.test.ts`, `frontend/tests/plus.test.ts`

**Interfaces:**
- Produces:
  - `type TabId = 'list' | 'stock' | 'shopping' | 'more'` ; `TABS: ReadonlyArray<{ id: TabId; label: string; icon: IconName; root: Ecran }>` = Liste/`liste`, Stock/`stock`, Courses/`courses`, Plus/`plus`.
  - `Ecran` gagne `'stock' | 'courses' | 'plus'` (écrans des Tâches 8–9 ; d'ici là `stock` rend le catalogue et `courses` la session existante).
  - Parents : `planning`, `recettes`, `consommation` (« Ce que j'ai mangé »), `piles`, `equipements`, `journal`, `ticket`, `catalogue`, `reglages` → `plus` ; `recette` → `recettes` ; `validation` → `planning` ; `fiche` → `stock`.
  - Segments : `list`, `stock`, `shopping`, `more`, puis `more/<segment actuel>` pour les sous-pages ; `parsePath` accepte encore les anciens segments (`catalog`, `log`, `planner`, `batteries`…) et `panneau` les remplace (`replaceState`) par le nouveau chemin.
  - `hs-header` : à la racine d'un onglet, `ha-menu-button` (prop `hass`, `narrow`) à gauche ; sur une sous-page, `ha-icon-button-arrow-prev` qui émet `retour-demande`. Plus de ligne secondaire de famille.
  - `hs-nav-bar` : 4 onglets fixes en bas (rail à gauche si `large`), bouton flottant « Scanner » sur `list`, `stock`, `shopping`.
  - `home-stock-plus` : groupes Cuisine (Planning, Recettes, Ce que j'ai mangé), Maison (Piles, Équipements), Historique (Journal, Tickets, Catalogue), puis Réglages ; émet `ecran-choisi` ; rendu en `ha-md-list` si disponible, sinon liste maison.
- [ ] **Step 1: Write the failing tests** : 4 onglets dans l'ordre ; chaque ancien segment se résout vers le bon écran ; header racine contient un bouton de menu et pas de ← ; header sous-page contient la ← ; `plus` liste exactement 9 entrées, sans doublon avec la barre.
- [ ] **Step 2:** `npm test -- shell- plus` → FAIL.
- [ ] **Step 3:** Implémenter ; retirer `familyScreens`, `hiddenInFamilyNav` et leurs tests devenus sans objet.
- [ ] **Step 4:** `npm test` → PASS ; `npm run typecheck` → 0.
- [ ] **Step 5:** `git commit -m "feat(panel): four fixed bottom tabs under the Home Assistant header"`

---

## Phase 4 — Onglet Stock et feuille de lot (PR 4)

### Task 8: Écran Stock

**Files:**
- Create: `frontend/src/ecrans/stock.ts`, `frontend/src/stock-groupes.ts` (pur : regroupement et tri), `custom_components/home_stock/stock_view_surfaces.py` (lecture `home_stock/stock/view_settings`)
- Test: `frontend/tests/stock-groupes.test.ts`, `frontend/tests/stock.test.ts`, `tests/test_stock_view_surfaces.py`

**Interfaces:**
- Consumes: `home_stock/batches/list` (avec `best_before_estimated`), `home_stock/locations/list`, `home_stock/products/list`, `home_stock/session/unstored` (Tâche 4).
- Produces (serveur) : `{"type": "home_stock/stock/view_settings"}` → `{"expiration_alert_days": int, "today": "YYYY-MM-DD"}` — le seuil de l'entrée (`CONF_EXPIRATION_ALERT_DAYS`, le même que les capteurs) et la date civile du foyer (fuseau HA), pour que « À consommer vite » et les capteurs disent la même chose. Test pytest : la commande rend la valeur des options de l'entrée.
- Produces: `groupesStock(lots, emplacements, aujourdHui: string, seuilJours: number): { aRanger: LigneARanger[]; vite: Lot[]; parEmplacement: { emplacement: string; lots: Lot[] }[] }` — `vite` = périmés + `best_before ≤ aujourdHui + seuilJours`, triés par date ; un lot de `vite` n'apparaît pas aussi dans son emplacement. `pastilleDate(lot, aujourdHui, locale): { texte: string; ton: 'danger' | 'warning' | 'neutre' | 'estime' | 'inconnu' }` — `estime` préfixe « ~ », `inconnu` = « date ? ».
- [ ] **Step 1: Write the failing tests** : regroupement (périmé hier dans `vite`, pas dans « Frigo ») ; lot estimé → `~` ; sans date → `date ?` ; recherche par nom insensible aux accents via `fold.ts` existant ; **Review Focus 5** : sous un thème à accent orange, le contraste de la pastille ≥ 4,5:1 (helper `aides-style.ts`).
- [ ] **Step 2:** `npm test -- stock` → FAIL.
- [ ] **Step 3:** Implémenter ; carte « À ranger » en tête, un appui ouvre le choix d'emplacement → `session/store_line`.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** `git commit -m "feat(panel): stock tab with what expires first and estimated dates marked"`

### Task 9: Feuille de lot

**Files:**
- Create: `frontend/src/ecrans/feuille-lot.ts`
- Test: `frontend/tests/feuille-lot.test.ts`

**Interfaces:**
- Produces: `<home-stock-feuille-lot .lot .emplacements .file>` ; émet `fermee`. Gestes, tous via `FileAttente` : date (estimée / +7 j / +31 j / choisir) → `home_stock/batch/set_best_before` ; « J'en mange » → écran `consommation` existant avec le produit ; « Jeter » → `home_stock/stock/consume` avec `reason: "waste"` (`REASON_WASTE`) ; « Déplacer » → `home_stock/batch/transfer`. Rendu `ha-bottom-sheet`/`ha-adaptive-dialog` si présent dans l'inventaire, sinon panneau maison ancré en bas.
- [ ] **Step 1: Write the failing tests** : chaque geste envoie la bonne commande et la bonne charge ; « Jeter » demande deux appuis (convention du panneau).
- [ ] **Step 2–4:** FAIL → implémenter → `npm test` PASS.
- [ ] **Step 5:** `npm run verifier`, contrôle visuel clair/sombre ; `npm run build` ; commit `feat(panel): batch sheet to fix a date, eat, discard or move` ; PR 4.

---

## Phase 5 — Onglet Courses et Liste (PR 5)

### Task 10: Écran Courses à trois états

**Files:**
- Create: `frontend/src/ecrans/courses.ts` (remplace `session.ts` + `panier.ts` dans la navigation ; les deux fichiers sont supprimés si plus rien ne les importe)
- Modify: `panneau.ts` (le scan pendant une session ajoute au panier sans quitter Courses ; `rangement.ts` et l'écran `rangement` retirés, la carte « À ranger » du Stock les remplace ; le garde-fou « quitter le rangement » disparaît avec lui)
- Test: `frontend/tests/courses.test.ts`, `panneau.test.ts`

**Interfaces:**
- Produces: états `avant` (bouton « Commencer les courses », dernier magasin présélectionné, pastilles des autres) / `en-magasin` (panier, total, « Encore sur la liste » trié par rayon, « Terminer les courses ») / `termine` (récapitulatif `stored`/`to_store`/total, bouton « Photographier le ticket » qui soumet avec `session_id` du résultat de `session/finish`, bouton « Fermer »). « Terminer » → `home_stock/session/finish` via la file.
- [ ] **Step 1: Write the failing tests** : transitions des trois états ; « Terminer » hors ligne → état `termine` en attente, rejoué une fois ; le ticket part avec le `session_id` terminé.
- [ ] **Step 2–4:** FAIL → implémenter → `npm test` PASS.
- [ ] **Step 5:** commit `feat(panel): one shopping tab from start to receipt`.

### Task 11: Liste avec quantités

**Files:**
- Modify: `frontend/src/ecrans/liste.ts`
- Test: `frontend/tests/liste.test.ts`

- [ ] **Step 1: Write the failing tests** : item `quantity 8, scanned_quantity 2` → texte `2/8` (nombres formatés par `nombres.ts`) ; `quantity null` → pas de fraction ; cocher à la main n'envoie que `list/check`.
- [ ] **Step 2–4:** FAIL → implémenter (cases `ha-checkbox`/`ha-check-list-item` si inventoriés) → PASS.
- [ ] **Step 5:** `npm run verifier`, `npm run build`, commit `feat(panel): shopping list shows scanned over needed quantity` ; PR 5.

---

## Phase 6 — Rehabiller les écrans de Plus (PR 6)

### Task 12: Composants HA dans les écrans secondaires

**Files:**
- Modify: `ecrans/planning.ts`, `recettes.ts`, `recette.ts`, `validation.ts`, `consommation.ts`, `piles.ts`, `equipements.ts`, `journal.ts`, `ticket.ts`, `catalogue.ts`, `reglages.ts` ; `shell/ui/` pour toute enveloppe nouvelle (modèle : `hs-card.ts`)
- Test: `frontend/tests/shell-enveloppes.test.ts` + tests existants de chaque écran

- [ ] **Step 1:** Pour chaque composant de l'inventaire marqué disponible, une enveloppe `hs-*` avec repli (test : rendu `ha-*` quand défini, repli sinon, bascule à `whenDefined`).
- [ ] **Step 2:** Remplacer dans les écrans les cartes, listes, boutons et champs maison par ces enveloppes, écran par écran, `npm test -- <écran>` vert après chacun. Aucun changement de comportement : seuls les tests de rendu sont adaptés.
- [ ] **Step 3:** `catalogue.ts`, `fiche.ts`, `reglages.ts` (> 500 lignes) : les découper le long d'une couture réelle en passant (formulaire d'édition, sections de réglages).
- [ ] **Step 4:** `npm test` PASS, `npm run typecheck` 0, `npm run verifier` contrôle visuel sous thème clair, sombre et Graphite.
- [ ] **Step 5:** `npm run build`, commit `refactor(panel): secondary screens use Home Assistant components`, PR 6 ; mettre à jour `CLAUDE.md` (architecture du panneau, nouvelle table, `session/finish`).
