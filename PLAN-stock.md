# PLAN — liaison CRM SAV vers base Stock

Branche `stock-sav`. Brief : `brief-stock.md`. Défauts appliqués sans attendre :
`DECISIONS-stock.md`. Ce fichier est mis à jour en fin de chantier (section 6 :
fait / testé / pas fait, et ce que Karol doit faire à la main).

---

## 1. L'existant, tel que lu le 23/09/2026

### 1.1 Le panneau « Modifier la commande » de Saad (commit 8f121d5)

- **Front** `src/Commandes.jsx` : un bouton par ligne du tableau ouvre
  `PanneauModification` sous la ligne. Deux modes : « Enlever un produit »
  (une case « enlever N g » par variété, une case à cocher par ligne sans
  grammage : cadeau, box, accessoire) et « Ajouter un produit » (recherche
  dans le catalogue, grammes). Valider est grisé avec une raison tant que la
  saisie n'est pas composable. L'aperçu n'affiche aucun prix.
- **Serveur** `POST /api/commandes/:id/modifier` (`server.js` l. 3607) :
  reçoit l'état **cible** par variété + les lignes à retirer, recompose chaque
  variété en paliers réels (`composerGrammage`), envoie un **diff** à n8n
  (`CRM_WEBHOOK_COMMANDE_MODIFIER`, secret `CRM_SECRET_WEBHOOK_MAIL`), et
  n'écrit en base qu'**après** la réponse de WooCommerce, avec les lignes que
  WooCommerce a rendues (DELETE + INSERT des `lignes_commande`, UPDATE du
  `total_cts`). Un échec du webhook n'écrit rien et laisse la saisie à l'écran.
- **Catalogue** `catalogue-boutique.js` : lu sur la Store API **publique**
  (`/wp-json/wc/store/v1/products`), sans identifiant. Rend une Map
  `nom normalisé → { nom, product_id, poids: Map(grammes → variation_id) }`.
  Les cadeaux (`🎁 –`) sont écartés du catalogue, donc jamais modifiables au
  gramme. Cache 30 min, cache périmé servi si la boutique ne répond plus.
- **Partage** `composition-commande.js` : `decouperProduit`, `nommerProduit`,
  `composerGrammage`, `classerLignes`, `redigerNote` — importé par le serveur
  **et** par `src/Commandes.jsx` (même code des deux côtés, modèle de
  `sms-segments.js`). Le Dockerfile copie ces modules **nommément** (lignes
  46 et 106) et `outils/verifier-dockerfile.mjs` vérifie qu'aucun import de la
  racine ne manque à l'image.
- **n8n** `infra/n8n-commande-modifier.md` + `.workflow.json` : Webhook en
  Header Auth → GET commande → Code (diff) → PUT commande → Code (réponse) →
  Répondre. Workflow `TT2Nqq6YX598J5CR`, **inactif**, dans l'espace de Saad.
- **Migration 016** : `INSERT, UPDATE, DELETE` sur `lignes_commande` et
  `UPDATE` sur `commandes` pour `crm_web`.

**Ce que le panneau fait sur une commande exportée : exactement la même chose
que sur une commande non exportée.** Rien, ni dans la route ni dans le panneau,
ne lit un état d'export. C'est le point 1 du brief : à corriger.

### 1.2 Les écrans existants

Onglets actifs (`src/Accueil.jsx`) : File du jour, Clients, Commandes,
Téléphone, Mails, Retours, Renvois, Transporteur. Avis et Règles SAV masqués.
Navigation par pile avec `history.pushState`. Gabarit de saisie le plus proche
de ce qu'il nous faut : **Retours** (`src/Retours.jsx`) — un formulaire dans
une `Carte` au-dessus d'un tableau plat, erreurs sous le formulaire, la saisie
ne disparaît jamais en cas d'échec.

Ce qui n'existe pas : un **numéro de ticket SAV**. Aucune table, aucune
colonne, aucune mention dans le code. Les tâches et interactions ont un `id`,
rien qui ressemble à un ticket que Jay donne au client.

