# Pas-a-pas — decouverte des numeros de suivi, dans n8n

**Chantier livraison (Lot 5 partiel).** Ce workflow recupere les numeros
de suivi, par **deux branches independantes** :

- **branche Colissimo** — une simple requete SQL locale. Le numero est
  deja en base, dans `evenements_woo.payload`, sous la cle
  `lpc_outward_parcel_number`. **Zero appel a WooCommerce.** Il est
  ecrit dans `commandes.tracking`, que l'appli affiche deja.
- **branche Chronopost / GLS** — le balayage des notes de commande via
  l'API WooCommerce, avec extraction par motif, puis `INSERT` dans
  `colis`.

- **branche Pays de livraison** — une requete SQL locale elle aussi.
  `shipping.country` (repli `billing.country`) est deja dans
  `evenements_woo.payload` ; il est copie **une fois** dans
  `commandes.pays`, d'ou `vue_colis` l'expose a l'onglet Transporteur.
  **Zero appel a WooCommerce**, tous transporteurs confondus.

Il ne met a jour aucun statut, il ne cree aucune tache.

> ## LA REGLE D'ORDRE — a lire avant tout le reste
>
> **Colissimo se decide EN PREMIER, et il se decide sans regex.**
>
> Releve du 19/08/2026, sur de vrais numeros Colissimo :
> `6C21165879348`, `9M01407584834`, **`CB578727639FR`**,
> **`CM288071353FR`**, **`CG036857767FR`**.
>
> Les trois derniers ont **exactement** la forme du motif Chronopost —
> deux lettres, neuf chiffres, `FR` — la meme que `XS473683111FR`.
> **Les formats des deux transporteurs se recouvrent.** Un numero
> Colissimo lu par la regex Chronopost creerait une ligne `colis` en
> `transporteur = 'chronopost'`, que le polling irait presenter a
> l'API Chronopost, qui repondrait `errorCode` non nul indefiniment :
> le colis resterait `en_cours` pour toujours, et **le client ne serait
> jamais appele a sa livraison** — alors que sa commande est, elle,
> correctement suivie par le plugin LPC. Une panne silencieuse, et la
> pire espece : celle qui ne fait rien echouer.
>
> **La regle, valable partout dans le chantier :**
>
> 1. La commande a un `lpc_outward_parcel_number` → **transporteur =
>    colissimo. On s'arrete la.** Le numero va dans `commandes.tracking`,
>    **AUCUNE regex n'est appliquee a ses notes**, et aucune ligne
>    `colis` n'est creee.
> 2. Sinon seulement, ses notes sont lues et les motifs Chronopost et
>    GLS y sont cherches.
>
> **Le transporteur ne se deduit JAMAIS du format du numero.** Il se
> deduit de la presence de la cle LPC, puis — a defaut — du motif qui a
> matche dans les notes. Ce document n'a le droit de distinguer
> Chronopost de GLS par leurs formats que parce qu'aucun Colissimo n'a
> pu arriver jusque-la : `[A-Z]{2}\d{9}FR` et `match=[A-Z0-9]{8}` ne se
> recouvrent pas entre eux.

C'est le premier des trois documents du chantier, et ils s'appliquent
dans cet ordre :

1. **`n8n-colis-decouverte.md`** (ce fichier) — remplir `colis`.
2. `n8n-colis-polling.md` — faire vivre les statuts.
3. `n8n-tache-livraison.md` — creer la tache d'appel a la livraison.

Mode d'emploi a la souris, meme forme que `n8n-a-completer.md` et
`n8n-avis-mails.md`. Le raisonnement est en annexe, en fin de fichier :
il n'est pas necessaire pour appliquer.

Les libelles exacts de l'interface peuvent varier legerement d'une version
de n8n a l'autre ; les etapes, non.

---

## Etape 0 — les verifications AVANT de commencer

**0.1 — La migration 008 est jouee, et `grants.sql` rejoue apres elle.**
Rejouer le bloc de controle en fin de `db/migrations/008-colis-et-unicite-bienvenue.sql` :
tout doit etre a `true`. Sans la table, chaque execution echouera.

**0.2 — VERIFICATION LEVEE le 19/08/2026, resultat conserve ici.**
La question etait : le Lot 1 remplit-il deja `commandes.tracking` ?
Reponse mesuree en DBeaver :

| commandes | transporteur | mode_livraison | **tracking** |
|---:|---:|---:|---:|
| 151 | 151 | 151 | **0** |

`transporteur` et `mode_livraison` sont alimentes par le webhook du
Lot 1 ; **`tracking` ne l'est pas**. La colonne est donc libre, et c'est
elle que la branche Colissimo va remplir. Il n'y a **pas** de raccourci
SQL pour Chronopost et GLS : la branche des notes reste necessaire.

**A rejouer avant la mise en service** — si `a_un_tracking` n'est plus a
0 alors que ce workflow n'a jamais tourne, c'est que quelque chose
d'autre ecrit dans cette colonne, et il faut le savoir avant de lui
passer dessus :

```sql
SELECT count(*)              AS commandes,
       count(transporteur)   AS a_un_transporteur,
       count(tracking)       AS a_un_tracking,
       count(mode_livraison) AS a_un_mode_livraison
  FROM commandes;
```

**0.3 — L'URL de la boutique et le credential WooCommerce.**
Ce workflow est **le premier du CRM a appeler l'API REST de
WooCommerce** — jusqu'ici, Woo parlait au CRM par webhook, jamais
l'inverse. Il faut donc :

- l'URL de la boutique, notee `URL-BOUTIQUE` ci-dessous et **a
  substituer partout** (forme attendue : `https://exemple.fr`, sans
  barre finale) ;
- un credential n8n de type **WooCommerce**, avec la cle et le secret
  (`WOO_CK` / `WOO_CS`, deja presents dans `/root/.env` pour n8n).
  **Verifier d'abord s'il en existe deja un** dans Credentials : le
  workflow du Lot 1 en a peut-etre un. Ne pas en creer un second si
  c'est le cas.

**0.4 — Verifier le format d'une vraie note.** Sur une commande
`completed` recente, dans un navigateur ou avec `curl` :

```
GET URL-BOUTIQUE/wp-json/wc/v3/orders/ID-DE-COMMANDE/notes?per_page=100
```

