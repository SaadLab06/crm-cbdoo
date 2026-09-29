# n8n — Modifier la commande dans WooCommerce

> ### CORRECTIF DU 27/09/2026 — LIRE D'ABORD
>
> **Regle definitive (Karol) : le CRM ne modifie JAMAIS les produits ni
> le total d'une commande WooCommerce. La seule ecriture Woo autorisee
> est l'ajout de texte a `customer_note`.**
>
> Test sur 457668 : le panneau « Modifier la commande » reecrivait les
> `line_items`, et le TOTAL de la commande a change (61,50 EUR au lieu
> du montant paye). Depuis le 27/09, le CRM n'envoie plus aucune ligne
> (ni `retirer`, ni `ajouter`, pas meme `line_items: []`) : le corps ne
> porte que `commande_id`, `numero_affiche` et `note`. Et ce workflow,
> de son cote, **ignore tout ce qui ressemblerait a une ligne** et ne
> met dans le PUT que `customer_note`. Les deux protections se
> doublent : l'une ne suffit pas sans l'autre.
>
> Les trois noeuds a modifier, texte exact, sont dans la section
> « Correctif du 27/09/2026 » en fin de document. Tout ce qui, dans les
> sections 2 a 5 ci-dessous, parle de diff de lignes, de `line_items`,
> de `lignes` rendues ou de `total_cts` decrit l'ANCIEN contrat, garde
> pour memoire.

Workflow appele par le CRM quand Jay enregistre le panneau « Modifier »
(onglet Commandes).

Il fait UNE chose : ajouter un texte a la note client (`customer_note`)
de la commande WooCommerce, et repondre `ok`.

---

## 1. Pourquoi ce workflow existe

**Le CRM n'a pas les identifiants WooCommerce, et ne doit pas les avoir.**
C'est ecrit en tete de `.env.example` : le bloc `environment:` du compose
ne lui transmet ni `WOO_CK` ni `WOO_CS`. n8n les porte deja pour le
CRM-SAV. Faire entrer deux secrets de plus dans le conteneur pour
dupliquer un canal existant serait un recul.

Meme schema que les mails (`CRM_WEBHOOK_MAIL_ENVOI`) et les renvois
(`CRM_WEBHOOK_RENVOI_*`) : le CRM POSTe, n8n execute, n8n repond.

---

## 2. Le contrat

### Ce que le CRM envoie

`POST` sur l'URL du webhook, en-tete `x-crm-secret` (meme secret que les
mails, `CRM_SECRET_WEBHOOK_MAIL`).

```json
{
  "commande_id": "457118",
  "numero_affiche": "457118",
  "retirer": ["428258", "428260", "428256"],
  "ajouter": [
    { "produit": "WHITE WIDOW V3 - 10 grammes",
      "product_id": 45380, "variation_id": 45385, "quantite": 1 },
    { "produit": "WHITE WIDOW V3 - 4 grammes",
      "product_id": 45380, "variation_id": 45386, "quantite": 1 }
  ],
  "note": "Enlever 50 g AK-47 CBD. Ajouter 14 g WHITE WIDOW V3."
}
```

**`retirer` porte des `woo_line_id`**, pas des noms. **`ajouter` porte des
`product_id` et `variation_id`**, pas des noms non plus. Le champ
`produit` est la POUR LES JOURNAUX, il n'est jamais utilise pour chercher
quoi que ce soit.

**Ce n'est pas un detail de confort, c'est la protection principale.**
Trois produits de la boutique s'appellent presque pareil :

| Produit | id |
|---|---|
| `WHITE WIDOW V3` | 45380 |
| `🎁 – WHITE WIDOW V3` | 243894 |
| `🎁 – WHITE WIDOW V3 old` | 95780 |

Un workflow qui chercherait par nom finirait, un jour, par facturer un
cadeau ou un produit retire de la vente. En silence. Le CRM resout
l'identifiant avec la Store API publique (`catalogue-boutique.js`) et le
transmet : **n8n ne cherche rien, il applique.**

### Ce que n8n doit repondre

```json
{
  "ok": true,
  "total_cts": 22587,
  "lignes": [
    { "woo_line_id": "428257", "produit": "LA CRÈME - 20 grammes",
      "quantite": 1, "prix_unitaire_cts": 5998 }
  ]
}
```

