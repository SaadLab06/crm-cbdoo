# Construire et deployer le CRM

L'image est construite **sur le VPS**, jamais sur le Mac. Deux raisons : pas de
registre a payer ni a administrer, et surtout le Mac est **ARM** quand le VPS
est **x86_64**. Construire sur place supprime toute question d'architecture
croisee — sauf une, celle de la section 1, qui est le mode d'echec le plus
probable du premier deploiement.

---

## 1. Le piege du lockfile multi-plateforme

**C'est le point le plus risque de tout le livrable 2. A verifier AVANT de
tenter le premier build sur le VPS.**

### Le probleme

Vite embarque des binaires natifs, un paquet different par plateforme, declares
en dependances **optionnelles** : npm n'installe que celui de la machine
courante. Le Mac recoit les variantes `darwin-arm64`, le VPS a besoin des
variantes `linux-x64-gnu`.

**Attention aux noms : Vite 8 n'utilise ni Rollup ni esbuild.** Il s'appuie sur
**Rolldown** et **lightningcss**, deux binaires Rust. Chercher
`@rollup/rollup-linux-x64-gnu` ou `@esbuild/linux-x64` — les noms de l'ancienne
generation, encore partout dans les articles en ligne — ne renvoie rien ici et
laisse croire a tort que le lockfile est incomplet.

Les deux familles reellement presentes, huit plateformes chacune :

- `@rolldown/binding-*` — l'empaqueteur
- `lightningcss-*` — le traitement CSS

Le `package-lock.json` genere sur le Mac est **cense** decrire toutes les
plateformes, pour que `npm ci` sache quoi installer ailleurs. npm les omet
parfois. Le build sur le VPS echoue alors sur un `Cannot find module
@rolldown/binding-linux-x64-gnu` — un message qui ressemble a une dependance
manquante, alors que c'est le lockfile qui est incomplet.

Le VPS est sous Ubuntu, donc **glibc** : ce sont les variantes `-gnu` qui
comptent, pas les `-musl`. C'est aussi pour ca que l'image de base est
`trixie-slim` et non alpine — avec alpine il faudrait les `-musl`, et une
famille de plus a verifier.

### Le controle — [MAC], avant de pousser

**Le garde-fou**, a passer d'abord :

```bash
grep -c "linux-x64-gnu" package-lock.json
```

Un nombre **superieur a zero** : le lockfile decrit la plateforme du VPS.
**Zero** : il est incomplet, appliquer la remediation ci-dessous.

**Le controle detaille**, qui liste les familles reellement presentes :

```bash
grep -oE '"[^"]*linux-x64-gnu"' package-lock.json | sed 's|"node_modules/|"|' | sort -u
```

Deux lignes attendues, une par famille :

```
"@rolldown/binding-linux-x64-gnu"
"lightningcss-linux-x64-gnu"
```

Le motif ne presume **rien** : ni le nom de l'empaqueteur, ni la presence d'un
scope `@xxx/`. Il attrape toute chaine du fichier contenant `linux-x64-gnu`, et
la trouvaille reste lisible meme si la chaine d'outils change encore. Meme
commande sur `darwin-arm64` pour la contre-epreuve cote Mac.

### AVERTISSEMENT — un controle trop precis ment

Ce controle a ete ecrit faux **deux fois**, et les deux fois il renvoyait zero
en donnant a croire que le lockfile etait casse alors qu'il etait parfaitement
sain.

1. **Presomption sur le moteur.** Le motif nommait
   `@rollup/rollup-linux-x64-gnu` et `@esbuild/linux-x64`. Ce sont les noms de
   la generation precedente de Vite, ceux qu'on trouve dans tous les articles
   en ligne. Vite 8 utilise **Rolldown**, pas Rollup ni esbuild.
2. **Presomption sur le scope.** Le motif corrige exigeait un scope `@xxx/`.
   Il trouvait bien `@rolldown/binding-linux-x64-gnu`, mais ratait
   `lightningcss-linux-x64-gnu`, qui **n'est pas scope**. Une famille sur deux,
   donc un resultat partiel qui ressemblait a un resultat complet.

