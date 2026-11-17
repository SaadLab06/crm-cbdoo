# CRM SAV CBDOO — appli de Jay (Lot 3)

Ce fichier fige des décisions déjà prises. **Ne les rediscute pas, ne réinvente pas
d'architecture.** Si quelque chose ici te paraît faux, dis-le et attends une réponse.

---

## 1. Ce qu'on construit

Une appli web unique pour Jay, le SAV de CBDOO. Un seul utilisateur.
Environ 15 nouveaux clients par jour. Aucun enjeu de performance.

Jay ne doit **jamais** voir la base ni un outil technique.

Cible : navigateur Chrome, **priorité PC**, mobile plus tard.
Pas de mode hors connexion.

---

## 2. Infrastructure existante — NE PAS Y TOUCHER

Tout ci-dessous tourne en production et fonctionne. Les Lots 1 et 2 sont livrés.

| Élément | Valeur |
|---|---|
| VPS | Hostinger KVM 2, 8 Go, Ubuntu. Hôte `srv1048592.hstgr.cloud` |
| Base | PostgreSQL 16, conteneur `crm-postgres`, base `crm_cbdoo` |
| Port 5432 | lié à `127.0.0.1` — **ne jamais l'exposer sur Internet** |
| Réseau Docker | `root_default` — on joint la base par le nom d'hôte `crm-postgres` |
| n8n | conteneur `root-n8n-1`, 5 workflows en production |
| Traefik | `root-traefik-1`, ports 80/443, résolveur ACME `mytlschallenge` |
| Compose | `/root/docker-compose.yml` (contient traefik, n8n, gotenberg) |
| Secrets | `/root/.env` sur le VPS |
| Domaine du CRM | `crm.srv1048592.hstgr.cloud` → `72.60.213.19`, même hôte que n8n |
| Relevés versés au dépôt | `infra/docker-compose.vps.yml`, `infra/crm-postgres-inspect.txt` |

Les deux relevés datent du 31/07/2026. Ce sont des **copies de référence, elles ne se
déploient pas**. Lis-les avant de proposer quoi que ce soit qui touche à l'infra.

**`crm-postgres` n'est pas dans le compose.** Il a été créé à la main par `docker run`.
C'est volontaire pour l'instant : ça le met à l'abri de toute manipulation du compose.
Ne propose pas de l'y rapatrier.

Relevé du conteneur : image `postgres:16`, volume `crm_data`, `--restart unless-stopped`,
publié sur `127.0.0.1:5432`, **sans `POSTGRES_USER`** — le superutilisateur est donc
`postgres`, valeur par défaut de l'image, et `crm_app` a été créé ensuite, en SQL.

Il est rattaché à **`bridge` *et* `root_default`** : résidu d'un `docker run` sans
`--network`. Aucun autre conteneur n'est sur `bridge`, le risque est nul aujourd'hui, la
correction est reportée à la recréation à froid. **La commande de recréation ne reproduit
pas ce rattachement et n'invente pas de `POSTGRES_USER`.**

**Le VPS héberge aussi** evolution-api (WhatsApp), crawl4ai et gotenberg, sans rapport
avec le CRM. Ne les touche pas.

### Règles absolues

1. **Zéro coût récurrent ajouté.** Aucun service payant, aucun abonnement. Le VPS est
   déjà payé, un conteneur de plus coûte zéro.
2. **Jamais d'identifiants PostgreSQL côté navigateur.**
3. **Ne jamais réouvrir le port 5432.**
4. **Jamais de `docker run` sans `--network root_default`** sur ce VPS : sans ça, le
   conteneur atterrit sur le réseau `bridge` par défaut et devient joignable par
   n'importe quel autre conteneur qui s'y trouve.
5. Tu tournes **sur le Mac, dans ce dépôt**. Tu ne te connectes jamais en SSH au VPS.
   Quand une commande doit être passée sur le VPS, tu l'écris et l'humain la colle
   lui-même, en sachant ce qu'elle fait.
6. **Ne modifie jamais les blocs `traefik` et `n8n` du compose.** Les redémarrer fait
   perdre des webhooks WooCommerce. Un nouveau service **s'ajoute à côté** : Traefik le
   détecte par ses labels, sans redémarrage. Les corrections `SSL_EMAIL`, `api.insecure`
   et `WOO_CK`/`WOO_CS` sont réelles mais **hors périmètre de l'étape 0**.
7. **Ne réutilise pas `${SUBDOMAIN}` ni `${DOMAIN_NAME}`** du `.env` : elles appartiennent
   à n8n et valent `n8n.srv1048592.hstgr.cloud`. Le CRM a ses propres variables.
8. **Ne laisse jamais un `umask` restrictif actif au-delà de la commande qui en a besoin.**
   Enferme-le dans un sous-shell, entre parenthèses :

       (umask 077; printf 'CLE=valeur\n' > /root/crm.env)

   Le `umask` meurt avec le sous-shell et la session retrouve le sien. Laissé actif, il
   s'applique à **tout ce que la session écrit ensuite** — `git pull` compris, qui produit
   alors des fichiers que le conteneur ne peut pas lire, et un `EACCES` au démarrage qui
   ne mentionne ni git ni le `umask`. C'est arrivé le 01/08/2026 : le détail complet est
   dans `infra/build-et-deploiement.md`, section 2 bis.

---

## 3. Architecture retenue

**Un seul conteneur** qui sert à la fois l'API JSON et l'appli React compilée.
Pas de backend d'un côté et de front de l'autre.

Conséquences voulues : une seule origine (pas de CORS), une seule route Traefik, un seul
certificat, une seule chose à redémarrer.

- Node **Active LTS du moment** — vérifie qu'elle n'est pas passée en maintenance avant
  de la retenir, puis **fige le tag complet avec le patch** dans le `Dockerfile` et la
  version dans `engines` du `package.json`
- **Express** pour l'API
- **`pg`** en direct, **pas d'ORM**
- **React + Vite** pour l'appli, build statique servi par Express
- Dockerfile multi-étapes : build Vite, puis image d'exécution minimale
- **Le conteneur tourne en utilisateur non root**
- **L'image est construite sur le VPS** (`build:` dans le compose, depuis un clone de ce
  dépôt). Pas de registre : zéro coût, et surtout le Mac est ARM quand le VPS est x86 —
  construire sur place supprime la question de l'architecture croisée
- Le service est **ajouté** à `/root/docker-compose.yml`, réseau `root_default`

### Le routage

Le nom de départ est **`crm.srv1048592.hstgr.cloud`**. `crm.cbdoo.fr` n'existe pas
encore : le DNS est chez IONOS et l'accès est demandé à un collègue, délai inconnu.
**On ne l'attend pas.**

**La règle ne porte qu'un seul nom aujourd'hui** — celui qui résout :

    rule=Host(`crm.srv1048592.hstgr.cloud`)
    # Le jour où crm.cbdoo.fr existera (dig +short doit répondre 72.60.213.19),
    # remplacer par :
    # rule=Host(`crm.srv1048592.hstgr.cloud`) || Host(`crm.cbdoo.fr`)
    # Traefik demandera le second certificat tout seul, sans interruption.
    # NE JAMAIS mettre dans la règle un nom qui ne résout pas encore.

Pourquoi cette dernière ligne : le résolveur est en **TLS-ALPN-01**, donc Let's Encrypt
doit joindre le 443 **à l'adresse où le nom résout**. Sur un nom inexistant, la validation
échoue et Traefik réessaie en boucle — et Let's Encrypt plafonne les validations ratées à
**5 par heure et par nom**. On passerait le déploiement à chercher pourquoi le certificat
ne sort pas, dans un journal saturé d'erreurs, pour un nom dont on n'a même pas besoin.

Le jour venu, il n'y a **rien à restructurer** : on ajoute le second `Host()`, Traefik
demande le certificat de son côté. La bascule est documentée dans `infra/`, **avec la
vérification `dig` comme prérequis explicite**, pas comme recommandation.

Le routeur écoute sur **`websecure` seul**. Inutile de reprendre le `web,websecure` de
n8n : la redirection 80 → 443 est déjà globale sur l'entrypoint `web` dans le compose.

Deux contraintes lues dans `infra/docker-compose.vps.yml` :

