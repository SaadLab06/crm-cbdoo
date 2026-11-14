# Retours LUMECAV : le pont entre le CRM LUMECAV et l'onglet Retours

Ecrit le 14/11/2026 (migration 034). Trois parties : ce que c'est, le contrat
avec LUMECAV, puis **la marche de mise en ligne**, pour la personne qui tient le
VPS. Aucune valeur secrete n'est ecrite ici, et aucune ne doit l'etre.

---

## 1. Ce que c'est

Un colis retour arrive a l'entrepot LUMECAV. LUMECAV le photographie ferme
(ecran « + Retour SAV » de son CRM), ecrit « SAV n » au feutre dessus, et le
pose. **Le colis arrive alors seul dans l'onglet Retours de Jay** : pastille
« SAV n », photo, statut « Reçu à l'entrepôt », commande si le CRM la connait.

Jay decide, avec deux boutons : **« Remettre en stock »** ou **« Renvoyer »**.
La decision repart a LUMECAV (tache dans « Mon poste », message Slack
#reception). Quand LUMECAV a traite le colis, l'onglet Retours affiche
« Traité par LUMECAV » et son resume.

Quatre regles, tenues par le code (`server.js`, bloc « RETOURS LUMECAV ») :

| Regle | Comment |
|---|---|
| **C'est le SAV qui appelle**, toutes les 2 minutes. LUMECAV n'appelle jamais. | Minuterie en bas de `server.js`, meme patron que les avis et les alertes stock. Aucune route entrante, aucun n8n. |
| **Rejouable sans doublon.** | `retours.lumecav_retour` est UNIQUE. La ligne d'abord, l'accuse « pris » ensuite : si l'accuse se perd, le tour suivant le refait. |
| **Le geste de Jay n'est jamais perdu.** | La decision est ecrite en base, puis envoyee. Si LUMECAV ne repond pas, elle reste « en attente d'envoi » et le releve la retente. Un refus definitif de LUMECAV (400) s'affiche en clair et n'est plus retente. |
| **Aucun mouvement de stock** pour ces retours. | Le stock d'un retour venu de LUMECAV se compte une fois, dans le CRM LUMECAV, a l'ouverture du colis. Ces lignes ont `lignes` NULL, leur statut est fige (PATCH repond 409), « Renvoyer » cree un renvoi en texte, sans mouvement. |

Les retours **saisis a la main par Jay ne changent en rien** : meme formulaire,
transporteur toujours obligatoire, statut modifiable, suppression possible.

Un retour venu de LUMECAV, lui, **ne se supprime pas** et **ne change pas de
statut** ici : le colis existe la-bas et attend une decision.

Limites connues, assumees :

- **Une decision ne se change pas a l'ecran.** LUMECAV l'accepterait tant
  qu'elle n'a pas traite le colis ; l'ecran ne le propose pas (une confirmation
  « Oui / Non » precede chaque decision).
- **Le contenu du colis n'est pas connu** (il est ferme) : la colonne Produit
  dit « Colis fermé ». Le renvoi cree par « Renvoyer » porte le texte « Colis
  retour SAV n (colis fermé) ».
- **Les photos sont copiees dans la base** (`retours_photos.octets`), 1 a 4 Mo
  par photo. A quelques retours par semaine, c'est sans effet sur la base ; a
  surveiller si le volume changeait d'ordre de grandeur.

---

## 2. Le contrat avec LUMECAV

Source : `docs/lu27-retour-sav-pont.md` du depot `france-cbdoo/lumecav-crm`
(migration 0957 de ce depot, en production chez LUMECAV depuis le 14/11/2026).

Toutes les requetes portent deux en-tetes : `apikey: <ligne 1 de la cle>` et
`Authorization: Bearer <ligne 2 de la cle>`. La cle est celle du role
`lumecav_sav` : elle n'ouvre que les quatre fonctions ci-dessous et la lecture
des fichiers `colis/...`.

| # | Appel | Quand | Reponse |
|---|---|---|---|
| 1 | `POST /rest/v1/rpc/sav_retours_a_prendre` `{}` | chaque releve | les colis « reçu », 50 au plus : `retour` (« SAV 12 »), `commande` (ou null), `type` (`retour_client`, `non_livre`), `date_reception`, `commentaire`, `photos` (chemins) |
| 2 | `GET /storage/v1/object/authenticated/fichiers/<chemin>` | une fois par photo | le JPEG |
| 3 | `POST /rest/v1/rpc/sav_retour_pris` `{"p_retour"}` | la ligne creee | `"ok"` ou `"deja"` ; le colis passe « envoyé au SAV » |
| 4 | `POST /rest/v1/rpc/sav_decision` `{"p_retour","p_decision","p_commentaire"}` | le geste de Jay | `"ok"` ou `"deja"` ; **400** si le colis est deja traite |
| 5 | `POST /rest/v1/rpc/sav_retours_etat` `{"p_retours":[...]}` | chaque releve, pour les retours pas encore traites | `statut`, `decision`, `traite_le`, `resume` |

