# Recreer le conteneur `crm-postgres`

`crm-postgres` a ete cree a la main par un `docker run`, hors compose. **La
commande exacte n'a jamais ete ecrite nulle part.** Ce fichier comble ce trou.

Il ne s'agit pas d'une procedure a executer : le conteneur tourne, il n'y a
aucune raison d'y toucher. Ce fichier existe pour le jour ou il faudra le
recreer — mise a jour de l'image, correction du rattachement reseau, migration
sur une autre machine — et ou personne ne se souviendra des options d'origine.

**Source de verite : `infra/crm-postgres-inspect.txt`**, releve du 31/07/2026.
Ne rien supposer au-dela de ce qu'il contient.

---

## 1. `PGDATA` — valeur figee, a ne jamais changer

```
PGDATA=/var/lib/postgresql/data
```

Releve sur le conteneur en service le 31/07/2026. C'est la **valeur par defaut**
de l'image, egale au point de montage du volume : les donnees sont a la racine
de `crm_data`. Le cas du sous-repertoire est ecarte.

**Cette valeur doit etre reportee telle quelle a toute recreation.** C'est la
seule option de la commande dont une erreur est a la fois grave et
**silencieuse**.

L'image `postgres:16` place les donnees dans le repertoire designe par `PGDATA`.
Si une recreation utilisait une autre valeur — par exemple
`/var/lib/postgresql/data/pgdata`, motif frequent qu'on trouve dans beaucoup
d'exemples en ligne — PostgreSQL y trouverait un repertoire vide, se croirait
sur une installation neuve, et **initialiserait une base vide a cote des vraies
donnees, dans le meme volume**.

Le conteneur demarrerait. Les journaux seraient propres. `pg_isready`
repondrait. Et la base serait vide : ni `clients`, ni `crm_app`, ni `crm_web`.
Les vraies donnees seraient toujours la, intactes, a quelques centimetres — mais
plus rien ne les lirait.

Pour reverifier un jour, si un doute subsiste — [VPS] :

```
docker inspect crm-postgres --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^PGDATA='
```

Ce n'est pas un secret, c'est un chemin : sa valeur a sa place dans ce fichier.

---

## 2. Recreer le conteneur — deux cas distincts

Ne rien lancer sans avoir lu la section 1 et la section 3.

**Determiner d'abord dans quel cas on se trouve**, les deux commandes ne sont
pas les memes :

| Cas | Quand | Section |
|---|---|---|
| **Le volume `crm_data` existe et contient les donnees** | Mise a jour d'image, correction du rattachement reseau, changement d'option. **C'est le cas courant.** | **2a** |
| **Le volume est absent ou vide** | Apres une perte, ou sur une machine neuve. | **2b** |

Pour trancher — [VPS] :

```
docker volume inspect crm_data > /dev/null 2>&1 && echo "volume present -> cas 2a" || echo "volume absent -> cas 2b"
```

---

### Prealable, dans les deux cas — un dump frais

**C'est le seul filet.** Le prendre avant de toucher a quoi que ce soit, meme
si une sauvegarde de la nuit existe deja : elle a plusieurs heures, et les
donnees du CRM changent toute la journee.

```
docker exec crm-postgres pg_dump -U postgres -Fc crm_cbdoo > /root/backups/crm_cbdoo_avant-recreation-$(date +%F-%H%M).dump
```

Puis **verifier qu'il n'est pas vide** — un dump dont on n'a pas regarde la
taille n'est pas un dump :

```
ls -lh /root/backups/crm_cbdoo_avant-recreation-*.dump
```

Attendu : un fichier de l'ordre du megaoctet, comparable aux sauvegardes de la
section 6. Quelques centaines d'octets signifient que le dump a echoue et que
l'erreur est partie dans le terminal, pas dans le fichier. Dans ce cas, ne pas
continuer.

---

### 2a. Recreation sur le volume existant — LE CAS COURANT

Quatre commandes, dans cet ordre. **[VPS]**

```
docker stop -t 60 crm-postgres
```

