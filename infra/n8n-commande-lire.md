# n8n — Lire une commande chez WooCommerce (statut et meta)

Workflow appelé par le CRM pour savoir si une commande est **exportée**
(colonne « Export Status » des préparateurs). Il fait UNE chose : un `GET`
sur la commande, et rend son statut et ses `meta_data` scalaires, à plat.

**Le JSON `infra/n8n-commande-lire.workflow.json` dérive de ce fichier**
(`npm run workflows`). La spec fait foi.

---

## 1. Pourquoi ce workflow existe

**Le CRM n'a pas les identifiants WooCommerce, et ne doit pas les avoir**
(`.env.example`, en tête). n8n les porte déjà. Même raison que
`infra/n8n-commande-modifier.md`.

**Pourquoi pas `evenements_woo`.** Le CRM garde les payloads des webhooks
WooCommerce, `meta_data` compris. Mais rien ne garantit que le plugin
d'export déclenche un webhook `order.updated` quand il pose sa meta, et la
table est purgée à 30 jours. Une lecture en direct, au moment du geste de
Jay, ne se périme pas.

**Ce workflow ne sait pas ce qu'est « exportée ».** Il rend toutes les meta
scalaires ; c'est le CRM qui cherche la bonne (`CRM_EXPORT_META_CLES`,
`lireExportCommande()` dans `server.js`). Le nom de la meta est en
configuration côté CRM, pas dans ce workflow : le jour où il est confirmé ou
corrigé, il n'y a rien à réimporter ici.

---

## 2. Le contrat

### Ce que le CRM envoie

`POST`, en-tête `x-crm-secret` (même secret que les mails), délai 10 s.

```json
{ "commande_id": "457118" }
```

### Ce que n8n répond

```json
{
  "ok": true,
  "commande_id": "457118",
  "statut": "completed",
  "meta": {
    "_wc_customer_order_csv_export_is_exported": "1",
    "lpc_outward_parcel_number": "6A123456789"
  }
}
```

Seules les meta dont la valeur est une chaîne, un nombre ou un booléen sont
rendues : les tableaux et objets (des méta de plugins, parfois lourds) sont
écartés. Une commande introuvable : `{ "ok": false, "erreur": "…" }`.

---

## 3. Les nœuds

### 3.1 — Webhook

`POST`, chemin `crm-commande-lire`, `responseMode: responseNode`,
`authentication: headerAuth`, credential Header Auth
`x-crm-secret — le secret sortant du CRM` (existante).

### 3.2 — Lire la commande

`GET https://cbdoo.fr/wp-json/wc/v3/orders/{{ $json.body.commande_id }}`,
credential **WooCommerce en Basic Auth** (celle de la modification de
commande). Option **On Error : Continue (using regular output)**, pour
qu'une commande introuvable (404) devienne une réponse `ok: false` et non un
500 : le CRM la lit comme « inconnu », ce qui est vrai.

### 3.3 — Mettre en forme la réponse

```javascript
const o = $input.first().json ?? {};
const demande = $('Webhook').first().json.body?.commande_id ?? null;

// Une commande a toujours un id numerique chez WooCommerce. Sans lui,
// c'est une erreur (404, 401...) passee par « Continue on error ».
if (!Number.isInteger(o.id)) {
  return [{ json: { ok: false, commande_id: demande,
                    erreur: 'commande introuvable chez WooCommerce' } }];
}

// LES META, A PLAT. Une meta WooCommerce est { id, key, value }. On ne
// garde que les valeurs scalaires : les plugins rangent parfois des objets
// entiers dans meta_data, ils ne servent a rien ici et pesent lourd.
const meta = {};
for (const m of o.meta_data ?? []) {
  if (typeof m?.key !== 'string') continue;
  if (['string', 'number', 'boolean'].includes(typeof m.value)) meta[m.key] = m.value;
}

return [{ json: { ok: true, commande_id: String(o.id), statut: o.status ?? null, meta } }];
```

### 3.4 — Répondre au CRM

`respondWith: json`, corps `={{ JSON.stringify($json) }}`.

---

## 4. Credentials à rattacher à l'import

| Nœud | Credential |
|---|---|
| Webhook | Header Auth `x-crm-secret — le secret sortant du CRM` |
| Lire la commande | `CBdooo — cle API WooCommerce en Basic Auth` (lecture suffit : ce workflow ne fait que des GET) |

---

## 5. Relever le nom de la meta, une fois pour toutes

Après l'import, un `curl` sur le webhook avec une commande **exportée** et une
commande **non exportée** montre la meta qui diffère entre les deux. C'est
celle-là qu'il faut mettre dans `CRM_EXPORT_META_CLES` si elle n'est pas la
valeur par défaut. La requête DBeaver de `infra/stock.md` (§ 3) fait la même
chose depuis `evenements_woo`, sans n8n.