**`lignes` est OBLIGATOIRE et doit decrire la commande ENTIERE apres
modification**, pas seulement ce qui a bouge. Le CRM efface les lignes de
la commande et reecrit exactement ce tableau. Sans lui, il refuse
d'ecrire et rend un 502 : mieux vaut une base qui n'a pas suivi qu'une
base qui ment sur des prix.

`total_cts` est **la somme des lignes**, port exclu. C'est la convention
deja en place : sur la commande 457118, les six lignes font 22587 et
`commandes.total_cts` vaut 22587. Le port vit dans `commandes.port_cts`.

---

## 3. Les noeuds

### 3.1 — Webhook

`POST`, `responseMode: responseNode`. Le CRM attend la reponse, avec un
delai de 20 s cote serveur (`DELAI_WEBHOOK_COMMANDE_MS`).

### 3.2 — Le secret, sur le noeud Webhook

**Il n'y a plus de noeud Code pour le secret.** Le Webhook porte
`authentication: headerAuth` et une credential **Header Auth** dont le nom
d'en-tete est `x-crm-secret` et la valeur, le meme secret que les mails et
les renvois (`CRM_SECRET_WEBHOOK_MAIL` cote CRM). C'est un appel SORTANT du
CRM vers n8n, donc le meme secret que les autres sorties, et **pas** celui
de l'ingestion des avis, qui protege une porte entrante.

**Pourquoi pas un noeud Code, comme ailleurs.** Releve du 21/09/2026 sur
cette instance : `$env` ne rend **rien**, ni dans un noeud Code ni dans une
expression. `Object.keys($env).length` vaut 0, `PATH` et `HOME` compris.
Un controle `$env.CRM_SECRET_WEBHOOK_MAIL` compare donc contre `undefined`
et **rejette tous les appels**, y compris les legitimes.

Le secret vit desormais dans le magasin de credentials de n8n. Deux
consequences voulues : il ne traverse jamais ce depot, et il se change dans
l'interface sans toucher au workflow.

**Le CRM n'a rien a changer** : il envoyait deja l'en-tete `x-crm-secret`,
c'est maintenant n8n qui le verifie au lieu d'un noeud.

### 3.3 — Lire la commande

`GET {WOO}/wp-json/wc/v3/orders/{{ $json.body.commande_id }}`

Uniquement pour recuperer `customer_note`. La note s'ajoute **a la suite
de ce qui s'y trouve deja** (cahier des charges, point 5), donc il faut
la lire avant de l'ecrire.

### 3.4 — Construire la modification

```javascript
const corps = $('Webhook').first().json.body;
const commande = $input.first().json;

// LA SUPPRESSION D'UNE LIGNE SE FAIT PAR QUANTITE ZERO.
// C'EST LE POINT LE PLUS INCERTAIN DE CE WORKFLOW, et le premier a
// verifier au banc d'essai (infra/n8n-commande-modifier.md, section 5) :
// si les lignes ne disparaissent pas apres le PUT, remplacer
//     { id, quantity: 0 }
// par
//     { id, product_id: null }
// Tout le reste depend de ce point.
const line_items = [];
for (const id of corps.retirer ?? []) {
  line_items.push({ id: Number(id), quantity: 0 });
}

// ON N'ENVOIE QUE DES IDENTIFIANTS, JAMAIS UN NOM. Trois produits de la
// boutique s'appellent presque « WHITE WIDOW V3 » : le vrai (45380), le
// cadeau (243894) et un residu « old » (95780). Une recherche par nom
// finirait par prendre le mauvais, en silence. Le CRM a deja resolu
// l'identifiant avec la Store API, ici on applique.
for (const a of corps.ajouter ?? []) {
  const ligne = { product_id: a.product_id, quantity: a.quantite ?? 1 };
  // variation_id seulement s'il existe : un produit simple n'en a pas,
  // et en envoyer un a zero ferait echouer la ligne.
  if (a.variation_id) ligne.variation_id = a.variation_id;
  line_items.push(ligne);
}

// AUCUN PRIX N'EST ENVOYE. WooCommerce applique le tarif courant de la
// variation et recalcule le total. Envoyer un prix le figerait sur une
// estimation du CRM, qui n'a pas de tarif a jour : les paliers ne sont
// pas proportionnels et l'historique des ventes n'est pas un tarif.

// LA NOTE S'AJOUTE A LA SUITE, elle n'ecrase pas. Cahier des charges du
// 21/09/2026, point 5 : « a la suite de ce qui s'y trouve deja ».
const ancienne = (commande.customer_note ?? '').trim();
const customer_note = ancienne ? `${ancienne}\n${corps.note}` : corps.note;

return [{ json: { commande_id: corps.commande_id, line_items, customer_note } }];
```

