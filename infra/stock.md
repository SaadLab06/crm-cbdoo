# Stock SAV — mise en production, pas à pas

La procédure complète, **réécrite le 23/09/2026** après les réponses de Karol
(`brief-stock.md`, `PLAN-stock.md`, `DECISIONS-stock.md`). **Rien de ce qui
suit n'a été fait par Claude** : chaque geste est à passer à la main, dans
l'ordre. Chaque étape dit où taper — **[MAC]** terminal du Mac, **[VPS]**
terminal du VPS, **[DBeaver]** sur le Mac, **[n8n]** l'interface n8n,
**[navigateur]** — et ce qu'il faut voir pour savoir que c'est bon.

## Ce que ce déploiement contient, et pourquoi il est plus gros qu'il n'y paraît

**La production n'a jamais reçu le travail de Saad.** Le clone du VPS
(`/root/crm-cbdoo`) tirait l'ancien dépôt `karol2508/crm-cbdoo`, arrêté à
`558de25`. Ce déploiement embarque donc **deux chantiers** :

| Chantier | Commits | Base | Variables **obligatoires** au démarrage | Image |
|---|---|---|---|---|
| « Modifier la commande » (Saad, 21–22/09) | `00c385c`, `8f121d5`, `8db9f2e` | migration **016** + `grants.sql` | `CRM_WEBHOOK_COMMANDE_MODIFIER`, `CRM_BOUTIQUE_URL` | Dockerfile : deux `COPY` de plus (`composition-commande.js`, `catalogue-boutique.js`) |
| Stock SAV (23/09) | la branche `stock-sav` | base **`stock_cbdoo`**, migrations **017**, **018** + `grants.sql` | `CRM_STOCK_DATABASE_URL`, `CRM_WEBHOOK_STOCK_MOUVEMENT`, `CRM_WEBHOOK_COMMANDE_LIRE` | un `COPY` de plus (`mouvements-stock.js`) |

Aucune dépendance npm nouvelle dans les deux (`package-lock.json` inchangé).
**Sans les cinq variables, le conteneur refuse de démarrer** — c'est voulu, et
c'est pour ça que l'étape 12 vient avant le build.

Le workflow n8n de Saad (`crm-commande-modifier`, id `TT2Nqq6YX598J5CR`,
espace de Saad, **inactif**) n'est pas requis pour démarrer : sans lui, seul
le bouton Valider de « Modifier la commande » échoue proprement (502, saisie
conservée). Il est dans la procédure (étape 9) pour être complet.

Aucune étape ne touche aux blocs `traefik` et `n8n` du compose, ni ne
redémarre n8n.

---

## 0. Ce qui doit être vrai avant de commencer — [MAC]

- `stock-sav` est fusionnée dans `main` et poussée sur `SaadLab06/crm-cbdoo`
  (l'`origin` du Mac). C'est **ce dépôt** que le VPS tirera (étape 4).
- `npm run verifier` et `npm run bancs` passent sur le Mac. Ce que ça
  vaut sans Postgres : § 15.

---

## 1. Sauvegarde — [VPS], AVANT tout le reste

La base, en format « custom » (`-Fc`, restaurable table par table par
`pg_restore`), hors du dépôt, datée :

```
mkdir -p /root/sauvegardes
docker exec crm-postgres pg_dump -U postgres -Fc crm_cbdoo \
    > /root/sauvegardes/crm_cbdoo-$(date +%F-%H%M)-avant-stock.dump
ls -la /root/sauvegardes/
```

**À voir** : un fichier de plusieurs Mo, daté d'aujourd'hui. Un fichier de
0 octet = la commande a échoué, ne pas continuer.

L'image CRM qui tourne, taguée pour pouvoir y revenir sans reconstruire :

```
docker inspect --format '{{.Config.Image}} {{.Image}}' crm
docker tag $(docker inspect --format '{{.Image}}' crm) crm:avant-stock-$(date +%F)
docker images | grep -E 'crm'
```

**À voir** : une ligne `crm  avant-stock-2026-09-24` avec le même IMAGE ID
que l'image en service. (Le nom du conteneur est `crm` d'après le compose ;
si `docker inspect crm` répond « No such object », `docker compose ps` donne
le vrai nom.)

Le retour arrière, en cas de besoin, est § 16 : il utilise ces deux objets.

---

## 2. Où en est la base — [DBeaver] sur `crm_cbdoo` en `postgres`

Jouer **`db/etat-migrations.sql`** (une ligne par migration, `appliquee`
t / f, et la colonne `action` qui nomme le fichier à jouer).