On doit y lire une note du type « Le colis vient d'etre expedie. Le
numero de suivi est le XS473683111FR, … » (Chronopost) ou « You can
track your package using the following link:
https://gls-group.eu/FR/fr/suivi-colis?match=ZWLNIVLI » (GLS).

---

## Etape 1 — preparer les deux SQL

Deux requetes, une par branche. **Remplacer `DATE-DE-MISE-EN-SERVICE`
par la date du jour de l'activation**, format `AAAA-MM-JJ`, apostrophes
conservees. **La meme date dans les deux, et dans les trois documents du
chantier.**

> ### Ce qui se passe si on oublie la borne
>
> **69 commandes etaient en `completed` au 19/08/2026** — un instantane,
> pas un attendu : le nombre monte tous les jours. Sans la borne, le
> premier balayage demande a WooCommerce les notes de TOUTES, et insere
> dans `colis` tous les numeros de suivi de l'historique — des colis
> livres depuis des semaines. Ils entrent en `statut = 'en_cours'`,
> donc le workflow de polling (document suivant) les interroge tous, et
> les fait tous passer a `'livre'` en une passe. Le noeud de creation
> des taches les voit alors tous d'un coup et **deverse des dizaines
> d'appels de bienvenue retroactifs dans la file de Jay**, pour des
> clients livres il y a un mois. Le CRM devient inutilisable pour lui,
> et il n'y a pas de bouton « annuler » : les taches se ferment une par
> une, a la main.
>
> La borne est dans les trois documents du chantier. **Chacune protege
> d'un degat different, aucune ne remplace les autres** : celle-ci
> limite le volume d'appels API et le remplissage de `colis`, celle du
> polling limite ce qu'on interroge, celle des taches est la derniere
> barriere avant la file de Jay.

### 1.1 — Branche Colissimo : un seul noeud, zero appel API

Le numero est deja en base. Cette requete le lit dans le payload du
webhook et le pose dans `commandes.tracking`, en une fois.

```sql
WITH a_remplir AS (
    SELECT cmd.id AS commande_id,
           lpc.numero
      FROM commandes cmd
      -- Le DERNIER webhook de cette commande qui porte la cle LPC avec
      -- une valeur non vide. ORDER BY recu_le DESC + LIMIT 1 : si le
      -- plugin a corrige le numero, c'est la derniere version qui vaut.
      CROSS JOIN LATERAL (
          SELECT nullif(trim(
                     jsonb_path_query_first(
                         e.payload,
                         '$.meta_data[*] ? (@.key == "lpc_outward_parcel_number").value'
                     ) #>> '{}'
                 ), '') AS numero
            FROM evenements_woo e
           WHERE e.commande_woo = cmd.id
             AND jsonb_path_exists(
                     e.payload,
                     '$.meta_data[*] ? (@.key == "lpc_outward_parcel_number")')
           ORDER BY e.recu_le DESC
           LIMIT 1
      ) lpc
     -- AUCUN FILTRE SUR LE STATUT, ET C'EST DELIBERE.
     -- Le plugin LPC ecrit lpc_outward_parcel_number A L'EXPEDITION, pas
     -- a la livraison : mesure du 20/08/2026, les commandes en
     -- 'lpc_transit' ont DEJA leur numero. Restreindre cette branche aux
     -- 'lpc_delivered' priverait donc Jay du numero de suivi pendant tout
     -- le trajet du colis — c'est-a-dire exactement quand il en a besoin,
     -- puisque c'est pendant le transit que le client appelle pour savoir
     -- ou en est sa commande.
     -- On ne filtre pas non plus sur 'lpc_%' : la presence de la cle EST
     -- le critere, il n'y a rien a y ajouter.
     --
     -- On n'ecrase JAMAIS un tracking existant. Cette ligne fait que le
     -- balayage horaire ne coute rien en regime etabli : une commande
     -- deja renseignee ne ressort plus jamais.
     WHERE cmd.tracking IS NULL
       -- FENETRE GLISSANTE, ET NON BORNE DE MISE EN SERVICE.
       -- Correction du 21/08/2026. Ce noeud portait la borne du chantier,
       -- copiee depuis la branche Chronopost/GLS sans que la question soit
       -- reposee — et elle n'avait rien a faire ici.
       -- La doctrine de la borne protege de DEUX choses : le volume
       -- d'appels API, et le deversement dans la file de Jay. CE NOEUD NE
       -- FAIT NI L'UN NI L'AUTRE : c'est un UPDATE local qui remplit une
       -- colonne d'affichage. Il n'appelle rien, ne cree aucune tache, ne
       -- touche pas a `colis`.
       -- CE QUE LA BORNE A COUTE : mesure du 21/08/2026, CINQ des sept
       -- commandes bloquees en lpc_transit n'avaient pas de numero de
       -- suivi — anterieures au 20/08, jamais balayees. Elles etaient
       -- donc invisibles pour l'API Colissimo, qui exige un parcelNumber.
       -- Le trou du plugin et le trou de la borne se cumulaient.
       -- 35 jours, et non « aucune borne » : evenements_woo est purge a
       -- 30 jours, au-dela il n'y a plus rien a lire. Cette fenetre ne
       -- protege de rien — elle evite de rebalayer chaque heure des
       -- commandes qui n'auront jamais de numero. Les 5 jours de marge
       -- absorbent un decalage de purge.
       -- Meme forme et meme raison que le noeud « Pays de livraison ».
       AND cmd.date_commande > now() - interval '35 days'
       AND lpc.numero IS NOT NULL
)
UPDATE commandes cmd
   SET tracking = a.numero,
       -- Pose a la main : aucun trigger sur ce schema.
       -- Ce maj_le qui bouge etait un probleme tant que vue_colis lisait
       -- la date de livraison Colissimo dedans. Depuis la migration 008
       -- elle la lit dans evenements_woo.recu_le, qui est immuable :
       -- remplir tracking ne deplace plus aucune date de livraison.
       maj_le = now()
  FROM a_remplir a
 WHERE cmd.id = a.commande_id
RETURNING cmd.id, cmd.numero_affiche, cmd.tracking;
```