### 3.5 — Appliquer

`PUT {WOO}/wp-json/wc/v3/orders/{{ $json.commande_id }}`

Corps : `{ line_items, customer_note }`. Les deux dans **le meme appel** :
une commande modifiee dont la note n'est pas partie, ou l'inverse,
laisserait un ecart que personne ne verrait.

`retryOnFail: true`, `maxTries: 3`. Un PUT WooCommerce est idempotent sur
`customer_note` mais **PAS** sur `line_items` : un ajout rejoue ajoute une
seconde ligne. Le retry ne se declenche que sur echec reseau ou 5xx, cas
ou la commande n'a pas ete modifiee. **Ne pas passer `maxTries` au-dela
de 3 et ne jamais rejouer a la main sans regarder la commande d'abord.**

### 3.6 — Mettre en forme la reponse

```javascript
const o = $input.first().json;

// prix_unitaire_cts : le total de la ligne divise par sa quantite. On
// prend `total` et non `subtotal` : c'est ce qui a ete facture, remise
// comprise, et c'est ce que porte l'historique en base.
const lignes = (o.line_items ?? []).map((l) => ({
  woo_line_id: String(l.id),
  produit: l.name,
  quantite: l.quantity,
  prix_unitaire_cts: Math.round((Number(l.total) / (l.quantity || 1)) * 100),
}));

// LA SOMME DES LIGNES, PORT EXCLU. C'est la convention de
// commandes.total_cts : sur la commande d'essai 457118, les six lignes
// font 22587 et total_cts vaut 22587. Le port vit dans port_cts.
const total_cts = lignes.reduce((s, l) => s + l.prix_unitaire_cts * l.quantite, 0);

// `lignes` decrit la commande ENTIERE apres modification, pas seulement
// ce qui a bouge : le CRM efface les lignes de la commande et reecrit
// exactement ce tableau. Sans lui il refuse d'ecrire, et c'est voulu.
return [{ json: { ok: true, total_cts, lignes } }];
```

### 3.7 — Repondre au webhook

Rend le JSON du noeud precedent, tel quel.

**En cas d'echec a n'importe quelle etape, ne PAS rendre `ok: true`.** Le
CRM traite toute reponse sans `ok` ou sans `lignes` comme un echec, n'ecrit
rien en base, et garde la saisie de Jay a l'ecran. C'est le comportement
voulu : un 502 visible vaut mieux qu'une base desynchronisee.

---

## 4. Credentials a rattacher a l'import

| Noeud | Credential |
|---|---|
| Lire la commande | WooCommerce API (celui du CRM-SAV) |
| Appliquer | le meme |

`A-SELECTIONNER` dans le JSON, comme pour les autres workflows : l'import
ne porte jamais de credential, on le choisit dans l'interface.

### Etat au 21/09/2026 : le workflow est deja cree

Il n'y a plus d'import a faire. Le workflow a ete cree directement dans
l'instance, par l'API :

| | |
|---|---|
| Identifiant | `TT2Nqq6YX598J5CR` |
| Ouvrir | `https://n8n.srv1048592.hstgr.cloud/workflow/TT2Nqq6YX598J5CR` |
| Etat | **inactif**, volontairement |
| Projet | espace personnel `saadlabri123@gmail.com`, PAS celui de Karol |

Il reste donc trois gestes, dans cet ordre :

1. Rattacher la credential WooCommerce sur « Lire la commande » et sur
   « Appliquer ». Aucune credential `wooCommerceApi` n'est visible depuis
   le compte qui a cree le workflow : si le menu deroulant est vide, c'est
   qu'elle appartient au compte de Karol et qu'il faut la partager.