`docker stop` envoie le signal d'arret puis `SIGKILL` apres un delai — 10
secondes par defaut. Sur une base de cette taille l'arret est immediat, mais
`-t 60` ne coute rien et evite un `SIGKILL` en plein point de reprise, qui
forcerait une recuperation au demarrage suivant.

```
docker rm crm-postgres
```

Indispensable : `docker run --name crm-postgres` echoue avec **« name already in
use »** tant qu'un conteneur porte ce nom, meme arrete. C'est a ce moment precis
qu'on improvise si la sequence n'est pas ecrite.

> ### DANGER — ICI, ET SEULEMENT ICI
>
> Entre le `docker rm` et le `docker run` qui suit, **`crm_data` n'est utilise
> par aucun conteneur**. C'est exactement la cible de `docker volume prune`, qui
> supprime les volumes orphelins.
>
> **Ne jamais passer `docker volume prune` sur ce VPS**, et a plus forte raison
> pas maintenant. C'est le seul moment de la vie de la machine ou cette commande
> detruirait toutes les donnees du CRM. Ne pas nettoyer, ne pas ranger, ne pas
> profiter de l'occasion : enchainer directement sur le `docker run`.

```
docker run -d \
  --name crm-postgres \
  --network root_default \
  --restart unless-stopped \
  -p 127.0.0.1:5432:5432 \
  -v crm_data:/var/lib/postgresql/data \
  -e PGDATA=/var/lib/postgresql/data \
  postgres:16
```

**Aucun secret n'est manipule dans ce cas, et c'est voulu.**

`POSTGRES_PASSWORD` et `POSTGRES_DB` ne sont lus par l'image **qu'a
l'initialisation d'un volume vide**. Sur un volume qui contient deja des
donnees, l'entrypoint saute entierement l'initialisation : les deux variables
sont **inertes**. Les passer ne ferait qu'ajouter une manipulation de secret, un
risque d'historique de shell, et l'illusion qu'elles servent a quelque chose.

**Leur absence est meme une securite.** Si le volume s'averait vide alors qu'on
le croyait plein — cas de la perte silencieuse — l'image refuserait de demarrer
avec un message explicite : *« Database is uninitialized and superuser password
is not specified »*. Le conteneur s'arrete au lieu de creer une base vide qu'on
prendrait pour la vraie. La commande **echoue de facon bruyante plutot que de
reussir de facon trompeuse** — c'est exactement ce qu'on veut d'une procedure
qu'on suit sous pression.

Enchainer sur les verifications de la section 8.

#### Consequence pendant l'arret : n8n ne joint plus la base

Entre le `stop` et le `run`, **les 5 workflows n8n n'ont plus de base**. Leur
`Retry On Fail` encaisse quelques secondes, pas quelques minutes.

Ce qui se perd si la fenetre s'allonge : un evenement Tasker — sonnerie,
decroche, SMS — ou un webhook WooCommerce arrivant pendant l'arret echoue, et
n'est rejoue que le temps des tentatives configurees. Passe ce delai,
l'evenement est perdu : rien ne le redemandera. Un appel recu pendant la
recreation peut donc ne jamais apparaitre dans l'historique de Jay.

**A faire a un moment choisi**, hors des heures ou Jay travaille, en ayant les
quatre commandes sous les yeux avant de lancer la premiere.

---

### 2b. Initialisation sur un volume neuf — apres une perte

Ici seulement, `POSTGRES_PASSWORD` est **obligatoire** : c'est lui qui definit
le mot de passe du superutilisateur `postgres` a la creation de la grappe.

**[VPS]** — le fournir sans le laisser dans l'historique du shell :

```
read -rsp "Mot de passe postgres : " POSTGRES_PASSWORD && export POSTGRES_PASSWORD && echo
```

La saisie est masquee. `-p` affiche l'invite : sans elle, le terminal reste
muet et on le croit fige. Le `echo` final remet une ligne, la saisie masquee
n'en produisant aucune. La valeur se trouve dans `/root/.env`.