> **Le `#>> '{}'` n'est pas une coquille.** `jsonb_path_query_first`
> rend du `jsonb` : un texte JSON arrive donc entoure de guillemets
> (`"CB578727639FR"`). `#>> '{}'` extrait la valeur scalaire en `text`
> propre. Sans lui, `commandes.tracking` porterait les guillemets, et
> l'appli les afficherait a Jay.

> **Cette branche ne cree AUCUNE ligne dans `colis`**, et ce n'est pas
> un oubli : Colissimo n'a pas d'API, il n'y a rien a poller. Son etat
> vit dans `commandes.statut`, et `vue_colis` va l'y chercher.
> Voir l'en-tete de `db/migrations/008-colis-et-unicite-bienvenue.sql`.

> ### `evenements_woo` EST PURGE A 30 JOURS — ce que ca erode, et ce que
> ### ca n'erode pas
>
> `backup_crm.sh` supprime chaque jour les lignes `evenements_woo` de
> plus de 30 jours (`infra/crm-postgres.md`, section 7.3). Deux
> consequences opposees, a ne pas confondre :
>
> **Ce que la purge N'ERODE PAS — `commandes.tracking`.** Le numero
> Colissimo est **copie** dans une colonne par le noeud 2.1 bis. Une fois
> ecrit, il ne depend plus de la source : la purge peut passer, il reste.
> C'est la raison pour laquelle cette branche **ecrit** au lieu de lire a
> la volee. Corollaire pratique : une commande Colissimo dont le webhook
> a plus de 30 jours **au moment de la mise en service** ne recevra
> jamais son numero — il a deja disparu. Sans importance, la borne de
> date les exclut de toute facon.
>
> **Ce que la purge ERODE — `vue_colis.livre_le` cote Colissimo.** Elle,
> n'est pas stockee : la vue la **recalcule** a chaque lecture depuis
> `evenements_woo`. La date de livraison d'un Colissimo repasse donc a
> **NULL au 31e jour**, en silence, une journee de plus a chaque nuit.
>
> **On ne corrige pas, et c'est un choix.** Rien de ce qui compte n'en
> depend : le noeud de creation des taches borne sur
> `commandes.date_commande` et ne lit jamais `livre_le`. Une livraison
> d'il y a deux mois n'interesse personne. Ce qui serait inacceptable,
> c'est la surprise — d'ou cette note, celle de l'en-tete de la
> migration, et le `COMMENT ON VIEW` en base. Le jour ou l'onglet
> Transporteur montrera des dates vides sur l'historique, la reponse est
> ecrite aux trois endroits.

### 1.1 bis — Branche Pays de livraison : un seul noeud, zero appel API

Le pays est deja en base. Cette requete le lit dans le payload et le pose
dans `commandes.pays`, que la migration 010 expose dans `vue_colis`.

**Sans borne de mise en service, et c'est volontaire** : ce n'est ni un
appel API ni une tache, c'est une colonne d'affichage. Plus il y en a de
remplies, mieux l'onglet Transporteur se lit. La fenetre de 35 jours ne
protege de rien — elle evite seulement de rebalayer indefiniment des
commandes dont les webhooks sont deja purges et qui n'auront jamais de
pays.

```sql
WITH a_remplir AS (
    SELECT cmd.id AS commande_id, p.pays
      FROM commandes cmd
      -- LE WEBHOOK LE PLUS RECENT QUI PORTE UN PAYS.
      -- Mesure du 21/08/2026 : la commande 451862 a CINQ webhooks. Prendre
      -- le premier venu donnerait un resultat dependant de l'ordre de
      -- lecture ; prendre le plus recent est le meme choix que la branche
      -- Colissimo fait deja pour le tracking.
      -- Le sous-SELECT calcule le pays AVANT de filtrer dessus : ecrire le
      -- COALESCE deux fois (une fois dans le SELECT, une fois dans le
      -- WHERE) laisserait deux expressions a garder identiques.
      CROSS JOIN LATERAL (
          SELECT q.pays
            FROM (SELECT upper(COALESCE(
                             NULLIF(trim(e.payload->'shipping'->>'country'), ''),
                             NULLIF(trim(e.payload->'billing'->>'country'), '')
                         )) AS pays,
                         e.recu_le
                    FROM evenements_woo e
                   WHERE e.commande_woo = cmd.id) q
           WHERE q.pays IS NOT NULL
           ORDER BY q.recu_le DESC
           LIMIT 1
      ) p
     -- On n'ecrase JAMAIS un pays deja pose. C'est aussi ce qui fait que
     -- le balayage horaire ne coute rien en regime etabli.
     WHERE cmd.pays IS NULL
       -- Au-dela de 35 jours, evenements_woo est purge (30 jours) : ces
       -- commandes n'auront jamais de pays, inutile de les relire chaque
       -- heure. La marge de 5 jours absorbe un decalage de purge.
       AND cmd.date_commande > now() - interval '35 days'
)
UPDATE commandes cmd
   SET pays = a.pays,
       -- Pose a la main : aucun trigger sur ce schema. Sans danger pour
       -- les dates de la vue : livre_le et expedie_le viennent
       -- d'evenements_woo, pas de maj_le (migrations 008 et 009).
       maj_le = now()
  FROM a_remplir a
 WHERE cmd.id = a.commande_id
RETURNING cmd.id, cmd.numero_affiche, cmd.pays;
```

> **Pourquoi le repli sur `billing.country` est garde** alors que
> l'echantillon du 21/08/2026 montre les deux champs identiques (BE/BE,
> PT/PT) : WooCommerce laisse `shipping` rempli de **chaines vides** — et
> non absent — quand la commande n'a pas d'adresse de livraison distincte.
> Ce cas n'etait pas dans l'echantillon ; il n'est pas exclu. D'ou le
> `NULLIF(trim(...), '')`, qui traite une chaine vide comme une absence.

> **Ne JAMAIS deriver le pays de `clients.ville`** : mesure du
> 21/08/2026, elle est NULL sur les commandes belges alors que le payload
> porte « THUIN ». Ni de `clients.telephone` : le pays du mobile n'est pas
> le pays de livraison.

---

### 1.2 — Branche Chronopost / GLS : les commandes dont il faut lire les notes