2. Verifier que l'instance porte bien `WOO_URL` et
   `CRM_SECRET_WEBHOOK_MAIL` dans son environnement. Les noeuds les lisent
   par `$env`, un `$env` absent ne leve pas d'erreur claire, il compare
   contre `undefined` et refuse tout.
3. Activer le workflow, puis poser l'URL de production dans le `.env` du
   CRM :

```
CRM_WEBHOOK_COMMANDE_MODIFIER=https://n8n.srv1048592.hstgr.cloud/webhook/crm-commande-modifier
```

Tant que le workflow est inactif, seule l'URL de test repond
(`/webhook-test/...`, un seul appel apres un clic sur « Listen »).

---

## 4 bis. Resultats du banc d'essai du 21/09/2026

Passe en reel sur la commande 457118, depuis le VPS, avec la credential
Basic Auth. **Les etapes 1 a 5 passent.**

| Etape | Resultat |
|---|---|
| 1. Retrait de la ligne cadeau 428256 | **OK**. `quantity: 0` SUPPRIME bien la ligne. |
| 2. Ajout de WHITE WIDOW V3 - 4 g | **OK**, ligne 428344, product 45380 / variation 45386, nom rendu `WHITE WIDOW V3 - 4 grammes`. |
| 3. Composition a 15 g | **OK**. 1 g + 4 g sortent, 10 + 4 + 1 entrent (428345/428346/428347). |
| 4. Customer note | **OK**, ajoutee a la suite a chaque passage, jamais ecrasee. L'emoji du cadeau survit. |
| 5. Total | **OK**. 268,57 EUR chez WooCommerce, 26857 cts calcules par notre code. Egalite exacte aux trois passages. |

### La question qui etait ouverte est tranchee

`{ id, quantity: 0 }` supprime la ligne sur cette boutique (WooCommerce
10.6.1). **Le repli `{ id, product_id: null }` n'a pas lieu d'etre**, le
garder documente ne coute rien mais il n'est pas necessaire.

### Deux confirmations au passage

- Le prix de `WHITE WIDOW V3 - 10 grammes` rendu par WooCommerce est
  **29,63 EUR**, pas les 30,80 EUR de l'historique des ventes. La regle
  « l'historique n'est pas un tarif » se verifie a l'euro pres.
- La cle API doit etre en **Lecture/Ecriture**. Une cle en lecture seule
  laisse tous les GET passer et ne casse qu'au PUT, avec
  « La cle de l'API fournie n'a aucun droit en ecriture ». C'est ce qui a
  fait perdre le plus de temps le 21/09/2026.

### Etat de la commande 457118 apres le banc

Elle n'est plus dans son etat d'origine, c'est normal, elle est faite pour
ca. Sept lignes, 268,57 EUR, cadeau retire, WHITE WIDOW V3 a 15 g en trois
lignes, et une customer note de trois lignes.

---

## 5. Banc d'essai, dans cet ordre

La commande **457118** a ete creee pour ca par Karol le 21/09/2026.
Ne pas essayer sur une commande de client.

Etat de depart releve le 21/09/2026 :

| woo_line_id | produit | prix_cts |
|---|---|---|
| 428256 | 🎁 - GORILLA GLUE - 10 grammes | 0 |
| 428257 | LA CRÈME - 20 grammes | 5998 |
| 428258 | WHITE WIDOW V3 - 1 gramme | 347 |
| 428259 | SMALL BUD OG - 10 grammes | 1576 |
| 428260 | AK-47 CBD - 100 grammes | 12776 |
| 428261 | BOX SIGNATURE - 5 grammes | 1890 |

1. **Le retrait d'abord, seul.** Retirer 428256 (le cadeau) et rien
   d'autre. **C'est le point le plus incertain de ce workflow** : si la
   ligne est toujours la apres le PUT, la suppression par `quantity: 0`
   ne fonctionne pas sur cette version de WooCommerce, et il faut
   basculer sur `{ id, product_id: null }` au noeud 3.4. Tout le reste
   depend de ce point, le verifier avant d'aller plus loin.
