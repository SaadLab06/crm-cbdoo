# Pas-a-pas — les avis Google et Trustpilot, dans n8n

**Lot Avis.** Deux workflows, un par source, qui lisent des mails de
notification et POSTent les avis au CRM. C'est un mode d'emploi a la souris,
dans l'interface n8n ; le raisonnement est en annexe, en fin de fichier.

**Le CRM ne lit aucune boite mail pour les avis.** Il n'a pas de credential
Gmail et n'en aura pas : ces mails vivent dans des boites qui ne sont pas la
sienne. n8n lit, extrait, POSTe. Le CRM valide, deduplique, et cree les
taches.

**La troisieme source n'est pas ici.** Avis Garantis a une API publique : le
serveur du CRM l'appelle lui-meme toutes les 30 minutes, sans passer par
n8n. Rien a construire pour elle.

---

## Etape 0 — trois verifications AVANT de commencer

Elles ne sont pas de la prudence de facade : le routage des boites (0.1) a
demande deux corrections successives le 18/08/2026 avant d'etre juste.

**0.1 — DEUX credentials Gmail distincts, et deux boites differentes.**

Le routage reel, arrete le 18/08/2026 :

| Source | Boite qui recoit |
|---|---|
| Trustpilot | **`lukasz@cbdoo.shop`**, qui recoit le courrier de `contact@cbdoo.store` |
| Google Business Profile | **`karol@cbdoo.shop`** |

Les avis Google anterieurs a avril 2025 sont chez Lukasz : les notifications
ont ete rebasculees vers karol@ depuis. C'est de l'HISTORIQUE, pas la source
courante — ne pas brancher le workflow Google sur la boite de Lukasz en
croyant y trouver le flux.

**Deux credentials Gmail a creer, un par boite.** Ce n'est pas une precaution
de principe : ce sont deux comptes differents.

**0.2 — La source Google EST vivante.**

Verifie sur un mail recu le 17/08/2026 sur karol@cbdoo.shop : « CBDOO
boutique, vous avez 2 nouveaux avis ». Le silence de quinze mois observe
ailleurs etait celui de l'ANCIENNE boite, pas celui de la source.

**0.3 — La migration 007 est appliquee et les droits rejoues.**

Dans DBeaver, sur `crm_cbdoo` :

```sql
SELECT to_regclass('public.avis') IS NOT NULL AS table_presente,
       has_table_privilege('crm_web', 'public.avis', 'INSERT') AS crm_web_ecrit;
```

Les deux doivent etre `true`. Sinon : jouer `db/migrations/007-avis.sql`,
puis **rejouer `db/grants.sql`** — sans quoi le CRM repondra 503 a chaque
ingestion.

---

## Etape 1 — le secret, et ou le poser

L'ingestion est la **seule route du CRM qui ne demande pas de session**. Elle
est protegee par un secret partage dans l'en-tete `x-crm-secret`.

**1.1 — Le produire — [MAC], dans un terminal**

```bash
openssl rand -hex 32
```

**1.2 — Le poser cote CRM — [VPS], dans un terminal**

Les parentheses ne sont pas decoratives : le `umask` meurt avec le
sous-shell. Voir `infra/build-et-deploiement.md`, section 2 bis.

```bash
(umask 077; cat >> /root/.env <<'FIN'
CRM_AVIS_GARANTIS_CLE=9535ddc115d85d2ef055e497fe4be38e
CRM_AVIS_GARANTIS_SCOPE=site
CRM_SECRET_INGESTION_AVIS=COLLER_ICI_LA_SORTIE_DE_openssl
CRM_AVIS_TACHES_DEPUIS=2026-08-18
FIN
)
```

Puis **ajouter ces quatre lignes au bloc `environment:` du service `crm`**
dans `/root/docker-compose.yml` — Compose ne transmet au conteneur que les
variables nommees une par une :

```yaml
      - CRM_AVIS_GARANTIS_CLE=${CRM_AVIS_GARANTIS_CLE}
      - CRM_AVIS_GARANTIS_SCOPE=${CRM_AVIS_GARANTIS_SCOPE}
      - CRM_SECRET_INGESTION_AVIS=${CRM_SECRET_INGESTION_AVIS}
      - CRM_AVIS_TACHES_DEPUIS=${CRM_AVIS_TACHES_DEPUIS}
```