```sql
SELECT cmd.id
  FROM commandes cmd
 -- 'completed' EST le statut d'expedition : c'est celui que prend la
 -- commande a la seconde ou le numero de suivi s'ecrit dans les notes
 -- (verifie sur une vraie commande, 19/08/2026).
 WHERE cmd.statut = 'completed'
   AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
   -- LA REGLE D'ORDRE, APPLIQUEE ICI. Voir l'encadre en tete de
   -- document : une commande Colissimo ne doit JAMAIS voir ses notes
   -- passees a la regex. Les numeros CB578727639FR et CM288071353FR
   -- releves le 19/08/2026 ont exactement la forme du motif Chronopost.
   -- Sans cette exclusion, ils entreraient dans `colis` comme des colis
   -- Chronopost, seraient interroges en vain jusqu'a la fin des temps,
   -- et leurs clients ne seraient jamais appeles.
   -- C'est la meme cle que celle de la branche 1.1 : les deux branches
   -- se partagent l'ensemble des commandes sans recouvrement possible.
   AND NOT EXISTS (
       SELECT 1 FROM evenements_woo e
        WHERE e.commande_woo = cmd.id
          AND jsonb_path_exists(
                  e.payload,
                  '$.meta_data[*] ? (@.key == "lpc_outward_parcel_number")')
   )
   -- LA SECONDE MOITIE DE LA REGLE D'ORDRE LPC. Ajoutee le 21/08/2026.
   --
   -- Le NOT EXISTS ci-dessus S'ERODE : il interroge evenements_woo, que
   -- backup_crm.sh purge a 30 jours. Passe ce delai, une commande
   -- Colissimo n'a plus de webhook a exhiber, le NOT EXISTS devient vrai,
   -- et ses notes sont soumises au motif — qui attrape les numeros
   -- Colissimo, ils ont exactement la meme forme que les Chronopost
   -- (CB578727639FR). L'elargissement du motif au suffixe libre, le meme
   -- jour, agrandit encore ce trou.
   --
   -- `commandes.tracking` est une COLONNE, pas un calcul : une fois
   -- estampillee par la branche Colissimo (etape 1.1), elle ne s'efface
   -- jamais et ne depend plus de la retention d'evenements_woo.
   --
   -- LES DEUX PROTECTIONS SE RELAIENT DANS LE TEMPS, elles ne font pas
   -- doublon :
   --   NOT EXISTS ci-dessus  -> les commandes FRAICHES, dont le webhook
   --                            est encore en base (y compris au tout
   --                            premier passage, avant que la branche
   --                            1.1 n'ait rien estampille) ;
   --   tracking IS NULL      -> les commandes ANCIENNES, dont le webhook
   --                            a disparu mais dont le numero est reste.
   -- Retirer l'une des deux rouvre exactement la moitie du trou qu'elle
   -- couvrait.
   --
   -- Effet de bord nul sur Chronopost et GLS : rien ne remplit
   -- `tracking` pour eux, la colonne reste NULL et la ligne les laisse
   -- passer.
   AND cmd.tracking IS NULL
   -- Deja un colis connu pour cette commande : on ne redemande pas ses
   -- notes a WooCommerce toutes les heures pour rien. C'est ce NOT
   -- EXISTS qui fait que le balayage horaire coute presque rien en
   -- regime etabli — seules les commandes expediees dans l'heure
   -- ressortent.
   AND NOT EXISTS (
       SELECT 1 FROM colis c WHERE c.commande_id = cmd.id
   )
 ORDER BY cmd.date_commande DESC
 -- Plafond de securite. En regime etabli il ne sert jamais (une
 -- poignee de commandes par heure). Il existe pour le jour ou quelque
 -- chose deraille — une borne mal substituee, un plugin qui n'ecrit
 -- plus ses notes : 50 appels API rates valent mieux que 2 000.
 LIMIT 50;
```

---

## Etape 2 — construire le workflow

Creer un **nouveau workflow**, le nommer **« CRM CBDOO - Colis -
Decouverte des numeros de suivi »**.

**Un workflow neuf, et non un noeud ajoute a un existant** : sa
planification lui est propre (toutes les heures), et il doit pouvoir
etre desactive seul sans toucher aux appels ni aux SMS.

### 2.1 — Schedule Trigger

- Trigger Interval : **Hours**, Hours Between Triggers : **1**.
- Pas de plage horaire ici : la decouverte tourne 24 h/24. Elle ne
  produit rien de visible pour Jay, seulement des lignes en base.

Depuis ce declencheur, **tirer trois traits** : un vers le noeud 2.1 bis
(Colissimo), un vers le noeud 2.1 ter (Pays de livraison), un vers le
noeud 2.2 (Chronopost / GLS). Les trois branches sont independantes, ne
se rejoignent jamais, et **se desactivent separement** — clic droit sur le premier noeud d'une branche →
*Deactivate*.

### 2.1 bis — Postgres : « Tracking Colissimo » (branche courte)

**Un seul noeud pour toute la branche Colissimo.** Pas d'appel HTTP, pas
de noeud Code : tout est en base.

- Type **Postgres**, operation **Execute a SQL query**.
- Credential : **la meme que les noeuds Postgres existants**.
- Coller le SQL de l'etape **1.1**. **Aucune date a substituer** :
  depuis le 21/08/2026 ce noeud porte une fenetre glissante de 35 jours,
  pas la borne de mise en service.
- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.

Sortie : un item par commande dont le `tracking` vient d'etre rempli.
**Zero item est le cas normal** la plupart des heures.

**L'effet visible, et il est immediat** : `commandes.tracking` est deja
affiche par l'appli — sur la fiche client (`Fiche.jsx`), dans l'onglet
Commandes et dans la liste Clients. Le numero Colissimo apparait donc a
Jay des le premier passage de ce noeud, **sans aucune modification de
l'appli**.

### 2.1 ter — Postgres : « Pays de livraison » (branche courte)

**Un seul noeud, comme la branche Colissimo.** Pas d'appel HTTP, pas de
noeud Code.

- Type **Postgres**, operation **Execute a SQL query**.
- Credential : **la meme que les noeuds Postgres existants**.
- Coller le SQL de l'etape **1.1 bis**. **Aucune date a substituer** dans
  celui-la.
- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.

Sortie : un item par commande dont le pays vient d'etre pose. **Zero item
est le cas normal** une fois le rattrapage fait.

**A relier au declencheur comme les deux autres** — troisieme trait,
branche independante, desactivable seule.

### 2.2 — Postgres : « Commandes sans colis »

- Type **Postgres**, operation **Execute a SQL query**.
- Credential : **la meme que les noeuds Postgres existants**, dans le
  menu deroulant. Ne pas en creer.
- Coller le SQL de l'etape **1.2** — **avec la vraie date**.
- Reglages (onglet **Settings** du noeud), identiques aux autres noeuds
  Postgres du projet :
  - **Retry On Fail** : active
  - **Max Tries** : 3
  - **Wait Between Tries** : 2000
  - **On Error** : *Continue (using error output)*

Sortie : un item par commande, avec le champ `id`.

### 2.3 — HTTP Request : « Notes de commande »

- Type **HTTP Request**, Method **GET**.
- URL, expression (bouton **Expression**, pas **Fixed**) :

```
URL-BOUTIQUE/wp-json/wc/v3/orders/{{ $json.id }}/notes?per_page=100
```

- Authentication : **Predefined Credential Type** → **WooCommerce API**
  → le credential de l'etape 0.3.
- Settings :
  - **Retry On Fail** : active, **Max Tries** 3, **Wait** 2000
  - **On Error** : *Continue (using error output)* — une commande dont
    les notes ne repondent pas ne doit pas arreter les 49 autres. Elle
    sera reprise au balayage suivant, le `NOT EXISTS` la laisse dans le
    lot tant qu'aucun colis n'existe pour elle.
- **Always Output Data** : laisser **desactive**.

> `per_page=100` n'est pas decoratif : le defaut de l'API WooCommerce
> est **10 notes**. Une commande bavarde (relances, remboursement
> partiel, notes du plugin de paiement) peut pousser la note de suivi
> au-dela de la dixieme, et elle serait alors invisible — en silence.

### 2.4 — Code (JavaScript) : « Extraire les numeros »

Noeud **Code**, mode **Run Once for All Items**. Coller tel quel :

```javascript
// Entree : les notes de commande, un item par note, chacune portant
// l'id de la commande dans les donnees du noeud precedent.
// Sortie  : un item par numero de suivi trouve. Zero item si rien.

// ---------------------------------------------------------------------
// LES DEUX MOTIFS. Corriges le 21/08/2026 apres deux pannes silencieuses
// de la MEME famille : un motif ecrit sur un seul exemple.
// ---------------------------------------------------------------------

// CHRONOPOST — 2 lettres, 9 chiffres, 2 LETTRES.
// MESURE (21/08/2026, vrais colis) :
//     XS473683111FR   XN161113794JB   XN159951573JB
// Le motif precedent finissait par `FR` en dur, parce qu'il avait ete
// ecrit sur le seul XS473683111FR. Les deux numeros en `JB` ne
// matchaient donc PAS : ces colis n'etaient jamais decouverts, jamais
// polles, jamais transformes en tache. Tout etait vert et le client
// n'etait jamais appele.
//
// CE QUI EST MESURE : la FORME — 13 caracteres, 2+9+2 — tenue sur trois
// numeros, deux prefixes (XS, XN) et deux suffixes (FR, JB).
// CE QUI EST SUPPOSE : que le suffixe est libre. On ne le sait pas.
//   On generalise quand meme, et voici pourquoi c'est le bon choix :
//   figer {FR|JB} REPRODUIRAIT EXACTEMENT LA PANNE qu'on repare, un
//   suffixe plus tard. Ancrer sur le prefixe `X` la reproduirait au
//   meme endroit, a l'autre bout du numero — deux prefixes observes ne
//   sont pas une specification non plus.
//   Ce qui est stable ici, c'est la forme, pas les lettres.
//
// CE QUE CETTE GENERALISATION COUTE : elle attrape aussi les numeros
// COLISSIMO, qui ont exactement la meme forme (CB578727639FR,
// CM288071353FR, CG036857767FR). Elle ne peut donc PAS servir a
// identifier un transporteur — et elle ne le fait pas : Colissimo est
// ecarte EN AMONT par la regle d'ordre LPC (encadre en tete du
// document). Ce motif ne departage que Chronopost et GLS, sur des
// commandes dont on sait deja qu'elles ne sont pas Colissimo.
const MOTIF_CHRONOPOST = /\b[A-Z]{2}\d{9}[A-Z]{2}\b/g;

// GLS — la reference du lien de suivi, SANS LONGUEUR FIGEE.
// Le motif precedent capturait `{8}` exactement, d'apres le seul
// ZWLNIVLI (puis ZWLNIVMS en production). Or la documentation GLS
// (§ 0.4 de n8n-colis-polling.md) liste QUATRE types de reference
// acceptes : numero de colis 11-12 chiffres, Track ID 8 caracteres,
// carte de notification 6, version numerique 14.
// Le jour ou le plugin ecrit un numero de colis a 11 chiffres, `{8}`
// n'echoue pas : il CAPTURE LES 8 PREMIERS CARACTERES. Une reference
// tronquee, que GLS ne reconnait pas, un colis 'en_cours' pour
// toujours, et le meme silence que ci-dessus. Une troncature est pire
// qu'un echec : elle produit une valeur qui a l'air bonne.
// `+` capture le jeton entier et ne peut pas tronquer. La longueur est
// verifiee plus bas — pour JOURNALISER, jamais pour jeter.
const MOTIF_GLS        = /match=([A-Za-z0-9]+)/gi;

// Les longueurs documentees par GLS. Sert uniquement a signaler
// l'inattendu dans les Executions : on insere quand meme, parce qu'une
// reference inconnue de nous peut tres bien etre connue de GLS.
const LONGUEURS_GLS_CONNUES = [6, 8, 11, 12, 14];

const trouves = new Map();   // cle "transporteur|numero" -> item

for (const item of $input.all()) {
    const note = item.json;

    // L'id de la commande : n8n propage l'item source. On le retrouve
    // par pairedItem plutot que de le deviner dans la note.
    let commandeId = null;
    try {
        commandeId = $('Commandes sans colis').itemMatching(item.pairedItem.item).json.id;
    } catch (e) {
        // *** AUCUN REPLI PAR POSITION ICI, ET C'EST DELIBERE. ***
        // Les deux autres noeuds Code du chantier retombent sur l'index
        // quand pairedItem manque, parce que leur noeud HTTP fait UNE
        // requete par entree : l'ordre tient.
        // PAS CELUI-CI. « Notes de commande » rend PLUSIEURS notes par
        // commande : l'item numero 7 des notes n'a aucun rapport avec la
        // commande numero 7. Un repli par position attribuerait des
        // numeros de suivi AUX MAUVAISES COMMANDES — pire qu'une perte,
        // parce que ce serait faux sans etre visible.
        // On perd donc l'item, mais ON LE DIT : la ligne ci-dessous est ce
        // qui separe cette perte-la des trois pertes silencieuses du
        // 22 au 24/08/2026.
        console.log('pairedItem absent sur une note — item ignore. '
                    + 'Si cela se repete, le rapprochement note -> commande '
                    + 'est casse et AUCUN numero ne sera decouvert.');
        continue;
    }
    if (!commandeId) continue;

    const texte = String(note.note ?? '');
    if (!texte) continue;

    // EXTRACTION SUR LE MOTIF DU NUMERO, jamais sur la phrase.
    // La phrase change quand le plugin change de version ou de langue ;
    // le format du numero, non.
    for (const m of texte.matchAll(MOTIF_CHRONOPOST)) {
        const numero = m[0];
        trouves.set('chronopost|' + numero, {
            json: { commande_id: String(commandeId),
                    transporteur: 'chronopost',
                    numero_suivi: numero },
        });
    }
    for (const m of texte.matchAll(MOTIF_GLS)) {
        // Les Track ID sont en majuscules ; le motif accepte les
        // minuscules pour ne pas rater une URL formatee autrement, et on
        // normalise ici plutot que d'esperer.
        const numero = m[1].toUpperCase();
        if (!LONGUEURS_GLS_CONNUES.includes(numero.length)) {
            console.log('Reference GLS de longueur inattendue (' + numero.length
                        + ') : ' + numero + ' — inseree quand meme.');
        }
        trouves.set('gls|' + numero, {
            json: { commande_id: String(commandeId),
                    transporteur: 'gls',
                    numero_suivi: numero },
        });
    }
}

return [...trouves.values()];
```