**À voir, attendu le 23/09** : 008 → 015 à `t`, **016 à `f`**, 017 et 018 à
`f`, `base_stock_creee = f`. Si 016 est déjà à `t`, sauter l'étape 6. Si une
migration ≤ 015 est à `f`, s'arrêter et regarder : ce n'est pas prévu.

---

## 3. Le fichier d'environnement — [VPS], regarder avant de toucher

Ne rien supposer sur `/root/.env` ou `/root/crm.env`. Ce que le service `crm`
lit **réellement** :

```
grep -n -A40 '^  crm:' /root/docker-compose.yml | grep -nE 'env_file|environment|- CRM_|CRM_[A-Z_]+[=:]|\.env'
```

et ce que le conteneur qui tourne a reçu (**noms seuls**, sans les valeurs) :

```
docker inspect crm --format '{{range .Config.Env}}{{println .}}{{end}}' | cut -d= -f1 | sort | grep -E '^CRM_'
```

Trois formes possibles, et ce que chacune impose à l'étape 12 :

| Ce que montre le compose | Où ajouter les variables |
|---|---|
| `env_file: - /root/crm.env` (ou un autre chemin) | **dans ce fichier**, une ligne `CLE=valeur` par variable ; rien à changer dans le compose |
| `environment:` avec `- CRM_X=${CRM_X}` | la valeur dans le fichier que Compose substitue (`/root/.env` par défaut, ou `--env-file`) **et** une ligne `- CRM_X=${CRM_X}` par variable dans le bloc |
| `environment:` avec `- CRM_X=valeur` en clair | une ligne par variable dans le bloc, en clair |

**Règle du `umask`** (`CLAUDE.md`, règle 8 ; panne du 01/08/2026) : un fichier
de secrets se crée ou se complète **dans un sous-shell** avec `umask 077`,
entre parenthèses — le `umask` meurt avec le sous-shell. **Jamais de `git
pull`, `git fetch`, `git merge` ni `docker compose build` sous `umask 077`** :
les fichiers écrits deviendraient illisibles pour l'utilisateur `node` du
conteneur (`EACCES` sur `server.js` au démarrage).

---

## 4. Le code, depuis `saad` — [VPS]

`/root/crm-cbdoo` a deux distants : `origin` = `karol2508/crm-cbdoo` (ancien,
plus à jour) et `saad` = `SaadLab06/crm-cbdoo` (la référence). **On tire depuis
`saad`.** Dans un shell **sans** `umask` restrictif (`umask` doit répondre
`0022`) :

```
umask
git -C /root/crm-cbdoo status --short --branch
git -C /root/crm-cbdoo fetch saad
git -C /root/crm-cbdoo checkout main
git -C /root/crm-cbdoo merge --ff-only saad/main
git -C /root/crm-cbdoo log --oneline -3
ls -l /root/crm-cbdoo/server.js /root/crm-cbdoo/mouvements-stock.js
```