**Ne toucher ni au bloc `traefik` ni au bloc `n8n`.** Redemarrer n8n fait
perdre des webhooks WooCommerce.

**L'appli REFUSE DE DEMARRER** si l'une de ces variables manque, si le secret
fait moins de 32 caracteres, ou si la date n'est pas une vraie date
`AAAA-MM-JJ`. C'est voulu : une collecte qui ne part pas ne se voit pas, un
conteneur qui redemarre en boucle se voit tout de suite.

**1.3 — Le poser cote n8n**

Credentials → **Header Auth** → nom `CRM ingestion avis` :

- Name : `x-crm-secret`
- Value : la meme sortie d'`openssl`

---

## Etape 2 — workflow « Avis Trustpilot »

Quatre noeuds.

**2.1 — Gmail Trigger.** Boite **`lukasz@cbdoo.shop`** (voir 0.1). Polling
toutes les 5 minutes. Filtre :

```
from:noreply.notifications@trustpilot.com
```

Format de sortie : **Simple** ne suffit pas, il faut le corps. Choisir
**RAW / Resolved** de facon a disposer du texte du mail (`text`) et de sa
date (`internalDate` ou `headers.date`).

**2.2 — Code (JavaScript).** Coller tel quel :

```javascript
// Un mail Trustpilot = un avis. L'identifiant est dans l'URL, en 24 hexa.
const sortie = [];

for (const item of $input.all()) {
  const corps = item.json.text ?? item.json.textPlain ?? item.json.snippet ?? '';
  const sujet = item.json.subject ?? '';

  // L'IDENTIFIANT. C'est lui la cle de deduplication : un avis MODIFIE
  // arrive dans un nouveau mail avec le MEME identifiant, et le CRM en fait
  // une mise a jour, pas un doublon.
  const id = corps.match(/trustpilot\.com\/reviews\/([0-9a-f]{24})/i);
  if (!id) continue;                       // pas d'identifiant : on n'invente pas

  // LA NOTE. Le sujet la porte dans les deux formes de mail :
  //   « Vous avez recu un nouvel avis note 3 etoile(s) »   (nouvel avis)
  //   « Vous avez un avis note 5 etoile(s) »               (avis modifie)
  const note = sujet.match(/(\d)\s*étoile/i) ?? corps.match(/avis\s+(\d)\s*étoiles/i);

  // L'AUTEUR et LE TEXTE. Le corps dit :
  //   « <auteur> vient de laisser un nouvel avis N etoiles a propos de X : »
  //   <texte, sur une ou plusieurs lignes>
  //   « Voir cet avis et y repondre »
  const bloc = corps.match(
    /(?:vient de laisser un nouvel avis|a modifié son avis)[^:]*:\s*([\s\S]*?)\n\s*(?:Voir cet avis|Voir l['’]avis)/i
  );
  const auteur = corps.match(/^(.+?)\s+(?:vient de laisser un nouvel avis|a modifié son avis)/mi);

  sortie.push({
    json: {
      source: 'trustpilot',
      source_avis_id: id[1],
      note: note ? Number(note[1]) : null,
      texte: bloc ? bloc[1].trim() : null,
      // Les mails Trustpilot portent l'avis ENTIER — verifie sur un avis de
      // plus de 400 caracteres le 18/08/2026. Rien n'est tronque, rien n'est
      // traduit : contrairement a Google.
      texte_complet: true,
      auteur_nom: auteur ? auteur[1].trim() : null,
      // ISO UTC, terminee par Z : le CRM REFUSE toute autre forme, parce
      // qu'un decalage horaire silencieux ne se voit pas.
      date_avis: new Date(Number(item.json.internalDate ?? Date.now())).toISOString(),
      url_avis: `https://fr.trustpilot.com/reviews/${id[1]}`,
      lang: null,
    },
  });
}