> **Le `Map` dedoublonne a l'interieur du lot.** Le plugin ecrit parfois
> deux notes portant le meme numero (une pour le client, une interne).
> Sans lui, deux INSERT identiques dans la meme execution : le second
> serait avale par le `ON CONFLICT DO NOTHING`, mais on aurait envoye
> une requete pour rien. Le vrai garde-fou reste la contrainte UNIQUE en
> base — celui-ci lui evite du travail.

### 2.5 — Postgres : « Inserer les colis »

- Type **Postgres**, **Execute a SQL query**, meme credential.
- **Query Parameters** (champ sous la requete) — expression :

```
{{ $json.commande_id }}, {{ $json.transporteur }}, {{ $json.numero_suivi }}
```

- Requete :

```sql
INSERT INTO colis (commande_id, transporteur, numero_suivi)
VALUES ($1, $2, $3)
-- LA CIBLE PORTE TROIS COLONNES, commande_id COMPRISE. Elle doit
-- correspondre exactement a la contrainte
-- colis_commande_transporteur_numero_unique (migration 008) : PostgreSQL
-- refuse un ON CONFLICT dont les colonnes ne designent aucun index, et le
-- noeud echouerait a chaque execution.
-- Ne PAS revenir a (transporteur, numero_suivi) : cette cle-la avalait en
-- silence la deuxieme commande partageant un numero de suivi, qui
-- n'obtenait alors jamais de ligne colis, jamais d'etat livre, et dont le
-- client n'etait jamais appele. Voir le commentaire de la contrainte.
ON CONFLICT (commande_id, transporteur, numero_suivi) DO NOTHING
RETURNING id, commande_id, transporteur, numero_suivi;
```

- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.

Les colonnes non citees prennent leur defaut : `statut = 'en_cours'`,
`cree_le = now()`, `maj_le = now()`, tout le reste a NULL. C'est
exactement l'etat « decouvert, jamais encore interroge ».

**Enregistrer (Save), mais NE PAS activer** — l'activation est a
l'etape 3.

---

## Etape 3 — verifier, dans cet ordre

**3.1 — A blanc, dans DBeaver.** Jouer le SELECT de l'etape **1.2** tel
quel. Il rend la liste exacte des commandes qui seront interrogees au
premier passage. Le jour de l'activation : **zero ligne**, ou une
poignee si des commandes sont deja parties dans la journee.

**La borne mord-elle vraiment ?** Plutot que de comparer a un nombre
qu'il faudrait connaitre — et qui change chaque jour —, on demande a
PostgreSQL si elle exclut quelque chose. Une borne oubliee, mal
substituee, ou posee en 1970 rend `false` :

```sql
SELECT (SELECT count(*) FROM commandes
         WHERE statut = 'completed'
           AND date_commande >= 'DATE-DE-MISE-EN-SERVICE')
     < (SELECT count(*) FROM commandes WHERE statut = 'completed')
       AS la_borne_exclut_bien_de_l_historique;
```

**Attendu : `true`. `false` doit t'arreter.**

**3.1 bis — LA REGLE D'ORDRE TIENT-ELLE ?** Le controle le plus
important de ce document. Il verifie qu'aucune commande ne peut tomber
dans les deux branches a la fois — donc qu'aucun numero Colissimo ne
sera jamais soumis a la regex Chronopost.

```sql
SELECT count(*) AS commandes_dans_les_deux_branches
  FROM commandes cmd
 WHERE cmd.statut = 'completed'
   AND EXISTS (
       SELECT 1 FROM evenements_woo e
        WHERE e.commande_woo = cmd.id
          AND jsonb_path_exists(
                  e.payload,
                  '$.meta_data[*] ? (@.key == "lpc_outward_parcel_number")')
   )
   AND EXISTS (SELECT 1 FROM colis c WHERE c.commande_id = cmd.id);
```

