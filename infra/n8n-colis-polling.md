# Pas-a-pas — polling des statuts de colis, dans n8n

**Chantier livraison (Lot 5 partiel).** Ce workflow FAIT VIVRE la table
`colis` : il reprend les colis encore `en_cours`, interroge Chronopost et
GLS, et met a jour leur statut. Il ne decouvre aucun numero, il ne cree
aucune tache, il ne touche pas a `commandes`.

C'est le deuxieme des trois documents du chantier :

1. `n8n-colis-decouverte.md` — remplir `colis`.
2. **`n8n-colis-polling.md`** (ce fichier) — faire vivre les statuts.
3. `n8n-tache-livraison.md` — creer la tache d'appel a la livraison.

Mode d'emploi a la souris, meme forme que `n8n-colis-decouverte.md`. Le
raisonnement est en annexe, en fin de fichier.

**Colissimo n'apparait nulle part ici, et c'est normal.** Il n'a pas
d'API : son etat arrive tout seul par `commandes.statut`, ecrit par le
webhook `order.updated` du Lot 1. Il n'y a rien a poller.

---

> ## ORDRE DE MISE EN SERVICE : GLS D'ABORD, CHRONOPOST ENSUITE
>
> **Decision du 20/08/2026, qui inverse celle du 19.** Les deux branches
> ne se mettent pas en service ensemble.
>
> L'ordre precedent partait de Chronopost parce que GLS avait un trou :
> l'URL du point de delivrance du jeton manquait. **Ce trou est bouche**
> (voir 0.3), et rien d'autre ne justifiait cet ordre.
>
> **Ce n'est pas un arbitrage de volume.** Releve du 20/08/2026, par
> transporteur :
>
> | Transporteur | Commandes | Remarque |
> |---|---:|---|
> | Colissimo | 64 | pas de polling, etat deja en base |
> | **GLS** | **61** | branche a mettre en service en premier |
> | Chronopost | 40 | dont « Livraison Domicile (24h) » et « Point Relais (24h) », **du Chronopost non etiquete comme tel** |
>
> **Chronopost n'est pas marginal** — 40 commandes, et deux de ses
> libelles ne portent pas son nom : qui filtrerait sur le mot
> « Chronopost » en manquerait une partie. Il passe second **uniquement
> parce que GLS est pret le premier**, et il ne doit pas etre oublie
> derriere.
>
> **Pourquoi une branche a la fois, quel que soit l'ordre.** La premiere
> valide toute la chaine sur un cas reel — declencheur, fuseau, garde-fou
> `AND statut <> 'livre'`, ecriture en base. La seconde se greffe sur un
> workflow deja actif et deja verifie : si quelque chose casse a ce
> moment-la, **c'est forcement la nouvelle branche**, il n'y a rien
> d'autre de neuf. Diagnostiquer quand une seule chose a change est une
> affaire de minutes ; quand deux ont change ensemble, d'une soiree.
>
> Pendant l'intervalle, les colis Chronopost decouverts restent
> `en_cours` en base. Rien ne se perd : ils seront repris au premier
> passage de leur branche, **tant qu'ils sont dans la fenetre de
> 21 jours — c'est elle qui donne le delai maximum entre les deux mises
> en service.**
>
> Concretement : construire la branche Chronopost **sans la relier au
> declencheur**, ou la laisser *Deactivated* (clic droit sur son premier
> noeud Postgres). Le workflow reste actif et GLS continue.

---

> ## LE QUOTA GLS : 500 REQUETES PAR JOUR
>
> **C'est une contrainte de conception, pas une note de bas de page.**
> Tout ce qui suit — le groupement par 10, le `LIMIT 100`, l'absence de
> retry sur les noeuds GLS, la plage 9 h – 19 h — en decoule.
>
> **Regime normal.** Une poignee de colis vivants, un seul appel de suivi
> par passage, 11 passages : **une trentaine d'appels par jour**, jeton
> compris. 6 % du quota.
>
> **Le pire cas, celui qui mord.** Des colis bloques `en_cours` qui
> s'accumulent sur la fenetre de 21 jours. Il est **borne par
> construction**, et c'est le `LIMIT 100` de l'etape 1 qui le borne :
>
> | | Calcul | Total |
> |---|---|---:|
> | Colis interroges par passage | `LIMIT 100`, plafond dur | 100 |
> | Appels de suivi par passage | 100 / 10 references | 10 |
> | Passages par jour | 9 h – 19 h incluses | 11 |
> | **Appels de suivi / jour** | 10 x 11 | **110** |
> | Appels de jeton / jour | 1 par passage, au pire | 11 |
> | **TOTAL, PIRE CAS** | | **121 / 500** |
>
> **Le quota est donc inatteignable par conception : 24 % au maximum
> absolu.** Ce n'est pas une marge confortable qu'on a eu la chance
> d'avoir, c'est le `LIMIT 100` qui la produit. **Le retirer ferait
> sauter la seule garantie** : sans lui, 450 colis bloques suffiraient a
> bruler le quota, et le suivi s'arreterait pour tout le monde jusqu'au
> lendemain — y compris pour les colis qui, eux, avancent.
>
> **Ce qui peut quand meme le faire monter :** les executions manuelles.
> Chaque **Execute Workflow** coute jusqu'a 11 appels. En debogage, une
> dizaine de lancements consecutifs restent sans danger ; une centaine,
> non.
>
> **Le jeton se compte aussi**, et il est le plus facile a economiser :
> voir 0.3, la voie recommandee le fait tomber de 11 a 3 par jour.

---

## Etape 0 — les verifications AVANT de commencer

**0.1 — La migration 008 est jouee.** Le bloc de controle en fin de
`db/migrations/008-colis-et-unicite-bienvenue.sql` doit rendre `true`
partout.

**`grants.sql` n'est PAS un prerequis de ce workflow**, et il est meme
bloque par ailleurs (migration 007 jamais jouee, voir
`infra/points-ouverts.md`). Il n'accorde des droits qu'a `crm_web`, le
role de l'appli Express. Ce workflow tourne en **`crm_app`**, qui herite
de `colis` par ses `ALTER DEFAULT PRIVILEGES`. A confirmer une fois,
plutot que de le supposer :

```sql
SELECT has_table_privilege('crm_app','public.colis','SELECT') AS lit,
       has_table_privilege('crm_app','public.colis','UPDATE') AS ecrit;
```

Les deux a `true`.

**0.2 — Le workflow de decouverte tourne, et `colis` n'est pas vide.**
Poller une table vide ne prouve rien du tout : chaque noeud serait vert
avec 0 item, y compris si l'authentification GLS etait fausse. Il faut au
moins une ligne reelle de chaque transporteur avant de croire une
execution verte.

```sql
SELECT transporteur, statut, count(*)
  FROM colis
 GROUP BY transporteur, statut
 ORDER BY transporteur, statut;
```

**0.3 — LE JETON GLS : un credential n8n, et de preference UN SEUL
noeud en moins.**

Faits verifies le 20/08/2026, a ne pas rediscuter :

| | |
|---|---|
| Point de delivrance | `POST https://api.gls-group.net/oauth2/v2/token` |
| Protocole | **OAuth 2.0**, RFC 6749 |
| Duree du jeton | **4 h** |
| Nom dans le portail GLS | « Authentication API v2 » |
| Nom dans les mails GLS | « Token V2 » — **c'est la meme chose** |

> **VOIE RECOMMANDEE — le credential OAuth2 de n8n, sans noeud de
> jeton.** n8n sait parler OAuth 2.0 tout seul : **Credentials → New →
> OAuth2 API**, Grant Type **Client Credentials**, Access Token URL
> `https://api.gls-group.net/oauth2/v2/token`, Client ID et Client
> Secret fournis par GLS. Le nommer **« GLS - OAuth2 »**.
>
> Trois gains, et le troisieme est le vrai :
> 1. **Un noeud de moins** (le « Jeton GLS » du 3.3 disparait), donc une
>    chose de moins a deboguer un dimanche.
> 2. Le jeton **n'apparait dans aucune sortie de noeud**, jamais.
> 3. **n8n le met en cache et ne le redemande qu'a l'expiration.** Sur
>    une plage de 9 h a 19 h avec un jeton de 4 h, cela fait **3 appels
>    de jeton par jour au lieu de 11** — sur un quota de 500, c'est huit
>    requetes rendues au suivi.
>
> **VOIE DE REPLI**, si GLS exige une forme que le credential OAuth2 de
> n8n ne sait pas produire : un credential **Basic Auth** nomme
> « GLS - jeton » et un noeud HTTP explicite (decrit au 3.3, marque
> comme replier). C'est la version qui coute 11 appels de jeton par jour.