### 1.3 Le schéma actuel (`db/schema.sql`, migrations 001 à 016)

Base `crm_cbdoo`, rôles `postgres` (propriétaire), `crm_app` (n8n, tous
droits), `crm_web` (l'appli, droits nommés un par un dans `db/grants.sql`,
rejouable, aucun `ALTER DEFAULT PRIVILEGES`).

Tables utiles ici :

- `commandes (id text, numero_affiche, client_id, date_commande, statut,
  total_cts, port_cts, …)` — **aucune colonne d'export**. `id` est l'id
  WooCommerce ; `numero_affiche` vaut le même numéro dans les relevés.
- `lignes_commande (id, commande_id, woo_line_id, produit, quantite,
  prix_unitaire_cts)` — `produit` est le nom WooCommerce
  « VARIÉTÉ - N grammes », y compris pour un cadeau (« 🎁 - GORILLA GLUE - 10
  grammes », prix 0).
- `evenements_woo (commande_woo, topic, recu_le, payload jsonb)` — le payload
  brut des webhooks WooCommerce, **purgé à 30 jours**. Il porte `meta_data`
  (c'est là que le workflow colis lit `lpc_outward_parcel_number`). C'est
  aussi là que la meta d'export sera visible **si** le plugin d'export
  déclenche un webhook `order.updated` en l'écrivant — ce n'est pas garanti.

Conventions à respecter : SQL paramétré, listes blanches côté serveur plutôt
que `CHECK` (pour la base du CRM), aucun `DELETE` sans justification ligne à
ligne, constantes SQL de niveau module déclarées en tête de fichier, `npm run
verifier` avant tout push de déploiement.

### 1.4 Ce qu'on ne peut pas faire d'ici

- Lire WooCommerce en API REST : `WOO_CK`/`WOO_CS` vivent dans `/root/.env`
  sur le VPS, jamais sur le Mac, et la Store API publique ne sert pas les
  commandes. La meta « Export Status » est donc **isolée dans une fonction
  avec le nom de meta en configuration** (point 3 de la méthode). Voir 2.5.
- Tester avec Postgres sur le Mac : ni Docker ni `psql` n'y sont installés.
  Les tests avec une vraie base se font dans un conteneur de travail
  (Postgres 16), les commits reviennent sur le Mac. Voir 5.

---

## 2. Le plan

### 2.1 La base Stock : `stock_cbdoo`, dans le même `crm-postgres`

Une deuxième base (`CREATE DATABASE stock_cbdoo`) dans le conteneur existant.
Pas de nouveau conteneur, pas de nouveau réseau, rien à ajouter au compose.
Fichiers : `db/stock/001-base-stock.sql` (le schéma), `db/stock/grants.sql`
(les rôles, rejouable, sans mot de passe), `db/stock/verif-stock.sql` (lecture
seule, le verdict). Procédure : `infra/stock.md`.

Le principe du boss, traduit en tables : **la base ne calcule rien, elle
additionne des lignes.** Une ligne insérée ne se modifie ni ne s'efface jamais.

```
types_mouvement (code PK, libelle, sens ∈ {-1, +1, NULL}, source, actif)
    annulation_export    +1   sav
    echantillon          -1   sav
    cadeau_ajout         -1   sav
    echange_envoi        -1   sav
    renvoi_colis_perdu   -1   sav
    retour_revendable    +1   sav
    contre_passation   NULL   technique   (sens = l'opposé de la ligne annulée)

mouvements (
    id, uuid UNIQUE, source ∈ {'sav','export'}, type → types_mouvement,
    sens ∈ {-1,+1} (posé par trigger, jamais par l'émetteur),
    variete, produit (réf. site « VARIÉTÉ - N grammes »), product_id, variation_id,
    grammage, quantite, grammes (> 0, = grammage × quantite),
    reference (n° commande ou ticket), commande_id, saisi_par, saisi_le,
    recu_le DEFAULT now(), annule_uuid → mouvements(uuid), commentaire
)
```

Ce que la base **refuse** d'elle-même, sans rien demander à n8n :

- un `type` absent de `types_mouvement` (clé étrangère) ;
- un `uuid` déjà reçu (index unique) ;
- des `grammes` ≤ 0 (contrainte) ;
- une contre-passation sans `annule_uuid`, ou un `annule_uuid` sur un autre
  type (contrainte) ; une contre-passation d'une ligne inconnue, d'une
  contre-passation, ou d'une ligne déjà contre-passée (trigger + index unique
  partiel sur `annule_uuid`).