**Attendu : 0, toujours.** Une commande Colissimo qui porte aussi une
ligne `colis` veut dire qu'un numero LPC a ete lu comme du Chronopost.
Si ce nombre n'est pas nul : desactiver la branche 1.2, me le dire, et
supprimer les lignes fautives (section « retour arriere »).

**3.1 ter — La branche Colissimo trouve-t-elle quelque chose ?** Jouer
la partie `WITH a_remplir AS (...) SELECT * FROM a_remplir;` de l'etape
1.1 — c'est-a-dire le CTE seul, **sans l'UPDATE**. Il rend la liste
exacte des commandes qui seront renseignees, avec leur numero.
**Ce qui doit arreter : zero ligne alors que des commandes Colissimo
recentes existent.** Cela voudrait dire que
`evenements_woo.commande_woo` ne porte pas la meme valeur que
`commandes.id`, ou que le chemin `meta_data` n'est pas celui-la.

**3.2 — Une execution manuelle.** Bouton **Execute Workflow**. Regarder
chaque noeud : le nombre d'items doit decroitre puis se stabiliser
(commandes → notes → numeros trouves → lignes inserees).

**3.3 — En base, ce qui est entre :**

```sql
SELECT c.id, c.commande_id, c.transporteur, c.numero_suivi,
       c.statut, c.cree_le, cmd.numero_affiche, cmd.date_commande
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
 ORDER BY c.cree_le DESC
 LIMIT 20;
```

Attendu : des numeros au bon format (13 caracteres finissant par `FR`
pour Chronopost, 8 caracteres pour GLS), tous en `en_cours`, aucun sur
une commande anterieure a la date de mise en service.

**3.4 — L'idempotence.** Relancer **Execute Workflow** immediatement.
Le noeud « Commandes sans colis » doit rendre **moins d'items** que la
premiere fois (celles qui ont trouve un colis sont sorties du lot), et
« Inserer les colis » ne doit rien rendre de neuf. Une deuxieme
execution qui reinsere est un bug — arreter et relire le `ON CONFLICT`.

**3.5 — Activer.** Bascule **Active** en haut a droite. Revenir dans
l'onglet **Executions** une heure plus tard : une execution verte, peu
d'items.

---

## Etape 4 — revenir en arriere

**Desactiver** : bascule **Active** → off. Plus aucun numero n'est
decouvert ; les lignes deja creees restent, et le polling continue de
les suivre. Aucune perte.

**Effacer ce qui a ete cree par erreur** — par exemple apres une borne
mal substituee. A jouer dans DBeaver, workflow desactive :

```sql
-- 1. REGARDER d'abord.
SELECT c.id, c.commande_id, c.numero_suivi, cmd.date_commande
  FROM colis c JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE cmd.date_commande < 'DATE-DE-MISE-EN-SERVICE';

-- 2. Puis, seulement si la liste est bien celle qu'on veut perdre :
DELETE FROM colis
 WHERE commande_id IN (
     SELECT id FROM commandes
      WHERE date_commande < 'DATE-DE-MISE-EN-SERVICE'
 );
```

Rien ne reference `colis` : la suppression n'entraine aucune cascade.
**A faire AVANT que le noeud de taches ne tourne** — une fois les taches
creees, elles ne se suppriment pas, elles se ferment une par une.

**Vider les `tracking` poses par la branche Colissimo** — si la borne a
ete mal substituee, ou si on veut simplement revenir a l'etat d'avant :

```sql
-- 1. REGARDER d'abord.
SELECT id, numero_affiche, statut, tracking, date_commande
  FROM commandes
 WHERE tracking IS NOT NULL
   AND date_commande < 'DATE-DE-MISE-EN-SERVICE';

-- 2. Puis, seulement si la liste est bien celle qu'on veut perdre.
UPDATE commandes SET tracking = NULL, maj_le = now()
 WHERE tracking IS NOT NULL
   AND date_commande < 'DATE-DE-MISE-EN-SERVICE';
```

C'est **sans risque** : le numero n'est pas perdu, il reste dans
`evenements_woo.payload`, d'ou il vient. Le noeud le reposera au
passage suivant si la commande rentre dans la borne. Rien d'autre ne lit
`commandes.tracking` — ni `vue_colis`, ni le noeud de taches, ni aucune
route de l'appli : elle ne fait que l'afficher.

---

## Annexe — les choix, pour memoire

**Pourquoi les notes pour Chronopost et GLS, et le payload pour
Colissimo.** Les trois numeros ne vivent pas au meme endroit, et c'est
la seule raison de l'existence des deux branches.

- Chronopost et GLS ecrivent le leur dans une **note de commande**,
  ressource separee de l'API : le payload de `order.updated` ne le
  contient pas. D'ou l'appel `GET /orders/{id}/notes`.
- Le plugin LPC, lui, range le sien dans le **`meta_data` de la
  commande**, qui voyage DANS le payload du webhook — donc deja en base,
  dans `evenements_woo.payload`, depuis le Lot 1. Releve du 19/08/2026,
  la cle est presente et renseignee.

La branche Colissimo coute donc **zero appel API**. Elle aurait pu se
faire en interrogeant `GET /orders?status=lpc_transit,lpc_delivered`
(un appel par heure, ce qui etait deja peu) : c'est inutile, la donnee
est locale.

**Pourquoi remplir `commandes.tracking` et pas une colonne nouvelle.**
La colonne existe, elle est vide (releve 0.2 : 0 sur 151), elle est
indexee (`idx_commandes_tracking`), et **l'appli l'affiche deja** a
trois endroits. Zero migration, zero ligne de JavaScript, et le numero
apparait a Jay au premier passage. Une colonne nouvelle aurait demande
une migration, un rejeu de `grants.sql`, et une modification de l'appli
pour un resultat identique.

**Pourquoi un balayage horaire et pas un declencheur sur le webhook.**
Le webhook du Lot 1 arrive au moment ou la commande passe a
`completed` ; la note de suivi est ecrite « a la meme seconde », mais
rien ne garantit l'ordre des deux ecritures cote WooCommerce. Un
balayage horaire ne court pas cette course : il repasse, et le
`NOT EXISTS` fait qu'il ne coute rien quand il n'y a rien a trouver.
Contrepartie assumee : jusqu'a une heure de retard sur la decouverte,
sans consequence — le colis n'est pas livre dans l'heure.