La lecon vaut au-dela de ce fichier : quand un controle sert a detecter une
absence, un motif trop specifique produit un **faux positif de panne**. Il
faut chercher large et lire ce qui sort, pas chercher etroit et compter.
Si le grep detaille renvoie zero ligne, **verifier d'abord le motif** avant de
conclure que le lockfile est en cause.

### Etat releve le 31/07/2026

Le lockfile genere sur le Mac **est complet**. Verifie a la generation :
16 paquets natifs, les 8 plateformes de `@rolldown/binding` (1.2.1) et les 8 de
`lightningcss` (1.33.0), `linux-x64-gnu` et `darwin-arm64` compris. Le premier
deploiement ne devrait donc pas rencontrer ce mode d'echec.

Le controle reste a rejouer **a chaque fois que `package-lock.json` change** :
c'est la regeneration du lockfile qui peut perdre des plateformes, pas son
transport.

### La remediation — [MAC]

npm 11 accepte des surcharges de plateforme (`--os`, `--cpu`, `--libc`),
verifie sur ce Mac. On regenere le lockfile en resolvant pour la cible :

```bash
npm install --os=linux --cpu=x64 --libc=glibc --package-lock-only
```

`--package-lock-only` n'ecrit que le lockfile et ne touche pas a
`node_modules` : le developpement local sur le Mac n'est pas casse par la
commande elle-meme.

**Puis reverifier les deux greps**, et en plus que les entrees du Mac ont
survecu :

```bash
grep -c "darwin-arm64" package-lock.json
```

Si ce compte tombe a zero, le lockfile ne decrit plus que Linux : `npm ci`
echouera desormais sur le Mac. Dans ce cas, utiliser `npm install` en local et
garder `npm ci` pour l'image — ou repartir d'un `rm -rf node_modules
package-lock.json` suivi d'un `npm install` simple, et recommencer.

> Cette remediation n'a **pas** ete eprouvee sur ce depot : le lockfile genere
> le 31/07/2026 etait complet, il n'y a donc rien eu a reparer. Le controle,
> lui, a bien ete passe. Si la remediation se comporte autrement que decrit le
> jour ou elle servira, corriger cette section plutot que de la contourner.

### Pourquoi ne pas simplement utiliser `npm install` dans le Dockerfile

Ca reglerait le probleme et en creerait un pire : `npm install` resout les
versions au moment du build. Deux constructions du meme commit, a deux semaines
d'ecart, n'installeraient pas les memes dependances. On perdrait la seule chose
qui permet d'affirmer que ce qui tourne sur le VPS correspond a ce qu'on a lu
sur le Mac. Le lockfile reste versionne, et `npm ci` reste la regle.

---

## 2. Le premier build n'a aucun cache

Tout le raisonnement sur l'ordre des couches du `Dockerfile` — package.json et
le verrou d'abord, `npm ci` ensuite, le code source en dernier — ne vaut que
pour les deploiements **suivants**.

**Le premier build part de rien** : telechargement de l'image de base, puis un
`npm ci` complet, plusieurs centaines de paquets, des dizaines de milliers de
petits fichiers. Le cout n'est pas la memoire, c'est l'**entree/sortie disque**,
sur une machine qui fait deja tourner neuf conteneurs dont PostgreSQL et n8n.

**Consigne : faire ce premier build a un moment choisi, en surveillant.** Pas
juste avant de fermer le portable, pas pendant une matinee ou Jay travaille.

Releve a passer avant — [VPS] :

```bash
free -h && docker system df && df -h /
```

Si la memoire disponible descend sous 1,5 Go, plafonner le tas de Node pour le
build plutot que de laisser le noyau choisir sa victime parmi les conteneurs en
cours :

```bash
NODE_OPTIONS=--max-old-space-size=1024 docker compose build crm
```

Les 2 Go de swap servent de filet. Un build qui swappe est lent, pas plante —
c'est acceptable pour une operation faite a un moment choisi. Ce qui ne le
serait pas, c'est que l'OOM killer arrete `crm-postgres` ou `root-n8n-1`
pendant ce temps.