```
docker run -d \
  --name crm-postgres \
  --network root_default \
  --restart unless-stopped \
  -p 127.0.0.1:5432:5432 \
  -v crm_data:/var/lib/postgresql/data \
  -e POSTGRES_DB=crm_cbdoo \
  -e PGDATA=/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD \
  postgres:16
```

Puis, immediatement :

```
unset POSTGRES_PASSWORD
```

**Ce que ce cas exige ensuite, et que 2a n'exige pas.** Le conteneur ne contient
alors qu'une base `crm_cbdoo` **vide** et le seul superutilisateur `postgres` :

1. Restaurer les donnees — section 6. **La procedure n'est pas documentee**,
   c'est le trou connu de ce projet.
2. Rejouer `db/grants.sql` — les roles ne sont pas dans les sauvegardes,
   section 5.
3. Reposer le mot de passe de `crm_web` — `infra/crm-web-role.md`, section 2.
4. `crm_app` n'est **pas** reconstructible : voir le trou signale en section 5.
   Les workflows n8n resteront a terre.

### Chaque option, et pourquoi elle est la

| Option | Raison |
|---|---|
| `--name crm-postgres` | C'est ce nom que Docker resout sur le reseau. Le changer casserait `CRM_DATABASE_URL` et les 5 workflows n8n. |
| `--network root_default` | **Des la creation**, voir section 3. |
| `--restart unless-stopped` | Redemarre au boot du VPS, mais reste arrete si on l'a arrete a la main. |
| `-p 127.0.0.1:5432:5432` | **Le `127.0.0.1:` n'est pas optionnel.** Sans lui, Docker publie sur `0.0.0.0` et ouvre PostgreSQL sur Internet, en contournant le pare-feu de l'hote — Docker ecrit ses propres regles. |
| `-v crm_data:/var/lib/postgresql/data` | Le volume nomme qui porte les donnees. |
| `-e PGDATA=/var/lib/postgresql/data` | La valeur d'origine. **A ne jamais changer**, section 1. Utile dans les deux cas. |
| `-e POSTGRES_DB=crm_cbdoo` | **Cas 2b uniquement.** Nom de la base creee a l'initialisation. Inerte sur un volume existant. |
| `-e POSTGRES_PASSWORD` | **Cas 2b uniquement.** **Sans `=`** : Docker reprend la valeur du shell, le secret ne passe ni par la ligne de commande, ni par l'historique, ni par `ps`. Inerte sur un volume existant. |
| `postgres:16` | L'image du releve. Pas `postgres:latest` : une base qui change de version majeure toute seule ne redemarre pas. |

### Ce qui n'est PAS dans la commande, volontairement

- **Aucun `POSTGRES_USER`.** Il n'y en a pas aujourd'hui : le superutilisateur
  est `postgres`, valeur par defaut de l'image. En inventer un creerait un
  superutilisateur different et donc une base differente — `db/grants.sql`, qui
  suppose que `postgres` possede tous les objets, ne s'appliquerait plus.
- **Aucun label.** Le releve montre `Labels : {}`. Traefik tourne avec
  `--providers.docker.exposedbydefault=false` : sans `traefik.enable=true`, il
  ignore le conteneur. C'est ce qu'on veut — une base ne s'expose pas en HTTP.
- **Aucun `--health-cmd`, aucun `--shm-size`.** Le conteneur actuel n'en a pas.
  Ce fichier decrit ce qui tourne, il n'ameliore rien au passage.

### `POSTGRES_PASSWORD` ne fait PAS ce qu'on croit

C'est la raison de fond de la separation entre 2a et 2b, et elle merite d'etre
lue une fois pour toutes.

L'image ne lit cette variable **qu'a l'initialisation d'un volume vide**. Sur un
volume qui contient deja des donnees, l'entrypoint saute l'initialisation et ne
la regarde jamais.

**Recreer le conteneur ne remet donc PAS le mot de passe de `postgres` a la
valeur fournie.** Le mot de passe reste celui enregistre dans le volume, ou il
est stocke comme n'importe quel attribut de role. C'est une confusion courante
et elle coute du temps : on croit avoir repris la main, on ne l'a pas.