**Ne JAMAIS mettre ces valeurs dans `$env`**, ni dans le depot. Les
poser dans `/root/.env` imposerait de **redemarrer le conteneur n8n** —
un process ne relit pas son environnement — et **redemarrer n8n fait
perdre les webhooks WooCommerce en vol** (regle 6 de `CLAUDE.md`). Un
credential se cree a chaud, chiffre au repos. Il n'y a aucune
contrepartie.

**Aucun redemarrage n8n n'est necessaire dans tout ce chantier.** Si une
etape semble en demander un, c'est qu'elle est mal comprise : s'arreter
et le signaler.

**0.4 — Ce que dit la doc GLS sur les references, et pourquoi nos
Track ID de 8 caracteres sont legitimes.**

L'API `references` accepte officiellement **quatre types** :

| Type | Longueur |
|---|---|
| Numero de colis | 11 a 12 chiffres |
| **Track ID** | **8 caracteres** |
| Carte de notification | 6 caracteres |
| Version numerique | 14 caracteres |

C'est le **Track ID** que le workflow de decouverte extrait du lien de
suivi (`match=([A-Z0-9]{8})`, ex. `ZWLNIVMS`). Il est supporte : il n'y
a **pas** de conversion a faire vers un numero de colis, et personne ne
doit « ameliorer » ce point plus tard en croyant corriger un raccourci.

**0.5 — CE QUE JE N'AI PAS PU VERIFIER, ET QU'IL FAUT REGARDER.**
Le trou du jeton est bouche ; il reste des **noms de champs** que je
decris d'apres la documentation et non d'apres un appel reel. Le code des
noeuds est ecrit **defensif** — il essaie plusieurs noms et abandonne
proprement plutot que d'inventer — mais il faut confirmer sur une vraie
reponse :

- **GLS** — la cle du tableau de resultats (`parcels` ? `references` ?)
  et le nom du champ portant le libelle du statut. Les champs `requested`,
  `status` et `statusDateTime`, eux, **sont confirmes**.
- **Chronopost** — le nom exact du champ portant le libelle de
  l'evenement (`eventLabel` ? `libelle` ?) et la profondeur exacte du
  chemin SOAP jusqu'a `return`. A voir en collant dans un navigateur :
  `https://ws.chronopost.fr/tracking-cxf/TrackingServiceWS/trackSkybillV2?language=fr_FR&skybillNumber=UN-VRAI-NUMERO`

**Aucun de ces points ne bloque une mise en service** : ce sont des noms
de champs, pas des protocoles. Au pire, `dernier_label` reste NULL en
base et se lit vide a l'ecran — le statut, la date et la logique de
livraison, eux, ne dependent d'aucun d'eux.

---

## Etape 1 — preparer le SQL de selection

Deux requetes, une par branche. **Remplacer `DATE-DE-MISE-EN-SERVICE`
par la date du jour de l'activation**, format `AAAA-MM-JJ`, apostrophes
conservees. **La meme date que dans les deux autres documents.**

> ### Ce qui se passe si on oublie la borne
>
> Moins spectaculaire qu'ailleurs, mais bien reel. La borne des
> 21 jours sur `cree_le` ne protege de rien au premier jour : si la
> decouverte a mal borne et a insere l'historique, **toutes** ces
> lignes ont un `cree_le` du jour meme — elles sont donc toutes dans la
> fenetre, et ce workflow les interroge toutes, puis les passe toutes a
> `'livre'` en une passe. Le noeud de creation des taches les voit alors
> d'un coup.
>
> Cette borne-ci est la **deuxieme des trois barrieres** entre
> l'historique et la file de Jay : celle de la decouverte limite ce qui
> entre en base, celle-ci limite ce qu'on interroge, celle des taches
> est la derniere. **Chacune protege d'un degat different, aucune ne
> remplace les autres.**

### 1.1 — GLS

La branche mise en service en premier.

```sql
SELECT c.id, c.numero_suivi
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.transporteur = 'gls'
   AND c.statut = 'en_cours'
   -- La fenetre de poursuite. Un colis toujours 'en_cours' apres trois
   -- semaines ne bougera plus : il est perdu, ou le transporteur a
   -- cesse d'en parler. On arrete de l'interroger sans le fermer — il
   -- reste 'en_cours' en base, visible, plutot que classe a tort.
   AND c.cree_le > now() - interval '21 days'
   -- La borne de mise en service, sur la commande et non sur le colis :
   -- date_commande est NOT NULL et IMMUABLE, cree_le du colis dit
   -- seulement quand le CRM l'a decouvert.
   AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
 -- Les colis jamais interroges passent en premier. Cet ordre n'a d'effet
 -- que si le plafond ci-dessous mord : il garantit alors que personne
 -- n'est oublie, chacun passant a son tour.
 ORDER BY c.dernier_check_le NULLS FIRST
 -- *** LE PLAFOND QUI REND LE QUOTA GLS INATTEIGNABLE. NE PAS RETIRER. ***
 -- 100 colis = 10 appels par passage = 110 par jour, sur 500 (voir
 -- l'encadre du quota en tete de document). Ce n'est PAS un reglage de
 -- performance : c'est la seule chose qui empeche une accumulation de
 -- colis bloques de bruler le quota de la journee — et d'arreter alors
 -- le suivi de TOUS les colis, y compris ceux qui avancent.
 LIMIT 100;
```

---

### 1.2 — Chronopost

**Identique a 1.1, au transporteur pres.** Chronopost n'a aucun quota :
le `LIMIT 100` n'y est qu'un plafond de degat ordinaire, pas une
garantie structurelle.

```sql
SELECT c.id, c.numero_suivi
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.transporteur = 'chronopost'
   AND c.statut = 'en_cours'
   AND c.cree_le > now() - interval '21 days'
   AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
 ORDER BY c.dernier_check_le NULLS FIRST
 LIMIT 100;
```

---

## Etape 2 — construire le workflow

> ### Il existe un JSON pret a importer
>
> **`infra/n8n-colis-polling.workflow.json`** contient les onze noeuds,
> leurs liaisons, le fuseau, la plage horaire et les reglages de retry.
>
> **LES DEUX BRANCHES Y SONT ACTIVES.** Elles l'ont ete tour a tour — GLS
> le 20/08/2026, Chronopost le 21 — et le fichier decrit desormais ce qui
> TOURNE, pas la procedure de mise en service. Celle-ci reste decrite
> dans l'encadre de tete : elle vaut pour une remise en service a froid,
> ou pour un troisieme transporteur. **Reimporter ce fichier tel quel
> demarre les deux branches d'un coup** — c'est voulu aujourd'hui, ca ne
> l'etait pas le 20.
> L'import evite toute l'etape 2 et les etapes 3 et 4 — celles-ci
> restent la **documentation** de ce que le JSON contient, a lire quand
> il faut comprendre ou modifier un noeud.
>
> **CE FICHIER-CI EST LA SOURCE DE VERITE.** Le JSON a ete produit **par
> extraction automatique** des blocs de code de ce document : les trois
> noeuds Code et les trois requetes SQL y sont byte pour byte identiques
> a ce qui est ecrit ici. En cas de divergence future, c'est le JSON qui
> a tort. Une modification se fait ici d'abord.
>
> Deux choses restent a faire a la main apres l'import, et elles ne
> peuvent pas etre dans le JSON : **selectionner les credentials**
> (marques `A-SELECTIONNER`) et **substituer la borne de date** (marquee
> `DATE-DE-MISE-EN-SERVICE`, dans deux noeuds).

Creer un **nouveau workflow**, le nommer **« CRM CBDOO - Colis -
Polling des statuts »** — ou l'importer, voir ci-dessus.

**Un workflow neuf, distinct de la decouverte** : sa planification est
differente (9 h – 19 h contre 24 h/24), et surtout il appelle des
services exterieurs qui peuvent tomber. La decouverte doit continuer de
tourner quand GLS est en panne.

### 2.0 — Le fuseau du workflow

**A faire en premier, avant tout noeud.** Menu **⋯** en haut a droite →
**Settings** → **Timezone** → **Europe/Paris**.

Sans ce reglage, le workflow herite du fuseau de l'instance n8n
(souvent UTC) et la plage « 9 h – 19 h » devient « 11 h – 21 h » en ete.
Le reglage est **par workflow** : le poser ici ne change rien aux quatre
autres.

### 2.1 — Schedule Trigger

- Trigger Rules : **Custom (Cron)**.
- Expression : `0 9-19 * * *`
- Soit : a la minute 0 de chaque heure, de 9 h a 19 h incluses, heure de
  Paris. Onze executions par jour.