Les deploiements suivants ne rejouent `npm ci` que si `package-lock.json` a
change. Un deploiement ordinaire ne touche que `src/` : seul le build Vite est
refait, en quelques dizaines de secondes.

---

## 2 bis. Le umask de la session contamine l'image — panne du 01/08/2026

**Panne reelle, diagnostiquee, corrigee. Elle se reproduira si le Dockerfile
est simplifie un jour.**

### Ce qui s'est passe

Un `umask 077` avait ete pose dans la session SSH pour creer un fichier de
secrets. Il etait toujours actif au `git pull` suivant.

**Git ecrit les fichiers qu'il extrait en appliquant le umask de la session
qui le lance.** Le pull a donc produit un `server.js` et un `package.json` en
`-rw------- root:root` sur le disque du VPS. `COPY`, sans drapeau, **preserve
les bits de permission de la source** : l'image a recu les memes 600. Le
conteneur tourne en `node` (uid 1000), qui ne pouvait donc pas lire son propre
point d'entree.

Trois raisons pour lesquelles c'est difficile a trouver :

1. **L'erreur ne nomme ni git ni le umask.** C'est un `EACCES` au demarrage.
2. **Reposer `umask 022` ensuite ne repare rien.** Le umask s'applique a la
   creation ; les fichiers existaient deja avec leurs mauvais bits.
3. **Le cache de build masque la correction.** Tant que la couche `COPY` n'est
   pas invalidee, un rebuild reutilise la couche fautive.

### Le controle, en cas de doute

```
docker run --rm --entrypoint sh root-crm -c 'ls -la /app'
```

`server.js` doit etre lisible par tous — `-rw-r--r--`.

**La lecture qui tranche : comparer `server.js` a `dist/`.**

| Observation | Diagnostic |
|---|---|
| `dist/` en 644 **et** `server.js` en 644 | tout va bien |
| `dist/` en 644 mais `server.js` en 600 | **le probleme vient du DISQUE SOURCE, pas du build** |
| tout en 600 | le umask de l'image elle-meme, cas different et improbable |

Le raisonnement tient a l'origine des fichiers : `dist/` est **produit dans
l'etage de build**, donc avec le umask de l'image. `server.js` est **copie du
disque du VPS**. Si les deux divergent, le disque est en cause — pas Docker.

### La correction, cote Dockerfile

`COPY --chown=node:node --chmod=644` sur les copies de fichiers de l'etage
d'execution. **C'est `--chmod` qui fait le travail** : il ecrase les bits de
la source, donc l'image ne depend plus des permissions du disque qui l'a
construite. `--chown` seul suffirait dans ce cas precis — `node` deviendrait
proprietaire et 600 accorde `rw` au proprietaire — mais il ne corrigerait rien
si la source etait en 000, et cesserait de proteger le jour ou `USER`
changerait.

**Pas de `--chmod` sur la copie de `dist/`** : le drapeau s'applique aussi aux
repertoires, et un repertoire en 644 perd son bit d'execution, donc ne peut
plus etre traverse. On remplacerait une panne par une autre.

### La cause premiere, cote habitudes

Voir la regle absolue 8 de `CLAUDE.md` : **ne jamais laisser un umask
restrictif actif au-dela de la commande qui en a besoin.**

```
(umask 077; printf 'CLE=valeur\n' > /root/crm.env)
```

Les parentheses ouvrent un sous-shell : le umask meurt avec lui, et la session
retrouve le sien. Sans elles, il reste actif jusqu'a la deconnexion et
contamine tout ce que la session ecrit ensuite — a commencer par le prochain
`git pull`.

---

## 2 ter. Le controle obligatoire avant tout `git push` — panne du 07/08/2026

**[MAC]**, dans `~/crm-cbdoo`, avant **chaque** `git push` de deploiement :

```bash
npm run verifier
```

**Tant que cette commande ne sort pas en code 0, on ne pousse pas.** Elle
enchaine trois choses, dans cet ordre :

1. `node --check server.js` — la grammaire ;
2. `node outils/verifier-chargement.mjs` — le **chargement reel** du module ;
3. `vite build` — le front.

### Ce qui s'est passe

