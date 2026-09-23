# n8n — Insérer un mouvement de stock dans `stock_cbdoo`

Workflow appelé par le CRM à chaque ligne de mouvement validée par Jay dans
l'onglet Stock SAV (brief-stock.md). Il fait UNE chose : passer la ligne à la
fonction `inserer_mouvement(jsonb)` de la base Stock, et rendre au CRM ce
qu'elle a répondu.

**Le JSON `infra/n8n-stock-mouvement.workflow.json` dérive de ce fichier**
(`npm run workflows`). La spec fait foi.

---

## 1. Pourquoi ce workflow existe

**Le SAV envoie, il ne lit jamais le stock et ne le modifie jamais
directement.** L'appli n'a pas de rôle d'écriture sur `stock_cbdoo`, et ne
doit pas en avoir : c'est n8n qui porte `stock_app`, le seul rôle qui insère.
Même schéma que les mails, les renvois et la modification de commande : le
CRM POSTe, n8n exécute, n8n répond.

**La base Stock ne calcule rien, elle additionne des lignes.** Ce workflow
n'a donc aucune logique métier : pas de sens (le trigger de la base le pose
depuis `types_mouvement`), pas de contrôle de type (la base refuse ce qui
n'est pas dans sa liste), pas de dédoublonnage (l'uuid est unique en base).
Tout ce qui pourrait se tromper est dans la base, en SQL, au même endroit.

---

## 2. Le contrat

### Ce que le CRM envoie

`POST` sur l'URL du webhook, en-tête `x-crm-secret` (même secret que les
mails, `CRM_SECRET_WEBHOOK_MAIL`), délai 15 s côté serveur.

```json
{
  "uuid": "3b1f0c2e-6d0a-4c2b-9a1e-0f4c8a7d5e21",
  "source": "sav",
  "type": "echantillon",
  "variete": "WHITE WIDOW V3",
  "produit": "WHITE WIDOW V3 - 1 gramme",
  "product_id": 45380,
  "variation_id": 48427,
  "grammage": 1,
  "quantite": 2,
  "grammes": 2,
  "reference": "457118",
  "commande_id": "457118",
  "saisi_par": "Jay",
  "saisi_le": "2026-09-23T17:40:00.000Z",
  "annule_uuid": null,
  "commentaire": null
}
```

**Aucun `sens` ne voyage.** Les grammes sont toujours positifs. Une
contre-passation est une ligne `type: "contre_passation"` avec `annule_uuid`
renseigné ; la base recopie produit, grammes et référence de la ligne annulée
et pose le sens opposé.

### Ce que n8n répond

| HTTP | Corps | Quand |
|---|---|---|
| 200 | `{ "ok": true, "uuid": "…", "id": 42 }` | insérée |
| 409 | `{ "ok": false, "doublon": true, "uuid": "…", "erreur": "uuid déjà reçu" }` | l'uuid est déjà en base — rien n'est écrit. **Le CRM le lit comme un succès** : la ligne est là-bas, c'est l'accusé qui s'était perdu |
| 400 | `{ "ok": false, "erreur": "type de mouvement inconnu : promo" }` | la base a refusé, et dit pourquoi |
| 500 | (n8n) | base injoignable, JSON illisible — le CRM marque `echec`, « Renvoyer » existe |

---

## 3. Les nœuds

### 3.1 — Webhook

`POST`, chemin `crm-stock-mouvement`, `responseMode: responseNode`,
`authentication: headerAuth` avec la credential **Header Auth** existante
`x-crm-secret — le secret sortant du CRM` (la même que la modification de
commande : `$env` ne rend rien sur cette instance, le secret vit dans le
magasin de credentials, voir `infra/n8n-commande-modifier.md` § 3.2).

### 3.2 — Préparer l'appel

Un nœud Code. Liste blanche des champs, puis UN appel de fonction. Le JSON
entier est passé en **un seul littéral** échappé (`'` → `''`) : c'est la
fonction d'échappement maison des autres workflows, réduite à son cas le plus
simple — une seule chaîne, dont le contenu a déjà été validé par le serveur
du CRM (types entiers, listes blanches, longueurs).