**Pourquoi pas 24 h/24**, et c'est une decision de quota autant que de
politesse : un colis ne bouge pas la nuit. Onze passages suffisent a voir
toute livraison dans l'heure ouvree. Passer a 24 passages **doublerait la
consommation GLS** (jusqu'a 240 appels/jour au pire cas) pour ne rien
apprendre de plus — voir l'encadre du quota.

### 2.2 — Les deux branches

Depuis le Schedule Trigger, **tirer deux traits** : un vers la branche
GLS (etape 3), un vers la branche Chronopost (etape 4). Elles sont
completement independantes et ne se rejoignent jamais.

**A la premiere mise en service, seule la branche GLS est reliee et
active.** Voir l'encadre en tete de document.

**Chaque branche se desactive seule** : clic droit sur son premier noeud
Postgres → **Deactivate** (le noeud devient grise, la branche entiere ne
s'execute plus). C'est le geste a faire quand un transporteur tombe : on
coupe une branche, l'autre continue, et le workflow reste actif.

---

## Etape 3 — la branche GLS

> **C'est la premiere branche a mettre en service** (voir l'encadre en
> tete de document). Elle valide toute la chaine ; Chronopost se greffe
> ensuite sur un workflow deja verifie.
>
> **Tous les noeuds GLS de cette section sont SANS RETRY, et c'est
> volontaire** — voir l'encadre du quota. Un `Retry On Fail` a 3 essais
> transformerait chaque erreur en trois requetes consommees. La boucle
> de polling EST le retry : un colis qui echoue reste `en_cours` et
> repasse a l'heure suivante, sans qu'on ait rien a redemander.

### 3.1 — Postgres : « Colis gls a interroger »

Identique en tout point au noeud Chronopost de l'etape 4.1, avec le SQL de l'etape 1.1. Le renommer exactement
**« Colis gls a interroger »** — le nom est cite dans le code du 3.5.

### 3.2 — Code : « Grouper par 10 »

L'API GLS accepte **jusqu'a 10 numeros par appel**, separes par des
virgules. Grouper divise les appels par dix.

Noeud **Code**, mode **Run Once for All Items** :

```javascript
// Entree : un item par colis. Sortie : un item par paquet de 10.
const TAILLE = 10;                       // plafond impose par l'API GLS

const colis = $input.all().map((i) => i.json);
const paquets = [];

for (let i = 0; i < colis.length; i += TAILLE) {
    const tranche = colis.slice(i, i + TAILLE);
    paquets.push({
        json: {
            references: tranche.map((c) => c.numero_suivi).join(','),
            // On emporte la correspondance numero -> id de colis : la
            // reponse GLS ne connait que le numero, et on ne veut pas
            // re-interroger la base pour retrouver l'id.
            table: Object.fromEntries(
                tranche.map((c) => [String(c.numero_suivi), c.id]),
            ),
        },
    });
}

return paquets;
```

### 3.3 — HTTP Request : « Jeton GLS » — **SEULEMENT dans la voie de repli**

> **A SAUTER si le credential OAuth2 du 0.3 a ete retenu.** n8n obtient
> et met en cache le jeton lui-meme : ce noeud n'existe pas, et le 3.4
> pointe directement le 3.2. C'est la voie recommandee — moins de noeuds,
> et 3 appels de jeton par jour au lieu de 11.

Pour la voie de repli uniquement :

- Method **POST**, URL :
  `https://api.gls-group.net/oauth2/v2/token`
- Authentication : **Generic Credential Type** → **Basic Auth** → le
  credential **« GLS - jeton »** du 0.3.
- Le corps exact (`grant_type=client_credentials`, en formulaire ou en
  JSON) et le nom du champ rendu sont a confirmer sur la vraie reponse —
  voir 0.5.
- Settings : **Retry On Fail DESACTIVE**, **On Error** *Stop Workflow*.

**Le retry est desactive ici comme partout dans cette branche** (quota),
mais l'erreur, elle, **arrete la branche** — c'est le seul noeud GLS dans
ce cas. Sans jeton, les appels suivants partiraient tous sans
authentification, echoueraient un par un, et consommeraient dix requetes
pour rien en polluant les Executions de dix erreurs identiques. Mieux
vaut une erreur franche et zero requete gaspillee.

**Le jeton est redemande a chaque execution** dans cette voie. Il dure
4 h, on passe toutes les heures : le mettre en cache a la main ferait
economiser huit appels par jour et couterait un mecanisme d'expiration a
deboguer un dimanche. **Si ces huit appels comptent, c'est le credential
OAuth2 qu'il faut, pas un cache maison.**

### 3.4 — HTTP Request : « GLS tracking simple »

- Method **GET**, URL en Expression — **noter le `$('Grouper par 10')`**,
  qui va rechercher les references dans le noeud du 3.2 (necessaire
  uniquement si le noeud de jeton du 3.3 s'est intercale ; inoffensif
  sinon) :

```
https://api.gls-group.net/track-and-trace-v1/tracking/simple/references/{{ $('Grouper par 10').item.json.references }}?showEvents=false
```

- **Authentication — voie recommandee :** *Generic Credential Type* →
  **OAuth2 API** → **« GLS - OAuth2 »** du 0.3. n8n pose l'en-tete
  `Authorization: Bearer …` lui-meme et renouvelle le jeton a
  l'expiration.
- **Authentication — voie de repli :** *None*, et ajouter a la main
  l'en-tete `Authorization` = `Bearer {{ $('Jeton GLS').item.json.access_token }}`
  (nom du champ a confirmer, voir 0.5).
- **Send Headers** : actif, dans les deux voies —

| Name | Value |
|---|---|
| `Accept-Language` | `FR` |

- Settings :
  - **Retry On Fail : DESACTIVE.** C'est le noeud ou le retry ferait le
    plus de degats : chaque essai consomme une requete du quota, et
    trois essais sur dix paquets font trente requetes brulees en une
    execution.
  - **On Error** : *Continue (using error output)*.

> **LE 429, ET COMMENT ON NE L'AGGRAVE PAS.**
>
> GLS repond **429 Too Many Requests** quand le quota journalier est
> epuise. La regle tient en une phrase : **on ne retente pas, on
> journalise, et on reprend au passage suivant.**
>
> Pourquoi cette regle et pas une autre : un 429 signifie qu'il ne reste
> plus rien pour aujourd'hui. Retenter, c'est demander plus fort a
> quelqu'un qui vient de dire non — et chaque tentative compte quand
> meme. Un `Retry On Fail` a 3 essais sur 10 paquets transformerait une
> execution ratee en **30 requetes brulees**, dans la seule journee ou
> il n'en restait aucune.
>
> **Ce qu'on ne perd pas en abandonnant :** rien. Le colis n'a pas ete
> mis a jour, il reste `statut = 'en_cours'`, donc il ressort du SELECT
> de l'etape 1 au passage suivant. Et comme **`dernier_check_le` n'est
> pose que sur les colis reellement mis a jour**, un quota epuise se
> lit directement en base : cette colonne vieillit. C'est le signal, et
> il ne coute aucune surveillance supplementaire.
>
> **Ou le voir :** onglet **Executions**, sortie d'erreur du noeud, code
> HTTP 429. Si cela se produit hors execution manuelle intensive, c'est
> que le pire cas calcule en tete de document a ete depasse — donc que
> quelque chose a change : le `LIMIT 100` retire, la plage horaire
> elargie, ou un second workflow qui parle a GLS.

> **Le jeton ne doit apparaitre nulle part ailleurs.** Pas dans l'URL,
> pas dans un noeud Set, pas dans un `console.log`. En en-tete — ou
> mieux, gere par le credential — il ne sort pas dans l'historique
> d'executions. Meme regle que `CRM_SECRET_WEBHOOK_MAIL` cote appli.

### 3.5 — Code : « Lire l'etat GLS »

Noeud **Code**, mode **Run Once for All Items** :

```javascript
// Entree : un item par paquet de 10. Sortie : un item par colis connu.

// MEME DISCIPLINE QUE COTE CHRONOPOST, ET POUR LA MEME RAISON.
// Le padding est MESURE chez Chronopost (voir le noeud « Lire l'etat
// Chronopost ») ; chez GLS il ne l'est pas — l'API rend du JSON propre
// sur les reponses observees. On normalise quand meme : le cout est nul,
// et la panne que ca evite est silencieuse. Un `status` rendu
// « DELIVERED » avec une espace ne correspondrait a aucune entree de
// CORRESPONDANCE, le colis retomberait en 'en_cours', et il y resterait.
// TOUT champ lu de la reponse passe par ici, jamais un seul en direct.
function texte(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s === '' ? null : s;
}

// La cle du tableau de resultats n'est pas garantie : on prend le
// premier tableau d'objets qu'on trouve dans la reponse.
function trouverResultats(objet) {
    if (Array.isArray(objet)) return objet;
    if (!objet || typeof objet !== 'object') return [];
    for (const cle of ['parcels', 'references', 'results', 'items', 'data']) {
        if (Array.isArray(objet[cle])) return objet[cle];
    }
    for (const valeur of Object.values(objet)) {
        if (Array.isArray(valeur) && valeur.every((v) => v && typeof v === 'object')) {
            return valeur;
        }
    }
    return [];
}

// La correspondance statut GLS -> statut colis. Liste FERMEE : un
// statut inconnu laisse le colis 'en_cours' et se voit dans
// dernier_code. Il continuera d'etre interroge, ce qui est le bon
// comportement par defaut — on ne ferme jamais un dossier sur un mot
// qu'on ne comprend pas.
const CORRESPONDANCE = {
    DELIVERED:    'livre',
    DELIVEREDPS:  'livre',     // remis en point de service : GLS considere
                               // la remise faite, contrairement au 'AB' de
                               // Chronopost qui n'est qu'une mise a
                               // disposition. C'est LEUR semantique, on la
                               // suit.
    NOTDELIVERED: 'anomalie',  // le colis n'a pas pu etre remis
    CANCELED:     'clos',      // dossier ferme chez GLS
    FINAL:        'clos',
};

const paquets = $('Grouper par 10').all();
const sortie = [];

for (const [position, item] of $input.all().entries()) {
    // REPLI PAR POSITION, ajoute le 24/08/2026 apres la panne Chronopost.
    // Il est VALIDE ICI parce que « GLS tracking simple » fait UNE requete
    // par paquet : une entree, une sortie, dans l'ordre. La branche
    // fonctionne aujourd'hui — c'est de la ceinture, pas une reparation.
    let paquet;
    try {
        paquet = $('Grouper par 10').itemMatching(item.pairedItem.item).json;
    } catch (e) {
        paquet = paquets[position]?.json ?? null;
        if (paquet) console.log('pairedItem absent — paquet retrouve par position ' + position);
    }
    if (!paquet) {
        console.log('Paquet introuvable pour l item ' + position + ' — ignore.');
        continue;
    }
    const table = paquet.table ?? {};

    for (const resultat of trouverResultats(item.json)) {
        // « requested » est le numero TEL QU'ON L'A DEMANDE. C'est la
        // seule correspondance sure : GLS peut rendre les resultats
        // dans un autre ordre que la demande, et en omettre.
        const demande = texte(resultat.requested);
        if (!demande) continue;

        const colisId = table[demande];
        if (!colisId) continue;          // pas a nous : on ne touche a rien

        const brut = texte(resultat.status);
        const statut = CORRESPONDANCE[String(brut ?? '').toUpperCase()] ?? 'en_cours';
        const date = texte(resultat.statusDateTime);

        // Meme regle que Chronopost : un 'livre' sans date ferait
        // echouer le CHECK en base. Mieux vaut le laisser 'en_cours' et
        // le revoir a l'heure suivante que de perdre la date.
        if (statut === 'livre' && !date) {
            console.log('GLS DELIVERED sans statusDateTime pour ' + demande
                        + ' : laisse en_cours, sera repris au tour suivant.');
            continue;
        }

        sortie.push({
            json: {
                colis_id:     colisId,
                statut:       statut,
                livre_le:     statut === 'livre' ? date : null,
                code:         brut,
                label:        texte(resultat.statusText) ?? texte(resultat.statusInfo) ?? brut,
                evenement_le: date,
            },
        });
    }
}

return sortie;
```

### 3.6 — Postgres : « Ecrire l'etat gls »

**C'est ici qu'est defini le noeud d'ecriture**, et la branche Chronopost
(etape 4.5) le reprendra a l'identique. Les deux branches produisent
volontairement la meme forme d'item, precisement pour que l'ecriture en
base soit unique et n'ait qu'une seule facon de se tromper.

- Type **Postgres**, **Execute a SQL query**, credential des autres
  noeuds Postgres.
- **Query Parameters**, en Expression :

```
{{ $json.colis_id }}, {{ $json.statut }}, {{ $json.livre_le }}, {{ $json.code }}, {{ $json.label }}, {{ $json.evenement_le }}
```

- Requete :

```sql
UPDATE colis
   -- TOUT EST EN COALESCE, ET C'EST NOUVEAU (24/08/2026).
   -- Les noeuds Code emettent desormais un item pour CHAQUE colis
   -- interroge, y compris quand la reponse n'apprend rien — c'est ce qui
   -- fait avancer dernier_check_le et distingue « interroge » de « jamais
   -- interroge ». Ces items-la portent des null partout.
   -- Sans COALESCE, ils EFFACERAIENT le dernier code et le dernier libelle
   -- lus au passage precedent : l'ecran perdrait l'information a chaque
   -- reponse muette.
   SET statut               = COALESCE($2, statut),
       livre_le             = COALESCE($3::timestamptz, livre_le),
       dernier_code         = COALESCE($4, dernier_code),
       dernier_label        = COALESCE($5, dernier_label),
       dernier_evenement_le = COALESCE($6::timestamptz, dernier_evenement_le),
       dernier_check_le     = now(),
       -- Pose a la main : il n'y a AUCUN trigger sur ce schema.
       -- Un UPDATE qui l'oublie laisse une ligne qui ment sur sa
       -- fraicheur, et c'est invisible.
       maj_le               = now()
 WHERE id = $1
   -- LE GARDE-FOU. Un colis deja 'livre' n'est plus jamais modifie.
   -- Sans lui, une reponse degradee du transporteur — un errorCode
   -- avale, un tableau d'evenements vide sur un colis pourtant livre —
   -- ferait REVENIR le colis a 'en_cours', et le noeud de taches
   -- recreerait une tache pour un client deja appele.
   -- Cette ligne est la raison pour laquelle ce workflow est sans
   -- danger a rejouer autant de fois qu'on veut.
   AND statut <> 'livre'
RETURNING id, statut, livre_le, dernier_code;
```

- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.

> **Le retry est actif ICI alors qu'il est coupe sur les noeuds GLS**, et
> ce n'est pas une incoherence : ce noeud parle a PostgreSQL, en local,
> **sans aucun quota**. Un hoquet de connexion merite d'etre retente ;
> une requete GLS refusee, non.

> `dernier_check_le` n'est **pas** pose sur les colis dont le code a
> renvoye zero item (reponse illisible, quota epuise, statut inconnu).
> C'est delibere : cette colonne dit « on a obtenu une reponse
> exploitable a cette heure-la ». Un `dernier_check_le` qui vieillit sur
> un colis `en_cours` est le signal que quelque chose ne repond plus.

**Enregistrer (Save), mais NE PAS activer** — l'activation est a
l'etape 5.

---

## Etape 4 — la branche Chronopost

> **A construire APRES la mise en service de GLS** (voir l'encadre en
> tete de document). Jusque-la, la laisser *Deactivated* ou non reliee au
> declencheur : les colis Chronopost restent `en_cours` et seront repris
> au premier passage, tant qu'ils sont dans la fenetre de 21 jours.
>
> **Chronopost n'a aucun quota et aucune authentification** : les reglages
> de retry y sont donc les reglages habituels du projet, contrairement a
> la branche GLS.

### 4.1 — Postgres : « Colis chronopost a interroger »

- Type **Postgres**, operation **Execute a SQL query**.
- Credential : **la meme que les noeuds Postgres existants**.
- Coller le SQL de l'etape **1.2** — **avec la vraie date**.
- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.

Sortie : un item par colis, champs `id` et `numero_suivi`.

### 4.2 — HTTP Request : « Chronopost trackSkybillV2 »

- Type **HTTP Request**, Method **GET**.
- URL, en **Expression** :

```
https://ws.chronopost.fr/tracking-cxf/TrackingServiceWS/trackSkybillV2?language=fr_FR&skybillNumber={{ $json.numero_suivi }}
```

- Authentication : **None**. Ce service n'en demande aucune.
- Options → **Response** → **Response Format** : **Text**.
  *La reponse est du XML. En laissant n8n deviner, il tente du JSON et
  echoue. On la prend en texte et on la convertit au noeud suivant.*
- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.

**Un appel par colis** — l'API ne prend qu'un numero a la fois. En
regime etabli, quelques appels par heure.

### 4.3 — XML : « XML vers JSON »

- Noeud **XML**, Mode **XML to JSON**.
- Property Name : `data` (le champ ou le noeud HTTP a mis le texte ;
  le verifier dans la sortie du noeud precedent et corriger si besoin).

### 4.4 — Code : « Lire l'etat Chronopost »

Noeud **Code**, mode **Run Once for All Items**. Coller tel quel :

```javascript
// Entree : la reponse SOAP convertie en JSON, un item par colis.
// Sortie : UN ITEM PAR COLIS DONT L'ORIGINE EST CONNUE — livre, pas encore
//          scanne, ou reponse en erreur. Tous portent de quoi poser
//          dernier_check_le : « j'ai regarde » est vrai meme quand la
//          reponse n'apprend rien.
//
// =====================================================================
// LA FORME REELLE, MESUREE LE 24/08/2026 :
//
//   soap:Envelope > soap:Body > ns2:trackSkybillV2Response > return
//     return.errorCode                          = "0"   (chaine simple)
//     return.listEventInfoComp.skybillNumber    = "XN163160001JB"
//     return.listEventInfoComp.events           = [ { code: "DC ",
//         eventDate: "2026-08-24T12:41:04+02:00", eventLabel: "..." }, ... ]
//
// DEUX ERREURS CORRIGEES ICI, ET LES DEUX ETAIENT SILENCIEUSES :
//
//   1. LES EVENEMENTS SONT SOUS `listEventInfoComp`, pas a la racine du
//      `return`. Le code lisait `retour.events` : undefined, donc tableau
//      vide, donc `continue`. Les 47 colis seraient tombes la meme une
//      fois le pairedItem repare.
//
//   2. L'ORIGINE dependait de `pairedItem` SEUL, et le noeud « XML vers
//      JSON » ne le propage pas. Les 47 partaient au catch, sans un mot,
//      depuis lundi — dernier_check_le NULL partout.
//      C'est le MEME motif que sur Colissimo la veille. Il est desormais
//      resolu de la meme facon : LE NUMERO RENDU D'ABORD.
// =====================================================================

function texte(v) {
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) return texte(v[0]);
    if (typeof v === 'object') return texte(v._ ?? v['#text'] ?? null);
    const s = String(v).trim();
    return s === '' ? null : s;
}

// LE trim() DE CETTE FONCTION N'EST PAS DECORATIF — IL EST MESURE.
// Chronopost PADDE ses champs avec des espaces, et de facon INCONSTANTE.
// Releve du 21/08/2026 :  <code>D </code> sur un colis, <code>D</code> sur
// un autre ; du 24/08 : <code>DC </code>. Les autres champs aussi :
// <NPC> 59</NPC>, <zipCode> </zipCode>.
// UN `code === 'D'` SUR LA VALEUR BRUTE MARCHERAIT DONC SUR CERTAINS COLIS
// ET PAS SUR D'AUTRES, au hasard du formatage. TOUT champ lu de la reponse
// passe par texte(), jamais un seul en direct.

// Deballe un tableau d'un element. La conversion XML rend tantot un objet,
// tantot un tableau, selon qu'un element est repete ou non.
function premier(v) {
    return Array.isArray(v) ? v[0] : v;
}

function enTableau(v) {
    if (v === null || v === undefined) return [];
    return Array.isArray(v) ? v : [v];
}

// Toujours une chaine, JAMAIS une exception : un instrument ne doit pas
// pouvoir casser ce qu'il mesure. Lecon du 22/08/2026, ou le releve de
// forme du noeud Colissimo a fait tomber le noeud.
function apercu(v, taille) {
    try {
        const s = JSON.stringify(v);
        return s === undefined ? 'absent' : s.slice(0, taille ?? 300);
    } catch (e) {
        return 'illisible';
    }
}

// La reponse est enveloppee dans du SOAP, dont la profondeur et les
// prefixes de namespace varient. Plutot qu'un chemin en dur qui cassera,
// on DESCEND jusqu'a trouver un objet portant errorCode.
function trouverRetour(noeud, profondeur = 0) {
    if (!noeud || typeof noeud !== 'object' || profondeur > 12) return null;
    if ('errorCode' in noeud) return noeud;
    for (const valeur of Object.values(noeud)) {
        const trouve = trouverRetour(valeur, profondeur + 1);
        if (trouve) return trouve;
    }
    return null;
}

const entrees = $('Colis chronopost a interroger').all();
// L'IDENTITE PAR LE NUMERO RENDU. Chronopost renvoie skybillNumber : c'est
// la seule methode qui ne peut pas se desaligner en silence. pairedItem
// peut manquer — il MANQUE, apres le noeud XML — et la position peut
// glisser si un item se perd.
const parNumero = new Map(entrees.map((e) => [String(e.json.numero_suivi), e.json]));

const sortie = [];
let formeRelevee = false;

for (const [position, item] of $input.all().entries()) {
    const retour = trouverRetour(item.json);
    const bloc = premier(retour?.listEventInfoComp) ?? {};

    // RELEVE DE FORME, UNE FOIS PAR EXECUTION, INCAPABLE DE LEVER.
    if (!formeRelevee) {
        formeRelevee = true;
        const ev = enTableau(bloc.events ?? retour?.events);
        console.log(
            'Forme Chronopost'
            + ' | return trouve : ' + (retour ? 'oui' : 'NON')
            + ' | cles du return : ' + (retour ? Object.keys(retour).join(', ') : '-')
            + ' | cles de listEventInfoComp : ' + Object.keys(bloc).join(', ')
            + ' | nb events : ' + ev.length
            + ' | PREMIER event : ' + apercu(ev[0], 400)
        );
    }

    // L'ORIGINE, EN TROIS TEMPS : le numero rendu, puis pairedItem, puis
    // la position.
    const numeroRendu = texte(bloc.skybillNumber) ?? texte(retour?.skybillNumber);
    let colis = numeroRendu ? parNumero.get(numeroRendu) : null;
    if (!colis) {
        try {
            colis = $('Colis chronopost a interroger').itemMatching(item.pairedItem.item).json;
        } catch (e) {
            colis = entrees[position]?.json ?? null;
            if (colis) console.log('Origine par position ' + position
                                   + ' (' + colis.numero_suivi + ')');
        }
    }
    // SEUL CAS SANS EMISSION, irreductible : sans id il n'y a rien a mettre
    // a jour. Journalise.
    if (!colis || colis.id === undefined || colis.id === null) {
        console.log('Origine introuvable pour l item ' + position
                    + ' — numero rendu : ' + (numeroRendu ?? 'aucun') + ' — ignore.');
        continue;
    }

    // « J'AI REGARDE ». Tous les champs a null : le SQL les passe en
    // COALESCE, donc rien n'est ecrase — seul dernier_check_le avance.
    // C'est ce qui distingue « interroge, rien de neuf » de « jamais
    // interroge », et ce qui fait vieillir le temoin quand la branche meurt.
    const vu = { colis_id: colis.id, statut: null, livre_le: null,
                 code: null, label: null, evenement_le: null };

    if (!retour) {
        console.log('Reponse illisible pour ' + colis.numero_suivi + ' — passage note.');
        sortie.push({ json: vu });
        continue;
    }

    // errorCode 0 = reponse valable. Tout le reste : on JOURNALISE et on ne
    // modifie RIEN — mais on note le passage. Un numero refuse par
    // Chronopost ne doit jamais faire passer un colis a 'livre'.
    const codeErreur = texte(retour.errorCode);
    if (codeErreur !== '0') {
        console.log('Chronopost errorCode=' + codeErreur + ' pour ' + colis.numero_suivi
                    + ' : ' + (texte(retour.errorMessage) ?? 'sans message'));
        sortie.push({ json: vu });
        continue;
    }

    // *** LES EVENEMENTS SONT SOUS listEventInfoComp. *** Le repli sur
    // `retour.events` reste au cas ou la forme varierait selon le colis.
    const evenements = enTableau(bloc.events ?? retour.events);
    if (evenements.length === 0) {
        sortie.push({ json: vu });      // expedie, pas encore scanne
        continue;
    }

    // LE PIEGE. Seul le code 'D' est une livraison.
    // 'AB' = « mis a disposition au point de retrait » : le client n'a RIEN
    // recu, il doit encore se deplacer. Appeler pour lui souhaiter la
    // bienvenue « maintenant que vous avez recu votre colis » alors qu'il
    // est toujours au relais, c'est le genre d'erreur qui se voit.
    const livraison = evenements.find((e) => texte(e.code) === 'D');
    const dernier = evenements[evenements.length - 1];

    const libelle = (e) => texte(e?.eventLabel) ?? texte(e?.eventLibelle)
                        ?? texte(e?.libelle)    ?? texte(e?.label);

    sortie.push({ json: {
        ...vu,
        statut:       livraison ? 'livre' : 'en_cours',
        // Le CHECK colis_livre_a_une_date refuse un 'livre' sans date : si
        // eventDate manquait, l'UPDATE echouerait bruyamment dans
        // Executions plutot que de perdre la livraison en silence.
        livre_le:     livraison ? texte(livraison.eventDate) : null,
        code:         texte(dernier.code),
        label:        libelle(dernier),
        evenement_le: texte(dernier.eventDate),
    }});
}

return sortie;
```

### 4.5 — Postgres : « Ecrire l'etat chronopost »

**Exactement le meme noeud qu'en 3.6** — memes Query Parameters, meme
requete, meme garde-fou `AND statut <> 'livre'`, memes Settings. Le plus
simple est de copier le noeud 3.6 (Ctrl+C / Ctrl+V) et de le renommer.

C'est voulu que ce soit le meme SQL : les deux branches produisent la
meme forme d'item, precisement pour que l'ecriture en base soit identique
et n'ait qu'une seule facon de se tromper. **Si tu modifies l'un, modifie
l'autre** — ou mieux, recopie-le a nouveau.

---

## Etape 5 — verifier, dans cet ordre

**5.1 — A blanc, dans DBeaver.** Jouer les deux SELECT de l'etape 1.
Ils rendent la liste exacte des colis qui seront interroges. **Si l'un
d'eux rend des dizaines de lignes le jour de l'activation, la borne est
mal substituee ou la decouverte a mal borne — s'arreter la** et
reprendre la section « retour arriere » de
`n8n-colis-decouverte.md`.

**5.2 — Le jeton GLS, seul, avant tout le reste.** Executer le seul
noeud d'authentification (**Execute step** sur le noeud 3.4 en voie
recommandee, ou 3.3 en voie de repli) et verifier qu'il rend 200. **Un
seul appel consomme.** C'est le point de defaillance le plus probable de
toute la branche, et le seul qui ne se diagnostique pas dans les donnees.