**Pourquoi `LIMIT 50`.** Voir le commentaire dans le SQL : c'est un
plafond de degat, pas un reglage de performance.

**Pourquoi le motif, et pourquoi seulement APRES avoir ecarte
Colissimo.** Extraire sur le motif du numero plutot que sur la phrase,
c'est ne dependre d'aucun texte : ni de la langue de la note, ni du nom
du plugin, ni de la formule qui entoure le numero. La phrase change a
chaque version du plugin, le format du numero non.

Mais **le motif identifie un format, pas un transporteur**, et c'est la
nuance qui a failli couter cher. Entre Chronopost et GLS il n'y a pas
d'ambiguite : `[A-Z]{2}\d{9}FR` fait 13 caracteres et finit par `FR`,
`match=([A-Z0-9]{8})` en fait 8 et n'apparait que dans une URL GLS.
Mais Colissimo emet **aussi** des numeros en `[A-Z]{2}\d{9}FR`
(`CB578727639FR`, releve du 19/08/2026) : le motif Chronopost les
attrape sans broncher.

D'ou la regle d'ordre en tete de document. Le transporteur se decide
**d'abord** sur la presence de la cle LPC — une information structuree,
pas une forme —, et le motif ne sert qu'a departager Chronopost de GLS,
une fois Colissimo hors du lot. **Ne jamais inverser cet ordre**, et ne
jamais tenter de distinguer Colissimo de Chronopost par le format : ils
se recouvrent, aucune regex ne les separera.

**Ce que ce workflow ne fait pas.** Il n'interroge aucun transporteur,
ne met aucun **statut** a jour, et ne cree aucune tache. La seule
colonne qu'il ecrit sur `commandes` est `tracking` (branche Colissimo,
plus `maj_le` qui l'accompagne) : il ne touche ni au statut, ni au
client, ni a la date. Un colis Chronopost ou GLS decouvert reste
`en_cours` pour toujours tant que le workflow de polling n'est pas en
place.

---

## Correctif du 29/09/2026 — plusieurs numeros de suivi par commande

**Le cas.** 457103 : deux numeros dans les notes Woo, XS485343628FR
(etiquette jamais scannee) puis XS485344668FR (etiquette reimprimee,
livree). Le workflow decouvrait le premier, jamais le second : le noeud
« Commandes sans colis » ecartait toute commande qui avait DEJA une ligne
`colis`. Le CRM ne suivait donc que le fantome — « Pas expedie », fausse
alerte de retard, jamais Terminee.

**Ce que fait deja le workflow, sans changement :** « Extraire les
numeros » rend UN item par numero trouve (deduplique par
transporteur|numero) et « Inserer les colis » insere chacun avec
`ON CONFLICT (commande_id, transporteur, numero_suivi) DO NOTHING`. Plusieurs
numeros presents DES LA PREMIERE lecture font donc deja plusieurs lignes
colis. Le polling (`n8n-colis-polling`) interroge chaque ligne colis
separement. La tache de livraison (`n8n-tache-livraison`) fait
`DISTINCT ON (v.commande_id)` : une seule tache par commande, quel que soit
le nombre de colis. Rien a changer la.

**UN SEUL noeud change : Postgres « Commandes sans colis » (2.2).**
Remplacer le bloc

```sql
   AND NOT EXISTS (
       SELECT 1 FROM colis c WHERE c.commande_id = cmd.id
   )
```

par

```sql
   -- PLUSIEURS NUMEROS DE SUIVI (correctif du 29/09/2026, cas 457103 :
   -- etiquette reimprimee, XS485343628FR jamais scanne, XS485344668FR
   -- livre). Le premier numero etait decouvert, le second jamais : une
   -- commande qui a deja un colis ne ressortait plus. DESORMAIS : une
   -- commande dont AUCUN colis n'a ete scanne (tous en_cours, sans code
   -- ou avec un code « pas encore parti » DC / PREADVICE) est relue
   -- chaque heure tant qu'elle a moins de 35 jours ; un nouveau numero
   -- dans les notes fait une ligne colis de plus, les anciens sont
   -- proteges par le ON CONFLICT DO NOTHING de l'insertion. Des qu'un
   -- colis est scanne, la commande ne ressort plus.
   AND NOT EXISTS (
       SELECT 1 FROM colis c
        WHERE c.commande_id = cmd.id
          AND (c.statut <> 'en_cours'
               OR (c.dernier_code IS NOT NULL
                   AND upper(c.dernier_code) NOT IN ('DC', 'PREADVICE')))
   )
   AND (NOT EXISTS (SELECT 1 FROM colis c WHERE c.commande_id = cmd.id)
        OR cmd.date_commande > now() - interval '35 days')
```

Le reste du noeud (statut completed, borne de mise en service, regle
d'ordre LPC, `tracking IS NULL`, ORDER BY, LIMIT 50) ne bouge pas. Le JSON
du depot est a jour.

**Ce que ca coute.** Une commande completed dont aucun colis n'est scanne
ressort chaque heure jusqu'a ce qu'un colis soit scanne, ou 35 jours : un
appel `orders/{id}/notes` par heure et par commande dans ce cas — une
dizaine de commandes au plus (les PREADVICE du releve du 24/09), dans le
plafond de 50. Une commande dont le premier colis est scanne ne ressort
jamais.

**Cote CRM (code, meme commit) :** le statut CRM, le retard d'expedition et
l'onglet Transporteur prennent le MEILLEUR colis de la commande —
livre > relais > acheminement > incident > pas scanne
(`statut-commande.js`, `meilleurColis`) ; les autres numeros restent
lisibles, barres, sous le numero suivi. Un numero jamais scanne a cote
d'un colis scanne n'est plus un retard.

**Verifier.** Apres import : sur 457103, l'execution suivante insere
XS485344668FR (Executions → « Inserer les colis » rend une ligne) ; au
polling suivant la ligne passe livre ; dans le CRM la commande est
Terminee et n'est plus dans Transporteur. Requete DBeaver :
`SELECT * FROM colis WHERE commande_id = '457103';` → deux lignes.
