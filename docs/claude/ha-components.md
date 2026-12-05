# Composants Home Assistant sur lesquels le panneau peut s’appuyer

Inventaire pour la refonte du panneau (les tâches 7 à 10 n’utilisent que les noms ci-dessous, chacun derrière un repli).
Analyse statique du 2026-12-05 ; la vérification en conditions réelles sur la tablette de cuisine reste à faire.

## Versions

- Home Assistant 2026.11.3, `home-assistant-frontend` 20261028.8 (conteneur de production).
- Source recoupée au tag `20261028.8` de `home-assistant/frontend`.

## Tableau

Colonnes : **direct** = défini quand `/home-stock` est ouvert directement (la tablette de cuisine ;
la seule colonne que cette tablette reçoit). **Lovelace** = défini seulement si `ha-panel-lovelace`
a déjà été chargé dans cette session de page (un tableau de bord visité avant) ; `window.loadCardHelpers`
n’existe que dans ce cas. **jamais** = absent du bundle, ou sur aucun des deux chemins.
`sync` = dans `app.js`, défini avant l’exécution de notre module. `async` = chargé par `ha-sidebar`
(`import()` dans `home-assistant-main.firstUpdated`), qui entre en course avec notre premier rendu :
toujours passer par `whenDefined()`.

| nom | direct | Lovelace | jamais | repli prévu (HTML simple) |
|---|---|---|---|---|
| `ha-button` | sync | oui | | `<button>` |
| `ha-svg-icon` | async | oui | | SVG en ligne `<svg><path d=…>` |
| `ha-icon` | async | oui | | SVG en ligne issu de `@mdi/js` (pas de recherche de chaîne `mdi:`) |
| `ha-icon-button` | async | oui | | `<button>` + SVG en ligne, `aria-label` |
| `ha-spinner` | async | oui | | spinner en CSS, `role="progressbar"` |
| `ha-list-nav` | async | via la barre latérale | | `<nav><ul>` |
| `ha-list-item-button` | async | via la barre latérale | | `<li><button>` |
| `ha-list-base`, `ha-list-item-base`, `ha-ripple` | async | oui | | éléments internes des deux précédents ; ne pas les utiliser directement |
| `ha-menu-button` | — | oui | | `<button>` qui émet `hass-toggle-menu` (bubbles, composed) |
| `ha-icon-button-arrow-prev` | — | oui | | `<button>` + flèche SVG miroir sous `dir="rtl"` |
| `ha-card` | — | oui | | `<section>` avec les variables CSS de carte |
| `ha-checkbox` | — | oui | | `<input type="checkbox">` |
| `ha-check-list-item` | — | oui | | `<label><input type="checkbox">…</label>` |
| `ha-list` (mwc) | — | oui | | `<ul role="list">` |
| `ha-list-item-option` | — | oui | | `<li role="option">` |
| `ha-dialog`, `ha-dialog-header` | — | oui | | `<dialog>` natif + `<header>` |
| `ha-adaptive-dialog`, `ha-bottom-sheet` | — | oui | | `<dialog>` natif, stylé en feuille sur les petits écrans |
| `ha-tab-group`, `ha-tab-group-tab` | — | oui | | boutons `role="tablist"` / `role="tab"` |
| `ha-input` (anciennement `ha-textfield`) | — | oui | | `<label><input>` |
| `ha-input-search` (anciennement `ha-search-input`) | — | oui | | `<input type="search">` |
| `ha-switch` | — | oui | | `<input type="checkbox" role="switch">` |
| `ha-alert` | — | oui | | `<div role="alert">` |
| `ha-expansion-panel` | — | oui | | `<details><summary>` |
| `ha-list-item` (mwc), `ha-list-item-value`, `ha-select`, `ha-textarea` | — | — | oui | `<li>`, `<select>`, `<textarea>` ; seuls les autres panneaux les chargent |
| `ha-md-list`, `ha-md-list-item`, `ha-md-dialog`, `ha-textfield`, `ha-search-input` | — | — | oui | retirés du bundle ; voir les noms actuels ci-dessus |
| `ha-fab` | — | — | oui | `<button>` ; aucun successeur identifié |

`ha-dialog` / `ha-adaptive-dialog` `@consume` des contextes HA ; ils se résolvent dans notre panneau car
les demandes de contexte remontent jusqu’à `home-assistant`, mais cela ne compte que dans la colonne Lovelace.

## Méthode et confiance

- Copié `hass_frontend/frontend_latest/*.js` en lecture seule (`docker exec … tar c`). Découpé chaque chunk
  rspack en modules ; construit le graphe statique des `require(id)` ; repéré le module définissant chaque
  balise (`EM)("tag")`) ; calculé la fermeture statique du module racine de chaque route : entrée de
  l’application 54361, `ha-sidebar` 26401, `ha-panel-custom` 26487, `ha-panel-lovelace` 72678.
- Les fermetures sont vérifiées contre la liste des chunks que rspack émet pour chaque `import()` : chaque
  module de chaque fermeture se trouve dans `app.js` ou dans les chunks propres à la route (0 exception), donc
  aucune arête n’est un artefact du minifieur. Le source concorde : `ha-sidebar.ts` importe `ha-svg-icon`,
  `ha-icon`, `ha-icon-button`, `ha-spinner`, `ha-list-item-button`, `ha-list-nav`.
- `ha-panel-custom` n’apporte rien de visuel. `window.loadCardHelpers` n’est affecté que dans le module
  `ha-panel-lovelace` ; sa cible (module 298) est déjà dans cette fermeture, donc l’appeler ne définit rien de nouveau.
- Non couvert : les éléments chargés sur action de l’utilisateur (more-info, quick bar, toasts). Confiance :
  élevée pour le build analysé, nulle pour toute autre version du frontend. Vérification en conditions réelles
  à faire sur la tablette de cuisine : `customElements.get()` pour chaque ligne, puis le premier `ha-svg-icon`
  (colonne async).
- Scripts : `/root/work/home-stock-redesign/scratch/graph.py`, `check.py`.

## Décision sur le chargement

- `window.loadCardHelpers()` (thomasloven, wiki « PreLoading Lovelace Elements ») : **gardé tel quel, mais inutile
  à l’ouverture directe** — indéfini dans ce cas, donc `primeHaComponents()` ne fait rien sur la tablette ; quand
  il existe, tout ce qui est dans la colonne Lovelace est déjà défini.
- `partial-panel-resolver` `routerOptions.routes[…].load()` (astuce de card-mod / browser_mod) : **rejeté** — API
  privée, cassée sur HA 2026.2.0 (issue lovelace-card-mod #571).
- **Retenu :** le rendu principal est le repli en HTML simple ; `ha-*` est une amélioration progressive via
  `isDefined()` / `whenDefined()` dans `frontend/src/shell/ui/ha-available.ts`.