**5.2 bis — Un colis Chronopost a la main, dans un navigateur** — au
moment de mettre en service la branche 4, pas avant. Coller l'URL du 0.5
avec un vrai numero, lire `errorCode` (doit valoir `0`), chercher un
`<code>D</code>. C'est la seule facon de savoir a quoi ressemble la
reponse **avant** de demander a n8n de la comprendre. Chronopost n'ayant
ni quota ni authentification, ce coup de sonde est gratuit et peut se
repeter.

**5.3 — Une execution manuelle.** Bouton **Execute Workflow**.
Brancher par brancher :

- « Colis ... a interroger » : N items.
- HTTP : N items, tous verts (ou en sortie d'erreur, ce qui se lit).
- « Lire l'etat ... » : **N items ou moins**. Moins est normal — un
  colis expedie mais pas encore scanne ne produit rien.
- « Ecrire l'etat ... » : le nombre de lignes reellement modifiees.

**5.4 — En base :**

```sql
SELECT c.id, c.transporteur, c.numero_suivi, c.statut,
       c.dernier_code, c.dernier_label,
       c.dernier_evenement_le, c.livre_le, c.dernier_check_le
  FROM colis c
 ORDER BY c.dernier_check_le DESC NULLS LAST
 LIMIT 20;
```

Attendu : `dernier_check_le` a l'heure de l'execution, `dernier_code`
rempli. Un `statut = 'livre'` **doit** avoir un `livre_le` — le CHECK en
base l'impose, mais le lire de ses yeux ne coute rien.

**5.5 — LE CONTROLE QUI COMPTE : le garde-fou tient-il ?**
Relancer **Execute Workflow** immediatement apres 5.3. Les colis passes
a `livre` ne doivent **plus** ressortir du SELECT de l'etape 1 (leur
statut n'est plus `en_cours`), et le nombre de lignes modifiees par
« Ecrire l'etat » doit avoir baisse d'autant. **Ce workflow doit etre
sans effet quand on le rejoue sur des colis livres.** S'il en modifie a
nouveau, ne pas activer.

**5.5 bis — Ce que le quota a coute pendant ces essais.** Compter les
executions manuelles faites jusqu'ici et multiplier par le nombre de
paquets GLS (**1 appel par paquet de 10 colis, plus 1 pour le jeton en
voie de repli**). Une dizaine d'essais restent tres loin des 500. Si le
debogage a demande cinquante lancements, **s'arreter pour aujourd'hui et
activer demain** : le quota est journalier, et il vaut mieux perdre une
soiree qu'ouvrir la vanne avec un reservoir a moitie vide.

**5.6 — Activer.** Bascule **Active** en haut a droite. Puis revenir
dans **Executions** une heure plus tard : l'execution automatique doit
etre verte, et **son horodatage doit tomber sur une heure ronde entre
9 h et 19 h heure de Paris**. S'il tombe a 11 h pour une execution
prevue a 9 h, le fuseau du 2.0 n'a pas ete pose.

---

## Etape 6 — surveiller, une fois en service

Une requete a garder sous la main. Elle repond a « est-ce que ce
workflow tourne encore ? », a laquelle personne ne repond tant qu'on ne
la pose pas :

```sql
SELECT transporteur,
       statut,
       count(*)                                   AS colis,
       min(dernier_check_le)                      AS plus_ancien_controle,
       max(dernier_check_le)                      AS dernier_controle,
       count(*) FILTER (WHERE dernier_check_le IS NULL) AS jamais_interroges
  FROM colis
 WHERE statut = 'en_cours'
   AND cree_le > now() - interval '21 days'
 GROUP BY transporteur, statut;