return sortie;
```

**2.3 — HTTP Request.**

- Method : `POST`
- URL : `https://crm.srv1048592.hstgr.cloud/api/avis/ingerer`
- Authentication : Generic → **Header Auth** → `CRM ingestion avis`
- Body Content Type : JSON
- Specify Body : **Using JSON** → `{{ JSON.stringify({ avis: [$json] }) }}`

Le CRM accepte un avis seul ou un tableau `{ avis: [...] }`. Le tableau est
la forme a garder : le workflow Google en aura besoin, et deux workflows qui
POSTent la meme forme sont deux workflows qu'on relit de la meme facon.

**2.4 — Gmail : ajouter un libelle** `crm-avis-vu` sur le message traite.
Facultatif pour la correction — le CRM deduplique de toute facon — mais
c'est ce qui permet de voir d'un coup d'oeil, dans Gmail, ce que le workflow
a effectivement lu.

---

## Etape 3 — workflow « Avis Google »

Meme forme, un noeud Code different : **un mail Google peut porter PLUSIEURS
avis**.

**3.1 — Gmail Trigger.** Boite **`karol@cbdoo.shop`**, credential distinct
de celui de Trustpilot (voir 0.1). Filtre :

```
from:businessprofile-noreply@google.com subject:avis
```

**3.2 — Format de sortie : IL FAUT LE HTML.**

C'est le point qui a change apres verification. **La note de chaque avis
n'existe QUE dans le HTML** : elle est dans le NOM DE FICHIER de l'image
d'etoiles de la carte,

```
https://www.gstatic.com/gumdrop/files/gmb-4-star-filled-transparent-w288-h48-2x.png
                                          ^
```

Verifie le 18/08/2026 sur deux vrais mails : un avis a 4 etoiles porte
`gmb-4-star-filled-transparent-...`, les cartes a 5 etoiles portent
`gmb-5-star-filled-transparent-...`. Meme gabarit, memes dimensions, **seul
le chiffre change**.

L'image n'a **ni `alt` ni `title`** — sa cellule est meme `aria-hidden` — et
c'est pour cela que la version texte du mail ne porte que l'agregat
(« 2 avis avec 5 etoiles ») : Gmail n'a rien a mettre a la place de l'image.
Le noeud Gmail doit donc exposer **`html`**, pas seulement `text`.

**3.3 — Code (JavaScript).** Coller tel quel :