Erreurs : 401 ou 403 = la cle est refusee (le releve le dit, et reessaie) ;
400 avec `message` en francais = refus definitif.

**Ne change pas ce contrat seul** : il a deux cotes, et l'autre est en
production.

---

## 3. Mise en ligne — [VPS], par la personne qui tient le serveur

Rappel des regles du depot : aucun agent ne se connecte au VPS ; chaque
commande ci-dessous est collee par un humain, dans un shell ou `umask` rend
`0022`. La sequence generale est celle de `docs/handover/deploy.md`, section 2 ;
ce qui suit est ce que CETTE livraison a de particulier.

**Deux temps, volontairement separes.** Le temps A met le code en place, pont
ETEINT : rien ne change pour Jay. Le temps B allume le pont. On peut faire A un
jour et B un autre.

### Avant, sur le Mac ou le PC

```bash
npm run verifier
```

```bash
npm run bancs
```

Les deux doivent finir sans `ECHEC` (le second affiche `TOUT PASSE` pour chaque
banc).

### Temps A : la migration, PUIS le code (pont eteint)

**L'ordre compte**, comme pour la 033 : le nouveau code lit `retours.lumecav_*`
et `retours_photos` dans `GET /api/retours`. Deploye avant la migration,
l'onglet Retours repondrait 503. L'ancien code, lui, ignore ces colonnes : jouer
la migration d'abord est sans effet sur lui.

1. Sauvegarde de la base :

   ```bash
   mkdir -p /root/sauvegardes
   ```

   ```bash
   docker exec crm-postgres pg_dump -U postgres -Fc crm_cbdoo > /root/sauvegardes/crm_cbdoo-$(date +%F-%H%M).dump
   ```

   ```bash
   ls -la /root/sauvegardes/
   ```

   A voir : un fichier de plusieurs Mo date d'aujourd'hui. Zero octet : s'arreter.

2. Recuperer le code SANS toucher a la copie de travail (remplacer `saad` par le
   nom du depot distant que le VPS tire aujourd'hui, voir
   `docs/handover/deploy.md`, section 0) :

   ```bash
   umask
   ```

   ```bash
   git -C /root/crm-cbdoo fetch saad
   ```

3. La migration 034, puis le rejeu des droits, lus dans ce qui vient d'etre
   recupere :

   ```bash
   git -C /root/crm-cbdoo show saad/main:db/migrations/034-retours-lumecav.sql | docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1
   ```

   A voir, sur la derniere ligne : `YES | 12 | retours_photos | uq_retours_lumecav_retour`.

   ```bash
   git -C /root/crm-cbdoo show saad/main:db/grants.sql | docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1
   ```

   A voir : `NOTICE: Droits poses. crm_web a deja un mot de passe, laisse intact.`

   La migration ne fait qu'ajouter (douze colonnes NULL, une table, un index) et
   rendre `retours.transporteur` facultatif. Elle prend un verrou bref sur
   `retours` (`lock_timeout` de 3 s : si elle echoue sur ce verrou, la rejouer).

4. Le code, puis la construction et la bascule (depuis `/root`) :

   ```bash
   git -C /root/crm-cbdoo checkout main
   ```

   ```bash
   git -C /root/crm-cbdoo merge --ff-only saad/main
   ```

   ```bash
   cd /root && docker compose build crm
   ```

   ```bash
   cd /root && docker compose up -d crm
   ```

   ```bash
   cd /root && docker compose logs crm --tail=40
   ```

   A voir : `[demarrage] a l'ecoute sur le port 3000`,
   `[demarrage] retours LUMECAV : pont eteint (...)`,
   `[base] connexion etablie : crm_web@crm_cbdoo`, et **aucune** ligne `[config]`.

5. [navigateur] Ouvrir l'onglet Retours : la liste s'affiche comme avant.

A ce stade rien n'a change pour Jay, et aucun appel ne part vers LUMECAV.

### Temps B : allumer le pont (trois variables)

La cle est un fichier de **deux lignes** (apikey, puis jeton), fabrique sur le
serveur de LUMECAV. Lukasz la detient ; elle ne s'affiche jamais, ne se colle
jamais dans Slack, un mail ou un depot.

1. Faire arriver le fichier de la cle sur le VPS, par exemple sous
   `/root/sav.cle`, par un canal chiffre (`scp` depuis le poste qui la detient).
   Ne pas l'ouvrir.