- `--providers.docker.exposedbydefault=false` → **`traefik.enable=true` est obligatoire**
  sur le nouveau conteneur, sinon Traefik l'ignore en silence.
- Le résolveur `mytlschallenge` est en **TLS-ALPN-01** (`acme.tlschallenge=true`), pas en
  HTTP-01. L'émission se fait sur le 443. n8n détient déjà un certificat valide sur cet
  hôte : la chaîne ACME fonctionne, le seul prérequis est que le nom résolve.

### Pourquoi pas autre chose

Ces pistes ont été examinées et écartées. Ne les repropose pas.

- **Webhooks n8n en guise d'API** : 15 à 25 endpoints construits à la souris, sans
  versionnement ni diff, session à bricoler dans des nœuds Code, données clients
  journalisées dans l'historique d'exécutions, et couplage de l'appli aux montées de
  version n8n — alors qu'on a justement cloisonné les workflows pour éviter ça.
- **PostgREST** : authentification par rôles PG et RLS, trop difficile à déboguer seul.
- **Supabase auto-hébergé** : huit conteneurs de plus sur une machine qui en a déjà neuf.

### Règle de code non négociable

**Toutes les requêtes SQL sont paramétrées (`$1, $2, …`). Jamais de concaténation de
chaînes.** Les workflows n8n concatènent avec une fonction d'échappement maison ; c'est
audité et sain là-bas, mais n8n ne reçoit pas de saisies de formulaire. L'appli, si.

### Règle d'ordre de déclaration — apprise en production

**Toute constante interpolée dans un fragment SQL de niveau module doit être
déclarée dans le bloc de constantes en tête de fichier, avant la première
route.**

Un fragment SQL de niveau module — `const SQL_MESSAGES = \`… ${SQL_ETAT_SMS} …\`` —
est évalué **au chargement du fichier**, pas à l'appel d'une route. En ESM, un
`const` n'est pas remonté comme une fonction : entre le début du module et sa
ligne de déclaration il est dans sa **zone morte temporelle**.

Le symptôme, à reconnaître immédiatement :

    ReferenceError: Cannot access 'SQL_ETAT_SMS' before initialization

Le conteneur reste en **`Restarting`** — le processus meurt au démarrage, Docker
le relance, la boucle s'installe — et **l'appli est hors service**, pas dégradée.
C'est arrivé le 07/08/2026 au déploiement de l'onglet Téléphone.

Deux pièges qui vont avec :

- **Ne jamais dupliquer une constante pour résoudre un ordre.** L'état d'un SMS
  s'écrit à un seul endroit ; c'est la déclaration qui remonte, jamais une copie
  qui descend.
- **Un usage dans un gestionnaire de route ne prouve rien.** `SQL_FENETRE_SMS`
  était utilisée 377 lignes avant sa déclaration et ne tombait pas, uniquement
  parce que ses usages étaient lus à la requête. Elle serait tombée à l'identique
  au premier fragment de module qui l'aurait interpolée. Les deux ont été
  remontées ensemble.

`node --check` **ne voit pas** cette erreur : il valide la grammaire, pas l'ordre
d'exécution. Le contrôle qui l'attrape est `npm run verifier`, obligatoire avant
tout `git push` de déploiement — voir `infra/build-et-deploiement.md`,
section 2 ter.

### Règle d'interface non négociable

**Ce qui ajoute est toujours disponible. Ce qui peut détruire demande un geste explicite.**

Un champ qui ne fait qu'ajouter une ligne — la note après appel — reste ouvert en
permanence, sans bouton pour le déplier : la friction y coûte une information perdue, et
une note non prise est toute la valeur du CRM perdue. Un bloc dont une fausse manœuvre
**écrase** une donnée — `note_sav`, `aime`, `evite` — est en lecture seule par défaut,
derrière un bouton `Modifier`.

Ce n'est pas une préférence esthétique, c'est le même classement par coût de l'erreur que
l'ordre des blocs de la fiche. Effacer par inadvertance un `evite` pendant un appel fait
disparaître l'information qui empêchait de dire une bêtise, **et personne ne s'en
aperçoit**. Ajouter une note de trop ne coûte rien.

Corollaire, valable partout : quand une écriture peut échouer, **la saisie de Jay ne
disparaît jamais**. Un doublon visible vaut mieux qu'une perte invisible.

---

## 4. Base de données

Le dump du schéma est dans `db/schema.sql`. **Lis-le avant d'écrire la moindre requête.**

11 tables, 3 vues, 2 fonctions. Toutes détenues par `postgres`.

`clients`, `commandes`, `lignes_commande`, `interactions`, `taches`, `renvois`,
`retours`, `demandes_chronopost`, `evenements_woo`, `evenements_tasker`, `sms_sortants`.

Vues : `vue_appels_tasker`, `vue_appels_rattaches`, `vue_crm`.
Fonctions : `identifier_appelant(text)`, `prochain_sms_a_envoyer()`.

### Rôles

- `postgres` — propriétaire de tout. N'est pas utilisé par les applications.
- `crm_app` — utilisé par n8n. A tous les droits sur toutes les tables. **Ne le modifie
  pas, ne le réutilise pas pour l'appli.**
- `crm_web` — **à créer**, c'est le rôle de l'appli.

`crm_web` reçoit, dans `db/grants.sql` :

- `SELECT` sur les 11 tables et les 3 vues
- `INSERT, UPDATE` sur `clients`, `taches`, `interactions`
- `INSERT, UPDATE, DELETE` sur `retours` **et** `renvois` — les deux seules
  tables avec `DELETE`
- `INSERT` seul sur `sms_sortants` (n8n gère `pris_le` et `envoye_le`)
- `USAGE` sur les séquences correspondantes
- **aucun `DELETE`, nulle part — à deux exceptions nommées près : `retours`
  et `renvois`.** La règle protège des cascades au départ de `clients` ;
  ces deux tables sont des lignes **feuilles** tenues à la main par Jay
  dans l'appli, seule écrivaine (aucune table ne les référence, sauf
  `renvois_etiquettes` en `ON DELETE CASCADE` depuis la migration 037 : effacer un
  renvoi efface son étiquette transporteur, rien d'autre ; l'import
  Sheet des renvois était un one-shot terminé), et une erreur de frappe
  doit pouvoir être effacée — derrière une confirmation explicite à
  l'écran. Ce n'est **pas** un assouplissement général : toute nouvelle
  demande de `DELETE` se justifie ligne à ligne, comme ces deux-là. Le
  raisonnement complet est dans `db/grants.sql` (sections 6 bis et 6 ter).

`grants.sql` doit être **rejouable sans effet de bord**. Aucune règle
`ALTER DEFAULT PRIVILEGES` n'est posée pour `crm_web` : c'est délibéré, il ne reçoit que
ce qu'on lui accorde explicitement. Toute migration créant un objet doit donc être
suivie d'un rejeu de `grants.sql`.

**`grants.sql` ne contient aucun mot de passe.** Il crée le rôle `LOGIN` mais sans
authentifiant : `crm_web` est donc inutilisable tant que l'humain n'a pas posé son mot de
passe lui-même, par un `ALTER ROLE` documenté dans `infra/`. Un rejeu du fichier ne
l'écrase pas.

Si une fonction `SECURITY DEFINER` est créée un jour : `EXECUTE` est accordé à `PUBLIC`
par défaut en PostgreSQL. Il faut `REVOKE ... FROM PUBLIC` puis `GRANT ... TO crm_web`.

**Mais ne touche pas aux deux fonctions existantes.** Ni `identifier_appelant(text)` ni
`prochain_sms_a_envoyer()` n'est `SECURITY DEFINER`, et **`crm_app` n'a aucun `GRANT
EXECUTE` explicite** : il ne les appelle que grâce au `PUBLIC` par défaut, les règles
`ALTER DEFAULT PRIVILEGES` posées pour lui ne couvrant que les tables et les séquences,
jamais les fonctions. Un `REVOKE ... FROM PUBLIC` sur `prochain_sms_a_envoyer()`
**couperait le canal SMS en production**. `crm_web` hérite du même `PUBLIC`, mais l'appel
échoue de lui-même faute d'`UPDATE` sur `sms_sortants` : c'est suffisant, ne durcis rien.

