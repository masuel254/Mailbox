# MailBox : état du projet (au 9 décembre 2026, version 4.31.4)

## Ce que fait l'appli aujourd'hui

**Mails (Gmail + Free réunis)**
- Reçus : onglets Aujourd'hui / Tous les mails / Envoyés ; filtres Tous, Gmail, Free, Non lus, Suivis (drapeau).
- Aujourd'hui : « En bref » IA en 1 à 4 points courts (tutoiement, noms plutôt qu'adresses, sans doublons), À traiter, agenda du jour, En attente de réponse (glisser pour retirer, « Tout retirer » avec Annuler), rappel d'agenda en attente (ligne « 🔔 … · Voir »). L'écran s'affiche instantanément depuis une copie gardée sur l'iPhone.
- Liste : non lus en gras avec rond jaune (sans cadre), dossier du mail affiché en étiquette, appui long = menu, glissements, sélection multiple, tirer pour actualiser.
- Un mail : barre Archiver, Supprimer, Plus tard (J'attends sur un mail envoyé), Classer, ⋯ Plus (Non lu, Suivre, À faire, Agenda, Toujours garder, Tous ses mails, Bloquer en rouge). Résumer et Réponse IA. Mail dans la corbeille : « Remettre dans la réception ».
- Répondre, À tous, Transférer ; sur un mail envoyé resté sans réponse : **Relancer** (mêmes destinataires, même objet, même adresse d'envoi, texte vide).
- Écrire : barre du haut figée, options d'envoi (accusés, envoyer plus tard, relance si pas de réponse), Cc/Cci, un mail ne part qu'une fois, destinataires proposés d'après les envois, ✨ rédaction IA (consigne, ton, longueur, mettre au propre, autre version, plus court, plus formel, annuler).
- Classer : arborescence (cocher un sous-dossier coche les parents), Réception Gmail / Réception Free, suggestion IA.
- Dossiers : tuiles Tâches, En attente, Suivis, Programmés ; dossiers Gmail et Free ; Entretien (Brouillons, Ménage IA, Bloqués, Indésirables, Corbeille).
- Ménage IA (pubs, promos, codes, colis…), Toujours garder, bloquer, recherche.
- Pièces jointes : **Enregistrer dans Dropbox** (nom daté, dossier proposé d'après le classement, récents, parcourir). Connexion Dropbox faite et validée par Samuel le 4 déc.

**Agenda**
- Google Agenda + TimeTree, vues Jour, **Semaine en frise** (une ligne par jour, jours libres discrets, week-end libre regroupé, bandeau pour les événements sur plusieurs jours), Mois, Liste. Couleurs, rappels sur l'iPhone, anniversaires.
- Actualiser relit TimeTree tout de suite ; copie relue au bout de 3 min ; relecture de fond toutes les 5 min.
- Nouvel événement : lieu Google Maps (chercher, coller le lien). Le formulaire est gardé et rouvert au retour de Google Maps.
- Raccourci iOS « Lieu → MailBox » (nom actuel chez Samuel : « Mailbox ») : Maps › Partager › raccourci → le relais reçoit le lien (`POST /share/loc`) → l'appli remplit le lieu en revenant. Mode d'emploi dans Réglages › Raccourci Google Maps.

**Compteurs**
- Non lus / Tous / pastille de l'onglet Reçus = mails Gmail + Free uniquement.
- Pastille de l'icône = mails + rappels d'agenda pas encore vus ; pastille sur l'onglet Agenda pour les rappels ; tout s'efface en ouvrant l'Agenda.

**Barre du bas iOS** : recalée par `pin()` (js/main.js). Cause trouvée le 7 déc. grâce au diagnostic : au retour d'arrière-plan, iOS garde l'écran visible à la hauteur « clavier » (vh=609 pour ih=956) ; on ne se fie plus à `visualViewport` quand le clavier est fermé. Diagnostic : Réglages › Application › Diagnostic de la barre du bas (journal `pinLog2`).

## À suivre (pas encore confirmé sur le vrai iPhone)

- Anti-arnaque 4.39 : bandeau sur de vrais mails Gmail et Free (Free fournit-il Authentication-Results ? sinon bandeau gris « non vérifiable »), listes chargées sur le VPS.

1. **Raccourci Google Maps** : créé par Samuel le 9 déc. (URL, POST, en-tête Authorization, corps JSON `url` = Entrée du raccourci, reçu depuis Feuille partagée). Premier essai réel pas encore confirmé. Vérifier aussi que le relais a bien été mis à jour (commande Termius).
2. **Dropbox** : connexion OK ; premier enregistrement réel d'une pièce jointe pas encore confirmé.
3. **Barre du bas** (4.30.2) : à confirmer après quelques jours d'usage ; s'il y a un souci, demander la capture du diagnostic.
4. **TimeTree** : deux rendez-vous ajoutés dans TimeTree pour mars 2027 n’apparaissaient pas ; corrigé en 4.30.4 (délai de copie). À confirmer ; sinon, demander une capture du rendez-vous dans TimeTree (type d'événement).
5. Qualité réelle de l'IA (En bref, rédaction) : testée seulement avec une fausse IA.

## Idées évoquées, non faites

- Dropbox automatique selon le dossier de classement (maquette B, refusée pour l'instant).
- Vue Semaine « bandeau des jours + journée » (maquette B, non retenue).

## Dernières versions


- **4.42.0** : lecture compacte (choix A, `compactThread` dans thread.js) : nom et date sur une ligne, « à moi » seul masqué, « ✓ Vérifié » / « Se désabonner » en pastilles (`syncTrustPill`, bandeau vert/gris caché sauf ouvert), barre d'icônes seules + « ✦ IA » (feuille Résumer / Réponse IA / Traduire), « Tous les échanges » dans ⋯ Plus (`#t-conv`).
- **4.41.1** : bandeau anti-arnaque vert ou gris réduit à une ligne fine (titre seul, détail au toucher) ; orange et rouge inchangés.
- **4.41.0** : liste (choix B) : puce dossier (icône + nom du dossier final, parent masqué) ou « Non classé » gris qui ouvre Classer (`folderChips`, `[data-file]`). Classer met la liste à jour tout de suite (`setLocal` labels, `hideGone`, `/inbox?fresh=1`). « Toujours garder » : la conversation ouverte sort entière du spam ; relais : conversations entières sorties du spam et règle Gmail « jamais dans le spam » (`removeLabelIds: SPAM`). Test `fold_sim.py`.
- **4.40.3** : fausse alerte corrigée : liens réécrits par les filtres d'entreprise (Mailinblack, Mimecast, Proofpoint, Barracuda, Safe Links…, `LINK_GUARD`) ne comptent plus comme trompeurs ; l'IA ne peut plus mettre en rouge un correspondant connu et vérifié (orange au plus) et reçoit ce contexte.
- **4.40.2** : adresse de l'expéditeur affichée en entier sous le nom, coupée proprement après les points et tirets (`wb`, `<wbr>`), site en gras.
- **4.40.1** : anti-arnaque plus fin : nom affiché = celui de Samuel avec une autre adresse (rouge), extension inconnue (`TLD_OK`), nom de site sans voyelles, mail pas adressé à Samuel, liens vers hébergements gratuits (`FREEHOST`, ex. storage.googleapis.com), mots de pression en anglais ; 3 indices orange = rouge ; verdict de l'IA « arnaque » ou « douteux » recolore le bandeau.
- **4.40.0** : bouton « ✦ Demander l’avis de l’IA » dans le bandeau anti-arnaque (`trustAI`, relais `POST /ai/trust`, verdict sur/douteux/arnaque, raisons, conseil). Envoyé à Groq seulement sur appui. Mails Free : le relais vérifie lui-même DKIM, SPF (IP du premier « Received » de Free) et DMARC avec `mailauth` (`freeAuth`, cache 500, délai 3,5 s, coupé dans les tests par `FREE_AUTH=0`). Adresse de l'expéditeur : le site après le @ toujours visible, « déjà en contact » sur sa propre ligne.
- **4.39.2** : lecture de l'en-tête d'authenticité corrigée (commentaires « (2048-bit key; unprotected) » retirés avant découpage, SPF aligné via smtp.mailfrom). Contrôle non concluant = gris, plus orange. « Détail technique » (en-tête brut) dans le bandeau déplié.
- **4.39.1** : anti-arnaque moins bavard : « urgent » d'un correspondant ne compte plus (seulement inconnu non vérifié + organisme imité, lien vers un autre site ou Reply-To). Contact connu aussi via le carnet du relais (`/contacts/suggest`, `sent > 0`). Ligne « Free n'a pas transmis de contrôle » quand l'en-tête manque.
- **4.39.0** : anti-arnaque (choix A). `js/trust.js` : `trustCheck` (Authentication-Results SPF/DKIM/DMARC, nom d'organisme vs domaine officiel `TRUST_BRANDS`, Reply-To, liens trompeurs/raccourcis/punycode, mots de pression, contact connu), bandeau `#trust` sous le titre (vert/orange/rouge/gris, dépliable), adresse de l'expéditeur sous le nom (`fromAddrHTML`, domaine en gras, orange si incohérent, toucher = copier). Relais : flux OpenPhish + Phishing.Database téléchargés toutes les 12 h (`PHISH_FEEDS`), `POST /trust/check` ; `/free/message` renvoie `auth`. Test `trust_sim.py`.

- **4.38.0** : visionneuse de pièces jointes (PDF, images) : boutons Enregistrer (feuille de partage iOS, « Enregistrer dans Fichiers » ; `saveToFiles`) et Imprimer (pages rendues envoyées à AirPrint ; `printViewer`, `#print-file`, CSS print), Partager gardé. Test dans `pics_sim.py`.
- **4.37.9** : 4.37.8 annulée à la demande de Samuel (suggestions de nouveau sous la ligne du champ). Ligne « Copie, copie cachée » montrée comme un accordéon : « + Ajouter Copie / Cachée » et « Ouvrir / Masquer » avec la flèche dans un rond.
- **4.37.8** : suggestions (récents, recherche) placées à l'intérieur de la ligne de leur champ (À, Copie, Copie cachée), au-dessus du trait : Samuel croyait que les suggestions de Copie appartenaient à Copie cachée.
- **4.37.7** (relais modifié) : « Récents » = seulement les personnes à qui Samuel a écrit, triées par date de son dernier envoi (plus de correspondants fréquents pour compléter). Relais : date du dernier envoi `ls` par adresse (carnet v3, refait une fois), `/contacts/top` renvoie `lastSent` + les 40 derniers destinataires ; appli : `p.ls`/`p.lsE`, `recentPeople` réécrit.
- **4.37.6** : récents sur deux lignes de pastilles (demande de Samuel) ; « + N » réparé sur iPhone (le toucher faisait perdre la main au champ et refermait la liste : `keepT`/`held()`) ; même prénom deux fois : domaine ajouté (« Françoise · free »).
- **4.37.5** : récents d'Écrire en une seule ligne de pastilles (choix A de Samuel), « + N » déplie la liste complète ; ta propre adresse Gmail n'apparaît plus, même écrite sans point (`mailKey` : Gmail ignore points et « + »).
- **4.37.4** : délai pour annuler un envoi ramené à 5 secondes maximum (demande de Samuel : 10 s trop long). Choix 3 ou 5 s dans Réglages ; toute valeur enregistrée au-dessus est ramenée à 5.
- **4.37.3** : Réponse d'absence déplacée en haut des Réglages (ligne propre sous le guide, état Active / désactivée) ; elle était cachée dans Affichage.
- **4.37.2** : logos de signature Outlook (images cid) remplacés par leur description « Une image contenant… » : bug de la 4.31.5 (le `src="cid:"` échouait aussitôt et le remplacement par le texte alternatif passait avant la récupération). Les cid passent par `data-cid` et ne reçoivent leur `src` qu'une fois récupérés ; descriptions automatiques Outlook jamais affichées. Test dans `pics_sim.py` (mail « Signature Outlook » du faux Free).
- **4.37.1** : Réglages › Relais affiche la version du relais et « ✓ à jour » ou « pas à jour » (comparée à `RELAY_LATEST` dans `js/core.js`, mis à jour par `BUMP_RELAY=1 ./release.sh`). Claude ne peut pas joindre le VPS depuis sa session (réseau filtré) : c'est le moyen de vérifier.
- **4.37.0** (relais modifié) : vague 3 : message éditable mis en forme (`richBody` : div contenteditable dont `value` reste un texte balisé **gras**, _italique_, « • », « texte (lien) » ; envoi multipart/alternative texte + HTML, Gmail et Free `html`) ; barre G / I / Liste / Lien / Modèles (`#c-fmt`) ; modèles (`templateSheet`, LS `templates`) ; brouillons synchronisés avec Gmail (`gBuild`/`gUpload`/`gFlush`, 4 s après la frappe, pièces jointes < 8 Mo, supprimé après envoi ou suppression) et brouillons Gmail listés et repris (`#dr-gm`, `src.gdraft`). Brouillons Free : restent sur l'iPhone. Test `wave3_sim.py`. Tests : lire le message par `$('#c-body').value` (plus un textarea).
- **Audit du 12 déc. terminé** (vagues 4.35 à 4.37). À confirmer sur iPhone : mise en forme (sélection iOS + barre), brouillons Gmail dans les deux sens, réponse d'absence réelle, règles Free.
- **4.36.0** (relais modifié) : vague 2 : réponse d'absence Gmail (`vacationSheet`, `settings/vacation`, bandeau `vacationBanner` sur Aujourd'hui, bouton dans Réglages) ; écran Règles `#/rules` (filtres Gmail lisibles sauf blocages + règles Free `GET /free/rules`, `POST /free/rule/del`), création `ruleSheet` (Dossiers › Règles, Plus › Toujours classer) ; fichiers échangés `#/files/<adresse>` (Gmail has:attachment + Free) depuis « Tous les échanges ». Test `wave2_sim.py`.
- **4.35.0** (relais modifié) : vague 1 de l'audit du 12 déc. (« fais tout ») : mail plus compact (objet 1.12rem, barre d'actions en grille 5 colonnes, IA en pastilles), « Répondre vite » (3 réponses, `quickReplies`), Traduire (`/ai/translate`, proposé si `looksFrench` faux), PDF / Imprimer (`printMail`, CSS print), dates relatives (`relDate`), haut de liste qui se replie en défilant (`hd-min`), « à jour » retiré, « Fermer » dans Écrire, délai d'annulation réglable (`settings.undoSec`, 10 s), encadrés sans pointillés, recherche : récentes + personnes + filtres rapides (`SEARCH_FILT`, `is:unread` compris par Free). Test `wave1_sim.py`.
- **4.34.0** (relais modifié) : destinataires façon Gmail (choix A de Samuel) : pastilles dans À / Cc / Cci, liste sous le champ (avatar, nom avec lettres tapées surlignées, adresse, « 5 envoyés · avant-hier »), « Récents » (5) quand le champ vide est touché, choix au toucher complet (plus d'ajout en faisant défiler). Le textarea d'origine reste caché et sa propriété `value` lit/écrit les pastilles (`addrSuggest`). Relais : le carnet se reconstruit à côté au lieu d'être vidé pendant plusieurs minutes (cause de « rem » qui ne trouvait rien). Tests : lire `$('#c-to').value` par `pg.evaluate` (Playwright ne voit pas la propriété redéfinie).
- **4.33.4** : bandeau « n brouillons en cours » dans Écrire : bouton Supprimer (ou Tout supprimer) à côté de Voir, avec confirmation.
- **4.33.3** : barre du bas disparue après retour d'un mail ouvert par notification : page restée zoomée (la barre est masquée exprès quand c'est zoomé). `maximum-scale=1` dans le viewport (plus de zoom auto en touchant un champ) et dézoom forcé au changement d'écran. À confirmer sur iPhone.
- **4.33.2** (relais modifié) : fichier partagé → notification MailBox « Fichier reçu » ; la toucher ouvre `#/shared` (`openSharedCompose`), nouveau mail avec le fichier joint. Raccourci de Samuel créé et testé (Recevoir depuis Feuille partagée → Obtenir le contenu de l'URL POST Formulaire `file` = Entrée de raccourci, en-tête Authorization). Un raccourci ne peut pas ouvrir une appli web, d'où la notification.
- **4.33.1** (relais modifié) : suggestions de destinataires dans tout le carnet du relais (`GET /contacts/suggest`, début du nom ou de l'adresse, priorité aux gens à qui Samuel écrit), plus seulement les 600 plus fréquents. Mails envoyés ajoutés au carnet aussitôt (`POST /contacts/seen` pour Gmail, dans `/free/send` pour Free). Carnet refait chaque jour (avant : chaque semaine). Copie locale des contacts rafraîchie après 6 h.
- **4.33.0** (relais modifié) :
  - Brouillons : écran `#/drafts` (`renderDrafts`, `draftList`), pastille sur Écrire (`#badge-drafts`), tuile Dossiers › Brouillons (avant : lien vers les brouillons Gmail, que MailBox n'utilise pas), bandeau « n brouillons en cours » dans Écrire. Chaque nouveau mail a son brouillon (`d=` dans l'adresse) ; une réponse se rouvre via sa conversation (`state.resumeDraft`). Pièces jointes non gardées dans les brouillons.
  - Destinataires récents toujours visibles sous « À » (`recentPeople`, `rememberRecent` à l'envoi, LS `recentTo`).
  - Partage de fichiers : iOS ne met pas une PWA dans la feuille de partage. Raccourci « Envoyer avec MailBox » (guide dans Réglages) → `POST /share/file` (multipart, 30 Mo, gardé 2 h chiffré dans `/data/share`) ; l'appli propose le fichier à l'ouverture (`checkSharedFiles`) puis l'ajoute en pièce jointe. Test `drafts_sim.py`.
  - À faire avec Samuel : créer le raccourci sur son iPhone, guidé par ses captures.
- **4.32.1** : conversation, le message le plus récent en haut (ouvert), les plus anciens en dessous. Test `thread2_sim.py` adapté.
- **4.32.0** : choix A de Samuel. Les mails s'ouvrent dans leur mise en page d'origine (`settings.readable` à false, migration unique `layoutA`), passée en sombre comme Gmail (filtre invert + hue-rotate, images ré-inversées) et réduite à la largeur de l'écran (`fitWidth`, zoom mini 0,45). Mode lisible toujours dispo en bas du mail et dans Réglages. Test `layout_sim.py`. À confirmer sur le mail Alamo : ses images n'apparaissaient pas encore en 4.31.7.
- **4.31.8** : Répondre / Relancer : l'ancien mail n'est plus dans la zone de texte. Il est replié sous « Message d'origine » (`quote`, `#c-quote`, `#c-qbox`), nettoyé (`cleanQuoted` : restes [cid:…], descriptions d'images Outlook, lignes vides) et ajouté au texte à l'envoi. Transfert nettoyé aussi.
- **4.31.7** : images Gmail collées dans le mail sans nom de fichier (Content-ID seul) enfin prises en compte (`walkParts`), recherche des cid insensible à la casse. Reste à confirmer sur le mail Alamo ; si ça ne suffit pas, piste suivante : faire passer les images par le relais, comme Gmail.
- **4.31.6** : les styles placés en tête des mails étaient perdus (même en mise en forme d'origine). Le Mode lisible respecte maintenant ce que le mail cache ou montre (`markHidden` : rendu hors écran, éléments masqués retirés) : logos des newsletters visibles, textes techniques cachés (ex. « watermark ») retirés. Test `pics_sim.py`.
- **4.31.5** : photos jointes toujours visibles (en grand sous le message, même quand elles sont marquées « intégrées » sans être dans le texte) ; images en http passées en https ; une image qui ne se charge pas affiche son texte au lieu d'un trou. Test `pics_sim.py`.
- 4.31.4 : écran « Échanges » de nouveau fonctionnel (erreur « contactQ » introduite en 4.31.3).

- 4.31.3 : « Tous les échanges avec » cherche dans tous les dossiers Free (jusqu'à 300 mails) et inclut les mails où la personne est en copie (Gmail et Free).
- 4.31.2 : rappel d'agenda visible (pastille Agenda, ligne dans Aujourd'hui).
- 4.31.1 : un rappel d'agenda ne compte plus comme « 1 non lu ».
- 4.31.0 : Semaine en frise ; raccourci iOS « Lieu → MailBox ».
- 4.30.5 : formulaire d'événement gardé pendant le passage dans Google Maps.
- 4.30.4 : TimeTree relu tout de suite avec Actualiser.
- 4.30.3 : En bref sans doublons.
- 4.30.2 : barre du bas, vraie cause corrigée.
- 4.30.0 : pièces jointes vers Dropbox.
- 4.29.x : refonte après audit (13 points), Relancer, Aujourd'hui lisible.

L'historique complet est dans `git log`.