```

- `dernier_controle` a plus de deux heures pendant la journee → la
  branche est cassee ou desactivee. **C'est aussi la signature d'un
  quota GLS epuise** : les colis ne sont plus mis a jour, donc
  `dernier_check_le` se fige. Aller lire les Executions : un 429 s'y
  trouve.
- `jamais_interroges` qui monte → le SELECT de l'etape 1 ne les prend
  pas (borne de date ? fenetre de 21 jours ?).

**La consommation GLS du jour, estimee depuis la base.** Il n'existe pas
de compteur cote GLS qu'on puisse interroger : on le reconstruit. Cette
requete donne ce qu'un passage coute AUJOURD'HUI, a multiplier par 11 :

```sql
SELECT count(*)                        AS colis_gls_a_interroger,
       ceil(count(*) / 10.0)           AS appels_par_passage,
       ceil(count(*) / 10.0) * 11      AS appels_par_jour_estimes,
       round(ceil(count(*) / 10.0) * 11 / 500.0 * 100)
                                       AS pourcentage_du_quota
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.transporteur = 'gls'
   AND c.statut = 'en_cours'
   AND c.cree_le > now() - interval '21 days'
   AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE';
```

**Au-dela de 50 %, regarder pourquoi des colis s'accumulent** — ce n'est
pas le quota le probleme, c'est que des colis ne se resolvent plus. Le
`LIMIT 100` empeche de toute facon de depasser 24 %, mais il le fait en
**cessant d'interroger les colis excedentaires** : arriver a le declencher
signifie que certains colis ne sont plus suivis du tout.

---

## Retour arriere

**Desactiver une branche** : clic droit sur son premier noeud Postgres
→ **Deactivate**. L'autre continue. Les colis de la branche coupee
restent `en_cours` et seront repris a la reactivation, tant qu'ils sont
dans la fenetre de 21 jours.

**Desactiver tout le workflow** : bascule **Active** → off. Les statuts
se figent, rien ne se perd, aucune tache n'est creee de travers.

**Annuler des passages a `livre` faits par erreur** — par exemple si la
correspondance GLS s'est revelee fausse. **Workflow desactive**, dans
DBeaver :

```sql
-- 1. REGARDER d'abord. Toujours.
SELECT c.id, c.transporteur, c.numero_suivi, c.statut, c.livre_le,
       c.dernier_code, cmd.numero_affiche
  FROM colis c JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.statut = 'livre'
   AND c.maj_le > 'AAAA-MM-JJ HH:MM';        -- l'heure de la mauvaise execution