```javascript
// Un mail Google porte UN avis (« Michela a laisse un avis sur CBDOO ») ou
// PLUSIEURS (« CBDOO, vous avez 2 nouveaux avis »). Les deux se traitent
// pareil : on decoupe sur « Repondre aux avis », un morceau = une carte.
//
// LE HTML PORTE L'IDENTIFIANT ET LA NOTE, le texte porte l'auteur et l'avis.
// L'identifiant et la note viennent du MEME morceau de HTML : une note ne
// peut donc jamais se retrouver collee au mauvais avis, meme si le reste du
// decoupage derape.
const sortie = [];

for (const item of $input.all()) {
  const html = item.json.html ?? item.json.textHtml ?? '';
  const texte = item.json.text ?? item.json.textPlain ?? '';
  if (!html) continue;                    // sans HTML, pas de note : on saute
  const dateIso = new Date(Number(item.json.internalDate ?? Date.now())).toISOString();

  const decoupe = (s) => s.split(/R[ée]pondre aux avis/i).slice(0, -1);
  const cartesHtml = decoupe(html);
  const cartesTxt = decoupe(texte);

  // L'appariement HTML <-> texte n'a de sens que si les deux decoupages
  // donnent le meme nombre de cartes. Sinon on garde l'identifiant et la
  // note — qui ne dependent que du HTML — et on laisse tomber l'auteur et
  // le texte. Un avis sans nom reste exploitable ; un avis avec le nom de
  // quelqu'un d'autre, non.
  const apparie = cartesTxt.length === cartesHtml.length;

  cartesHtml.forEach((carte, i) => {
    // L'IDENTIFIANT : dernier lien d'avis de la carte. Le lien « Afficher
    // tous les avis » finit par /reviews?fid=... — sans segment — et ne
    // matche donc pas : c'est voulu, il ne designe aucun avis.
    const ids = [...carte.matchAll(
      /business\.google\.com\/n\/\d+\/reviews\/([A-Za-z0-9_-]{10,})\?/g
    )];
    if (ids.length === 0) return;

    // LA NOTE : le chiffre du nom de l'image d'etoiles de la carte.
    // « -filled-transparent » exclut deux voisines qui ne sont pas la note
    // de cet avis : « gmb-5-star-transparent » (l'agregat en tete du mail
    // groupe) et « gmb-4-star-filled-OUTLINE-transparent » (l'illustration
    // du haut d'un mail a un seul avis).
    const notes = [...carte.matchAll(/gmb-(\d)-star-filled-transparent/g)];

    const txt = apparie ? (cartesTxt[i] ?? '') : '';
    const lignes = txt.split('\n').map((l) => l.trim()).filter(Boolean);
    const debut = lignes.findIndex(
      (l) => /Lire l['’]avis|récemment reçu|nouvel avis avec/i.test(l)
    );
    const utiles = debut >= 0 ? lignes.slice(debut + 1) : [];
    const auteur = utiles[0] ?? null;
    const corps = utiles.slice(1).filter((l) => !/^<?https?:\/\//.test(l)).join(' ').trim();

    sortie.push({
      json: {
        source: 'google',
        source_avis_id: ids[ids.length - 1][1],
        // null seulement si le gabarit de Google a change. Le CRM l'accepte
        // et cree la tache quand meme — voir l'annexe.
        note: notes.length ? Number(notes[notes.length - 1][1]) : null,
        // « Cet utilisateur n'a laisse qu'une note » = pas de texte du tout.
        texte: /n['’]a laissé qu['’]une note/i.test(corps) || corps.length === 0
          ? null : corps,
        // TOUJOURS false. Google tronque l'avis a une soixantaine de
        // caracteres ET affiche sa propre traduction avant l'original. On
        // affiche ce qu'on a, avec le lien. On ne complete pas, on ne
        // retraduit pas.
        texte_complet: false,
        auteur_nom: auteur,
        date_avis: dateIso,
        url_avis: `https://business.google.com/reviews/${ids[ids.length - 1][1]}`,
        lang: null,
      },
    });
  });
}

return sortie;
```

**3.4 — Le controle a faire une fois, sur un vrai mail.**

Dans Gmail, ouvrir un mail d'avis Google → menu ⋮ → **Afficher l'original**,
et chercher `star-filled-transparent`. Il doit y avoir **une occurrence par
avis**, et le chiffre doit correspondre a ce qui s'affiche a l'ecran.

Si le motif a disparu, c'est que Google a change son gabarit : les avis
continueront d'entrer, sans note, et chacun creera une tache. Rien ne casse,
mais c'est le moment de revenir ici.

**3.5 — HTTP Request.** Identique a 2.3, mais en **un seul appel pour tout
le lot** : `{{ JSON.stringify({ avis: $input.all().map(i => i.json) }) }}`.
Le CRM accepte jusqu'a 50 avis par appel et repond ligne par ligne — un avis
refuse n'annule pas les autres.

---

## Etape 4 — verifier que ca marche

**4.1 — Depuis n8n**, executer le workflow a la main sur un mail existant.
La reponse du CRM doit ressembler a :

```json
{ "ok": true, "nouveaux": 1, "modifies": 0, "taches": 0,
  "resultats": [{ "source_avis_id": "6a7afd6b...", "etat": "accepte" }] }