2. **Un ajout simple.** Ajouter `WHITE WIDOW V3 - 4 grammes`
   (`product_id` 45380, `variation_id` 45386). Verifier que le nom
   enregistre par WooCommerce est bien `WHITE WIDOW V3 - 4 grammes` :
   c'est lui qui sera ecrit en base, et le CRM le redecoupe ensuite avec
   `decouperProduit()`. Un nom d'une autre forme casserait le
   regroupement par variete.
3. **La composition.** Demander 15 g de WHITE WIDOW V3 depuis le CRM :
   trois lignes doivent apparaitre, 10 + 4 + 1, ids 45385, 45386, 48427.
4. **La note client.** Verifier qu'elle est AJOUTEE a la suite et
   n'ecrase pas ce qui existait.
5. **Le total.** Comparer `total_cts` rendu avec la somme des lignes dans
   WooCommerce. Si l'ecart vient du port, c'est la convention de la
   section 2 qu'il faut revoir, pas le calcul.
6. **Les garde-fous.** Depuis le CRM, essayer d'enlever plus que
   commande et d'ajouter plus de 50 g : les deux doivent etre refuses
   AVANT tout appel a n8n (le bouton Valider reste grise et dit
   pourquoi).

---

## 6. Ce que ce workflow ne fait pas

- **Il ne touche pas au contenu d'une Box.** Il n'existe nulle part dans
  la base du CRM. Karol a confirme le 21/09/2026 qu'il faudra l'y
  ajouter ; c'est un autre chantier.
- **Il ne gere pas les cadeaux conditionnels.** Un produit comme
  `🎁 - SMALL BUD OG (2 grammes achetés = 1 gramme offert ; 15 g max)`
  porte sa regle dans son nom. Retirer le produit paye ne retire pas
  automatiquement le cadeau : Jay le retire lui-meme, ce que le panneau
  permet.
- **Il ne cree ni ne supprime de commande.** Modifier n'est jamais
  supprimer.


---

## Correctif du 27/09/2026 — customer_note seule, texte exact des noeuds

Trois noeuds changent. **Webhook**, **Lire la commande** et **Repondre au
CRM** ne bougent pas. Ordre conseille : modifier n8n D'ABORD (il devient
tolerant a l'ancien corps comme au nouveau), deployer le CRM ensuite.
Retour arriere : reimporter `infra/n8n-commande-modifier.workflow.json`
tel qu'il etait avant ce commit (historique git), ou recoller les anciens
textes des sections 3.4 a 3.6.

### Contrat, depuis le 27/09

Le CRM envoie `{ commande_id, numero_affiche, note }`. n8n repond
`{ ok: true, customer_note }` (la note complete apres ajout) ou
`{ ok: false, erreur }`. Le CRM ne lit que `ok`.

### 3.4 — Code « Construire la modification » : REMPLACER TOUT le code par

```javascript
const corps = $('Webhook').first().json.body;
const commande = $input.first().json;

// REGLE DEFINITIVE DU 27/09/2026 : ce workflow n'ecrit QUE customer_note.
// Tout ce qui ressemble a une ligne dans le corps recu (retirer, ajouter,
// line_items, varietes...) est IGNORE, quel que soit l'emetteur. Le CRM
// n'en envoie plus ; s'il en envoyait encore, WooCommerce ne les verrait
// pas. Le total d'une commande ne bouge jamais par ici.
const note = typeof corps.note === 'string' ? corps.note.trim() : '';
if (!note) throw new Error('note vide : rien a ecrire dans customer_note');

// LA NOTE S'AJOUTE A LA SUITE, elle n'ecrase pas.
const ancienne = (commande.customer_note ?? '').trim();
const customer_note = ancienne ? `${ancienne}\n${note}` : note;

return [{ json: { commande_id: corps.commande_id, customer_note } }];
```

### 3.5 — HTTP Request « Appliquer » : le corps JSON (champ *JSON Body*) devient

```
{{ JSON.stringify({ customer_note: $json.customer_note }) }}
```

Rien d'autre ne change sur ce noeud : methode PUT, meme URL, meme
credential Basic Auth.

### 3.6 — Code « Mettre en forme la reponse » : REMPLACER TOUT le code par