-- 2. Puis, seulement si la liste est bien celle qu'on veut defaire :
UPDATE colis
   SET statut = 'en_cours', livre_le = NULL, maj_le = now()
 WHERE statut = 'livre'
   AND maj_le > 'AAAA-MM-JJ HH:MM';
```

> **Les taches deja creees, elles, ne se defont pas par cette requete.**
> Si le noeud de creation des taches a tourne entre-temps, les taches
> existent, et **les rendre invisibles au NOT EXISTS en repassant les
> colis en `en_cours` les fera recreer au prochain passage**. Voir la
> section « retour arriere » de `n8n-tache-livraison.md` : les taches se
> traitent en premier, les colis ensuite.

---

## Annexe — les choix, pour memoire

**Pourquoi deux branches et pas un noeud generique.** Les deux API
n'ont ni la meme authentification (aucune contre Bearer), ni le meme
format (XML contre JSON), ni la meme granularite (un numero contre
dix), ni la meme semantique de livraison (`D` seul contre trois statuts
distincts). **Ni les memes contraintes de debit** : GLS plafonne a
500 requetes par jour, Chronopost n'a aucun quota — un noeud generique
appliquerait donc la meme politique de retry aux deux, et il faudrait
choisir entre bruler le quota GLS ou priver Chronopost d'un retry qui
ne coute rien. Un noeud generique serait un `if (transporteur === ...)`
geant, et une panne d'un cote arreterait l'autre. Deux branches se
lisent, se reglent, et se coupent separement.

**Pourquoi le retry est actif d'un cote et coupe de l'autre.**
L'asymetrie est deliberee et se lit en une phrase : **on retente ce qui
est gratuit, jamais ce qui est compte.** PostgreSQL et Chronopost sont
gratuits — un hoquet merite trois essais. Chaque appel GLS consomme un
quota journalier, et un echec y signifie le plus souvent qu'il ne reste
plus rien : insister ne fait qu'accelerer l'epuisement. **Ce qui remplace
le retry cote GLS, c'est le polling lui-meme** : le colis reste
`en_cours`, il ressort du SELECT a l'heure suivante, et rien n'a ete
perdu. La boucle horaire EST la politique de reprise.

**Pourquoi `AND statut <> 'livre'` et pas seulement `WHERE id = $1`.**
C'est la ligne la plus importante du document. Le SELECT de l'etape 1
ne prend deja que des `en_cours` : le garde-fou est donc redondant
**dans le chemin normal**. Il existe pour le chemin anormal — une
execution manuelle sur un vieux lot, un noeud recable, une reponse
degradee. Une livraison qui « se de-livre » recreerait une tache pour un
client deja appele, et ce genre d'erreur ne se remarque que par le
client qui le dit.

**Pourquoi la fenetre de 21 jours ne ferme pas les colis.** Un colis
sorti de la fenetre reste `en_cours` pour toujours : on cesse de
l'interroger, on ne pretend pas savoir ce qu'il est devenu. Le passer a
`clos` serait ecrire en base une conclusion qu'aucun transporteur n'a
donnee. Le futur onglet « Transporteur » les montrera pour ce qu'ils
sont : des colis dont on a perdu la trace.

**Pourquoi `DELIVEREDPS` compte comme livre alors que le `AB`
Chronopost ne compte pas.** Ce n'est pas une incoherence, c'est le
respect de deux semantiques differentes. Chez Chronopost, `AB` est une
**mise a disposition** : le client n'a rien, il doit se deplacer. Chez
GLS, `DELIVEREDPS` est une **remise effectuee** en point de service.
Les deux mots se ressemblent, les deux faits sont opposes. En cas de
doute a l'usage, c'est cette ligne de `CORRESPONDANCE` qu'on change,
et elle seule.

> **Revu le 05/10/2026 (partie B, point relais).** Le CRM ne suit plus
> cette lecture : `DELIVEREDPS` (« delivered to ParcelShop ») y vaut
> DEPOSE au point relais, pas remis — etat `relais` dans vue_colis,
> jusqu'au clic « Retiré » de Jay ou 14 jours. C'est une hypothese sur le
> nom du statut, PAS verifiee sur un colis GLS relais reel : ce workflow
> pose `livre` + `livre_le` a DELIVEREDPS et cesse d'interroger le colis,
> donc si GLS envoie ensuite `DELIVERED` au retrait, personne ne le voit.
> A verifier sur un colis relais GLS (portail GLS ou Executions) ; si
> DELIVERED suit DELIVEREDPS, le noeud « Ecrire le colis » devra laisser
> la ligne en_cours sur DELIVEREDPS (dernier_code suffit a la vue) pour
> que le retrait soit lu automatiquement, comme RI chez Chronopost.
>
> **Tranche le 25/10/2026 (Karol), migration 032.** On ne sait toujours
> pas si `DELIVEREDPS` est le depot ou le retrait : on le TIENT POUR LE
> DEPOT (`vue_colis.relais_depuis`). Le retrait GLS n'est connu QUE par
> le clic « Retiré » de Jay ; l'appel de bienvenue d'une commande GLS
> relais part au clic, jamais a `DELIVEREDPS` — y compris apres 14 jours
> sans clic, ou la vue dit « non confirmé » SANS date de livraison. Ce
> workflow ne change pas : il continue de poser `livre` + `livre_le` a
> `DELIVEREDPS` et d'arreter d'interroger le colis ; c'est la vue qui lit
> ce code comme un depot. Chronopost inchange (AB = depot, RI = retrait).

**Ce que ce workflow ne fait pas.** Il ne cree aucune tache, ne touche
pas a `commandes`, n'ecrit rien pour Colissimo, et ne decouvre aucun
numero. Un colis livre reste sans effet visible pour Jay tant que
`n8n-tache-livraison.md` n'est pas en place.

---

## Correctif du 24/09/2026 — les codes Chronopost, et le dernier incident

> ### Ce qui a ete constate (inventaire reel de `colis.dernier_code`)
>
> - **453474** : `dernier_code = RI` (« Colis remis au destinataire au
>   point de retrait »), statut `en_cours`. Livre le 22/09 a 15h46, jamais
>   passe `livre` : ni Terminee dans le CRM, ni appel de bienvenue. **RI
>   est une livraison**, au meme titre que D — le noeud ne connaissait
>   que D.
> - **453341** : `dernier_code = SM` (« Destinataire informe par SMS ou
>   mail »). Le vrai dernier etat, sur le site Chronopost, est « Colis
>   retarde durant l'acheminement / Anomalie » (A2) depuis le 11/09. Le
>   SM, qui n'est pas un etat du colis, l'a ecrase parce que le noeud
>   prenait le DERNIER evenement de la timeline, quel qu'il soit.
>
> L'inventaire complet, et sa lecture, sont dans `CODES_COLIS`
> (statut-commande.js) : livre = D, RI ; relais = AB ; pas encore expedie
> = DC ; incident = A2, CR, NA, AN, FI ; notification = SM ; tout le reste
> (SC, O, TA, TS, RB, CL, I) = en acheminement.
>
> **Etat au 24/09 au soir** : C.1 et C.2 sont EN PRODUCTION (453474 livre
> en RI le 22/09 15h46 ; 453341 sur CR). Le second releve de codes non
> classes (requete C.4) a donne TS et CR cote Chronopost, PREADVICE,
> INTRANSIT et INDELIVERY cote GLS — classes dans `CODES_COLIS` ; cote
> n8n, seul CR est ajoute (dans CODES_INCIDENT ci-dessous), GLS ne change
> pas : ses codes d'acheminement valent deja « En acheminement », et
> PREADVICE (« etiquette creee, pas encore scanne par GLS ») est lu par
> l'appli comme un colis PAS ENCORE EXPEDIE, au meme titre que DC, donc
> candidat a « Retard expedition ».

Trois changements, a faire dans cet ordre : **la migration 024 d'abord**
(trois colonnes sur `colis`), puis le noeud Code, puis le noeud Postgres.
La branche GLS ne change pas.

### C.1 — Code « Lire l'etat Chronopost » : remplacer la fin de la boucle

Dans le code de l'etape 4.4, remplacer tout ce qui suit le commentaire
`// LE PIEGE. Seul le code 'D' est une livraison.` jusqu'a la fin de la
boucle `for` (le `sortie.push({ json: { ...vu, ... } });` inclus) par :