**À voir** : `umask` → `0022` ; `status` propre (sinon `git stash` d'abord et
regarder ce qui traîne) ; `merge --ff-only` qui avance sans conflit — s'il
refuse, `main` du VPS a divergé : `git -C /root/crm-cbdoo log --oneline -5
main saad/main`, et on regarde avant de forcer ; `log` dont le premier commit
est le commit de fusion de `stock-sav` ; les deux fichiers en `-rw-r--r--`
(lisibles par tous — c'est ce que le `umask` protège).

---

## 5. La base `stock_cbdoo` — [VPS]

```
docker exec -it crm-postgres psql -U postgres -d postgres \
    -c "CREATE DATABASE stock_cbdoo ENCODING 'UTF8'"
docker exec -i crm-postgres psql -U postgres -d stock_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/stock/001-base-stock.sql
docker exec -i crm-postgres psql -U postgres -d stock_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/stock/grants.sql
```

**À voir** : `CREATE DATABASE` ; le schéma sans erreur ; `grants.sql` qui
finit par deux `NOTICE` « n'a TOUJOURS PAS de mot de passe » (attendu, c'est
l'étape 7). **[DBeaver]** sur `stock_cbdoo` en `postgres` :
`db/stock/verif-stock.sql` — requête 2 **sans ligne**, requête 3 sept types.

---

## 6. Rattrapage de Saad : migration 016 — [VPS] (sauter si 016 = `t` à l'étape 2)

```
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/migrations/016-modifier-commande-droits.sql
```

**À voir** : `GRANT` ×3, `COMMIT`. Ne pas rejouer `grants.sql` ici : il l'est
à l'étape 11, après 017 et 018 — **016 avant 018 est l'ordre obligatoire**
(018 retire l'UPDATE de table que 016 pose, puis accorde les colonnes).

---

## 7. Les deux mots de passe Stock — [VPS]

```
docker exec -it crm-postgres psql -U postgres -d stock_cbdoo
```

À l'invite `stock_cbdoo=#` : `\password stock_app`, `\password
stock_lecture`, `\q`. 32 caractères alphanumériques stricts (pas de `@ / :`).
`\password` hache côté client ; le mot de passe ne traverse ni la connexion ni
un journal (`infra/crm-web-role.md` § 2). **À voir** : « Enter new password »
deux fois, sans erreur.

---

## 8. La credential Postgres Stock — [n8n]

Credentials → Add → **Postgres** : nom `Postgres Stock — stock_cbdoo /
stock_app`, host `crm-postgres`, database `stock_cbdoo`, user `stock_app`,
port `5432`, SSL disable, mot de passe de l'étape 7. **À voir** : le test de
connexion de n8n en vert. Ce n'est **pas** la credential `Postgres CRM`.

---

## 9. Les workflows — [n8n]

1. **Celui de Saad**, `crm-commande-modifier` (`https://n8n.srv1048592.hstgr.cloud/workflow/TT2Nqq6YX598J5CR`,
   espace de Saad) : rattacher la credential WooCommerce Basic Auth
   (**Lecture/Écriture**) sur « Lire la commande » et « Appliquer », puis
   activer. Détail : `infra/n8n-commande-modifier.md` § 4.
2. Import `infra/n8n-commande-lire.workflow.json` : Webhook → Header Auth
   `x-crm-secret — le secret sortant du CRM` ; « Lire la commande » → la même
   credential WooCommerce (lecture suffit) ; vérifier **On Error = Continue
   (using regular output)** ; activer.
3. Import `infra/n8n-stock-mouvement.workflow.json` : Webhook → même Header
   Auth ; « Insérer le mouvement » → **Postgres Stock** ; « Répondre au CRM » →
   option **Response Code** = `{{ $json.http }}` ; activer.

**À voir** : trois workflows **Active**. Tant qu'un workflow est inactif,
seule son URL `/webhook-test/...` répond.

---

## 10. Essai à blanc des deux webhooks Stock — [VPS]

Le secret est celui de `CRM_SECRET_WEBHOOK_MAIL` (le lire dans le fichier
trouvé à l'étape 3, sans l'afficher dans l'historique : `read -s S` puis
coller, ou `S=$(grep ^CRM_SECRET_WEBHOOK_MAIL= <fichier> | cut -d= -f2-)`).

```
curl -s -i -H "x-crm-secret: $S" -H 'content-type: application/json' \
  -d '{"uuid":"00000000-0000-4000-8000-000000000001","source":"sav","type":"echantillon",
       "variete":"ESSAI","produit":"ESSAI - 1 gramme","grammage":1,"quantite":1,"grammes":1,
       "reference":"ESSAI","saisi_par":"Karol","saisi_le":"2026-09-24T10:00:00Z"}' \
  https://n8n.srv1048592.hstgr.cloud/webhook/crm-stock-mouvement
```

**À voir** : `HTTP/2 200` et `{"ok":true,"uuid":...,"id":1}` ; **la même
commande une seconde fois** → `409` et `"doublon":true` ; avec
`"type":"promo"` et un autre uuid → `400` et `"type de mouvement inconnu"`.

```
curl -s -H "x-crm-secret: $S" -H 'content-type: application/json' \
     -d '{"commande_id":"457166"}' \
     https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-lire
```

**À voir** : `{"ok":true,"commande_id":"457166","statut":...,"meta":{...
"woe_order_exported":"1" ...}}` — 457166 est exportée (relevé du 23/09). Sur
une commande non exportée, `meta` ne contient pas `woe_order_exported`.

La ligne ESSAI reste dans le journal (un journal ne s'efface pas) ; elle
n'est pas dans le carnet du CRM, donc pas annulable depuis l'écran. Soit on
la laisse (un gramme d'une variété « ESSAI » qui n'existe pas), soit un
troisième `curl` `"type":"contre_passation"`, autre uuid,
`"annule_uuid":"00000000-0000-4000-8000-000000000001"`.

---

## 11. Migrations 017, 018, puis les droits — [VPS]

```
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/migrations/017-mouvements-sav.sql
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/migrations/018-commandes-update-colonnes.sql
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/grants.sql
```

**À voir** : 017 finit par `insere | modifie | supprime` = `t | t | f` ;
018 finit par une ligne `t t t f f f` ; `grants.sql` finit par deux `NOTICE`
(dont « Droits poses »). **[DBeaver]** sur `crm_cbdoo` :
`db/etat-migrations.sql` → **tout à `t`**, `base_stock_creee = t` ;
`db/verif-crm-web.sql` → requête 3 **sans ligne**, `update_de_table_NE_DOIT_PAS = f`.

---

## 12. Les cinq variables — [VPS], selon l'étape 3

Les valeurs :

```
CRM_WEBHOOK_COMMANDE_MODIFIER=https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-modifier
CRM_BOUTIQUE_URL=https://cbdoo.fr
CRM_STOCK_DATABASE_URL=postgres://stock_lecture:<MDP_ETAPE_7>@crm-postgres:5432/stock_cbdoo
CRM_WEBHOOK_STOCK_MOUVEMENT=https://n8n.srv1048592.hstgr.cloud/webhook/crm-stock-mouvement
CRM_WEBHOOK_COMMANDE_LIRE=https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-lire
```

Les facultatives ont leur défaut dans le code depuis le relevé du 23/09
(`woe_order_exported`, absente = non exportée, saisi par `Jay`) : **rien à
poser**.

**Cas `env_file:`** (fichier de secrets, par exemple `/root/crm.env`) — dans
un sous-shell, `umask 077`, en **ajout** (`>>`), jamais en écrasement :

```
(umask 077; cat >> /root/crm.env <<'EOF'
CRM_WEBHOOK_COMMANDE_MODIFIER=https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-modifier
CRM_BOUTIQUE_URL=https://cbdoo.fr
CRM_STOCK_DATABASE_URL=postgres://stock_lecture:MDP@crm-postgres:5432/stock_cbdoo
CRM_WEBHOOK_STOCK_MOUVEMENT=https://n8n.srv1048592.hstgr.cloud/webhook/crm-stock-mouvement
CRM_WEBHOOK_COMMANDE_LIRE=https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-lire
EOF
)
umask
ls -l /root/crm.env
grep -c '^CRM_' /root/crm.env
```

**À voir** : `umask` → `0022` après la parenthèse fermante ; le fichier en
`-rw-------` ; le compte de `CRM_` augmenté de 5. Remplacer `MDP` par le mot
de passe de `stock_lecture` **avant** de coller (pas de `@ / :` dedans).

**Cas `environment:` avec substitution `${...}`** — les mêmes cinq lignes
dans le fichier substitué (même sous-shell), **plus** cinq lignes
`- CRM_X=${CRM_X}` dans le bloc `environment:` du service `crm` du compose,
et rien d'autre dans ce fichier.

Vérifier ce que Compose transmettra, sans démarrer, **noms seuls** :

```
docker compose config crm 2>/dev/null | grep -E '^\s+CRM_[A-Z_]+' | sed 's/[:=].*//' | sort
```

**À voir** : les cinq nouveaux noms dans la liste (avec les anciens).

---

## 13. Le déploiement — [VPS], depuis `/root`, `umask` à `0022`

```
umask
docker compose build crm
docker compose up -d crm
docker compose logs crm --tail=40
```

Construire puis démarrer, jamais `up --build` ; jamais `up -d` **sans nom de
service** (ça recréerait n8n et ferait perdre des webhooks WooCommerce).
`infra/build-et-deploiement.md` § 3.

**À voir** dans le journal : `[demarrage] a l'ecoute sur le port 3000`,
`[base] connexion etablie : crm_web@crm_cbdoo`, et **aucune ligne
`[config]`**. Une ligne `[config] CRM_... est absente` = une variable manque
à l'étape 12 ; le conteneur est en `Restarting` (`docker compose ps`), il
n'a pas remplacé l'ancien de façon utile → corriger l'étape 12 et refaire
`up -d crm`.

Le pool Stock ne se connecte qu'à la première ouverture de l'onglet : un mot
de passe faux se verra à ce moment-là, par le bandeau « La base Stock ne
répond pas ».

---

## 14. La recette — [navigateur], avec Jay

1. Onglet **Stock SAV** → « Échantillon », sans commande, 1 g d'une variété →
   **À voir** : la ligne en « Reçu par le stock », référence `SAV-<n°>`.
2. « Renvoi colis perdu », commande 457118 (celle des essais de Saad) → les
   lignes de fleur cochées, Valider → **À voir** : autant de lignes reçues,
   le cadeau compté en variété nue.
3. **Annuler** sur l'une d'elles, « Oui » → **À voir** : une ligne
   Contre-passation `+`, l'origine barrée « annulée par la ligne n° … ».
4. Onglet **Commandes**, « Modifier la commande » sur **457166** (exportée) →
   **À voir** : le bandeau « Commande déjà exportée » ; enlever 1 g, Valider →
   « Modification enregistrée » et le bouton « Saisir Annulation partielle
   (+1 g) » → clic → onglet Stock prérempli → Valider → reçu.
   Sur une commande **non exportée** : aucun bandeau.
5. Échec puis renvoi : **[n8n]** désactiver `crm-stock-mouvement` ; saisir
   une ligne → **À voir** : « Échec d'envoi », bouton Renvoyer ; réactiver ;
   Renvoyer → « Reçu par le stock ». **[DBeaver]** sur `stock_cbdoo` :
   `SELECT * FROM vue_mouvements ORDER BY id` — une seule ligne pour cet
   uuid.
6. **[DBeaver]** `SELECT * FROM vue_stock` — et se rappeler que ce total est
   **faux tant que les ventes n'y sont pas** (D1).

---

## 15. Ce que `npm run verifier` et `npm run bancs` valent sur le Mac (sans Docker ni Postgres)

| Commande | Postgres ? | Ce qu'elle fait | Passe sur le Mac |
|---|---|---|---|
| `npm run verifier` | **non** | `node --check`, chargement de `server.js` avec des URL factices (il ne se connecte pas), composition (182 cas), Dockerfile, build Vite | **oui** — c'est le contrôle obligatoire avant tout push |
| `npm run bancs` | **non** | 4 bancs : timelines Colissimo/Chronopost, composition, la route « Modifier la commande » avec un **faux pool** et un faux réseau | **oui** |
| `npm run banc:stock` | **oui**, deux bases | le chantier Stock de bout en bout | **non** : sans les variables `BANC_*` il écrit « non lancé » et sort en 0 — ce n'est **pas** un échec ; il a été passé dans un conteneur avec Postgres 16 (63 contrôles) |
| `npm run workflows` | non | les JSON n8n dérivent des specs | oui |

**Un vrai échec, c'est** : une ligne `ECHEC` dans un banc, `NE DEPLOIE PAS`
dans `verifier`, `DIVERGE` dans `workflows`, ou un code de sortie ≠ 0.
« non lancé » de `banc:stock` n'en est pas un. Une erreur `Failed to load
native binding` vient d'un `node_modules` d'une autre plateforme (elle est
apparue dans le bac à sable Linux de Claude, pas sur macOS) : `npm ci` la
règle.

---

## 16. Retour arrière — [VPS]

`infra/build-et-deploiement.md` § 3 bis reste la référence (garder le
journal d'abord : `docker compose logs crm --tail=100`). L'étape 1 a préparé
deux raccourcis :

- **L'image** : remettre l'ancienne en service sans reconstruire.
  `docker tag crm:avant-stock-<date> <nom de l'image que lit le compose>` (le
  nom vient du `docker inspect --format '{{.Config.Image}}' crm` de l'étape 1),
  puis `docker compose up -d crm`. Remettre ensuite le clone au commit
  d'avant (`git -C /root/crm-cbdoo checkout <sha>`), sinon le prochain
  `build` reconstruirait le nouveau code.
- **La base** : les migrations 016–018 sont **additives** (une table, des
  droits) et n'empêchent pas l'ancienne image de tourner — un retour arrière
  de l'image ne demande pas de restaurer la base. Si une restauration
  complète devenait nécessaire :
  `docker exec -i crm-postgres pg_restore -U postgres -d crm_cbdoo --clean --if-exists < /root/sauvegardes/crm_cbdoo-<date>-avant-stock.dump`
  — **destructif**, à faire seulement en connaissance de cause, jamais pour
  annuler ce chantier seul.
- `stock_cbdoo` peut rester : aucune ancienne image ne la lit.

---

## 17. Ce qui reste ouvert après la mise en place

- **Les ventes** (`source = 'export'`) : `vue_stock` est fausse tant qu'elles
  n'y sont pas (D1). Prochain chantier, côté n8n, même table, même fonction
  `inserer_mouvement`, une autre `source`.
- **Le CRM Stock de Lukasz** : ses rôles de lecture, à créer dans
  `db/stock/grants.sql` le moment venu.