### Pièges vérifiés dans les données — à respecter

**Clés étrangères hétérogènes.** `interactions`, `taches` et `retours` sont en
`ON DELETE CASCADE` ; `commandes` et `renvois` en `ON DELETE SET NULL`. Une suppression
de fiche client détruit donc silencieusement les unes et orpheline les autres.
**L'appli n'a aucun droit `DELETE`, et c'est pour cette raison** — hors
l'exception nommée `retours` (voir les rôles ci-dessus), qui ne touche pas ces
cascades : supprimer un retour n'entraîne rien, rien ne référence cette table.

**`retours` est saisie entièrement à la main par Jay** — aucune API
transporteur, aucun workflow n8n, l'appli est le seul écrivain. `produit`
(texte libre, les poids s'y écrivent) et `date_retour` (la date **choisie par
Jay**, distincte de `cree_le`) viennent de la migration 003 : nullables en
base, **exigées par le serveur** à la création. `statut` est une liste fermée
tenue en liste blanche côté serveur, **sans `CHECK` en base** (délibéré) :
`Retour programmé`, `En transit retour`, `Reçu à l'entrepôt`, `Jamais reçu` —
apostrophe droite. `commande_id` est une **vraie clé étrangère** vers
`commandes(id)` : le formulaire propose les commandes de la fiche choisie
(`numero_affiche` visible, `id` stocké), jamais un numéro tapé à la main.
`client_nom` (migration 004) porte le nom **en texte libre** quand aucune
fiche n'est rattachée — le cas le plus fréquent (~6 % de rattachement mesuré
sur les mails). **Exclusif avec `client_id`, normalisé par le serveur** : une
fiche rattachée gagne et met le nom libre à NULL ; les deux peuvent être
nuls. À l'écran, nom de fiche en gras, nom libre en italique maigre.