Le trigger `BEFORE INSERT` pose `sens` depuis `types_mouvement`, et pour une
contre-passation recopie produit, grammes et référence de la ligne annulée avec
le sens opposé. **Le sens ne voyage jamais dans le webhook** : il n'y a qu'un
endroit où il est écrit, la table des types.

Vues : `vue_mouvements` (les lignes avec le libellé et les grammes signés) et
`vue_stock` (somme des grammes signés par variété — **fausse tant que les
ventes n'y sont pas**, dit dans le commentaire de la vue et dans
DECISIONS-stock.md).

Rôles : `stock_app` (n8n : `SELECT` + `INSERT` sur `mouvements`, `SELECT` sur
`types_mouvement`, `USAGE` sur la séquence — **ni `UPDATE` ni `DELETE`**, c'est
un journal) et `stock_lecture` (l'appli : `SELECT` seul, sur les vues et les
tables). Même modèle que `crm_web` : `LOGIN` sans mot de passe dans le
fichier, `ALTER ROLE … PASSWORD` à la main, plafond de connexions.

### 2.2 Le côté SAV : migration 017, table `mouvements_sav`

Chaque saisie est conservée localement **avant** l'envoi, avec son état :

```
mouvements_sav (
    id, uuid UNIQUE DEFAULT gen_random_uuid(), type, variete, produit,
    product_id, variation_id, grammage, quantite, grammes, reference,
    commande_id → commandes(id) ON DELETE SET NULL, saisi_par, cree_le,
    annule_uuid → mouvements_sav(uuid), commentaire,
    envoi_statut ∈ {en_attente, envoye, echec} (liste blanche serveur),
    envoi_tentatives, envoye_le, envoi_erreur
)
```

`crm_web` : `SELECT, INSERT, UPDATE` (l'état d'envoi) — **pas de `DELETE`**,
une saisie fausse se contre-passe, elle ne s'efface pas. Ajouté à
`db/grants.sql` (sections 4, 6, 8) et à `db/verif-crm-web.sql`.

### 2.3 Le payload du webhook (CRM → n8n → `stock_cbdoo`)

`POST CRM_WEBHOOK_STOCK_MOUVEMENT`, en-tête `x-crm-secret` = `CRM_SECRET_WEBHOOK_MAIL`
(appel sortant, même secret que les mails, les renvois et la commande), délai
15 s.

```json
{
  "uuid": "…", "source": "sav", "type": "echantillon",
  "variete": "WHITE WIDOW V3", "produit": "WHITE WIDOW V3 - 1 gramme",
  "product_id": 45380, "variation_id": 48427,
  "grammage": 1, "quantite": 2, "grammes": 2,
  "reference": "457118", "commande_id": "457118",
  "saisi_par": "Jay", "saisi_le": "2026-09-23T17:40:00.000Z",
  "annule_uuid": null, "commentaire": null
}
```

Réponses de n8n, toutes en JSON `{ ok, … }` :

| HTTP | Corps | Le CRM en fait |
|---|---|---|
| 200 | `{ ok: true, uuid, id }` | `envoye` |
| 409 | `{ ok: false, doublon: true, uuid }` | `envoye` — la ligne est déjà dans le stock, c'est le rejeu d'un webhook |
| 400 | `{ ok: false, erreur }` (type inconnu, contre-passation impossible…) | `echec`, erreur affichée, renvoi possible |
| autre / délai | — | `echec`, renvoi possible |

Le SAV **ne lit jamais** le stock par ce canal : il reçoit un accusé, rien
d'autre.

### 2.4 Les écrans, champ par champ, et le moment d'envoi