Le deploiement de l'onglet Telephone a mis l'appli **hors service**, conteneur
en `Restarting` en boucle :

```
ReferenceError: Cannot access 'SQL_ETAT_SMS' before initialization
    at file:///app/server.js:966:14
```

`SQL_ETAT_SMS` etait interpolee dans `SQL_MESSAGES` — une autre constante de
**niveau module** — alors qu'elle etait declaree 450 lignes plus bas. En ESM,
un `const` n'est pas remonte comme une fonction : entre le debut du module et
sa ligne de declaration il est dans sa **zone morte temporelle**, et y toucher
leve cette erreur. Au CHARGEMENT du fichier, donc avant la premiere requete —
le processus meurt au demarrage, Docker le relance, la boucle s'installe.

### Pourquoi `node --check` ne suffit pas

`node --check` valide la **grammaire**, jamais l'ordre d'execution. Le fichier
etait parfaitement bien forme : il passait le controle. Il fallait quelque
chose qui **execute** le corps du module — c'est tout ce que fait
`outils/verifier-chargement.mjs` : il importe `server.js`. Si l'import
aboutit, tout le code de niveau module s'est execute, donc plus aucune
constante n'est lue avant sa declaration.

### Ce qu'il attrape

- toute constante lue avant sa declaration au niveau du module — la panne
  ci-dessus, reproduite a l'identique lors du test du script ;
- toute exception levee au chargement : import manquant, `require` d'un module
  absent, appel de fonction en tete de fichier qui echoue ;
- une regression de la section 1 de `server.js`, qui refuse de demarrer mal
  configure — le script lui fournit des variables factices juste assez
  plausibles pour la franchir, et sortirait en erreur si ces garde-fous
  changeaient de forme.

### Ce qu'il n'attrape PAS

Il faut le savoir pour ne pas lui faire dire plus qu'il ne dit :

- **aucune route, aucune requete SQL, aucun comportement.** Il ne prouve pas
  qu'une requete est juste, seulement que le fichier se charge ;
- **rien cote PostgreSQL.** Le pool `pg` n'ouvre aucune connexion tant qu'on ne
  lui demande pas de requete ; `verifierBase()` echoue dans le vide et l'appli,
  par conception, ne s'arrete pas pour autant ;
- **rien sur les droits de `crm_web`** ni sur le contenu des donnees ;
- **rien sur le lockfile multi-plateforme** — c'est la section 1, elle reste
  entiere.

Trois details qui le rendent utilisable sans rien casser sur le Mac : il pose
des variables d'environnement **factices** (aucun secret), il force
`CRM_PORT=0` — port libre tire au hasard, donc aucun conflit avec un
`npm run dev` deja lance —, et il sort explicitement, sinon le serveur HTTP
qu'il vient de demarrer retiendrait la boucle d'evenements.

### La lecon, et elle depasse ce bug

L'onglet Telephone **avait ete verifie au navigateur**, ecran par ecran, avant
d'etre pousse. La verification portait sur un **serveur bouchon** qui servait
`dist/` et repondait aux appels `/api` avec des donnees en dur.

Le bouchon servait le front. **Le vrai `server.js` n'a jamais ete charge.**

Une verification visuelle qui passe ne dit donc rien du serveur : elle donne
une **fausse assurance**, d'autant plus trompeuse qu'elle est longue et
detaillee. Un bouchon vaut pour ce qu'il simule, et pour rien d'autre.

Corollaire, valable pour la suite : **tout ce qui n'a pas ete execute n'a pas
ete verifie**, quel que soit le nombre de captures d'ecran.

Le bouchon avait meme sa propre divergence : il ne repliait pas les `/api`
inconnus en JSON, la ou le vrai serveur le fait expres. Un ecran blanc en a
decoule, imputable au bouchon seul. Deux comportements differents entre le
bouchon et la production, c'est deja un de trop.

---

## 3. La sequence de deploiement

**Prerequis : `npm run verifier` est passe sur le Mac (section 2 ter).**

**[VPS]**, depuis `/root` :

```bash
git -C /root/crm-cbdoo pull
```

```bash
docker compose build crm
```

```bash
docker compose up -d crm
```