```javascript
const corps = $('Webhook').first().json.body ?? {};

// LISTE BLANCHE. Ce qui n'est pas ici n'entre pas dans la base, meme si
// le CRM l'envoie un jour par erreur. Et surtout : AUCUN `sens`. Le sens
// est une propriete du type, pose par le trigger de la base Stock.
const CHAMPS = [
  'uuid', 'source', 'type', 'variete', 'produit', 'product_id', 'variation_id',
  'grammage', 'quantite', 'grammes', 'reference', 'commande_id',
  'saisi_par', 'saisi_le', 'annule_uuid', 'commentaire',
];
const ligne = {};
for (const c of CHAMPS) {
  if (corps[c] !== undefined) ligne[c] = corps[c];
}

// Un seul litteral SQL, echappe. standard_conforming_strings est a on
// (defaut PostgreSQL) : seule l'apostrophe se double, le reste passe tel
// quel. JSON.stringify n'emet jamais de retour a la ligne brut.
const litteral = JSON.stringify(ligne).replace(/'/g, "''");

return [{ json: {
  uuid: ligne.uuid ?? null,
  sql: `SELECT ok, code, erreur, id, uuid FROM inserer_mouvement('${litteral}'::jsonb)`,
} }];
```

### 3.3 — Insérer le mouvement

Un nœud Postgres, `executeQuery`, requête `={{ $json.sql }}`, sur la
credential **Postgres Stock** — À CRÉER dans n8n : hôte `crm-postgres`, port
`5432`, base `stock_cbdoo`, utilisateur `stock_app`, le mot de passe posé par
`ALTER ROLE` (infra/stock.md). **Ce n'est pas la credential `Postgres CRM`** :
autre base, autre rôle, et `crm_app` n'a aucun droit sur `stock_cbdoo`.

Pas de `retryOnFail` : la fonction est idempotente par l'uuid (un rejeu
répond `doublon`), mais c'est le CRM qui décide de renvoyer, pas n8n.

### 3.4 — Mettre en forme la réponse

```javascript
const r = $input.first().json ?? {};
const uuid = $('Préparer l\'appel').first().json.uuid;

// La fonction rend TOUJOURS une ligne : ok / code / erreur / id / uuid.
// Trois codes, trois reponses HTTP. Rien d'autre a interpreter ici.
if (r.ok === true) {
  return [{ json: { http: 200, corps: { ok: true, uuid: r.uuid ?? uuid, id: r.id } } }];
}
if (r.code === 'doublon') {
  return [{ json: { http: 409, corps: { ok: false, doublon: true, uuid: r.uuid ?? uuid,
                                         erreur: r.erreur ?? 'uuid déjà reçu' } } }];
}
return [{ json: { http: 400, corps: { ok: false, uuid,
                                       erreur: r.erreur ?? 'refusé par la base Stock' } } }];
```

### 3.5 — Répondre au CRM

`respondWith: json`, corps `={{ JSON.stringify($json.corps) }}`, option
**Response Code** `={{ $json.http }}`.

**En cas d'échec d'un nœud** (base injoignable, SQL en erreur), le workflow
s'arrête et n8n répond 500 : le CRM marque la ligne `echec` et affiche
« Renvoyer ». C'est le comportement voulu — un échec visible, une saisie
conservée.

---

## 4. Credentials à rattacher à l'import

| Nœud | Credential |
|---|---|
| Webhook | Header Auth `x-crm-secret — le secret sortant du CRM` (existante) |
| Insérer le mouvement | **Postgres Stock** (à créer : `stock_cbdoo` / `stock_app`) |

`A-SELECTIONNER` dans le JSON, comme pour les autres workflows.

---

## 5. Banc d'essai, sans toucher à la production

Le même code que ci-dessus (§ 3.2 et § 3.4, extrait de ce fichier) est
exécuté par `outils/bancs/stock-faux-n8n.mjs` contre une base `stock_cbdoo`
locale : c'est ce qui a servi à vérifier les six types, le type inconnu,
l'uuid en double, la contre-passation et l'échec puis le renvoi
(`outils/bancs/stock-mouvements.mjs`). Après l'import dans n8n, rejouer les
mêmes appels avec `curl` sur l'URL du webhook suffit : les réponses attendues
sont dans le § 2.