Un onglet **« Stock SAV »** (`src/Stock.jsx`), au gabarit de Retours : un
formulaire « Nouvelle saisie » au-dessus, le tableau des mouvements dessous.

Le formulaire commence par **le type** (six boutons, le sens affiché à côté :
« + retour au stock » / « − sortie du stock »), puis les champs changent selon
le type. Le moment d'envoi est **toujours le même** : au clic sur Valider, le
serveur écrit les lignes dans `mouvements_sav` (transaction), puis les envoie
une par une au webhook, puis répond avec l'état de chacune. La saisie ne
disparaît jamais : en cas d'échec d'envoi, la ligne existe en base en `echec`
et apparaît dans le tableau avec un bouton « Renvoyer ».

| Type | Sens | Référence | Produits | Règles à l'écran |
|---|---|---|---|---|
| Annulation d'une commande exportée | + | n° de commande **obligatoire** | les lignes de la commande, une case par ligne, toutes cochées ; Jay décoche ce qui n'est pas concerné | le serveur vérifie l'export : non exportée → refus « Avant l'export, rien à saisir » ; inconnu → refus, à réessayer |
| Échantillon envoyé | − | n° de commande **facultatif** ; sans commande, le CRM génère `SAV-<n°>` | catalogue : variété, palier (grammage), quantité ; plusieurs lignes | — |
| Cadeau ou ajout | − | n° de commande obligatoire | catalogue | c'est ici que renvoie le panneau de Saad sur une commande exportée |
| Échange (produit envoyé) | − | n° de commande obligatoire | catalogue : le produit **envoyé** | rappel à l'écran : « si l'ancien produit revient revendable, saisir ensuite un Retour » |
| Renvoi d'un colis perdu | − | n° de commande obligatoire | les lignes de la commande, toutes cochées (une ligne par produit renvoyé) | rappel : « si le colis perdu revient à l'expéditeur, saisir ensuite un Retour » |
| Retour d'un colis revendable | + | n° de commande obligatoire | les lignes de la commande, toutes cochées ; Jay décoche le non revendable | rappel : « non revendable : rien à saisir » |

Champ commun : un commentaire facultatif. « Saisi par » n'est pas un champ :
c'est l'utilisateur connecté (`CRM_UTILISATEUR_SAV`, défaut `Jay`). La date
est celle du serveur au moment de la validation.

Le n° de commande est **résolu par le serveur** (`GET /api/stock/commande?numero=`) :
il rend l'en-tête, le client, les lignes découpées en variété / grammage /
quantité / grammes (via `decouperProduit`), et l'état d'export. Les lignes
sans grammage (grinder, feuilles, box sans poids) sont affichées mais non
cochables : elles ne sont pas de la fleur.