```

- `401` → le secret ne correspond pas. Verifier le Header Auth **et** que le
  conteneur a bien recu la variable :
  `docker compose exec crm node -e "console.log(!!process.env.CRM_SECRET_INGESTION_AVIS)"`
- `400` avec un `motif` → l'extraction a produit un champ invalide. Le motif
  le dit. **Ne pas contourner en inventant une valeur.**
- `503` → migration 007 non jouee, ou droits non rejoues (etape 0.3).

**4.2 — Dans l'appli**, onglet Avis : l'avis doit apparaitre avec ses
etoiles, son badge de source et le bouton « À rattacher ».

**4.3 — Dans DBeaver**, pour verifier la deduplication : rejouer le MEME
mail. Attendu `nouveaux: 0` et, si rien n'a change, `modifies: 0`.

```sql
SELECT source, count(*), max(date_avis) FROM avis GROUP BY source;
```

---

## Annexe — pourquoi c'est ecrit comme ca

### Un mail qui ne matche pas ne produit RIEN

Ni ligne en base, ni tache, ni valeur devinee. Le `continue` du noeud Code
saute l'element, et c'est tout.

C'est le point le plus important de ces deux workflows. Un avis mal extrait
est pire qu'un avis manquant : il entre en base avec une cle de
deduplication fausse, ne se corrigera jamais tout seul, et pourra creer une
tache dont personne ne comprendra l'origine. Un avis manquant, lui, reste
visible chez la source.

Pour qu'un mail non reconnu ne disparaisse pas en silence, poser un libelle
Gmail `crm-avis-non-reconnu` dans la branche « pas d'identifiant ». C'est la
seule trace qui permettra de dire, dans six mois, que le format des mails a
change.

### La note inconnue cree quand meme une tache

La note se lit avis par avis, y compris dans un mail groupe — mais par un
chemin fragile : le NOM DE FICHIER d'une image. Le jour ou Google renomme
son asset ou change de gabarit, l'extraction rendra `null`, sans prevenir
personne.

Ce jour-la, le CRM cree quand meme la tache : sa regle est
`note IS DISTINCT FROM 5`, et non `note <> 5`, qui serait NULL — donc faux —
sur une note inconnue, et ne creerait rien.

C'est deliberé, et c'est le bon sens de degradation : dans l'ignorance, on
va voir. Une tache de trop coute une minute a Jay ; un 1 etoile passe
inapercu coute un client. C'est aussi ce qui rend la panne VISIBLE — des
avis sans etoiles a l'ecran — plutot que silencieuse.

### Pourquoi la date doit etre en ISO UTC terminee par Z

Le CRM **refuse** une `date_avis` qui ne finit pas par `Z`. Ce n'est pas une
coquetterie de format : il pose la valeur en base par
`$n::timestamp AT TIME ZONE 'UTC'`, ce qui ignore un decalage `+02:00` au
lieu de le retrancher. Un avis arriverait alors deux heures trop tot, sans
qu'aucune erreur ne se produise nulle part — la pire des pannes. `Z` rend
l'ambiguite impossible.

`new Date(Number(internalDate)).toISOString()` produit toujours cette forme.

### Pourquoi le CRM n'a pas de credential Gmail pour les avis

Il en a deja un pour les mails clients — l'onglet Mails — mais il vit dans
n8n, pas dans le CRM : l'appli n'a jamais parle a Gmail directement. Les
avis suivent la meme regle, et pour la meme raison : le CRM ne detient aucun
jeton OAuth, ce qui rend son redeploiement anodin.

### Ce que ces workflows ne font pas

- **Ils ne repondent a aucun avis.** Le CRM affiche les reponses deja
  publiees (Avis Garantis en porte sur environ un avis sur cinq, texte
  gabarit, date du lendemain — quelqu'un ou quelque chose repond deja), mais
  personne n'ecrit de reponse depuis le CRM.
- **Ils ne rattachent aucune fiche client.** Aucune des trois sources ne
  donne l'e-mail ni le numero de commande, et le nom qu'elles donnent est un
  NOM D'AFFICHAGE : « Jean.louis M. » chez Avis Garantis, un pseudo
  (« Tioneb », « LBRiley ») aussi souvent qu'un vrai nom chez Trustpilot, le
  nom du compte Google chez Google. Deux clients peuvent le partager, un
  pseudo n'en designe aucun. Le rattachement est un geste de Jay, dans
  l'onglet Avis, aide par les suggestions du serveur (les clients ayant
  commande le jour de la commande a l'origine de l'avis — mais cette date
  n'existe que chez Avis Garantis, pas dans les mails).
- **Ils ne suppriment rien.** Un avis retire chez la source reste en base.
  Le CRM n'a aucun droit `DELETE` sur `avis`, et c'est volontaire.
