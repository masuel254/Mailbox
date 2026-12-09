# MailBox : instructions pour Claude

Lis ce fichier en entier, puis `docs/ETAT.md` (ce qui est fait, ce qui reste), avant toute modification.

## Qui tu aides

- Samuel, propriétaire de l'appli. Il n'est pas développeur : explique simplement, en français, sans jargon.
- Réfléchis et écris toujours en français. Réponses directes et honnêtes, pas de flatterie, pas de tirets cadratins (—), réponses concises.
- Il utilise un iPhone 17 Pro Max sous iOS 27. Ne décris pas des menus iOS de mémoire : guide-le à partir de ses captures d'écran, une étape à la fois.
- Il envoie des captures d'écran d'iPhone. Il demande souvent 2 maquettes avant de coder (« montre maquette ») puis choisit (« A », « B »). Les maquettes se font en dessin dans la conversation, pas dans le code.
- Il fait tout le reste par Claude : modifier, tester, publier. Ne lui demande jamais de taper des commandes, sauf celle de Termius (voir plus bas).

## Le projet

MailBox est une appli web (PWA) pour iPhone, en mode sombre, qui réunit **Gmail** et la boîte **Free** (IMAP), plus un **agenda** (Google Agenda + TimeTree), des contacts, des anniversaires, de l'IA (Groq) et Dropbox.

- Dépôt : `masuel254/Mailbox` (public). Appli : https://masuel254.github.io/Mailbox/ (GitHub Pages, branche `main`, racine).
- Relais : serveur Node sur le VPS OVH de Samuel, https://vps-444b360b.vps.ovh.net/mailbox (Docker, derrière Caddy). Code dans `relay/server.js`.
- Pas d'outil de build : JavaScript tel quel, chargé par `index.html` avec `?v=VERSION`.

### Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | page unique, barre du bas (Reçus, Agenda, Écrire, Contacts, Dossiers) |
| `js/core.js` | version (`APP_VERSION`, `MIN_RELAY`), état, appels Gmail (`api`) et relais (`rapi`), icônes, utilitaires (`askConfirm`, `bulkAddr`, `homeSeg`) |
| `js/main.js` | routeur, démarrage, recalage de la barre du bas iOS (`pin`) |
| `js/list.js` | listes de mails, compteurs (`updateBadge`, `paintCounts`), glissements, Ménage, bloqués |
| `js/today.js` | écran Aujourd'hui (En bref IA, À traiter, agenda du jour, En attente de réponse) |
| `js/thread.js` | lecture d'un mail Gmail ou Free, barre d'actions, pièces jointes |
| `js/reading.js` | actions de lecture (Classer, Réponse IA, Résumer), écran Dossiers |
| `js/compose.js` | écran Écrire / Répondre / Relancer, options d'envoi, IA de rédaction |
| `js/agenda.js` | agenda (jour, semaine en frise, mois, liste), événements, TimeTree, contacts, lieux Google Maps |
| `js/folders.js` | feuilles (Classer en arborescence), guide d'utilisation, En attente, Dropbox (`dbxSheet`) |
| `js/settings.js` | Réglages (comptes, relais, Dropbox, raccourci Google Maps, affichage, diagnostic) |
| `styles.css` | tous les styles ; les ajouts récents sont en fin de fichier, commentés par version |
| `sw.js` | service worker (cache, notifications push, pastille) |
| `relay/server.js` | relais : Gmail (index, envoi), Free IMAP/SMTP, TimeTree, IA Groq, push, Dropbox, rappels |
| `relay/install.sh` | installation / mise à jour du relais sur le VPS |
| `release.sh` | publication d'une version (voir plus bas) |
| `tests/` | faux serveurs (`tests/fake/`) et scénarios Playwright (`*_sim.py`, `smoke.py`) |

## Règles de sécurité (toujours)

- Le dépôt est **public** : jamais de mot de passe, clé, jeton, adresse personnelle ni donnée privée (ex. liste d'anniversaires).
- Les identifiants se saisissent dans les Réglages de l'appli ou sont stockés chiffrés sur le relais. Ne demande jamais à Samuel : mot de passe OVH, mot de passe mail, secret Google, clé Groq, mot de passe TimeTree, code d'accès au relais.
- Rappelle-lui de masquer le code d'accès au relais sur ses captures.
- IA : messagerie personnelle, envoyer des mails à Groq est accepté, mais seulement quand Samuel déclenche l'action lui-même.
- S'il dit « ne publie rien » : prépare et teste sans publier, jusqu'à ce qu'il dise « publie » ou « pousse ».

## « Pousse » / « Publie » : procédure exacte

1. Installer l'environnement de test une fois par session si besoin : `pip install playwright --break-system-packages && playwright install chromium` (le script installe lui-même les dépendances node de `tests/` et `relay/`).
2. Arrêter tout serveur de test resté allumé (sinon faux échecs) :
   `pkill -f "relay/server.js"; pkill -f "fake/"; pkill -f "http.server 8765"; sleep 2`
3. Lancer les tests touchés par la modification : `TEST=nom_sim.py sh tests/run.sh` (ex. `today_sim.py`). Écrire un test pour chaque correction ou fonction nouvelle.
4. Choisir le numéro : correction = `X.Y.Z+1`, fonction nouvelle = `X.Y+1.0`. Dernière version publiée : voir `APP_VERSION` dans `js/core.js`.
5. Publier :
   - appli seule : `./release.sh X.Y.Z > /tmp/rel.txt 2>&1; R=$?`
   - si `relay/` a changé : `BUMP_RELAY=1 ./release.sh X.Y.Z > /tmp/rel.txt 2>&1; R=$?`
   - si l'appli a besoin du nouveau relais pour fonctionner, monter aussi `MIN_RELAY` dans `js/core.js` (rarement nécessaire).
   `release.sh` vérifie la syntaxe, lance `tests/smoke.py`, et met le numéro partout. **Ne pousse que si `R` vaut 0** :
   `[ $R -eq 0 ] && git add -A && git commit -qm "X.Y.Z : résumé en français" && git push -q`
   Ne jamais enchaîner `release.sh ... | tail` puis tester `$?` : c'est le code de `tail`, pas de la publication.
6. Fin de message de commit (deux lignes) : celles demandées par l'environnement Claude Code du moment.
7. Dire à Samuel ce qui a changé, simplement, puis :
   - si le relais a changé, lui donner **toujours** la commande Termius dans un bloc à copier-coller :
     ```
     curl -fsSL https://raw.githubusercontent.com/masuel254/Mailbox/main/relay/install.sh | sudo bash
     ```
   - sinon : « Rien à lancer dans Termius : ferme et rouvre l'app. »

`smoke.py` échoue parfois une fois par lenteur : relancer avant de conclure. `freeonce_sim.py` et `menage_types_sim.py` échouent déjà depuis la 4.29 (environnement de test), pas une régression.

## Habitudes de code

- Commentaires et textes de l'interface en français.
- Garder l'appli rapide : dernier état gardé sur l'iPhone (`LS`) et affiché tout de suite, puis mis à jour.
- Vérifier visuellement avec une capture Playwright (390 × 844, mode sombre) quand l'interface change.
- Mettre à jour le guide d'utilisation (`js/folders.js`, fonction du guide) quand une fonction change.
- Mettre à jour `docs/ETAT.md` (section « Dernières versions » et « À suivre ») à chaque publication.