**Retours venus de LUMECAV : la seule exception à « saisie à la main »**
(migration 034, 14/11/2026). Un colis retour photographié à l'entrepôt
LUMECAV arrive seul dans `retours`, créé par **le relevé périodique du
serveur** (toutes les 2 minutes, il appelle le CRM LUMECAV ; LUMECAV
n'appelle jamais, aucun n8n). Ces lignes portent `lumecav_retour`
(« SAV 12 », **UNIQUE : la clé d'idempotence du relevé**) et les autres
colonnes `lumecav_*` ; elles sont NULL sur un retour saisi par Jay.
`transporteur` est devenu **nullable** pour elles seules : LUMECAV ne le
saisit pas, le serveur l'exige toujours à la création manuelle.
`commande_id` n'est posé que si le CRM connaît la commande ; sinon le numéro
lu sur l'étiquette reste dans `lumecav_commande`, affiché tel quel. Les
photos sont **copiées dans la base** (`retours_photos`, `retour_id` sans FK :
`retours` reste une table feuille). **Aucun mouvement de stock** pour ces
retours : le stock se compte une fois, dans le CRM LUMECAV ; `lignes` y est
toujours NULL, le statut est figé et la ligne ne se supprime pas (409). La
décision de Jay (`lumecav_decision`) est écrite **avant** d'être envoyée, et
retentée par le relevé tant que `lumecav_decision_envoyee_le` est NULL :
même règle que partout, la base d'abord, jamais de rollback. Contrat, mise
en ligne et essais : `infra/retours-lumecav.md`.

**`mouvements_sav.lumecav_le` et `lumecav_erreur`** (migration 035,
16/11/2026). Le même relevé envoie au CRM LUMECAV **toutes** les lignes de
`mouvements_sav` créées depuis `CRM_LUMECAV_MOUVEMENTS_DEPUIS` (absente :
rien ne part, pas d'historique), sans tri : c'est LUMECAV qui décide quoi
compter (remplacements de Jay). La charge est celle du webhook n8n
`crm-stock-mouvement`, à l'identique (`chargeMouvementStock()`). 200 :
`lumecav_le` ; 400 : `lumecav_erreur`, plus d'envoi ; le reste : rien, le
tour suivant reprend. **Indépendant de `envoi_statut`** et du flux vers
`stock_cbdoo`, qui ne changent pas, comme l'écran de Jay.

**`renvois` : le CRM écrit, il ne lit jamais le Sheet** (migration 006,
appliquée hors dépôt puis versée pour la trace). La table porte 1 432
lignes importées du Google Sheet « Renvois » par un one-shot n8n à
déclencheur manuel, terminé — **l'appli est désormais la seule écrivaine**,
et chaque écriture est répercutée vers le Sheet par trois webhooks n8n
(`CRM_WEBHOOK_RENVOI_CREER` / `_MODIFIER` / `_SUPPRIMER`, variables
obligatoires au démarrage ; même secret `CRM_SECRET_WEBHOOK_MAIL` et même
délai que les mails). **La base d'abord, le Sheet ensuite, jamais de
rollback** : un échec du relais laisse la ligne en base et l'écran avertit
Jay (`sheet_ok: false`) — une donnée en base sans son reflet dans le Sheet
vaut mieux qu'une saisie perdue. n8n retrouve la ligne du Sheet par la
paire (commande, date) **d'avant** modification — le serveur lit les clés
avant chaque UPDATE et DELETE. Une modification faite directement dans le
Sheet ne remonte jamais, c'est assumé.
`commande_numero` est du **texte libre sans FK** — délibérément pas le
modèle de `retours.commande_id` : le Sheet ne connaît pas `commandes.id`.
`transporteur` est libre aussi (le Sheet y range parfois des notes).
`client_nom` suit le modèle de la migration 004 : exclusif avec
`client_id`, normalisé par le serveur, les deux peuvent être nuls.
`traite` (boolean NOT NULL DEFAULT false) est la case à cocher du Sheet ;
une nouvelle ligne naît non traitée. `date_renvoi` est nullable —
l'historique n'a souvent pas de date — mais **exigée par le serveur** à la
création, comme `retours` (migration 003). `statut` est **inutilisée** :
ni lue ni écrite, elle garde son défaut. `sheet_ligne_id` (UNIQUE, format
`commande_date`) reste NULL sur les lignes créées par le CRM — l'identité
Sheet se décidera avec les webhooks.

**`avis` : trois sources, rattachement manuel** (migration 007). Une ligne
= un avis. `source` ∈ `google` | `trustpilot` | `avis_garantis`, **sans
`CHECK` en base** — liste blanche côté serveur, comme la qualification : ce
serveur est le seul écrivain de la table, n8n ne parle pas à PostgreSQL pour
les avis, il POSTe sur `/api/avis/ingerer`. La **clé de déduplication
`(source, source_avis_id)` est obligatoire** : les trois collectes repassent
sur les mêmes avis, et un avis modifié chez la source garde son identifiant
— Trustpilot envoie un second mail, c'est un `UPDATE`, jamais un doublon.
L'identifiant existe **dans les trois sources**, y compris Google, dont le
mail porte le lien `business.google.com/n/<compte>/reviews/<ID>` : aucune
clé fabriquée par hachage n'a été nécessaire.
`note` est **nullable**, mais c'est un **repli, pas le cas courant** : la
note de chaque avis Google se lit dans le **nom de fichier de son image
d'étoiles** (`gmb-4-star-filled-transparent-…`), y compris dans un mail
groupant plusieurs avis — vérifié le 18/08/2026 sur de vrais mails. La
version **texte** du mail ne porte que l'agrégat : le workflow n8n lit donc
le **HTML**. Ce chemin tient au nom d'un fichier chez Google, donc il
cassera un jour : ce jour-là l'avis entre sans note et crée quand même sa
tâche (`IS DISTINCT FROM 5`), et les étoiles manquantes à l'écran rendent la
panne visible.
`lang` est stocké et **lu nulle part** : le relevé du 18/08/2026 contient
des avis en italien étiquetés `fr`. `brut` (jsonb) garde le payload entier,
`s`, `tags` et `m` compris — **aucune logique ne s'appuie dessus**.
`date_commande` (l'`odate` d'Avis Garantis, présent sur 100 % des avis
relevés) ne rattache rien : il **propose** les fiches ayant commandé ce
jour-là. Le rattachement reste un geste de Jay — aucune source ne donne
l'e-mail ni le numéro de commande, et le nom qu'elles donnent est un **nom
d'affichage** (« Jean.louis M. » chez Avis Garantis, un pseudo aussi souvent
qu'un vrai nom chez Trustpilot, le nom du compte Google chez Google) : il ne
désigne personne de façon sûre.
**Aucun `DELETE` sur `avis`** : un avis existe chez sa source
indépendamment du CRM, l'effacer ici le ferait revenir à la collecte
suivante. Ce n'est pas une ligne feuille tenue à la main comme `retours` et
`renvois` — les deux seules exceptions nommées, qui ne s'étendent pas.

**`taches.avis_id` et l'élargissement de `taches_check`** (migration 007).
La contrainte exigeait `client_id IS NOT NULL OR numero_inconnu IS NOT NULL`
— vrai tant que toute tâche naissait d'un appel. Une tâche sur un avis non
rattaché n'a **ni l'un ni l'autre** : elle était refusée, et refusée au
moment où elle vaut le plus (un 1 étoile dont on ignore l'auteur). La
contrainte accepte donc une troisième branche, `avis_id`. **Ne détourne
jamais `numero_inconnu`** pour y ranger un pseudo-identifiant d'avis : cette
colonne est lue comme un téléphone partout. L'idempotence tient à l'index
unique partiel `uq_taches_avis (avis_id) WHERE avis_id IS NOT NULL` :
repasser sur le même avis ne crée jamais une seconde tâche, même si Jay a
fermé la première. **Tout avis dont la note diffère de 5 crée une tâche, 4
compris, note inconnue comprise** (`IS DISTINCT FROM`, pas `<>`), **mais
seulement à partir de `CRM_AVIS_TACHES_DEPUIS`** — sans cette date, la
première collecte créerait 196 tâches d'un coup.

**`exports_poste` et `exports_poste_commandes` : le poste écrit, le CRM
n'édite jamais** (migration 033). Une ligne par export du poste
d'expédition, une ligne par commande de l'export avec son `bac`. Le poste
les envoie par `POST /api/expedition/exports` (section 5) ; la route est le
seul écrivain, aucun écran ne les modifie. `commande` est le numéro **tel que
le poste l'a lu**, en texte, **sans FK** (la commande peut manquer à la table
locale). **Aucun `DELETE`** : un second envoi du même `id` est un upsert, une
annulation pose `annule_le` (une seule fois, jamais remise à `NULL`). Le
numéro d'export du jour n'est pas stocké : il se calcule en sautant les
exports annulés. `crm_web` : `SELECT, INSERT, UPDATE` sur les deux
(`db/grants.sql`, section 7 sexies).

**Index d'idempotence.** `uq_interactions_source (source_evenement_id, COALESCE(client_id,0))`
et son jumeau sur `taches`. Toute réaffectation de `client_id` sur ces tables entre en
collision avec eux. Sujet reporté, pas d'écran de fusion dans ce lot.

**`clients.email` est UNIQUE et NOT NULL.** Jay ne peut donc pas créer une fiche depuis
un numéro inconnu sans adresse. Migration à prévoir pour rendre la colonne nullable
(plusieurs NULL sont autorisés dans un index UNIQUE en PostgreSQL). **Ne la fais pas
sans validation explicite.**

**`interactions.type`** accepte 9 valeurs : `appel_entrant`, `appel_sortant`,
`appel_manque`, `sms_recu`, `sms_envoye`, `mail_recu`, `mail_envoye`, `chat`,
**`note_vocale`**. La note de Jay après un appel utilise `note_vocale`.

**Les mails sont en production depuis le 07/08/2026.** Un workflow n8n interroge
Gmail toutes les 2 minutes et crée les lignes `interactions` de type `mail_recu`
(du client) et `mail_envoye` (de Jay), avec les colonnes dédiées, toutes
nullables : `sujet`, `email_expediteur`, `email_destinataire`, `transfere_par`
(l'adresse interne qui a transféré, sinon NULL), `gmail_message_id` (index
unique partiel — c'est l'idempotence de l'ingestion), `gmail_thread_id` (le fil
Gmail, indexé), et `est_traite` (migration 002). **L'appli lit seulement, n8n
écrit** — même partage que pour les colonnes de normalisation téléphone.

**`est_traite` est une propriété du FIL, pas du message.** Gmail est la source
de vérité, via le libellé `crm-traite` : n8n l'écrit sur **toutes** les lignes
du `gmail_thread_id` depuis les `labelIds`. Un fil traité le reste après une
réponse de Jay ; seule une réponse du client le remet à `false`, côté n8n
(retrait du libellé). Le serveur lit l'état en `bool_or` sur le fil, **jamais**
sur le seul message le plus récent. `NULL` = jamais évalué par n8n (se lit
comme « à traiter » via `COALESCE`) ; les lignes non-mail restent à `NULL`. La contrainte `interactions_check` accepte
depuis un `email_expediteur` seul : une ligne mail n'a souvent ni `client_id` ni
`numero_inconnu`. Les mails **sans `gmail_thread_id`** (antérieurs à l'ingestion)
n'apparaissent pas dans l'onglet Mails, seulement dans la timeline de la fiche.

**`taches.type`** n'a aucune contrainte, c'est du texte libre.
`taches.statut` ∈ `a_faire` | `fait` seulement — il n'y a pas d'état intermédiaire.

**La qualification des appels vit sur `interactions`, pas sur `taches`**
(migration 005, retour de démo du 11/08/2026) : `qualif_probleme` ∈
`livraison` | `produits` | `information` | `grattage` | `paiement` |
`satisfaction` | `autre` | `sans_suite`, `qualif_issue` ∈ `resolu` | `en_cours`,
`qualif_commentaire` en texte libre. `sans_suite` est la sortie pour ce qui
n'est pas un client — démarcheur, faux numéro, sans réponse : sans elle, ces
tâches seraient inclôturables, le panneau étant obligatoire. **Sans `CHECK`
en base, délibéré** — listes blanches côté serveur, libellés français côté
appli seulement (`src/format.js`, source unique des menus déroulants et des
badges). **`contenu` n'est jamais modifié par la qualification** : il garde
le texte machine de n8n (« Appel manqué. Sonnerie 18 s. »), le commentaire
de Jay vit dans `qualif_commentaire` — les deux s'affichent séparément.
`taches.interaction_id` (FK, `ON DELETE SET NULL`) pointe la ligne
qualifiée. L'appli est le seul écrivain de ces quatre colonnes, n8n ne les
touche pas.

**`commandes.statut`** n'a pas de `CHECK`. Valeurs observées : `completed`, `on-hold`,
`wait-transfert`, `failed`, `cancelled`. `wait-transfert` est un statut personnalisé.
**Un statut inconnu doit s'afficher brut, en style neutre, sans jamais casser l'écran.**

**Téléphones stockés en E.164** (`+33642187703`). Le formatage lisible
(`06 42 18 77 03`) se fait à l'affichage, côté appli, jamais en base.

**Les colonnes de normalisation sont écrites par n8n, jamais par l'appli.** C'est
`libphonenumber-js/max` qui les remplit à la normalisation. **L'appli les lit seulement.**

- `clients.telephone` — E.164 **ou `NULL`**, jamais un numéro approximatif. Un mauvais
  numéro est une panne silencieuse, un `NULL` est visible. C'est le choix retenu.
- `clients.telephone_brut` — la valeur reçue de WooCommerce, jamais retouchée.
- `clients.telephone_type` — `mobile` | `fixe` | `indetermine`.
- `clients.telephone_motif` — `absent` | `illisible` | `invalide` | `pays_inconnu` |
  `pays_hors_perimetre:XX`. Reflète la **dernière** tentative de normalisation.
- `evenements_tasker.numero_brut` / `numero_motif` — même logique, côté téléphone.

Règle d'upsert appliquée par n8n : **le plus récent gagne, mais un `NULL` n'écrase jamais
un bon numéro.** Ces colonnes sont vides sur toutes les fiches antérieures au 31/07/2026 ;
elles se rempliront à la prochaine commande de chaque client. L'appli doit donc afficher
proprement une fiche où elles sont toutes nulles — c'est le cas courant aujourd'hui.

**`maj_le` n'existe que sur `clients` et `commandes`**, et n'a aucun trigger.
`interactions`, `taches` et `sms_sortants` n'ont pas la colonne. Côté appli, la règle ne
concerne donc que `clients` : toute écriture y pose `maj_le = now()` elle-même.

**`vue_appels_rattaches.nb_fiches_rattachees` vaut 1, pas 0, pour un appel sans fiche.**
C'est un `count(*) OVER (PARTITION BY appel_id)` calculé après un `LEFT JOIN` : la ligne
orpheline se compte elle-même. Ne t'en sers jamais pour détecter un numéro inconnu — teste
`client_id IS NULL`. *(Étape 1.)*

### Le canal SMS — trois pièges

L'envoi de SMS n'est pas direct : l'appli insère dans `sms_sortants`, et Tasker vient
chercher la file toutes les 2 minutes. Un SMS part donc avec du retard, par conception.

1. **`uq_sms_numero_motif_jour (numero, motif, date)`** : deux SMS au même numéro le même
   jour avec le même `motif` — le second est avalé en silence. Tout SMS manuel doit
   porter un motif unique, du type `manuel:<horodatage>`.
   La « journée » de l'index est calculée **en UTC** — `(cree_le AT TIME ZONE 'UTC')::date`
   — elle bascule donc à 1h ou 2h du matin heure de Paris, pas à minuit. Sans effet tant
   que rien ne part avant 8h, mais ne dérive jamais un motif d'une date locale.
2. **Le séparateur est `|`.** Le canal transmet `id|numero|texte` en texte brut à Tasker.
   **Un texte contenant `|` casse l'envoi.** L'API doit le refuser en entrée.
   *Ne rouvre pas ce point en relisant le schéma :* `prochain_sms_a_envoyer()` renvoie
   bien **deux** colonnes, `id` et `numero || '|' || texte`, mais c'est **n8n qui
   assemble l'`id` devant** avant l'envoi. La preuve est côté Tasker, qui découpe la
   chaîne et lit `%http_data2` pour le numéro et `%http_data3` pour le texte : trois
   parties. Le format transmis au téléphone est bien `id|numero|texte`.
3. **`prochain_sms_a_envoyer()` ne sert rien entre 21h et 8h** (heure de Paris), et
   abandonne après 3 tentatives sans renseigner `erreur`. Les deux cas doivent être
   **visibles dans l'appli** : un SMS écrit à 21h qui partira demain matin, et un SMS
   mort au bout de 3 essais.

Contrainte de format : SMS en 1 segment, pas d'émoji, apostrophes droites.

**Cette contrainte n'a pas la même force selon l'émetteur, et la confusion coûterait
cher dans les deux sens :**

| | Gabarits **automatiques** (annexe A) | SMS **manuel** écrit par Jay |
|---|---|---|
| Portée | 3 textes, envoyés des dizaines de fois | un message, envoyé une fois |
| Statut | **règle dure** — un gabarit à 2 segments double la facture à chaque envoi | **avertissement** — on informe, on ne bloque pas |

Bloquer un SMS manuel à 160 caractères empêcherait Jay d'écrire une phrase légitime,
et un message en 2 segments part très bien. L'appli **avertit et nomme le caractère
fautif** — un compteur qui dit « 2 SMS » sans dire lequel corriger ne sert à rien.

**Une seule exception reste bloquante : le `|`.** Il ne coûte pas cher, il *casse* le
canal. Refusé côté front et côté serveur.
`é` et `à` passent en alphabet GSM ; `î ï â ê ô û` et le `ç` minuscule font basculer tout
le message en Unicode et abaissent la limite de 160 à 70 caractères.

---

## 5. Les routes

Tout sous `/api`. Le reste du conteneur sert l'appli compilée.

**Session** — un seul utilisateur, pas de table. **Mot de passe seul, sans identifiant.**
Hash **argon2id** dans `.env`, produit par un script lancé sur le Mac : le mot de passe en
clair ne transite jamais par ici. Ni inscription, ni récupération.

Cookie de session **signé et sans état côté serveur**, `HttpOnly` + `Secure` +
`SameSite=Lax`, **30 jours glissants** — Jay reste connecté à travers les redéploiements,
ce qui compte pour les étapes 1 à 4. Contrepartie à documenter dans `infra/` : **la seule
façon de révoquer une session est de changer la clé de signature**, et cette clé doit être
un **secret aléatoire** dans `.env`, jamais une chaîne choisie à la main.

- `POST /api/login`
- `POST /api/logout`

**File du jour**
- `GET /api/file-du-jour` — tâches `a_faire`, triées priorité puis `cree_le`, jointes
  client et commande, **y compris celles à `numero_inconnu`**
- `POST /api/taches`
- `PATCH /api/taches/:id`
- `POST /api/taches/:id/qualifier` — le panneau « Je suis en train d'appeler
  le client », ouvert quand Jay coche une tâche `rappeler` ou `a_completer`
  (tout autre type se coche directement, sans panneau). Problème et issue
  obligatoires, commentaire facultatif. **C'est cette route qui clôt la
  tâche — cocher ne clôt rien tout seul.** Une transaction : qualification
  posée sur l'interaction de l'appel d'origine (retrouvée par
  `source_evenement_id`), à défaut sur une ligne `note_vocale` autonome créée
  pour l'occasion — jamais une ligne d'appel sortant, qui doublonnerait avec
  n8n —, puis `interaction_id` et `statut = fait` sur la tâche. En cas
  d'échec, la saisie de Jay reste à l'écran.
- **Deux types de tâches cohabitent dans la file, une tâche par appel** :
  `rappeler` (appel manqué — workflow n8n existant, dédoublonné par numéro)
  et `a_completer` (appel reçu — spec `infra/n8n-a-completer.md`, **pas de
  dédoublonnage, c'est voulu**, et **date de mise en service obligatoire**
  dans la requête sous peine de tâcher tout l'historique au premier
  balayage).

**Clients**
- `GET /api/clients?q=` — recherche nom / email / téléphone
- `GET /api/clients/:id` — fiche + commandes + lignes + timeline
- `PATCH /api/clients/:id` — `note_sav`, `aime`, `evite`
- `POST /api/clients`

**Commandes**
- `GET /api/commandes`
- `GET /api/commandes/:id`

**Téléphone**
- `GET /api/appels` — lit `vue_appels_rattaches`
- `GET /api/sms/conversations` — une ligne par **numéro**, jamais par client
- `GET /api/sms/fil?numero=` — le fil complet d'un numéro (paramètre de requête
  et non segment de chemin : un E.164 commence par `+`)
- `GET /api/numero?saisie=` — ce que le serveur comprend d'un numéro tapé à la
  main : forme E.164, fiche qui le porte, existence d'une conversation. **La
  normalisation reste côté serveur** — `normaliserE164()` refuse plutôt que de
  deviner, et le front affiche ce qu'elle a compris au lieu de le recalculer.
  `numero: null` est une réponse normale pendant la frappe, pas une erreur.
- `POST /api/clients/:id/note` — crée une `interactions` de type `note_vocale`
- `GET /api/clients/:id/sms`
- `POST /api/sms`
- `GET /api/sms/:id`

**Mails** — vue conversation, un fil par `gmail_thread_id`, avec réponse
depuis le fil. Pas de brouillon pré-rempli (le brouillon IA reste au Lot 6).
- `GET /api/mails/conversations?filtre=a_traiter|traites|tous&q=` — une ligne
  par fil : client rattaché ou adresse du correspondant, sujet d'origine, date
  du dernier message, état « traité » (`bool_or` sur le fil, voir section 4).
  Le filtre est **côté serveur**, liste blanche, 400 sinon. La recherche `q`
  porte sur l'adresse du correspondant et le nom du client rattaché — **pas le
  sujet, pas le corps** —, `ILIKE` échappé comme la recherche clients. Un fil
  est **« en retard »** si son dernier message est un `mail_recu` de plus de
  48 h (la relance du client repart le compteur de sa date ; un fil traité
  n'est jamais en retard) ; les fils en retard remontent en tête de
  « À traiter » **seulement**.
- `GET /api/mails/fil?thread=` — le fil complet (identifiant opaque en
  paramètre de requête, comme `?numero=`), l'état « traité », plus le client
  rattaché et ses commandes compactes.
- `POST /api/mails/traiter` — `{ thread_id }`, le bouton « Traité »,
  disponible sur tout fil non traité même sans réponse de Jay. Relais au
  webhook n8n (URL dans `CRM_WEBHOOK_MAIL_TRAITE`, même en-tête et même
  secret que l'envoi), qui pose le libellé `crm-traite` **et** met
  `est_traite = true` sur toutes les lignes du fil **avant** de répondre
  `{ ok: true }` — recharger après le clic suffit. Le retour à « à traiter »
  n'a pas de route : n8n le fait seul quand le client répond.
- `POST /api/mails/repondre` — `{ thread_id, corps }`. **L'appli n'envoie pas
  elle-même** : le serveur relaie au webhook n8n (URL dans
  `CRM_WEBHOOK_MAIL_ENVOI`, authentifié par l'en-tête `x-crm-secret` dont la
  valeur vit dans `CRM_SECRET_WEBHOOK_MAIL` — **jamais dans un journal, une
  erreur ou une réponse**), qui envoie via Gmail dans le bon fil, journalise
  le `mail_envoye` en base **avant** de répondre, puis rend
  `{ ok, gmail_message_id, gmail_thread_id }`. Les deux variables sont
  obligatoires au démarrage, même politique que `CRM_DATABASE_URL`. Un échec
  ou un délai dépassé (15 s) n'est **pas une preuve de non-envoi** : le front
  garde le texte de Jay et l'invite à recharger le fil avant de renvoyer —
  un doublon visible vaut mieux qu'une perte invisible.

**Retours** — tableau saisi à la main, trié par `date_retour` décroissante
(`NULLS LAST`, départagé par `cree_le`). Aucune mention d'API transporteur à
l'écran : ce serait une fausse promesse.
- `GET /api/retours?q=` — la liste ; `q` filtre par nom, **des deux côtés** :
  nom de la fiche rattachée et nom en texte libre (`client_nom`).
- `POST /api/retours` — création. `produit`, `motif`, `date_retour` exigés ;
  `client_id`, `client_nom` et `commande_id` facultatifs (un retour peut
  exister sans fiche, sans nom et sans commande), mais une commande sans
  client est refusée, la commande doit appartenir au client, et une fiche
  rattachée met le nom libre à NULL (normalisation serveur).
- `PATCH /api/retours/:id` — le **statut seul**, liste blanche, menu déroulant
  dans le tableau.
- `DELETE /api/retours/:id` — suppression derrière une confirmation explicite
  à l'écran : un clic seul n'efface jamais (exception nommée, voir section 4).
- **Retours venus de LUMECAV** (migration 034, voir section 4). `GET
  /api/retours` les rend avec `lumecav_retour`, `photos` (`[{ id, pret }]`),
  la décision et sa suite, plus `lumecav` : l'état de la liaison.
  `PATCH` et `DELETE` les refusent (**409**).
  - `POST /api/retours/:id/decision` : `{ decision }`, `remise_en_stock` ou
    `renvoi`. Écrit puis envoie à LUMECAV ; `envoi` vaut `envoyee`,
    `en_attente` (le relevé retentera) ou `refusee` (refus définitif de
    LUMECAV, avec `message`). Rejouable ; une décision différente de celle
    déjà prise répond 409. « Renvoyer » crée d'abord le renvoi (route
    existante, en texte, sans stock), puis appelle cette route ; si ce
    second appel manque, le relevé déduit la décision du renvoi.
  - `GET /api/retours/:id/photos/:photoId` : la photo du colis fermé,
    derrière la session.
  - `POST /api/retours/lumecav/relever` : « Relever maintenant », le tour de
    la minuterie sans attendre. Rend l'état même en échec, comme
    `POST /api/avis/collecter`.
  - Les trois variables `CRM_LUMECAV_URL`, `CRM_LUMECAV_APIKEY`,
    `CRM_LUMECAV_JETON` sont **facultatives ensemble** : absentes, le pont
    est éteint et l'appli démarre comme avant. Ce sont les seules variables
    qui ne font jamais refuser le démarrage.

**Renvois** — tableau au gabarit des Retours, trié `date_renvoi DESC NULLS
LAST, id DESC` (l'historique sans date coule en bas ; pas de `cree_le` sur
cette table, l'id départage). Sens unique CRM → Sheet, voir section 4.
- `GET /api/renvois?q=` — la liste (limite 200 + mention « tronquée », pas de
  pagination) ; `q` filtre par nom **des deux côtés** (fiche et `client_nom`
  libre) **et** par `commande_numero`.
- `POST /api/renvois` — création. `produits` et `date_renvoi` exigés ; tout
  le reste facultatif (fiche OU nom libre — normalisation serveur, la fiche
  gagne —, commande en texte libre, transporteur libre, cause). `traite`
  n'est pas accepté : une ligne naît non traitée.
- `PATCH /api/renvois/:id` — modification **partielle**, liste blanche :
  l'édition d'une ligne (le formulaire envoie tout — `client_id` et
  `client_nom` voyagent obligatoirement ensemble, le serveur refuse l'un
  sans l'autre) et la bascule de `traite` (la case n'envoie que lui, PATCH
  immédiat, retour visuel à l'état réel en cas d'échec).
- `DELETE /api/renvois/:id` — la deuxième exception nommée (voir section 4),
  même confirmation en deux temps que les retours.

**Avis** — cartes, trois sources, rattachement à la main. La collecte Avis
Garantis est faite **par le serveur du CRM** (minuterie de 30 min, clé
publique dans `CRM_AVIS_GARANTIS_CLE`, scope `site` paramétrable) ; Google
et Trustpilot arrivent par n8n, spec `infra/n8n-avis-mails.md`.
- `GET /api/avis?filtre=tous|a_traiter|a_rattacher&q=` — liste plafonnée à
  100, filtre en liste blanche, `q` sur l'auteur, le texte et le nom de la
  fiche. La réponse porte `total`, `tronque` et `releve` (le dernier état de
  collecte).
- `GET /api/avis/:id/candidats` — les fiches à **proposer** : celles ayant
  commandé le jour de `date_commande`, à un jour près. Lecture seule, rien
  n'est présélectionné.
- `PATCH /api/avis/:id` — `{ client_id }` seul, rattache ou détache. **La
  tâche suit l'avis dans la même transaction**, sinon elle resterait aveugle
  sur une fiche qui vient d'être rattachée.
- `POST /api/avis/collecter` — le bouton « Relever maintenant ». Rend le
  relevé même quand la collecte a échoué (`ok: false` est une réponse, pas
  une erreur HTTP).
- `POST /api/avis/ingerer` : **une des deux routes de l'appli sans session**
  (l'autre est `POST /api/expedition/exports`, voir « Expédition » ; chacune
  a son propre secret, distinct de tous les autres).
  n8n s'authentifie par `x-crm-secret` (`CRM_SECRET_INGESTION_AVIS`,
  **distinct** de celui des mails : sortant contre entrant), comparaison en
  temps constant. Accepte un avis ou un lot de 50, et **tolère les lignes
  fautives** : un avis invalide n'annule pas les autres.

**L'API publique d'Avis Garantis ne rend pas tout l'historique.** Mesure du
18/08/2026 : elle annonce 1 975 avis et n'en rend que 1 588, quel que soit
le découpage de pagination essayé (`?page=N` par 500 ; `?limit=1000` en rend
autant, mais **pas le même ensemble**). **L'écran le dit** au lieu de se
faire passer pour un inventaire complet. Ne repropose pas d'empiler les deux
découpages pour gratter la différence : deux fois plus d'appels pour un
ensemble toujours incomplet. Si l'historique complet devient nécessaire,
c'est l'API privée qu'il faut, avec ses clés.

**Expédition** (migration 033, 20/10/2026). Le poste d'expédition (appli
Python du portable, hors de ce dépôt) envoie chaque export ; l'onglet
Commandes en montre le bac et le numéro d'export du jour (colonnes
« Export n° » et « Bac », lecture seule).
- `POST /api/expedition/exports` : **la deuxième route sans session**. Le
  poste s'authentifie par `x-crm-secret` (`CRM_SECRET_EXPORT_POSTE`,
  32 caractères au moins, **distinct** des autres secrets : l'appli refuse
  de démarrer sinon), comparaison en temps constant. Un corps par clic,
  `type` ∈ `export` | `annulation`, `id` = l'heure du clic à Paris (clé
  d'idempotence). Le contrat est celui que le poste parle déjà, ne le
  change pas seul : 200 accepté (**y compris un second envoi du même id**,
  sans doublon), 200 `inconnu: true` pour l'annulation d'un id jamais reçu,
  401 secret faux, 400 jamais acceptable (le poste l'écarte), 503 base
  indisponible (le poste réessaie). Une ligne fautive de `commandes` est
  écartée et rendue dans `ignorees`, comme les avis ; 400 seulement s'il ne
  reste rien. Export et lignes en une transaction. Une erreur de la base
  de classe SQLSTATE 22 (donnée invalide, ex. `2026-02-30`) ou 23
  (contrainte) répond **400**, jamais 503 : elle échouerait à chaque essai,
  et le poste, qui sert sa file dans l'ordre, bloquerait tous les exports
  suivants. **Déploiement : migration 032 et rejeu de `grants.sql` AVANT le
  nouveau code** (le nouveau code lit ces tables dans une quinzaine de
  routes, l'ancien les ignore).
- `GET /api/commandes` (et la commande rendue par les routes d'écriture et
  par `/api/commandes/:id/details`) porte `export_poste` : `{ bac, numero,
  quand }` du dernier export **non annulé** contenant la commande (cherchée
  sur `id` ou `numero_affiche`), ou `null`. `numero` est le rang de cet
  export parmi les exports non annulés de la même journée de Paris, **calculé
  à la lecture**, jamais stocké. Banc : `outils/bancs/route-exports-poste.mjs`.

**Actualisation** — `GET /api/pouls` : compteurs et dates **uniquement**, aucune
donnée métier, regroupés par écran. Les écrans ne se rafraîchissent pas seuls :
ils comparent et affichent un bandeau « du neuf · Actualiser ». Répond **503**
quand la base ne répond pas, contrairement à `/api/sante` — ici la panne n'est
pas l'information demandée.

**Santé** — `GET /api/sante` : dernier événement Tasker reçu, SMS en attente, SMS bloqués
à 3 tentatives, **dernière commande Woo**, **nombre de numéros partagés par plusieurs
fiches** (zéro aujourd'hui ; le jour où ça passe à 1, il faudra un écran de fusion).

Deux précisions qui changent ce que l'écran vaut réellement :

- **« Dernière commande Woo » affiche les deux dates** : le dernier `evenements_woo.recu_le`
  et la dernière `commandes.date_commande`. La première mesure le tuyau, la seconde le
  métier — c'est la première qui alerte quand le webhook meurt.
- **Le compteur de numéros partagés exclut `NULL` et la chaîne vide.** `clients.telephone`
  est nullable et non unique : sans ce filtre, la première fiche sans téléphone crée un
  faux doublon. Il se calcule sur `clients`, **jamais** sur `vue_appels_rattaches`.

Aujourd'hui, si le téléphone de Jay cesse de parler au serveur, personne ne le voit.
C'est l'écran le moins spectaculaire et le plus utile.

### Règle d'interface, valable pour tous les écrans

**Ce qui ajoute est toujours disponible. Ce qui peut détruire demande un geste
explicite.**

Le champ de note reste ouvert en permanence sur la fiche : une note n'écrase
jamais rien, elle ajoute une ligne, et le vrai risque est qu'elle ne soit pas
prise. À l'inverse, `note_sav`, `aime` et `evite` sont en lecture seule derrière
un bouton « Modifier » : c'est le seul bloc dont l'altération cause un dommage
actif, et effacer un `evite` par inadvertance pendant un appel ne se
remarquerait pas.

C'est le pendant, côté interface, de l'ordre par coût de l'erreur qui régit la
fiche. La question n'est jamais « est-ce pratique », c'est **« que coûte le
geste involontaire »**.

### La navigation — une pile, et trois décisions

L'appli navigue par une **pile** (`src/Accueil.jsx`), pas par un écran courant, et
chaque empilement pose une entrée `history.pushState`. La flèche du navigateur et le
geste retour Android fonctionnent donc, et **le dépilement ne passe que par `popstate`** :
la flèche à l'écran demande un retour au navigateur, elle ne touche jamais la pile.
Deux sources de vérité finiraient par diverger, et le symptôme serait une flèche qui
marche une fois sur deux. Les onglets empilent aussi, les doublons consécutifs sont
écrasés. Décidé et vérifié au banc le 08/09/2026.

**1. Le retour à la racine se refuse UNE FOIS, puis laisse passer.**

Refuser protège du geste involontaire, celui qui ferait perdre un formulaire en cours.
Laisser passer ensuite est tout aussi obligatoire : **une appli dont la flèche du
navigateur ne sort jamais est un bug en soi sur PC.** Le mécanisme est une entrée
sentinelle posée sous la racine — sans elle, le navigateur quitterait la page avant
qu'une ligne de notre code ne tourne.

Le droit de sortir se **réarme dès que Jay rouvre un écran**. Sans ce réarmement, un
retour refusé le matin laisserait l'appli sortable d'un seul geste tout le reste de la
journée.

Piège vérifié au banc : si rien ne précède le CRM dans l'onglet — un signet, le cas
courant — `history.back()` ne fait rien, la page ne se décharge pas et **on reste garé
sur la sentinelle**, historique décalé d'un cran par rapport à la pile. Jay quitterait
alors une fiche pour rester sur la fiche. On repose donc la racine si l'on est toujours
là. On ne peut pas fermer un onglet à sa place, et c'est très bien ainsi.

**2. Le repositionnement au retour vise le RANG, pas la ligne.**

L'écran de liste est rechargé au retour — c'est le démontage volontaire, il a raison,
voir `src/navigation.js`. On restaure **ce que Jay avait tapé, jamais ce que le serveur
avait répondu**.

Si la ligne d'où il est parti a disparu — le cas courant de la file du jour, où clore
une tâche depuis la fiche la retire de la liste — on se pose sur **celle qui a pris sa
place**, au même rang, dernière ligne si la liste a raccourci. La position en pixels
n'est qu'un dernier recours : elle viserait une ligne au hasard maintenant que la liste
a raccourci, et ferait remonter Jay chercher où il en était à chaque retour, quinze fois
par jour.

**3. Pas de flèche retour sur les écrans à deux volets — RÈGLE CONDITIONNELLE.**

Mails et Conversations affichent la liste à gauche et le fil à droite. Choisir un fil ne
quitte aucun écran : la liste reste affichée. Une flèche y serait un retour qui ne ramène
nulle part. Ces écrans mémorisent le fil ouvert à la place.

**Cette décision tient à une seule condition — la liste ne disparaît jamais — et cette
condition n'est pas un acquis.** Le jour où l'appli passe sur le téléphone de Jay, un
deux-volets se replie : la liste disparaît quand un fil s'ouvre, et l'écran devient un
vrai écran de détail. **Ce jour-là la flèche devient obligatoire sur ces deux écrans.**

Ne lis donc pas cette règle comme « jamais de flèche sur Mails », mais comme « pas de
flèche **tant que les deux volets sont visibles ensemble** ». Formulée autrement, elle se
ferait annuler comme une incohérence par le premier qui la croiserait sur mobile.

Corollaire à ne pas confondre avec elle : **Retours et Renvois n'ont pas d'écran de
détail du tout**, ce sont des tableaux plats. Il n'y a rien d'où revenir, et ce n'est pas
un oubli.

### Une simplification par rapport au cahier des charges

Le CdC demande une « saisie rapide de l'issue d'un appel (joint, pas joint, à rappeler) ».
**Ce n'est plus nécessaire** : joint / manqué est déjà calculé par `vue_appels_tasker`
depuis les événements Tasker. Ce que Jay a réellement à saisir, c'est le contenu de
l'échange et la suite à donner.

Sa note est donc une **ligne `interactions` autonome de type `note_vocale`**, jamais une
modification de la ligne d'appel. Ça évite la course avec le workflow n8n qui ne crée
l'interaction que jusqu'à 2 minutes plus tard, et ça marche même pour un appel qui n'est
jamais remonté.

---

## 6. Découpage — une étape à la fois

**Ne travaille que sur l'étape en cours.** Ne prends pas d'avance sur les suivantes.

- **Étape 0 — socle.** Dépôt local et distant, `.gitignore`, Dockerfile, service dans le
  compose, route Traefik, TLS sur `crm.srv1048592.hstgr.cloud`, `db/grants.sql`, login,
  `GET /api/sante`. Rien de visible pour Jay. **C'est l'étape en cours.**
- **Étape 1 — lecture seule.** Recherche, fiche client, timeline, commandes.
  Aucune écriture : aucun risque d'abîmer des données pendant la prise en main.
- **Étape 2 — écriture légère.** Note après appel, `note_sav`/`aime`/`evite`, tâches.
- **Étape 3 — file du jour**, avec la tâche « Appeler le nouveau client ».
- **Étape 4 — SMS depuis l'appli**, avec l'état d'envoi visible et les trois garde-fous.
- **Étape 5 — dictée vocale.** À rediscuter : le besoin venait d'un usage mobile, or la
  cible est le PC, où taper deux lignes est peut-être plus rapide que dicter et corriger.

### Périmètre exact de l'étape 0

Livrables, rien de plus, **dans l'ordre d'exécution** :

1. Un dépôt distant **GitHub privé**, avec la marche à suivre écrite pas à pas —
   l'humain n'a jamais poussé sur un distant. **C'est le premier livrable, pas le
   dernier :** l'image se construit sur le VPS, donc le VPS doit pouvoir cloner. Rien ne
   se construit avant lui.
2. Squelette du dépôt : `package.json`, `Dockerfile`, `server.js`, config Vite,
   `index.html`, `.gitignore`, `.env.example`
3. `db/grants.sql` — création de `crm_web` et ses droits, **sans mot de passe**
4. `infra/crm-postgres.md` — la commande exacte de recréation du conteneur Postgres
   (image `postgres:16`, volume `crm_data`, `--network root_default`,
   `--restart unless-stopped`, publication sur `127.0.0.1:5432`, **aucun
   `POSTGRES_USER`**). **Cette commande n'existe nulle part aujourd'hui.**
5. Le bloc à ajouter à `/root/docker-compose.yml`, en texte, à coller par l'humain.
   **Il ajoute le seul nouveau service** — il ne réécrit ni `traefik`, ni `n8n`, ni la
   section `volumes`.
6. `POST /api/login`, `POST /api/logout`, `GET /api/sante`
7. Un écran de connexion et une page d'accueil vide
8. `infra/` documente en plus : **où vivent les variables de l'appli** (`DATABASE_URL`,
   clé de signature de session, hash argon2id), sous quelle forme le compose les lit, la
   commande `ALTER ROLE` qui pose le mot de passe de `crm_web`, et la bascule vers
   `crm.cbdoo.fr` — **`dig +short crm.cbdoo.fr` doit répondre `72.60.213.19` avant
   d'ajouter le nom à la règle**

**Jamais dans le dépôt :** `.env`, mots de passe, jetons, clés API. `.gitignore` dès le
premier commit.

À verser au dépôt plus tard, hors étape 0 : les exports JSON des 5 workflows n8n
(secrets retirés) et la description écrite des 5 profils Tasker — les imports XML de
Tasker ne fonctionnent pas, la seule sauvegarde possible est écrite.

---

## 7. Le prototype

`reference/crm_sav_cbdoo_prototype.jsx` — 1139 lignes, React pur, un seul fichier, sans
librairie externe, avec des données factices en dur. Il est versé au dépôt, **branché à
rien**. En étape 0 il ne sert qu'à une chose : la palette de l'écran de connexion.

**C'est une référence visuelle, pas une base fonctionnelle.** Les composants (palette,
Badge, Card, tableaux, navigation) sont réutilisables. Mais il n'implémente aucun des
besoins réels : ni saisie, ni dictée, ni appel réseau, ni persistance. `CLIENTS` y est une
constante de module passée en props, pas un état — le flux de données de chaque onglet est
à réécrire.

Son modèle de données diffère de la base : commandes imbriquées dans le client,
téléphones au format national. **La base fait foi.**

Dix onglets. **Huit sont actifs** : File du jour, Clients, Commandes, Téléphone,
**Mails** — sorti du Lot 5 le 07/08/2026, l'ordre des lots ayant été réordonné
hors dépôt ; ingestion Gmail en production, vue conversation, réponse et état
« traité » en place —, **Retours** — tableau saisi entièrement à la main,
sans API transporteur ni n8n — et **Renvois** (17/08/2026) — le CRM écrit,
n8n répercute vers le Google Sheet (webhooks branchés le 18/08/2026), le
Sheet ne remonte jamais —, et **Avis** (18/08/2026) — trois sources,
collecte automatique, **rattachement à la main**. Le badge du prototype,
« Vérification auto des nouveaux avis → rattachement fiche », promettait un
rattachement automatique qui ne peut pas exister : il est reformulé en
« Collecte automatique des nouveaux avis · rattachement à la fiche à la
main ». Et le badge ambre « Client non identifié — à rattacher » devient un
**bouton** qui ouvre la liste déroulante de clients, extraite pour
l'occasion dans `src/SelecteurClient.jsx`. **Retours et Renvois n'ont pas
été touchés** : leur copie en ligne accepte un nom libre dont les avis n'ont
pas l'usage, les fusionner sera un geste à part.
Le brouillon IA que le prototype montre sur l'onglet Mails reste hors
périmètre (Lot 6), le `SourceTag` « statuts suivis via API transporteurs »
de son onglet Retours n'est **pas** repris, et le « Alimenté automatiquement
depuis le Google Sheet » de son onglet Renvois non plus — il dit l'**inverse**
du sens retenu. Fausses promesses dans les deux cas.

Les deux autres — Règles SAV et Chronopost — appartiennent aux lots
suivants. **On les masque** derrière `actif: false` dans `Accueil.jsx`,
sans supprimer le code. Ni visibles-mais-vides (Jay cliquerait dans le vide et
perdrait confiance), ni livrés (rien ne remplit ces tables, et certaines
n'existent même pas).

---

## 8. Comment travailler

- **Ce qui ajoute est toujours disponible, ce qui peut détruire demande un geste explicite.**
  Règle de conception, valable pour tout l'écran et toute la suite du projet. Une note
  s'ajoute dans un champ ouvert en permanence : elle n'écrase rien, la seule chose à
  craindre est qu'elle ne soit pas prise. `note_sav`, `aime` et `evite` s'éditent derrière
  un bouton **Modifier**, avec **Enregistrer** et **Annuler** : effacer par inadvertance
  un `evite` pendant un appel, c'est perdre l'information qui empêchait de dire une
  bêtise, et personne ne s'en apercevrait. Le corollaire de l'ordre par coût de l'erreur.
- **Une étape à la fois.** Ne déborde pas sur la suivante.
- **Demande à voir avant de modifier** quelque chose qui existe.
- **Signale les décisions à trancher** au lieu de choisir seul, mais donne ta
  recommandation.
- **Dis toujours où taper** ce que tu produis : terminal du Mac, terminal du VPS, DBeaver,
  navigateur.
- **Vérifie avant d'affirmer.** Si tu as besoin d'un fichier ou d'une sortie de commande,
  demande-la.
- L'humain est bon en SQL, en Docker et en administration système. Il n'écrit pas de
  JavaScript au quotidien. Explique le JS, pas le SQL.
- **Il est seul à maintenir tout ça.** À chaque choix, la question est : « qui débogue
  ça un dimanche dans six mois ». La réponse est toujours lui, seul.

---

## 9. Hors périmètre de ce lot

Ne les traite pas, même si tu les croises.

- Lot 4 : SMS automatiques checkout et paiement
- Lot 5 : suivi colis transporteurs, SMS livraison
- Lot 6 : IA, transcription, brouillons de réponses, règles SAV
- Lot 7 : avis, livechat
- Lot 8 : indicateurs
- Corriger les droits de `crm_app` (à faire à froid, plus tard)
- Rapatrier `crm-postgres` dans le compose (à faire à froid, plus tard)
- Les 60 paquets système en attente et le redémarrage du VPS
- Auditer evolution-api et crawl4ai