**Écran Mouvements** (le bas du même onglet) : filtre Source = SAV, lecture
seule sur `stock_cbdoo` (`stock_lecture`), fusionnée avec `mouvements_sav`
par `uuid`. Colonnes : date, type, produit, grammes signés, référence, saisi
par, **état** (« reçu par le stock » ✔ / « en échec » + Renvoyer / « en
attente »), et une action « Annuler cette saisie » (contre-passation, en deux
temps : un clic ouvre la confirmation, un second l'envoie). Une ligne
contre-passée s'affiche barrée avec le lien vers sa contre-passation. Si
`stock_cbdoo` est injoignable, le tableau montre les saisies locales avec un
bandeau qui le dit.

### 2.5 L'état d'export d'une commande

Fonction unique côté serveur, `lireExportCommande(commandeId)`, qui rend
`{ exportee: true | false | null, detail }` — `null` = inconnu (webhook
injoignable, meta absente de la réponse).

Source : un webhook n8n de **lecture** (`CRM_WEBHOOK_COMMANDE_LIRE`, spec
`infra/n8n-commande-lire.md`), qui fait un `GET /wc/v3/orders/{id}` avec la
credential WooCommerce déjà présente dans n8n et rend `{ ok, statut, meta }`
(les `meta_data` scalaires, à plat). Le CRM cherche dans `meta` les clés de
`CRM_EXPORT_META_CLES` (liste, séparée par des virgules ; défaut
`_wc_customer_order_csv_export_is_exported,_wc_customer_order_export_csv_is_exported`)
et lit `1`, `yes`, `true` ou `oui` comme « exportée ».

Pourquoi pas `evenements_woo` : rien ne garantit que le plugin déclenche un
webhook quand il pose sa meta, et la table est purgée à 30 jours. Une lecture
en direct au moment du geste de Jay est la seule qui ne se périme pas.

**À confirmer par Karol** (voir `infra/stock.md`) : le nom exact de la meta.
Le plugin qui ajoute la colonne « Export Status » et le filtre Oui / Non est,
selon toute vraisemblance, *WooCommerce Customer/Order CSV Export* (SkyVerge),
dont la meta est `_wc_customer_order_csv_export_is_exported` = `1`. Une requête
DBeaver en lecture seule sur `evenements_woo` est fournie pour le vérifier.

### 2.6 Le blocage du panneau de Saad

Deux gardes, rien d'autre — le reste du panneau n'est pas touché :

- serveur, en tête de `POST /api/commandes/:id/modifier` : si
  `lireExportCommande` rend `true` → `409 { erreur, exportee: true }`. Inconnu
  ou `false` → on continue (une commande non exportée est le cas normal du
  panneau, et un webhook de lecture en panne ne doit pas bloquer Jay).
- front, à l'ouverture du panneau : `GET /api/commandes/:id/export`. Si
  exportée, le panneau affiche le message et un bouton « Saisir dans Stock
  SAV » qui ouvre l'onglet, type « Cadeau ou ajout », commande préremplie. Si
  inconnu, une ligne d'avertissement, le panneau reste utilisable.

### 2.7 Le workflow n8n

`infra/n8n-stock-mouvement.md` (la spec, qui fait foi) + `.workflow.json`
(importable, dérivé de la spec, ajouté à la carte de
`outils/synchroniser-workflows.mjs`). Nœuds :

1. Webhook `POST /webhook/crm-stock-mouvement`, Header Auth `x-crm-secret`,
   réponse par nœud.
2. Code « Préparer l'insertion » : liste blanche des champs, `INSERT` construit
   avec la fonction d'échappement maison, **sans `sens`** (le trigger le pose).
3. Postgres « Insérer le mouvement » sur la credential **Postgres Stock**
   (nouvelle, base `stock_cbdoo`, rôle `stock_app`), `onError:
   continueRegularOutput` pour que l'erreur SQL devienne une réponse et non un
   500 muet.
4. Code « Mettre en forme la réponse » : `23505` → 409 doublon, `23503` →
   400 type inconnu, `23514` / `P0001` → 400 avec le message, sinon 500.
5. Répondre au CRM, code HTTP tiré du nœud précédent.

Un second workflow, plus petit : `infra/n8n-commande-lire.md` + `.workflow.json`
(2.5). Ni l'un ni l'autre n'est importé dans l'instance de production par moi.

### 2.8 Le serveur

Nouveau module racine `mouvements-stock.js`, **partagé** serveur / appli
(modèle `composition-commande.js`) : la table des six types avec libellés,
sens, ce que chacun exige (commande obligatoire ou non, produits depuis la
commande ou depuis le catalogue), et les petites fonctions pures (grammes
d'une ligne, construction de la référence ticket). Ajouté aux deux `COPY` du
Dockerfile.

Routes, toutes sous session :

- `GET /api/stock/commande?numero=` — résolution d'un n° de commande.
- `GET /api/commandes/:id/export` — l'état d'export (2.5).
- `POST /api/stock/mouvements` — `{ type, numero_commande?, lignes: [...],
  commentaire? }` → écrit puis envoie, rend les lignes avec leur état.
- `POST /api/stock/mouvements/:id/renvoyer` — renvoi d'une ligne en échec
  (même uuid : le stock refusera le doublon si elle était passée, et le CRM
  la marquera `envoye`).
- `POST /api/stock/mouvements/:id/annuler` — contre-passation.
- `GET /api/stock/mouvements?q=` — le tableau (2.4).

Configuration, même politique que le reste (refus de démarrer si absente) :
`CRM_STOCK_DATABASE_URL` (rôle `stock_lecture`), `CRM_WEBHOOK_STOCK_MOUVEMENT`,
`CRM_WEBHOOK_COMMANDE_LIRE` ; facultatives : `CRM_EXPORT_META_CLES`,
`CRM_UTILISATEUR_SAV`. `outils/verifier-chargement.mjs` et les bancs
existants reçoivent les valeurs factices correspondantes.

---

## 3. Ordre des commits

1. Brief, plan, décisions.
2. Base Stock : `db/stock/*`, `infra/stock.md`.
3. Migration 017 + grants + vérification.
4. Module partagé + routes serveur + configuration.
5. Workflows n8n (spec + JSON) + carte de synchronisation.
6. Onglet Stock SAV.
7. Garde du panneau de Saad.
8. Banc d'essai + résumé final.

---

## 4. Ce qui est volontairement hors périmètre

- Les mouvements de vente (`source = 'export'`) : le schéma les accueille,
  rien ne les écrit. **Le stock est faux tant qu'ils n'y sont pas.**
- Le CRM Stock de Lukasz : il lira `stock_cbdoo` plus tard, avec ses propres
  rôles.
- Toute modification du reste du panneau de Saad.

---

## 5. Comment c'est testé

Dans un conteneur de travail avec Postgres 16 : la base `crm_cbdoo` recréée
depuis `db/schema.sql` + migrations, la base `stock_cbdoo` depuis
`db/stock/`, le serveur lancé avec ces deux bases, et **un faux n8n**
(`outils/bancs/stock-faux-n8n.mjs`) qui exécute **le code de la spec**
(extrait du `.md` comme le fait `synchroniser-workflows.mjs`) contre
`stock_cbdoo`. Le banc `outils/bancs/stock-mouvements.mjs` enchaîne : chaque
type, un type inconnu, un uuid en double, une contre-passation (et son refus
en double), un échec d'envoi (faux n8n arrêté) puis le renvoi.

---

## 6. Résumé de fin de chantier — 23/09/2026

Branche `stock-sav`, 10 commits, rien sur `main`. Rien n'a été fait sur le
VPS, la base de production, WooCommerce ni l'instance n8n. Le code de Saad
n'est ni supprimé ni réécrit : deux gardes ajoutées (une route, un panneau),
un banc étendu.

### Fait

| Quoi | Où |
|---|---|
| Base Stock : schéma, 7 types, trigger de sens et de contre-passation, journal non réinscriptible, vues, fonction `inserer_mouvement(jsonb)` | `db/stock/001-base-stock.sql` |
| Rôles `stock_app` / `stock_lecture`, sans mot de passe, convergents ; verdict | `db/stock/grants.sql`, `db/stock/verif-stock.sql` |
| Carnet local des saisies avec état d'envoi (migration 017), droits, verdict | `db/migrations/017-mouvements-sav.sql`, `db/grants.sql`, `db/verif-crm-web.sql` |
| `UPDATE` de `commandes` ramené aux colonnes `total_cts, maj_le, suivi_ecarte_le` (migration 018, D16) | `db/migrations/018-commandes-update-colonnes.sql` |
| Module partagé : les six types, libellés, exigences, ticket, cadeau | `mouvements-stock.js` |
| Serveur : second pool lecture seule, `lireExportCommande()` (meta en configuration), 6 routes Stock ; lignes de commande et lignes catalogue mélangeables ; aucune garde sur le panneau (D3) | `server.js` |
| Configuration : 3 variables obligatoires, 3 facultatives, documentées | `.env.example`, `outils/verifier-chargement.mjs` |
| Onglet **Stock SAV** : saisie des six types, tableau Mouvements rapproché du stock, Renvoyer, Annuler (contre-passation) en deux temps | `src/Stock.jsx`, `src/api.js`, `src/Accueil.jsx` |
| Panneau de Saad : avertissement non bloquant sur commande exportée ; après Valider, saisies Stock SAV préremplies (« Cadeau ou ajout » −, « Annulation partielle » +), validées par Jay | `src/Commandes.jsx` |
| Workflows n8n en fichiers, spec qui fait foi, JSON dérivé, dans la carte de synchronisation | `infra/n8n-stock-mouvement.*`, `infra/n8n-commande-lire.*`, `outils/synchroniser-workflows.mjs` |
| Procédure de mise en place pas à pas | `infra/stock.md` |
| Décisions par défaut, D1 à D15 | `DECISIONS-stock.md` |

### Testé

Dans un conteneur de travail, Postgres 16, `crm_cbdoo` recréée depuis
`db/schema.sql` + migrations 012–017 + `grants.sql`, `stock_cbdoo` depuis
`db/stock/`. Le Mac n'a ni Docker ni Postgres : c'est pour ça, et c'est le
seul écart avec « en local ».

- **Base Stock, en `stock_app`** (13 cas) : les deux sens, type inconnu, uuid
  en double, grammes ≤ 0, contre-passation (sens opposé, grammes recopiés),
  double contre-passation, contre-passation d'une contre-passation, d'un
  uuid inconnu, `annule_uuid` sur un type métier, UPDATE, DELETE, un `sens`
  envoyé par l'émetteur (ignoré). `inserer_mouvement()` : 9 cas, ok /
  doublon / refus avec motif.
- **De bout en bout, `npm run banc:stock`** (60 contrôles, tout passe) — le
  serveur sur de vraies bases, un faux n8n qui exécute **le code des specs**
  : les six types, ticket `SAV-<id>`, cadeau compté en fleur, ligne sans
  grammage refusée, annulation refusée si export inconnu ou `0`, acceptée si
  `1`, type inconnu refusé par le serveur puis par la base, uuid en double →
  409 doublon → une seule ligne, sans secret → 403, contre-passation et ses
  trois refus, **panne puis renvoi** (même uuid, 2 tentatives), **accusé
  perdu puis renvoi** (le doublon vaut succès), le tableau rapproché, sans
  session → 401.
- **Le banc de Saad**, `npm run bancs` : les cas d'origine plus deux —
  commande exportée → 409 sans rien envoyer ni écrire ; export inconnu → la
  modification passe.
- **`npm run verifier`** : chargement, composition, Dockerfile, build.
  **`npm run workflows`** : 21 blocs, 0 écart.
- **À l'œil, dans Chromium** : connexion, onglet Stock SAV, renvoi d'un colis
  perdu sur la commande d'essai (4 lignes reçues), échantillon depuis le
  catalogue, contre-passation en deux temps (ligne barrée), panneau
  « Modifier la commande » sur commande exportée → bouton → onglet Stock
  prérempli. Aucune erreur de page.

### Pas fait, et pourquoi

- ~~La meta « Export Status » n'est pas relevée.~~ **Relevée par Karol le
  23/09** : `woe_order_exported = 1`, absente avant l'export (D11). Défauts
  du code alignés, lecture toujours en direct par n8n.
- **Les workflows ne sont pas importés** dans n8n (point d'arrêt). Les
  réglages de nœuds qui ne sont pas du code — *On Error* du HTTP Request,
  *Response Code* du Respond — sont dans les JSON et rappelés dans la
  procédure, mais n'ont pas tourné dans un vrai n8n.
- **Aucun déploiement, aucune migration en production.**
- **`CLAUDE.md` n'est pas modifié** : c'est le fichier de Karol. Le paragraphe
  à y ajouter, s'il le souhaite, est ci-dessous.
- **Les ventes** (`source = 'export'`) : hors périmètre, schéma prêt, rien ne
  les écrit. **Le stock est faux tant qu'elles n'y sont pas** (D1).

### Le constat de la 016, réglé par la 018

La 016 accordait `UPDATE` de table sur `commandes` ; la 018 le ramène aux
colonnes (D16). `verif-crm-web.sql` rend désormais `update_de_table_NE_DOIT_PAS
= f`.

### Ce que Karol doit faire à la main — dans l'ordre

**La procédure complète, corrigée le 23/09 (sauvegarde, rattrapage de Saad —
la production n'avait jamais reçu son travail —, fichier d'environnement
réel, déploiement depuis le distant `saad`, retour arrière), est
`infra/stock.md`.** La liste ci-dessous en est le sommaire.

1. **[MAC]** relire `DECISIONS-stock.md` — surtout D6 (produit non envoyé =
   annulation partielle), D10 (les cadeaux sont de la fleur), D11 (la meta) —
   et barrer ce qui ne va pas. Puis `npm run verifier`, `npm run bancs`,
   `npm run workflows` ; et `git push -u origin stock-sav` si ce n'est pas
   déjà fait (autorisé par le brief, pas de push sur `main`).
2. **[VPS]** `CREATE DATABASE stock_cbdoo`, puis `db/stock/001-base-stock.sql`
   et `db/stock/grants.sql` ; **[DBeaver]** `db/stock/verif-stock.sql`, 0 écart.
3. **[VPS]** `\password stock_app` et `\password stock_lecture`.
4. **[DBeaver]** relever la meta d'export (`infra/stock.md` § 3) ; décider
   `CRM_EXPORT_META_CLES` et `CRM_EXPORT_META_ABSENTE`.
5. **[n8n]** créer la credential **Postgres Stock** (`stock_cbdoo` /
   `stock_app`).
6. **[n8n]** importer `infra/n8n-commande-lire.workflow.json` puis
   `infra/n8n-stock-mouvement.workflow.json`, rattacher les credentials,
   vérifier *On Error* et *Response Code*, activer ; **[VPS]** l'essai à
   blanc en `curl` (200 puis 409, puis 400 sur un type inconnu).
7. **[VPS]** migrations 017 et 018 puis rejeu de `db/grants.sql` ; **[DBeaver]**
   `db/verif-crm-web.sql` requête 3 sans ligne.
8. **[VPS]** `/root/.env` : `CRM_STOCK_DATABASE_URL`,
   `CRM_WEBHOOK_STOCK_MOUVEMENT`, `CRM_WEBHOOK_COMMANDE_LIRE` (+ les
   facultatives selon l'étape 4) ; les mêmes noms, une ligne chacun, dans le
   bloc `environment:` du service `crm` du compose. **Ne pas toucher aux
   blocs `traefik` et `n8n`.**
9. **[VPS]** déploiement habituel (`infra/build-et-deploiement.md`) ; le
   conteneur doit démarrer sans message `[config]`.
10. **[navigateur]** la recette avec Jay (`infra/stock.md` § 8), y compris
    l'échec puis le renvoi (workflow désactivé puis réactivé).
11. Plus tard, hors chantier : les ventes dans `mouvements` (`source =
    'export'`), et les rôles de lecture du CRM Stock de Lukasz.

### Paragraphe pour `CLAUDE.md`, si Karol veut l'y mettre

> **Stock SAV** (23/09/2026, `brief-stock.md`). Une deuxième base
> `stock_cbdoo` dans `crm-postgres`, journal `mouvements` en ajout seul,
> sept types dans `types_mouvement`, le sens posé par trigger, grammes
> toujours positifs, `inserer_mouvement(jsonb)` comme porte d'entrée de n8n.
> Rôles `stock_app` (n8n, INSERT) et `stock_lecture` (l'appli, SELECT) —
> `db/stock/`. Côté CRM : `mouvements_sav` (migration 017) est le carnet de
> Jay avec l'état d'envoi ; l'appli écrit là, envoie au webhook
> `CRM_WEBHOOK_STOCK_MOUVEMENT`, ne lit `stock_cbdoo` que pour l'écran
> Mouvements. Routes `/api/stock/*`, `GET /api/commandes/:id/export`
> (`lireExportCommande()`, meta en configuration `CRM_EXPORT_META_CLES`).
> « Modifier la commande » avertit sur une commande exportée et propose la
> saisie Stock préremplie. Une erreur se contre-passe, ne s'efface pas. **Le stock est faux tant que les ventes
> (`source = 'export'`) n'y sont pas.** Procédure : `infra/stock.md`.