```javascript
const o = $input.first().json;
// Le CRM ne lit que `ok`. customer_note est rendue pour le banc d'essai :
// on doit y lire la note precedente PUIS la nouvelle, sur deux lignes.
return [{ json: { ok: true, customer_note: o.customer_note ?? null } }];
```

### Verifier, sur une commande de TEST

1. Depuis le CRM, panneau « Modifier » : enlever un produit, ajouter un
   echantillon, un commentaire, Enregistrer.
2. Dans WooCommerce : la commande a la meme liste de produits et LE MEME
   TOTAL qu'avant ; `customer_note` a une ligne de plus, celle du CRM.
3. Dans n8n, l'execution : le noeud « Appliquer » a envoye un corps qui ne
   contient que `customer_note`.
4. Dans le CRM : la note dans le panneau, sans badge « pas dans
   WooCommerce » ; l'onglet Stock SAV › Mouvements montre les lignes de la
   saisie, envoyees.

---

## Correctif du 29/09/2026 — mode `remplacer` (crayon « Note client »)

UN SEUL noeud change : **Construire la modification** (3.4). Webhook, Lire
la commande, Appliquer, Mettre en forme la reponse, Repondre au CRM ne
bougent pas. Ordre : n8n D'ABORD (sans `mode`, il ajoute comme avant),
CRM ensuite. Tant que n8n n'est pas modifie, le crayon du CRM AJOUTE la
note au lieu de la remplacer — pas de perte, mais pas le comportement
voulu.

### Contrat, depuis le 29/09

Le CRM envoie `{ commande_id, numero_affiche, note, mode }` :
- `mode: 'ajouter'` (le panneau Modifier, et tout corps sans `mode`) : la
  note s'ajoute a la suite de customer_note, comme depuis le 27/09 ;
- `mode: 'remplacer'` (le crayon du rectangle « Note client », route
  `PUT /api/commandes/:id/note-client`) : customer_note DEVIENT la note,
  vide comprise (Jay l'efface).

La reponse ne change pas : `{ ok: true, customer_note }`.

### 3.4 — Code « Construire la modification » : REMPLACER TOUT le code par

```javascript
const corps = $('Webhook').first().json.body;
const commande = $input.first().json;

// REGLE DEFINITIVE DU 27/09/2026 : ce workflow n'ecrit QUE customer_note.
// Tout ce qui ressemble a une ligne dans le corps recu (retirer, ajouter,
// line_items, varietes...) est IGNORE, quel que soit l'emetteur. Le CRM
// n'en envoie plus ; s'il en envoyait encore, WooCommerce ne les verrait
// pas. Le total d'une commande ne bouge jamais par ici.
const note = typeof corps.note === 'string' ? corps.note.trim() : '';

// DEUX MODES (29/09/2026, partie 1.2) :
//   'ajouter'   (defaut, corps sans `mode`) : LA NOTE S'AJOUTE A LA SUITE,
//               elle n'ecrase pas. Une note vide est une erreur.
//   'remplacer' (le crayon « Note client » du CRM) : customer_note DEVIENT
//               la note, telle quelle — vide compris (Jay l'efface).
const mode = corps.mode === 'remplacer' ? 'remplacer' : 'ajouter';
if (mode === 'ajouter' && !note) throw new Error('note vide : rien a ecrire dans customer_note');

const ancienne = (commande.customer_note ?? '').trim();
const customer_note = mode === 'remplacer'
    ? note
    : (ancienne ? `${ancienne}\n${note}` : note);

return [{ json: { commande_id: corps.commande_id, customer_note } }];
```

### Verifier, sur une commande de TEST

1. CRM, ligne d'une commande de test, panneau Modifier (ou carte « a
   valider ») : crayon du rectangle « Note client », changer le texte,
   Enregistrer.
2. WooCommerce : `customer_note` = exactement le nouveau texte, meme liste
   de produits, meme total.
3. CRM : le rectangle montre le nouveau texte ; le panneau liste la note
   avec le badge « note client remplacée » et l'ancien texte ; le journal
   de la commande a une ligne « Note » « Note client remplacée : « avant »
   → « après » ».
4. Le panneau Modifier (commentaire) AJOUTE toujours a la suite : l'ordre
   des deux gestes ne change rien.