**Construire puis demarrer, jamais `up --build`.** Pendant la construction —
qui dure — l'ancien conteneur continue de servir. La bascule n'a lieu qu'au
`up -d`, et elle est immediate. Avec `up --build`, le service est indisponible
pendant tout le build.

Ne jamais passer `docker compose up -d` **sans nom de service** : ca recreerait
aussi traefik, n8n et gotenberg. Redemarrer n8n fait perdre des webhooks
WooCommerce.

---

## 3 bis. Revenir en arriere — ecrit le 08/09/2026

Cette section manquait. Elle a ete ecrite **a froid**, au calme apres un
deploiement ordinaire, et non un soir de panne : c'est le seul moment ou on
l'ecrit bien.

### Il n'y a AUCUN artefact a restaurer

`dist/` est dans `.gitignore` et n'existe nulle part en dehors de l'image :
l'etage 1 du Dockerfile le construit, l'etage 2 le recopie. Il ne transite pas
par git, il n'est sauvegarde nulle part, il ne se telecharge de nulle part.

**Revenir en arriere, c'est donc RECONSTRUIRE depuis le commit precedent.** Ce
n'est pas une restauration, c'est un deploiement de plus qui vise un commit
plus ancien — toute la section 3 s'applique mot pour mot.

### D'abord, garder la preuve — [VPS]

Avant de reconstruire, relever ce qui cloche :

```bash
docker compose logs crm --tail=100
```

Une fois le conteneur remplace, le journal du precedent part avec lui. On se
retrouve alors avec une panne reparee dont on ignore la cause — donc qui
reviendra au prochain deploiement, et qu'on cherchera depuis zero.

### Le chemin garanti — [VPS]

Reperer le commit d'AVANT celui qui a casse :

```bash
git -C /root/crm-cbdoo log --oneline -5
```

Puis, en remplacant `<sha>` par ce commit :

```bash
git -C /root/crm-cbdoo checkout <sha>
```

```bash
docker compose build crm
```

```bash
docker compose up -d crm
```

**Meme regle qu'au deploiement : construire d'abord, basculer ensuite.**
L'ancien conteneur — celui qui est casse — continue de servir pendant tout le
build. C'est desagreable et c'est le bon compromis : une appli degradee vaut
mieux qu'une appli absente, et le build dure quelques minutes.

Jamais `docker compose up -d` sans nom de service, ici comme ailleurs : ca
recreerait n8n et ferait perdre des webhooks WooCommerce.

Ce chemin est le **seul garanti** : il repart de la source et ne suppose rien
sur ce qui traine dans le cache Docker.

### Remettre le clone droit ensuite — [VPS]

`checkout <sha>` laisse le clone du VPS en **HEAD detachee**. Tant qu'il y
reste, `git pull` ne ramene plus rien : le deploiement suivant reconstruirait
le meme vieux commit **sans que rien ne le signale**. La panne se lit alors
« mon correctif n'a aucun effet », et on va la chercher dans le code.

```bash
git -C /root/crm-cbdoo checkout main
```

A faire des que le correctif est pousse, pas plus tard.

### Le chemin rapide — CONDITIONNEL, non eprouve

Juste apres un deploiement, l'image precedente est encore sur la machine, sans
tag : c'est celle que `build` vient de remplacer. La retaguer eviterait la
reconstruction. Mais elle n'est la que si personne n'a nettoye entre-temps, et
rien ne le garantit.

Se donner la preuve avant d'y compter :

```bash
docker images --filter "dangling=true"
```

**Ce chemin n'est volontairement pas ecrit ici comme une procedure : il n'a
jamais ete passe sur cette machine.** Le jour ou il le sera pour de vrai,
l'ecrire ici avec la commande de retag exacte, et pas avant. En attendant, le
chemin garanti coute quelques minutes de build et ne se discute pas.

### CE QUE LE RETOUR ARRIERE NE DEFAIT PAS

**Le code revient, la base ne revient pas.** Un lot qui portait une migration
laisse son schema en place : reconstruire une image ancienne redonne un code
qui ignore les colonnes ajoutees. Selon le cas c'est inoffensif — une colonne
de plus que personne ne lit — ou c'est une seconde panne par-dessus la
premiere.