Corollaire, celui qui a faconne la section 2a : dans le cas courant, **fournir
le mot de passe ne sert a rien**. On manipulait un secret, on risquait une
trace dans l'historique du shell, et on entretenait l'idee fausse que la
variable agissait — tout cela pour une valeur que l'image ne lit meme pas.

Pour reellement changer le mot de passe de `postgres`, il faut un `ALTER ROLE`
depuis psql, exactement comme pour `crm_web` — `infra/crm-web-role.md`,
section 2. Jamais par une recreation de conteneur.

---

## 3. Le rattachement reseau : ne pas reproduire le defaut actuel

Le releve indique `Reseaux : bridge root_default`. Le conteneur actuel est sur
**les deux**, sequelle d'un `docker run` sans `--network` : Docker l'a d'abord
place sur `bridge`, et `root_default` a ete ajoute ensuite.

Aucun autre conteneur ne se trouve sur `bridge` aujourd'hui, le risque est donc
nul dans les faits. Mais `bridge` est le reseau ou atterrit **tout conteneur
lance sans `--network`** — y compris un conteneur jetable lance a la va-vite un
jour de depannage, qui se retrouverait a portee de la base.

**La commande de la section 2 corrige ce defaut** en passant `--network
root_default` des la creation : le conteneur n'est alors rattache qu'a ce seul
reseau. C'est le seul point ou ce fichier s'ecarte volontairement de l'existant.

Verification apres recreation :

```
docker inspect crm-postgres --format '{{json .NetworkSettings.Networks}}'
```

Une seule cle attendue, `root_default`. Si `bridge` apparait, le `--network` a
ete oublie.

---

## 4. Ce que cette commande NE fait PAS

**Elle recree un conteneur, pas des donnees.**

Le conteneur n'est qu'un processus : le supprimer et le relancer ne touche a
rien. Toutes les donnees vivent dans le volume nomme **`crm_data`**, qui est un
objet Docker distinct, **survit a `docker rm`**, et n'est efface que par un
`docker volume rm crm_data` explicite.

C'est pour cette raison que la recreation du conteneur est une operation sans
danger, et que la perte du volume est une catastrophe. Deux choses tres
differentes qu'un meme mot — « la base » — recouvre dans la conversation
courante.

Le volume ne doit **jamais** figurer dans une commande de nettoyage. `docker
volume prune` supprime les volumes qu'aucun conteneur n'utilise : entre le
`docker rm` et le `docker run`, `crm_data` est exactement dans ce cas. Ne
jamais passer cette commande sur ce VPS.

L'avertissement est repete **au milieu de la sequence de la section 2a**, la ou
la fenetre existe reellement. Ce n'est pas une redite : ici on explique le
mecanisme a froid, la-bas on previent au moment ou la main est sur le clavier.

---

## 5. Si `crm_data` disparaissait

### Ce qui serait perdu et ne se reconstruit pas

Ces donnees n'existent nulle part ailleurs. Aucune source ne permet de les
regenerer :

- `interactions` — tout l'historique des appels, SMS, mails et notes de Jay.
  Construit evenement par evenement depuis Tasker, jamais reimportable.
- `evenements_tasker` — les evenements bruts du telephone, seule source des
  vues `vue_appels_tasker` et `vue_appels_rattaches`.
- `taches` — la file de travail du SAV.
- `sms_sortants` — la file d'envoi et l'historique des SMS.
- `renvois`, `retours`, `demandes_chronopost` — le suivi SAV.
- Sur `clients` : `note_sav`, `aime`, `evite` — la connaissance client, saisie
  a la main, qui n'existe que la.

### Ce qui serait reconstructible, avec du travail

- `clients`, `commandes`, `lignes_commande` — reimportables depuis WooCommerce
  via n8n, au prix d'un rattrapage complet. Les identifiants internes
  changeraient, ce qui rendrait de toute facon inutilisables les
  `client_id` et `commande_id` des tables ci-dessus.