```javascript
    // LES CODES, PAR NATURE — inventaire reel du 24/09/2026, le meme que
    // CODES_COLIS dans statut-commande.js. A tenir a jour AUX DEUX
    // ENDROITS.
    //   livre         D  (domicile)
    //                 RI (remis au destinataire au point de retrait — le
    //                     client A son colis, contrairement a AB qui n'est
    //                     qu'une mise a disposition)
    //   incident      A2, CR, NA, AN, FI (CR = « colis retarde durant
    //                 l'acheminement », ajoute en prod le 24/09 au soir :
    //                 c'est l'etat reel de 453341 une fois le SM ignore)
    //   notification  SM — « destinataire informe par SMS ou mail » : ce
    //                 n'est pas un etat du colis, il ne doit JAMAIS devenir
    //                 dernier_code. 453341 : un SM a ecrase l'A2 du 11/09.
    const CODES_LIVRE = new Set(['D', 'RI']);
    const CODES_INCIDENT = new Set(['A2', 'CR', 'NA', 'AN', 'FI']);
    const CODES_NOTIFICATION = new Set(['SM']);

    // La chronologie : par eventDate quand TOUTES sont lisibles, sinon
    // l'ordre rendu par Chronopost (qui est chronologique en pratique).
    const horodate = (e) => {
        const d = new Date(texte(e?.eventDate) ?? '');
        return Number.isNaN(d.getTime()) ? null : d.getTime();
    };
    const tous = evenements.every((e) => horodate(e) !== null)
        ? [...evenements].sort((a, b) => horodate(a) - horodate(b))
        : evenements;

    // Les evenements SIGNIFICATIFS : tout sauf les notifications.
    const significatifs = tous.filter((e) => {
        const c = texte(e.code);
        return c !== null && !CODES_NOTIFICATION.has(c);
    });

    const livraison = tous.find((e) => CODES_LIVRE.has(texte(e.code)));
    const dernier = significatifs[significatifs.length - 1] ?? null;
    // Le dernier incident vu, meme si un evenement normal l'a suivi (colis
    // retarde, puis remis en livraison) : dernier_code dit l'etat courant,
    // incident_* dit ce qui s'est passe (migration 024).
    const incident = [...significatifs].reverse().find((e) => CODES_INCIDENT.has(texte(e.code))) ?? null;

    const libelle = (e) => texte(e?.eventLabel) ?? texte(e?.eventLibelle)
                        ?? texte(e?.libelle)    ?? texte(e?.label);

    // Que des notifications : rien a dire de l'etat, on note le passage.
    if (!dernier) {
        sortie.push({ json: vu });
        continue;
    }

    sortie.push({ json: {
        ...vu,
        statut:         livraison ? 'livre' : 'en_cours',
        // Le CHECK colis_livre_a_une_date refuse un 'livre' sans date : si
        // eventDate manquait, l'UPDATE echouerait bruyamment dans
        // Executions plutot que de perdre la livraison en silence.
        livre_le:       livraison ? texte(livraison.eventDate) : null,
        code:           texte(dernier.code),
        label:          libelle(dernier),
        evenement_le:   texte(dernier.eventDate),
        incident_code:  incident ? texte(incident.code) : null,
        incident_label: incident ? libelle(incident) : null,
        incident_le:    incident ? texte(incident.eventDate) : null,
    }});
}
```