La question a se poser AVANT de revenir en arriere est donc toujours la meme :
**ce lot touchait-il `db/` ?** Si oui, le retour arriere du code ne suffit pas,
et celui de la base se decide ligne a ligne, jamais en bloc.

Exemple du 08/09/2026, le lot de navigation (pile d'historique, fleche retour,
memoire des listes) : aucune migration, aucune ecriture en base, rien que du
cote navigateur. Son retour arriere etait donc sans effet de bord. **Ce n'est
pas le cas general de ce projet** — ne generalise pas cet exemple.

---

## 4. Hygiene des images — surveillance, jamais de nettoyage global

Un VPS qui reconstruit a chaque deploiement accumule des images sans tag, les
couches remplacees du build precedent.

**`docker image prune` est INTERDIT sur cette machine, meme sans `-a`.** La
commande agit sur la machine entiere, pas sur ce projet. Ce VPS heberge
evolution-api, crawl4ai, gotenberg et n8n, dont trois services qui ne sont pas
administres ici. Le risque est modere — sans `-a`, seules partent les images
sans tag et sans conteneur — mais il porte sur des services tiers, pour un gain
de quelques centaines de megaoctets sur un disque qui en a **68 Go de libres**.
Le rapport est mauvais.

A la place, **surveiller** — [VPS], de temps en temps :

```bash
docker system df
```

Si la ligne *Images* montre un `RECLAIMABLE` qui monte franchement, nettoyage
**cible**, image par image, apres avoir regarde ce qu'on supprime :

```bash
docker images --filter "dangling=true"
```

puis un `docker rmi` sur les identifiants qu'on a lus, et sur eux seuls.

---

## 5. Point ouvert — deux versions de Node, celle du Mac et celle du conteneur

Ce n'est pas une tache, c'est un ecart connu qu'il faut avoir en tete.

| Ou | Version | Ligne |
|---|---|---|
| Mac, developpement | **25.6.1** | impaire, jamais LTS, **fin de vie le 01/06/2026** |
| Conteneur, production | **24.18.1** | Active LTS jusqu'au 20/10/2026 |

**Consequence : un build local qui passe ne prouve pas que celui du conteneur
passera.** Ce sont deux runtimes differents, sur deux architectures
differentes. Le build du 31/07/2026 a reussi sur le Mac en 89 ms ; ca ne dit
rien de ce que fera la 24.18.1 sur x86. La seule preuve est le build sur le
VPS.

La ligne 25 ne recoit plus de correctif, pas meme de securite. Ca ne met rien
en danger ici — elle ne sert qu'a construire et a lancer un serveur en local,
elle n'est jamais exposee — mais c'est un outil qui ne sera plus repare.

**Aligner le Mac sur Node 24 serait souhaitable**, par exemple avec un
gestionnaire de versions, ce qui ferait aussi disparaitre l'ecart ci-dessus.
**A faire un jour creux : c'est hors perimetre de l'etape 0.** Tant que ce
n'est pas fait, se souvenir que le `npm run build` local est un test de
plausibilite, pas une validation.

Le champ `engines` de `package.json` couvre volontairement les deux versions,
parce qu'elles fonctionnent reellement toutes les deux. Il declare une
compatibilite, pas une identite : l'identite est figee par le `Dockerfile`.

**Le plancher `>=22.12.0` vient des `engines` DECLARES par les dependances, pas
d'un test.** Personne n'a jamais construit ce projet en 22.12 — ni le Mac en
25.6.1, ni le conteneur en 24.18.1. C'est une compatibilite annoncee, pas
eprouvee. Sans consequence tant que rien ne tourne en 22, mais a savoir avant
de s'appuyer dessus.

---

## 6. Ce qui n'est pas encore ecrit

- Le bloc a ajouter a `/root/docker-compose.yml` : **livrable 5**. Il portera
  `build: ./crm-cbdoo`, le contexte etant resolu relativement au repertoire du
  fichier compose, donc `/root`.
- Le controle de sante du conteneur : quand `GET /api/sante` existera, au
  **livrable 6**.
