# Signaler une vulnérabilité

Ce dépôt est public. Merci de ne pas ouvrir d'issue, de discussion ni de pull
request pour une faille de sécurité : tout y est visible de tous, y compris de
qui voudrait l'exploiter avant qu'elle soit corrigée.

Écrivez à **contact@nivuus.com**, l'adresse publique de l'organisation
[Nivuus](https://github.com/nivuus) sur GitHub. Le signalement privé de GitHub
(onglet **Security**, **Report a vulnerability**) n'est pas activé sur ce
dépôt : ce bouton n'y apparaît pas.

Indiquez :

- la version concernée (le numéro de la release, `vX.Y.Z`) ;
- le problème et les étapes pour le reproduire ;
- l'impact que vous estimez, et ce qu'un attaquant doit déjà contrôler pour
  l'exploiter (un compte Home Assistant, le réseau local, un fichier importé…).

Nous accusons réception sous 72 heures. L'échange reste privé jusqu'à ce qu'une
release corrigée soit publiée.

## Versions supportées

Seule la **dernière release publiée** reçoit des correctifs de sécurité.

Les releases sortent toutes de `main`, sans branche de maintenance : chaque
fusion dans `main` d'un commit `feat`, `fix`, `perf` ou `refactor` publie une
nouvelle version (`vX.Y.Z` dans les
[releases](https://github.com/nivuus/home-stock/releases)). Un correctif n'est
donc jamais reporté sur une version antérieure : il arrive dans la release
suivante, et la mise à jour passe par cette release (`nivuus update home-stock`
sur un serveur Nivuus, ou HACS).

Chaque release porte l'archive `home-stock-X.Y.Z.tar.gz`, son `SHA256SUMS` et
une attestation de provenance de build, vérifiable avec
`gh attestation verify home-stock-X.Y.Z.tar.gz --repo nivuus/home-stock`.

Une copie prise directement sur `main` ou dans une branche n'est pas une
release : son manifeste annonce la version `0.0.0`.

## Périmètre

Couvert par ce dépôt :

- l'intégration Home Assistant `custom_components/home_stock/` : services,
  API websocket, base SQLite, panneau servi par Home Assistant ;
- les imports (Grocy, tickets de caisse) et les appels sortants vers Open Food
  Facts, Open Prices et TheMealDB, côté code de l'intégration ;
- les hooks du package Nivuus (`hooks/`), qui déposent l'intégration dans la
  configuration de Home Assistant ;
- les phrases vocales, les packages YAML et les blueprints livrés ici.

Hors périmètre, à signaler à leurs mainteneurs :

- Home Assistant lui-même, HACS et Grocy ;
- les services tiers interrogés (Open Food Facts, Open Prices, TheMealDB) ;
- le socle `home-manager` et les autres dépôts Nivuus, chacun ayant sa propre
  politique (onglet **Security** du dépôt concerné).
