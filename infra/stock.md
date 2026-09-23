# Base Stock — mise en place, pas à pas

La procédure de mise en production du chantier Stock SAV (`brief-stock.md`,
`PLAN-stock.md`, `DECISIONS-stock.md`). **Rien de ce qui suit n'a été fait
par Claude** : chaque geste est à passer à la main, par Karol, dans l'ordre.
Chaque étape dit où taper : **[VPS]** terminal du VPS, **[DBeaver]** sur le
Mac, **[n8n]** l'interface n8n, **[MAC]** terminal du Mac.

Ce que ça pose :

- une **deuxième base** `stock_cbdoo` dans le conteneur `crm-postgres`
  existant — pas de nouveau conteneur, rien dans le compose, rien côté
  Traefik ;
- deux rôles, `stock_app` (n8n écrit) et `stock_lecture` (l'appli lit) ;
- deux workflows n8n, `crm-stock-mouvement` et `crm-commande-lire` ;
- cinq variables d'environnement du CRM (deux facultatives) ;
- les migrations 017 et 018 sur `crm_cbdoo`.

Aucune de ces étapes ne touche aux blocs `traefik` et `n8n` du compose, ni ne
redémarre n8n. Le CRM, lui, est redéployé à la fin (étape 7), comme pour
n'importe quelle livraison.

---

## 1. La base `stock_cbdoo` — [VPS]

`CREATE DATABASE` ne s'exécute pas dans une transaction ni dans un fichier
joué sur une autre base : il se tape seul, sur la base `postgres`.

```
docker exec -it crm-postgres psql -U postgres -d postgres \
    -c "CREATE DATABASE stock_cbdoo ENCODING 'UTF8'"
```

Puis le schéma et les droits, depuis le clone du dépôt sur le VPS (le
chemin `/root/crm-cbdoo` est celui de `infra/build-et-deploiement.md`) :

```
docker exec -i crm-postgres psql -U postgres -d stock_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/stock/001-base-stock.sql
docker exec -i crm-postgres psql -U postgres -d stock_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/stock/grants.sql
```

`-i` sans `-t` : on lit un fichier sur l'entrée standard, pas un terminal.
Le second fichier termine par deux `NOTICE` disant que les rôles n'ont pas
de mot de passe : c'est attendu, c'est l'étape 2.

Vérification, **[DBeaver]** connecté en `postgres` sur `stock_cbdoo` :
`db/stock/verif-stock.sql`. La requête 2 (le verdict) ne doit rendre
**aucune ligne** ; la requête 3 montre les sept types.

---

## 2. Les deux mots de passe — [VPS]

Même route que `crm_web` (`infra/crm-web-role.md`, § 2) : `\password`
calcule l'empreinte côté client, le mot de passe ne traverse ni la
connexion ni un journal. 32 caractères alphanumériques stricts (pas de `@`,
`/`, `:` — ce sont des séparateurs d'URL).

```
docker exec -it crm-postgres psql -U postgres -d stock_cbdoo
```

À l'invite `stock_cbdoo=#` :

```
\password stock_app
\password stock_lecture
\q
```

`stock_app` va dans la credential n8n (étape 4). `stock_lecture` va dans
`CRM_STOCK_DATABASE_URL` (étape 6). **Ni l'un ni l'autre dans le dépôt.**

---

## 3. La meta « Export Status » — [DBeaver], lecture seule

Le nom de la meta que le plugin d'export pose sur une commande n'a **pas pu
être vérifié** depuis le Mac (aucun accès WooCommerce). Le CRM part sur
`_wc_customer_order_csv_export_is_exported` (plugin SkyVerge « Customer/Order
CSV Export », valeur `1`), avec `_wc_customer_order_export_csv_is_exported`
en second essai. **À confirmer avant l'étape 6**, par l'une des deux routes.

**Route A — `evenements_woo`, sans rien installer.** Connecté en `postgres`
sur `crm_cbdoo`, les clés de meta qui parlent d'export dans les webhooks
des 30 derniers jours, et leurs valeurs :

```sql
SELECT m ->> 'key'   AS meta,
       m ->> 'value' AS valeur,
       count(*)      AS nb_webhooks,
       max(e.recu_le) AS dernier
  FROM evenements_woo e
  CROSS JOIN LATERAL jsonb_array_elements(e.payload -> 'meta_data') AS m
 WHERE jsonb_typeof(e.payload -> 'meta_data') = 'array'
   AND m ->> 'key' ILIKE '%export%'
 GROUP BY 1, 2
 ORDER BY 1, 2;
```

Si la requête rend une clé avec des valeurs `0` et `1` : c'est elle. Si
elle ne rend **rien**, ce n'est pas une preuve d'absence — le plugin ne
déclenche peut-être aucun webhook en posant sa meta — et il faut la route B.

**Route B — le webhook de lecture, une fois l'étape 5 faite.** Deux
commandes, une exportée et une non exportée, depuis le VPS :

```
curl -s -H "x-crm-secret: $CRM_SECRET_WEBHOOK_MAIL" -H 'content-type: application/json' \
     -d '{"commande_id":"457118"}' \
     https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-lire | python3 -m json.tool
```

La meta qui diffère entre les deux réponses est la bonne.

Ce que ça décide, pour l'étape 6 :

- le nom trouvé ≠ défaut → `CRM_EXPORT_META_CLES=<le nom>` ;
- la meta est **absente** des commandes non exportées (le plugin ne la pose
  qu'à l'export) → `CRM_EXPORT_META_ABSENTE=non_exportee` ; sinon (elle vaut
  `0` avant l'export) → laisser le défaut `inconnue`.

---

## 4. La credential Postgres Stock — [n8n]

Credentials → Add → **Postgres** :

| Champ | Valeur |
|---|---|
| Nom | `Postgres Stock — stock_cbdoo / stock_app` |
| Host | `crm-postgres` |
| Database | `stock_cbdoo` |
| User | `stock_app` |
| Password | celui de l'étape 2 |
| Port | `5432` |
| SSL | disable (réseau Docker interne, comme la credential CRM) |

**Ce n'est pas la credential `Postgres CRM`** : autre base, autre rôle.
`crm_app` n'a aucun droit sur `stock_cbdoo`, c'est voulu.

---

## 5. Les deux workflows — [n8n]

Workflows → Import from file, dans cet ordre :

1. `infra/n8n-commande-lire.workflow.json` — sur « Webhook », rattacher la
   Header Auth `x-crm-secret — le secret sortant du CRM` (celle de la
   modification de commande) ; sur « Lire la commande », la credential
   WooCommerce en Basic Auth (la même que « Modifier la commande »). Vérifier
   que l'option **On Error** du nœud « Lire la commande » est bien
   *Continue (using regular output)*. Activer.
2. `infra/n8n-stock-mouvement.workflow.json` — sur « Webhook », la même
   Header Auth ; sur « Insérer le mouvement », **Postgres Stock** (étape 4).
   Vérifier que l'option **Response Code** du nœud « Répondre au CRM » porte
   bien l'expression `{{ $json.http }}`. Activer.

Les deux chemins de webhook sont `crm-commande-lire` et
`crm-stock-mouvement`. Tant qu'un workflow est inactif, seule son URL de test
répond (`/webhook-test/...`).

Essai à blanc, **[VPS]**, avant de brancher le CRM — un uuid quelconque, une
ligne d'un gramme, puis **la même deux fois** :

```
curl -s -i -H "x-crm-secret: $CRM_SECRET_WEBHOOK_MAIL" -H 'content-type: application/json' \
  -d '{"uuid":"00000000-0000-4000-8000-000000000001","source":"sav","type":"echantillon",
       "variete":"ESSAI","produit":"ESSAI - 1 gramme","grammage":1,"quantite":1,"grammes":1,
       "reference":"ESSAI","saisi_par":"Karol","saisi_le":"2026-09-24T10:00:00Z"}' \
  https://n8n.srv1048592.hstgr.cloud/webhook/crm-stock-mouvement
```

Attendu : `200 {"ok":true,...}` la première fois, `409 {"ok":false,"doublon":true,...}`
la seconde. Avec `"type":"promo"` et un autre uuid : `400` et le motif.
La ligne d'essai reste dans le journal (un journal ne s'efface pas). Elle
n'est pas dans le carnet du CRM, donc pas annulable depuis l'écran : soit on
la laisse — un gramme d'une variété « ESSAI » qui n'existe pas —, soit on la
contre-passe par un troisième `curl`, `"type":"contre_passation"`, un autre
uuid, et `"annule_uuid":"00000000-0000-4000-8000-000000000001"`.

---

## 6. Les migrations 017 et 018 et les variables — [VPS]

Les migrations, puis le rejeu des droits, comme pour toute migration :

```
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/migrations/017-mouvements-sav.sql
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/migrations/018-commandes-update-colonnes.sql
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 \
    < /root/crm-cbdoo/db/grants.sql
```

Vérification **[DBeaver]** : `db/verif-crm-web.sql`, requête 3 sans ligne.

Les variables, dans `/root/.env` (le `umask` enfermé dans son sous-shell,
règle 8 de CLAUDE.md), puis **une ligne par variable** dans le bloc
`environment:` du service `crm` de `/root/docker-compose.yml` — Compose ne
transmet que ce qui y est nommé :

```
CRM_STOCK_DATABASE_URL=postgres://stock_lecture:MOT_DE_PASSE@crm-postgres:5432/stock_cbdoo
CRM_WEBHOOK_STOCK_MOUVEMENT=https://n8n.srv1048592.hstgr.cloud/webhook/crm-stock-mouvement
CRM_WEBHOOK_COMMANDE_LIRE=https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-lire
# selon l'étape 3, facultatives :
# CRM_EXPORT_META_CLES=_wc_customer_order_csv_export_is_exported
# CRM_EXPORT_META_ABSENTE=non_exportee
# CRM_UTILISATEUR_SAV=Jay
```

**L'appli refuse de démarrer** sans les trois premières (même politique que
`CRM_WEBHOOK_COMMANDE_MODIFIER`) : un conteneur en `Restarting` après le
déploiement, avec un message `[config]` dans `docker compose logs crm`, veut
dire qu'une ligne manque dans l'un des deux fichiers.

---

## 7. Le déploiement — [VPS]

La procédure habituelle, `infra/build-et-deploiement.md` § 3, avec **une
différence de dépôt** : sur le VPS, `/root/crm-cbdoo` a deux distants,
`origin` (`karol2508/crm-cbdoo`, l'ancien, plus à jour) et `saad`
(`SaadLab06/crm-cbdoo`, la référence). **Le déploiement tire depuis `saad`.**

```
git -C /root/crm-cbdoo fetch saad
git -C /root/crm-cbdoo checkout main
git -C /root/crm-cbdoo merge --ff-only saad/main
```

`--ff-only` : si ça refuse, c'est que `main` du VPS a divergé de `saad/main`,
et il faut regarder avant de forcer quoi que ce soit (`git -C /root/crm-cbdoo
log --oneline -5 main saad/main`). Puis, depuis `/root` :

```
docker compose build crm
docker compose up -d crm
docker compose logs crm --tail=40
```

Construire puis démarrer, jamais `up --build`, jamais `up -d` sans nom de
service. Ce chantier n'a rien de particulier côté image : `mouvements-stock.js`
est dans les deux `COPY` du Dockerfile, `verifier-dockerfile.mjs` le contrôle.

Dans le journal : `[base] connexion etablie : crm_web@crm_cbdoo` comme
d'habitude, et **aucun message `[config]`**. Le pool stock ne se connecte
qu'à la première ouverture de l'onglet : un mot de passe faux se verra à ce
moment-là, par le bandeau « La base Stock ne répond pas ».

---

## 8. La recette, avec Jay — [navigateur]

Dans l'ordre, sur une vraie commande d'essai (457118 fait l'affaire, elle
est faite pour ça) :

1. Onglet **Stock SAV**, « Échantillon », sans commande, 1 g d'une variété
   → la ligne apparaît **Reçu par le stock**, référence `SAV-<n°>`.
2. « Renvoi colis perdu », commande 457118 → les lignes de fleur cochées,
   Valider → autant de lignes, toutes reçues.
3. **Annuler** sur l'une d'elles, confirmer → une ligne Contre-passation
   `+`, l'origine barrée.
4. Onglet **Commandes**, « Modifier la commande » sur 457118 : si elle est
   exportée, le panneau avertit, laisse modifier, puis propose la saisie
   Stock SAV préremplie (« Cadeau ou ajout » pour un ajout, « Annulation
   partielle » pour un retrait) — à valider dans l'onglet Stock. Sinon, il
   fonctionne comme avant, sans rien dire.
5. **[DBeaver]** sur `stock_cbdoo` : `SELECT * FROM vue_mouvements ORDER BY
   id` montre les mêmes lignes, sens compris. `vue_stock` additionne — et
   ce total est faux tant que les ventes n'y sont pas (DECISIONS, D1).

Pour éprouver l'échec d'envoi : désactiver le workflow `crm-stock-mouvement`
dans n8n, saisir une ligne → **Échec d'envoi**, bouton **Renvoyer** ;
réactiver, Renvoyer → Reçu. Une seule ligne dans le stock.

---

## 9. Ce qui reste ouvert après la mise en place

- **Les ventes.** `mouvements.source = 'export'` attend les sorties par
  commande exportée. Tant qu'elles n'y sont pas, `vue_stock` est la somme
  des gestes du SAV, pas l'état du rayon. C'est le prochain chantier, côté
  n8n (un mouvement par ligne de commande au moment de l'export), et il n'a
  rien à changer ici : même table, même fonction `inserer_mouvement`, une
  autre `source`.
- **Le CRM Stock de Lukasz** lira `stock_cbdoo` avec ses propres rôles, à
  créer dans `db/stock/grants.sql` le moment venu.
- **La meta d'export** : tant que l'étape 3 n'est pas faite, une annulation
  est refusée (état inconnu) et le panneau de Saad ne sait pas dire si la
  commande est exportée (il l'écrit).