Et, plus haut dans la boucle, l'objet « j'ai regarde » prend les trois
champs en plus, a null :

```javascript
    const vu = { colis_id: colis.id, statut: null, livre_le: null,
                 code: null, label: null, evenement_le: null,
                 incident_code: null, incident_label: null, incident_le: null };
```

### C.2 — Postgres « Ecrire l'etat chronopost » : trois colonnes de plus

**Query Parameters**, en Expression — **sous la forme tableau**, et non
plus la liste separee par des virgules : le libelle NA « Echec de
livraison, en attente d'instructions » CONTIENT une virgule, et la forme
en liste la couperait en deux (parametres decales, UPDATE en erreur).
La forme tableau est immunisee :

```
{{ [ $json.colis_id, $json.statut, $json.livre_le, $json.code, $json.label, $json.evenement_le, $json.incident_code, $json.incident_label, $json.incident_le ] }}
```

Requete : celle de l'etape 3.6, avec trois lignes de plus dans le SET,
**avant** `dernier_check_le` :

```sql
       incident_code        = COALESCE($7, incident_code),
       incident_label       = COALESCE($8, incident_label),
       incident_le          = COALESCE($9::timestamptz, incident_le),
```

Le reste ne bouge pas : COALESCE partout, `AND statut <> 'livre'`,
`RETURNING`. Le noeud « Ecrire l'etat gls » garde ses six parametres
(passer sa liste en forme tableau est une bonne idee, pour la meme
raison, mais ce n'est pas requis).

### C.3 — Rattraper les colis deja livres en RI

A blanc d'abord, dans DBeaver :

```sql
SELECT c.id, c.commande_id, cmd.numero_affiche, c.numero_suivi,
       c.dernier_code, c.dernier_label, c.dernier_evenement_le, cmd.primo,
       EXISTS (SELECT 1 FROM taches t
                WHERE t.type = 'appeler_nouveau' AND t.commande_id = c.commande_id) AS tache_existante,
       c.dernier_evenement_le > now() - interval '7 days' AS livraison_recente
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.transporteur = 'chronopost'
   AND c.statut = 'en_cours'
   AND upper(trim(c.dernier_code)) = 'RI'
 ORDER BY c.dernier_evenement_le;
```

Puis l'ecriture — `livre_le` = la date de l'evenement RI, pas
« maintenant » :

```sql
UPDATE colis
   SET statut = 'livre', livre_le = dernier_evenement_le, maj_le = now()
 WHERE transporteur = 'chronopost'
   AND statut = 'en_cours'
   AND upper(trim(dernier_code)) = 'RI'
   AND dernier_evenement_le IS NOT NULL
RETURNING id, commande_id, livre_le;
```

**Effet sur l'appel de bienvenue** : le noeud de taches
(`n8n-tache-livraison.md`) cree une tache pour un colis `livre` d'une
commande **primo**, sans tache existante, dont `livre_le > now() - 7 j`.
Une ligne avec `primo = true`, `tache_existante = false` et
`livraison_recente = true` dans le SELECT ci-dessus recevra donc un
appel de bienvenue au passage suivant — c'est voulu : le client a bien
recu son colis il y a moins d'une semaine. Une livraison plus ancienne
ne cree rien. Cote CRM, la commande passe Terminee des le prochain
affichage.

### C.4 — Codes non classes, tous transporteurs

Un code absent des listes s'affiche « En acheminement » avec le code
brut au survol. Pour voir ce qui reste a classer :

```sql
WITH classes (transporteur, code) AS (VALUES
    ('chronopost', 'D'),  ('chronopost', 'RI'), ('chronopost', 'AB'),
    ('chronopost', 'DC'), ('chronopost', 'SM'),
    ('chronopost', 'A2'), ('chronopost', 'CR'), ('chronopost', 'NA'), ('chronopost', 'AN'),
    ('chronopost', 'FI'),
    ('chronopost', 'SC'), ('chronopost', 'O'),  ('chronopost', 'TA'), ('chronopost', 'TS'),
    ('chronopost', 'RB'), ('chronopost', 'CL'), ('chronopost', 'I'),
    ('gls', 'DELIVERED'), ('gls', 'DELIVEREDPS'),
    ('gls', 'NOTDELIVERED'), ('gls', 'CANCELED'), ('gls', 'FINAL'),
    ('gls', 'PREADVICE'), ('gls', 'INTRANSIT'), ('gls', 'INDELIVERY'))
SELECT c.transporteur, upper(trim(c.dernier_code)) AS code,
       max(c.dernier_label) AS libelle, count(*) AS colis,
       max(c.dernier_evenement_le)::date AS vu_le
  FROM colis c
  LEFT JOIN classes k ON k.transporteur = c.transporteur
                     AND k.code = upper(trim(c.dernier_code))
 WHERE c.dernier_code IS NOT NULL
   AND k.code IS NULL
 GROUP BY 1, 2
 ORDER BY 1, 4 DESC;
```

Un code qui devrait valoir livre ou incident se rajoute dans
`CODES_COLIS` (statut-commande.js) ET dans le noeud Code correspondant ;
un code d'acheminement ou « pas encore scanne » ne concerne que
`CODES_COLIS`.

### C.5 — Combien de PREADVICE passent en « Retard expedition »

Un GLS en PREADVICE est un colis sans scan : l'appli le traite comme un
colis sans code. « Retard expedition » demande EN PLUS que la commande
soit posterieure a `MISE_EN_SERVICE` (config-metier.js, 24/09/2026 —
avant, la commande est « Ancienne » et ne crie jamais au retard) et que
l'instant d'alerte soit passe (jour d'expedition prevu = jour du
paiement, ou le jour ouvre suivant si le paiement est arrive apres
l'heure limite ; alerte le lendemain a 12h). Approximation en SQL, sans
le calendrier ouvre — l'ecran fait foi :

```sql
SELECT c.commande_id, cmd.numero_affiche, cmd.date_commande::date,
       cmd.date_paiement, c.dernier_evenement_le,
       cmd.date_commande >= '2026-09-24' AS apres_mise_en_service,
       (cmd.date_commande >= '2026-09-24'
        AND now() > date_trunc('day', COALESCE(cmd.date_paiement, cmd.date_commande)
                                      AT TIME ZONE 'Europe/Paris')
                    + interval '1 day 12 hours') AS retard_probable
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.transporteur = 'gls' AND c.statut = 'en_cours'
   AND upper(trim(c.dernier_code)) = 'PREADVICE'
 ORDER BY cmd.date_commande;
```

Les lignes `retard_probable = true` sont celles qui apparaitront en
rouge ; celles du 21/09 au 23/09 sont « Ancienne » et restent « Pas
expedie » sans alerte.