- `evenements_woo` — les charges utiles des webhooks recus. Perdues, mais sans
  valeur propre une fois les commandes reimportees.

### Les roles ne sont PAS dans l'image

`crm_app` et `crm_web` sont des objets de la grappe PostgreSQL, **crees en
SQL**, jamais par l'image. Un conteneur recree sur un **volume neuf** ne
contiendrait que le superutilisateur `postgres` cree par `initdb`.

Dans ce cas, apres restauration des donnees :

1. Rejouer **`db/grants.sql`** — recree `crm_web` et ses droits.
2. Reposer le mot de passe de `crm_web` — **`infra/crm-web-role.md`**,
   section 2. `grants.sql` n'en pose aucun.
3. Verifier avec **`db/verif-crm-web.sql`**.

> **TROU CONNU ET CONFIRME, a traiter hors etape 0.** `crm_app` n'a **aucun
> script** dans ce depot. `db/grants.sql` ne recree que `crm_web`. Si le volume
> etait perdu, `crm_web` serait reconstructible en une commande et **`crm_app`
> ne le serait pas** : les 5 workflows n8n resteraient a terre, sans que rien
> n'indique quels droits leur rendre. `CLAUDE.md` dit seulement qu'il « a tous
> les droits sur toutes les tables », ce qui ne se rejoue pas.
>
> **Les sauvegardes ne bouchent pas ce trou**, et ce n'est pas une supposition :
> les fichiers de `/root/backups` sont au format personnalise (section 6), or
> `pg_dumpall` — le seul outil qui exporte les roles — ne sait produire que du
> texte. Un fichier en format personnalise est donc necessairement le produit
> d'un `pg_dump` **d'une seule base**, et un `pg_dump` n'a jamais contenu de
> definition de role. Les sauvegardes portent les donnees, pas les comptes qui
> y accedent.
>
> Le releve serait une lecture seule et ne modifierait pas `crm_app` : un
> `pg_dumpall --roles-only` sur la grappe produirait sa definition exacte, a
> verser au depot. **A decider, ce n'est pas dans le perimetre de l'etape 0.**

---

## 6. Les sauvegardes — ce qu'on sait, et ce qu'on ne sait pas

### Ce qui est etabli

`/root/backups`, releve du 31/07/2026 :

```
crm_cbdoo_2026-07-29.dump        32 600 octets
crm_cbdoo_2026-07-30.dump       560 562 octets
crm_cbdoo_2026-07-31.dump     1 321 869 octets
```

- **Un fichier par jour**, nomme d'apres la base et la date.
- **Extension `.dump`**, format **personnalise** (`pg_dump -Fc`). La
  restauration se fait donc avec **`pg_restore`**, **jamais avec `psql`**. Les
  deux outils ne sont pas interchangeables : donner un fichier au mauvais
  produit une erreur d'entree de jeu.
- Les sauvegardes sont produites par un script, **`backup_crm.sh`**.
- Une copie est deposee sur **Google Drive** : il existe donc un exemplaire hors
  de la machine.
- Elles couvrent la **seule base `crm_cbdoo`**, pas la grappe. Elles ne
  contiennent aucun role — voir le trou `crm_app` en section 5.

### PROCEDURE DE RESTAURATION : NON DOCUMENTEE

**Un test a eu lieu le 30/07/2026. Son resultat est connu, sa procedure ne
l'est pas.**

Ce qui est su du test : la sauvegarde a ete **retelechargee depuis Google
Drive**, puis restauree dans une base jetable. **11 clients et 13 commandes** y
ont ete retrouves.

Ce qui n'est pas su : la commande `pg_restore` exacte, ses options, et le nom
de la base jetable. Rien n'a ete note sur le moment, et **ces elements ne
seront pas reconstitues de memoire.**