2. Savoir ou le service `crm` lit ses variables (`infra/stock.md`, section 3 :
   `env_file` ou bloc `environment:`), puis ecrire les trois lignes **sans
   afficher les valeurs**. Cas `env_file: /root/crm.env` :

   ```bash
   (umask 077; { printf 'CRM_LUMECAV_URL=https://lume33.cloud\n'; sed -n '1s/^/CRM_LUMECAV_APIKEY=/p;2s/^/CRM_LUMECAV_JETON=/p' /root/sav.cle; } >> /root/crm.env)
   ```

   ```bash
   grep -c '^CRM_LUMECAV_' /root/crm.env
   ```

   A voir : `3`. (Le `umask 077` est dans un sous-shell, entre parentheses : il
   meurt avec lui. Verifier avec `umask` : `0022`.)

   Cas bloc `environment:` avec substitution : ecrire les trois lignes de la
   meme facon dans le fichier que Compose substitue (`/root/.env`), **et**
   ajouter au bloc `environment:` du service `crm`, sans toucher aux blocs
   `traefik` et `n8n` :

   ```yaml
         - CRM_LUMECAV_URL=${CRM_LUMECAV_URL}
         - CRM_LUMECAV_APIKEY=${CRM_LUMECAV_APIKEY}
         - CRM_LUMECAV_JETON=${CRM_LUMECAV_JETON}
   ```

   Les deux lignes de la cle ne contiennent que des lettres, des chiffres et
   `.`, `-`, `_` : aucun `$`, rien que Compose puisse abimer.

3. Effacer le fichier de transport :

   ```bash
   rm /root/sav.cle
   ```

4. Recreer le conteneur (pas de construction : seul l'environnement change) :

   ```bash
   cd /root && docker compose up -d crm
   ```

   ```bash
   cd /root && docker compose logs crm --tail=40
   ```

   A voir : `[demarrage] retours LUMECAV : releve toutes les 2 min`.
   Ne PAS voir, dans la minute qui suit : `[lumecav] releve en echec`.

   | Ce que dit le journal | Ce que ca veut dire |
   |---|---|
   | `[config] retours LUMECAV : configuration INCOMPLETE` | une des trois variables n'arrive pas au conteneur ; le journal dit laquelle. Le pont reste eteint, l'appli tourne. |
   | `[lumecav] releve en echec : colis : clé refusée par LUMECAV (401)` | les deux lignes de la cle sont inversees, tronquees, ou la cle a ete remplacee chez LUMECAV. |
   | `[lumecav] releve en echec : colis : LUMECAV injoignable` | le VPS ne joint pas `lume33.cloud` en HTTPS (DNS, pare-feu sortant). |

5. [navigateur] Essai reel, avec LUMECAV : photographier un colis d'essai avec
   « + Retour SAV », attendre deux minutes, ouvrir l'onglet Retours. A voir : la
   ligne « SAV n », sa photo, les deux boutons. Cliquer « Remettre en stock » :
   « Décision partie à LUMECAV ». Cote LUMECAV : la tache dans « Mon poste ».

### Revenir en arriere

- **Eteindre le pont** : vider les trois variables (ou les retirer), puis
  `cd /root && docker compose up -d crm`. Les colis restent « reçu » chez
  LUMECAV, les decisions deja prises restent en base et repartiront au
  rallumage. Rien ne se perd.
- **Revenir au code d'avant** : `infra/build-et-deploiement.md`, section 3 bis.
  La migration 034 n'a pas a etre defaite : l'ancien code ignore ses colonnes,
  et un `transporteur` facultatif ne le gene pas (il en ecrit toujours un).
  Seule consequence : les retours venus de LUMECAV deja arrives s'afficheraient
  dans l'ancien ecran sans transporteur, avec un statut modifiable.
- **Couper la cle**, cote LUMECAV : voir l'en-tete de `deploy/sav-cle.sh` du
  depot `lumecav-crm` (rotation, ou retrait du role).

---

## 4. Rejouer les essais

Sans base, joue par `npm run bancs` : `outils/bancs/retours-lumecav-liaison.mjs`
(pont eteint, configuration incomplete, pont actif, pannes).

De bout en bout, sur une vraie base, avec le faux CRM LUMECAV de
`outils/bancs/retours-faux-lumecav.mjs` : `npm run banc:retours`. Une base
jetable (Docker), a monter une fois :

```bash
docker run -d --name banc-sav-retours -e POSTGRES_PASSWORD=banc -p 127.0.0.1:55439:5432 postgres:16-alpine
```

```bash
docker exec banc-sav-retours psql -U postgres -c "CREATE DATABASE crm_cbdoo" -c "CREATE ROLE crm_app LOGIN" -c "CREATE ROLE crm_web LOGIN PASSWORD 'banc'"
```

```bash
for f in db/schema.sql db/migrations/01[3-9]-*.sql db/migrations/0[23]*.sql db/grants.sql; do grep -v '^\\\(un\)\?restrict' "$f" | docker exec -i banc-sav-retours psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 -q || break; done
```

```bash
BANC_ADMIN_CRM_URL=postgres://postgres:banc@127.0.0.1:55439/crm_cbdoo BANC_CRM_URL=postgres://crm_web:banc@127.0.0.1:55439/crm_cbdoo npm run banc:retours
```

(Un fichier par appel a `psql`, et pas tout d'un trait : `db/schema.sql` vide
le `search_path` de sa session, les migrations suivantes n'y trouveraient plus
leurs tables.)

A voir : `TOUT PASSE`. Puis `docker rm -f banc-sav-retours`.

Ce que ces bancs ne prouvent pas : la vraie passerelle de LUMECAV (le faux
LUMECAV rejoue le contrat, il n'est pas LUMECAV), et le rendu de l'ecran. Le
premier se prouve a l'etape B.5 ci-dessus.