C'est le meme principe que pour le controle du lockfile dans
`infra/build-et-deploiement.md` : **mieux vaut un trou signale qu'une procedure
plausible.** Une commande `pg_restore` ecrite ici « de tete » aurait l'air d'une
procedure eprouvee, alors qu'elle n'aurait jamais ete executee. Le jour ou elle
servira, personne n'aura le temps de decouvrir qu'elle etait approximative.

**Etat honnete : ce projet sait que sa sauvegarde est restaurable. Il ne sait
pas comment la restaurer.**

### Restaurer depuis Google Drive n'est pas restaurer depuis le dump local

La distinction compte, et c'est elle qui donne sa valeur au test du 30/07 :

- **Depuis le fichier local de `/root/backups`** : on eprouve `pg_dump` et
  `pg_restore`, rien de plus. Si le VPS brule, le test n'a rien prouve.
- **Depuis le fichier retelecharge de Google Drive** : on eprouve **toute la
  chaine** — le dump, l'envoi, le stockage distant, le retelechargement, et la
  restauration. C'est le seul des deux qui couvre le scenario ou l'on perd la
  machine.

Le test du 30/07 est passe par Google Drive. C'est la bonne facon de le faire,
et c'est celle a reprendre.

---

## 7. Points ouverts — a consigner, pas a traiter dans l'etape 0

### 7.1 Refaire le test de restauration en notant les commandes

Rejouer une restauration **depuis Google Drive**, dans une base jetable, en
ecrivant chaque commande au fur et a mesure, puis reporter la procedure en
section 6. Une sauvegarde dont on ne sait pas se servir n'est pas une
sauvegarde, c'est une hypothese.

### 7.2 La base jetable du 30/07 existe peut-etre encore

Le test a cree une base jetable sur le serveur. **Rien ne dit qu'elle a ete
supprimee**, et elle contient de vraies donnees clients.

A verifier — [VPS] :

```
docker exec -it crm-postgres psql -U postgres -c "\l"
```

Toute base autre que `crm_cbdoo`, `postgres`, `template0` et `template1` est
suspecte. Si elle est la, la supprimer : une copie oubliee de la base clients
est une surface de plus, sans aucune contrepartie.

### 7.3 Les sauvegardes gonflent — `evenements_tasker` n'est pas purgee

32 Ko, puis 560 Ko, puis 1,3 Mo en trois jours. La croissance vient de
**`evenements_tasker`**, qui recoit un enregistrement par sonnerie, decroche,
raccroche et SMS.

**`backup_crm.sh` purge `evenements_woo` au-dela de 30 jours, mais pas
`evenements_tasker`.** L'asymetrie n'est pas voulue, c'est un oubli.

Rien d'urgent : 68 Go libres sur le disque. Mais la table ne cesse de croitre,
et elle est la source des vues `vue_appels_tasker` et `vue_appels_rattaches` —
une purge devra tenir compte de ce que ces vues doivent encore montrer, ce qui
en fait une decision metier et pas seulement un nettoyage. **A traiter a froid,
hors etape 0.**

---

## 8. Verifier apres une recreation

**[VPS]**, dans l'ordre :

```
docker inspect crm-postgres --format '{{json .NetworkSettings.Networks}}'
```

Une seule cle : `root_default`.

```
docker inspect crm-postgres --format '{{json .HostConfig.PortBindings}}'
```

`HostIp` doit valoir `127.0.0.1`. Si c'est `0.0.0.0` ou une chaine vide, arreter
le conteneur immediatement : la base est exposee.

```
docker run --rm --network root_default postgres:16 pg_isready -h crm-postgres
```

Attendu : `crm-postgres:5432 - accepting connections`.

```
docker exec -it crm-postgres psql -U postgres -d crm_cbdoo -c "\dt"
```

Les 11 tables doivent apparaitre. **Une liste vide signifie que `PGDATA` ne
pointe pas au bon endroit** — voir section 1. Ne rien ecrire dans cette base :
les vraies donnees sont ailleurs dans le volume, et une ecriture rendrait la
situation plus difficile a demeler.

Enfin, la connexion applicative de bout en bout : `infra/crm-web-role.md`,
section 4.
