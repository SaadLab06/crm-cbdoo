# Rattrapage des statuts WooCommerce — workflow n8n

Fichier a importer : `infra/n8n-rattrapage-statuts.workflow.json`.
Nom dans n8n : **« CRM CBDOO - Rattrapage des statuts WooCommerce »**.
Migrations requises : **022** (statut de tache `archivee`, pour les pierres
tombales) et **023** (tables `passages_rattrapage` et `rattrapages_statut`).

> ### Pourquoi ce workflow existe
>
> Diagnostic du 24/09/2026 (Karol, DBeaver, prod) : le canal webhook vit
> (dernier evenement recu le jour meme), n8n met bien a jour les
> commandes existantes (2059 `maj_le` sur 2076 bougent), et pourtant
> **une partie des changements de statut n'arrive jamais**. Commande
> 451853 : webhooks on-hold / on-hold / processing le 21/08 entre 10h13
> et 10h14, puis plus rien — alors que WooCommerce la montre « Terminee »
> depuis le 21/08 a 12h23, posee automatiquement par la generation
> d'etiquette (note systeme sans auteur, note de suivi GLS la meme
> minute). Resultat en base le 24/09 : 669 on-hold contre 67 chez Woo,
> 76 processing contre 25, 828 commandes non finales en tout.
>
> Cause exacte non prouvee (voir « Prouver la cause », en fin de
> document). **Ce workflow fonctionne quelle qu'elle soit** : il relit
> les statuts chez WooCommerce par l'API REST et ecrit les ecarts dans
> nos tables, en imitant exactement ce qu'un webhook aurait ecrit.

---

## Ce qu'il ecrit, et ce qu'il n'ecrit jamais

| Ecrit | Ou | Quand |
|---|---|---|
| Le statut Woo | `commandes.statut` (+ `maj_le`, `date_paiement` si vide) | mode ecriture, statut different, verrou optimiste |
| Une ligne d'evenement, topic `rattrapage`, payload = la commande Woo **complete** | `evenements_woo` | avec le statut, dans la meme instruction |
| Une pierre tombale : tache `appeler_nouveau` en `archivee` | `taches` | commande primo de plus de 14 jours, voir plus bas |
| La trace de chaque passage et de chaque ecart | `passages_rattrapage`, `rattrapages_statut` (023) | toujours, a blanc comme en ecriture |

**Il n'ecrit jamais** : chez WooCommerce (lecture seule, deux `GET`) ;
dans `sms_sortants` (aucun chemin, et le rapport le prouve a chaque
passage : `count(*)` et `max(id)` avant et apres) ; une commande
`introuvable` chez Woo ; une commande dont le statut en base a change
entre la lecture et l'ecriture (verrou optimiste) ; `clients`,
`colis`, `interactions`.

**Ce qui se passe EN AVAL d'un statut rattrape** (tout lit les tables,
rien ne lit le flux, verifie fichier par fichier le 24/09/2026) :

| Consommateur | Reaction a un `completed` rattrape avec un mois de retard |
|---|---|
| Statut CRM (statut-commande.js, calcule a la lecture) | Terminee (expedie_le > 21 j) ou Envoyee si recent. Une commande anterieure a `MISE_EN_SERVICE` reste protegee par `estAvantMiseEnService`. |
| `vue_colis.expedie_le`, `statut_depuis` | Lisent `recu_le` de la ligne rattrapage — d'ou la regle de date ci-dessous. |
| colis-decouverte (horaire, LIMIT 50) | Lit les notes Woo de chaque commande passee `completed` avec `date_commande >= DATE-DE-MISE-EN-SERVICE` (n8n), cree la ligne `colis`. Le rapport donne le nombre « vers completed » : c'est le plafond de ce que ce noeud aura a faire, a 50 par heure. |
| polling Chronopost / GLS | Interroge ces colis (LIMIT 100 par passage, 21 jours sur `colis.cree_le`). Le transporteur repond la vraie date de livraison ; un suivi expire reste `en_cours` puis sort du polling. **Invisible dans l'onglet Transporteur** : `/api/colis` ne montre que 15 jours glissants. |
| tache livraison (`appeler_nouveau`) | `livre_le > now() - 7 j` : rien pour une livraison ancienne. |
| filet J+7 | Ne change rien pour on-hold / pending / processing (deja eligibles). Un `wait-transfert` primo rattrape vers un statut paye devient eligible : **c'est ce que la pierre tombale bloque.** |
| rattrapage Colissimo | Une commande rattrapee en `lpc_transit` entre dans sa file normale (40 appels par passage). |
| bloc de validation (`detailsLivraison`), noeud « Pays de livraison », branche Colissimo de colis-decouverte | Lisent le **dernier** `evenements_woo` : c'est pourquoi le payload est la commande Woo complete (shipping, billing, customer_note, meta_data), pas seulement le statut. |
| `/api/sante`, `woo_dernier_evenement` | Exclut le topic `rattrapage` (correctif du 24/09/2026) : une ligne rattrapage ne masque pas un webhook mort. |

---

## Les parametres

Quatre constantes en tete du noeud **« Parametres »**, a editer avant un
lancement manuel :

| Constante | Valeurs | Effet |
|---|---|---|
| `MODE` | `'blanc'` (defaut) / `'ecriture'` | A blanc : lit, compare, trace dans la 023, **n'ecrit rien** dans commandes / evenements_woo / taches. |
| `ANNEAU` | `'chaud'` / `'froid'` | Chaud : commandes de moins de 60 jours. Froid : 60 jours et plus. |
| `IDS` | `''` ou `'451853 452237'` (espaces) | Vide : selection par anneau. Sinon **seulement** ces ids, quel que soit leur statut. |
| `LIMITE` | `0` ou n | 0 : tout. n : les n premieres commandes de la selection, les plus anciennes d'abord. |

Les deux declencheurs planifies **ignorent** ces constantes et forcent
`ecriture` sur leur anneau, sans ids ni limite. Ils sont **desactives a
l'import** (voir la mise en service, etape 8).

Pourquoi deux anneaux : apres le rattrapage initial, il restera des
`on-hold` vrais chez Woo (paniers jamais payes, souvent vieux). Les
verifier 96 fois par jour n'apporte rien. L'anneau chaud (toutes les 15
minutes) porte ce qui bouge ; 15 minutes parce que la seule chose
sensible au retard de synchro est l'alerte « expedition en retard » du
CRM (heure limite 14h, grace lendemain 12h) : un `completed` manque une
journee produirait une fausse alerte chez Jay. L'anneau froid (6h)
porte le reste.

---

## Les noeuds, dans l'ordre

```
Lancement manuel ──┐
Anneau chaud ──────┼─> Parametres -> Ouvrir le passage -> Selection en base
Anneau froid ──────┘        -> Grouper par 100 -> Woo phase 1 : statuts -> Comparer
                             -> Tracer les ecarts -> Ecriture ?
                                  vrai  -> Grouper les transitions par 100
                                           -> Woo phase 2 : commandes completes
                                           -> Preparer les ecritures -> Ecrire -> Bilan
                                  faux  -> Bilan
                             Bilan -> Fermer le passage -> Rapport
```

1. **Parametres** (Code) — les quatre constantes, le `passage_id`
   (`20260925T061500Z-chaud-ecriture`, lisible dans DBeaver), la
   detection du declencheur.
2. **Ouvrir le passage** (Postgres) — une ligne `passages_rattrapage`
   avec `sms_avant_n` / `sms_avant_max` (`count(*)`, `max(id)` de
   `sms_sortants`).
3. **Selection en base** (Postgres) — les commandes a verifier :

   ```sql
   statut IN ('pending', 'on-hold', 'wait-transfert', 'processing',
              'lpc_transit', 'lpc_anomaly')                     -- non finaux
   OR (statut IN ('completed', 'failed')
       AND date_commande > now() - interval '30 days')          -- finaux « mous »
   ```
   plus l'anneau (`date_commande` de part et d'autre de 60 jours), ou
   la liste `IDS`. `completed` et `failed` recents sont dedans parce
   qu'un completed peut encore etre rembourse ou annule apres coup, et
   qu'un failed se repaie (lien « payer la commande »). `lpc_delivered`,
   `cancelled`, `refunded` restent dehors : vraiment finaux. La requete
   rapporte aussi `primo`, `client_id` et l'existence d'une tache
   `appeler_nouveau`, pour la pierre tombale.
4. **Grouper par 100** (Code) — un item par lot de 100 ids. 828
   commandes = 9 lots.
5. **Woo phase 1 : statuts** (HTTP, Basic Auth Woo, 1 appel toutes les
   2 s) —
   `GET /wp-json/wc/v3/orders?include=<ids>&per_page=100&status=any&orderby=id&order=asc&_fields=id,status,date_completed_gmt,date_modified_gmt,date_paid_gmt`.
   `status=any` explicite, sinon Woo filtre. `_fields` est du WordPress
   REST standard : la reponse est minuscule. Un echec HTTP (apres 3
   essais) **arrete le passage** : rien n'est ecrit, la ligne
   `passages_rattrapage` reste ouverte (`termine_le` NULL).
6. **Comparer** (Code) — trois verdicts par commande :

   | Verdict | Condition | Suite |
   |---|---|---|
   | `identique` | statut Woo = statut base | compte, pas trace |
   | `transition` | different | trace ; ecrit en mode ecriture |
   | `introuvable` | absente de la reponse, ou `trash` | trace ; **jamais ecrite automatiquement** (corbeille, suppression : ca se decide a la main) |

   Deux garde-fous arretent le passage avant toute trace : Woo ne rend
   **aucune** commande alors qu'on en demandait ; ou plus de 20 % des
   commandes demandees manquent (selection d'au moins 20). Une reponse
   partielle n'est pas une corbeille pleine, c'est une panne.

   Le noeud calcule aussi `tombale_due` (voir plus bas) et deux
   compteurs pour le rapport : pierres tombales prevues, transitions
   vers `completed`.
7. **Tracer les ecarts** (Postgres) — une ligne `rattrapages_statut`
   par transition et par introuvable, `ecrit = false`, en une seule
   instruction (`jsonb_to_recordset`).
8. **Ecriture ?** (IF) — vrai seulement si `MODE = 'ecriture'` **et**
   au moins une transition. Faux : droit au bilan, rien d'autre ne
   tourne.
9. **Grouper les transitions par 100** (Code) — seulement les commandes
   qui changent.
10. **Woo phase 2 : commandes completes** (HTTP) — meme endpoint, **sans
    `_fields`** : l'objet complet, qui devient le payload.
11. **Preparer les ecritures** (Code) — la regle de `recu_le` :

    | Nouveau statut | `recu_le` de la ligne `evenements_woo` | `source_date` |
    |---|---|---|
    | `completed` | `date_completed_gmt` de Woo (+ `Z` : l'API rend de l'UTC sans suffixe) | `date_completed_gmt` |
    | autre | `date_modified_gmt` (Woo ne date pas chaque changement intermediaire) | `date_modified_gmt` |
    | absente ou dans le futur | `now()` | `now` |

    451853 : `date_completed_gmt = 2026-08-21T10:23:xx` = 12h23 Paris,
    exactement ce que WooCommerce affiche. C'est la date que
    `vue_colis.expedie_le` et le statut CRM liront. **Consequence
    assumee** : `backup_crm.sh` purge `evenements_woo` a 30 jours sur
    `recu_le`, donc une ligne rattrapage datee du 21/08 disparait des
    la nuit suivante — comme le vrai webhook aurait disparu. Le CRM
    retombe alors sur `date_commande` (Terminee reste Terminee),
    l'onglet Transporteur n'affiche pas ces colis (15 jours), et la
    date de livraison reelle est durable (`colis.livre_le` par l'API
    transporteur, `livre_confirme_le` pour Colissimo). La trace 023,
    elle, garde `recu_le_utilise` pour toujours.

    Le payload = l'objet Woo complet + une cle `_rattrapage`
    `{ de, vers, source_date, recu_le, passage_id }`. Une commande dont
    le statut a change entre les deux phases est ignoree ce passage-ci
    (reprise au suivant), et listee dans le rapport.
12. **Ecrire** (Postgres, un item = une commande) — **une seule
    instruction, donc atomique** :

    ```sql
    WITH maj AS (
        UPDATE commandes SET statut = $3, maj_le = now(),
               date_paiement = COALESCE(date_paiement, $5)
         WHERE id = $1 AND statut = $2        -- $2 = statut lu au debut du passage
         RETURNING id, primo, client_id, date_commande),
    ev AS (INSERT INTO evenements_woo (commande_woo, topic, recu_le, payload)
           SELECT id, 'rattrapage', $4, $6 FROM maj RETURNING id),
    tombale AS (INSERT INTO taches (...) SELECT ... FROM maj
                WHERE primo AND client_id IS NOT NULL
                  AND date_commande < now() - interval '14 days'
                  AND $3 NOT IN ('failed', 'cancelled', 'wait-transfert')
                ON CONFLICT DO NOTHING RETURNING id),
    trace AS (UPDATE rattrapages_statut SET ecrit = true, ... WHERE EXISTS (SELECT 1 FROM maj) ...)
    SELECT ..., EXISTS (SELECT 1 FROM maj) AS ecrit, ..., motif_refus;
    ```
    `AND statut = $2` est le **verrou optimiste** : si un vrai webhook
    est passe entre la lecture et l'ecriture, `maj` est vide, rien
    n'est insere, la trace reste `ecrit = false`, et le rapport donne
    le motif (`verrou : statut en base = ...`). `date_paiement` n'est
    rempli que s'il est vide (un `wait-transfert` devenu `processing`
    recent en a besoin pour le calcul de retard d'expedition). Une
    erreur SQL sur une commande n'arrete pas les autres
    (`continueRegularOutput`) : elle est comptee et listee.
13. **Bilan** (Code) puis **Fermer le passage** (Postgres) — compteurs,
    `sms_apres_n` / `sms_apres_max`, `resume` jsonb, `termine_le`.
14. **Rapport** (Code) — le champ `texte`, a lire dans l'execution.

---

## La pierre tombale (seuil 14 jours)

Exigence : **aucune tache pour une commande ancienne a cause du
rattrapage.** Deux trous, tous deux hors du workflow lui-meme : le filet
J+7 (un `wait-transfert` primo rattrape vers un statut paye devient
eligible) et la branche Colissimo de `vue_colis` (un `lpc_delivered`
rattrape pose `livre_le = recu_le`, qui peut etre recent).

La parade est dans l'instruction d'ecriture : pour toute commande
**ecrite** qui est `primo`, a un `client_id`, a plus de 14 jours
(`JOURS_ARCHIVAGE_TACHES.appeler_nouveau` de config-metier.js, decision
de Karol du 24/09/2026 — **pas** la date de mise en service : une
commande primo du 20/09 n'atteint J+7 que le 27/09, elle n'a pas encore
ete evaluee par le filet et garde son appel), et dont le nouveau statut
n'est pas `failed` / `cancelled` / `wait-transfert` (memes exclusions
que les deux noeuds qui creent les appels de bienvenue), on insere une
tache `appeler_nouveau` en statut `archivee`, detail « Rattrapage de
statut (x -> y) : commande de plus de 14 jours, pas d'appel de
bienvenue ». Elle occupe la place dans `uq_taches_appeler_nouveau`
(« une seule tache de bienvenue par commande, pour toujours ») : ni le
noeud livraison ni le filet ne pourront jamais en creer une.
`ON CONFLICT DO NOTHING` : une tache existante, quel que soit son
statut, gagne. Jay la voit dans Historique > Taches archivees et peut
la « Remettre dans la file » s'il veut appeler quand meme.

Une commande rattrapee **plus recente** que 14 jours n'a pas de
tombale : si elle est livree, l'appel de bienvenue est legitime.

---

## Le rapport

En sortie du dernier noeud (`texte`) et dans
`passages_rattrapage.resume` :

- selection / identiques / transitions / introuvables ;
- en ecriture : ecrites, tombales posees, refus du verrou, ignorees,
  erreurs ; a blanc : tombales **qui seraient** posees ;
- transitions vers `completed` (plafond du travail de colis-decouverte) ;
- **controle SMS** : `sms_sortants` avant / apres. Le rattrapage n'a
  aucun chemin vers cette table ; si elle a bouge, c'est un SMS envoye
  a la main par Jay pendant le passage — le rapport le dit et demande
  de verifier ;
- les transitions par couple de statuts, avec 5 exemples chacune ;
- les introuvables, les refus, les erreurs, les tombales.

Dans DBeaver :

```sql
-- Les passages, du plus recent au plus ancien.
SELECT passage_id, mode, anneau, lance_le, termine_le, selection_n,
       identiques_n, transitions_n, introuvables_n, ecrits_n, tombales_n,
       sms_avant_n, sms_apres_n
  FROM passages_rattrapage ORDER BY lance_le DESC;

-- Les ecarts d'un passage (remplacer l'id).
SELECT commande_id, numero_affiche, statut_base, statut_woo, verdict, ecrit,
       recu_le_utilise, source_date, evenement_id, tombale_id
  FROM rattrapages_statut WHERE passage_id = '...' ORDER BY statut_base, statut_woo;

-- Combien de webhooks Woo n'a pas livres, jour apres jour, une fois le
-- rattrapage initial fait : c'est la preuve pour le point « cause ».
SELECT date_trunc('day', ecrit_le) AS jour, statut_base, statut_woo, count(*)
  FROM rattrapages_statut WHERE ecrit GROUP BY 1, 2, 3 ORDER BY 1 DESC, 4 DESC;

-- Un passage reste ouvert = abandonne en cours de route (erreur Woo ou
-- garde-fou). Lire l'execution n8n correspondante.
SELECT * FROM passages_rattrapage WHERE termine_le IS NULL;
```

---

## Les marqueurs a remplir a l'import

Le fichier contient `MARQUEUR-A-REMPLIR` partout ou il ne pouvait pas
connaitre l'instance n8n. Apres l'import, chaque noeud concerne porte un
avertissement rouge : ouvrir le noeud, choisir dans la liste.

| Ou | Quoi | Ou le trouver dans n8n |
|---|---|---|
| Les 5 noeuds Postgres (Ouvrir le passage, Selection en base, Tracer les ecarts, Ecrire, Fermer le passage) | le credential Postgres du CRM (role `crm_app`) | Menu **Credentials** ; ou ouvrir le workflow « CRM CBDOO - Colis - Rattrapage Colissimo », noeud « Colis colissimo a verifier », champ Credential : c'est le meme. |
| Les 2 noeuds HTTP (Woo phase 1, Woo phase 2) | le credential WooCommerce en Basic Auth (ck / cs) | Ouvrir le workflow « CRM → WooCommerce : lire une commande (statut, meta) », noeud « Lire la commande » : c'est le meme. |
| Les 2 noeuds HTTP, champ URL | `https://cbdoo.fr` est **prerempli** depuis ce meme workflow crm-commande-lire | A confirmer d'un coup d'oeil sur le noeud « Lire la commande ». |

Rien d'autre n'est a remplir. Pas de `x-crm-secret` : le CRM n'appelle
pas ce workflow, il n'a pas de webhook.

---

## Mise en service, dans l'ordre

Chaque etape dit ce qu'il faut verifier avant la suivante. **Tout se
fait en prod** (le workflow ne lit que Woo et la base ; a blanc il
n'ecrit que dans la 023), sauf l'ecriture, qui commence sur une commande
de test.

1. **Migration 023** (`psql ... -f db/migrations/023-rattrapages-statut.sql`).
   Verifier : la requete de verification en fin de fichier rend
   `t, t, t, f`. Pas de grants.sql a rejouer.
2. **Migration 022** (apres le comptage des cas `rappeler` decide le
   24/09). Verifier : `taches_statut_check` accepte `archivee`. Sans
   elle, le noeud Ecrire echoue sur chaque commande avec tombale due
   (`violates check constraint`) — la commande n'est pas modifiee, le
   rapport compte des erreurs, rien n'est perdu ; mais autant la jouer
   avant.
3. **Import** du JSON dans n8n (Workflows > Import from file). Remplir
   les marqueurs (tableau ci-dessus). Verifier : le workflow est
   inactif, les deux noeuds « Anneau » sont grises (desactives), le
   noeud Parametres porte `MODE = 'blanc'`.
4. **Premier passage a blanc, anneau chaud**, puis **anneau froid**
   (bouton Test workflow, changer `ANNEAU` entre les deux). Verifier
   dans le rapport : 451853 sort en `processing -> completed` avec
   `date_completed_gmt` du 21/08 ; 452237 sort aussi ; les compteurs
   par transition sont plausibles (les 669 on-hold doivent se repartir
   surtout en `-> cancelled` et `-> completed`) ; le nombre
   d'introuvables est petit et chacun s'explique (corbeille Woo) ; le
   controle SMS est OK ; `passages_rattrapage` a deux lignes fermees.
   Relire le compteur « pierres tombales qui seraient posees » et
   « vers completed » : ce sont les deux effets de bord de l'ecriture.
5. **Commande de test chez Woo** (compte de Karol, paiement manuel).
   Elle arrive dans le CRM par le webhook normal. La passer `completed`
   dans WooCommerce, attendre que le webhook la mette a jour dans le
   CRM. Puis, dans DBeaver, sur cette seule ligne :
   `UPDATE commandes SET statut = 'on-hold' WHERE id = '<id test>';`
   — la desynchro est recreee a l'identique.
6. **Ecriture sur `IDS = '<id test>'`**, `MODE = 'ecriture'`. Verifier :
   `commandes.statut = completed`, `maj_le` bouge ; une ligne
   `evenements_woo` topic `rattrapage`, `recu_le` = `date_completed_gmt`
   (+2h a l'ecran DBeaver, fuseau Paris), payload avec `shipping` ;
   dans l'appli, la commande est Envoyee / Terminee, le bloc
   « Verifier » montre toujours l'adresse ; `sms_sortants` inchange ;
   aucune tache nouvelle en `a_faire` (`SELECT * FROM taches WHERE
   cree_le > now() - interval '10 minutes'`) ; `/api/sante` (page
   Sante) montre toujours le dernier vrai webhook, pas la ligne
   rattrapage. L'heure suivante, colis-decouverte lit les notes de la
   commande de test si elle est Chronopost / GLS.
7. **Ecriture limitee** : `IDS = ''`, `ANNEAU = 'froid'`,
   `LIMITE = 20` (les plus anciennes, donc les moins sensibles). Verifier
   le rapport (ecrites = 20 ou refus expliques), Historique > Taches
   archivees (les tombales, detail « Rattrapage de statut »), l'onglet
   Commandes (les compteurs bougent, rien de nouveau dans « A valider »
   pour des commandes anterieures a `MISE_EN_SERVICE`), `sms_sortants`.
   Puis `LIMITE = 0` sur l'anneau froid, puis sur l'anneau chaud.
   S'attendre a un changement brutal des compteurs de Jay : c'est le
   but.
8. **Activation** : clic droit sur « Anneau chaud » > Activer, idem
   « Anneau froid », puis le bouton Active du workflow. Surveiller deux
   jours avec la requete « jour apres jour » ci-dessus : en regime
   etabli, chaque ligne ecrite est un webhook que Woo n'a pas livre.

Les deux anneaux peuvent se chevaucher avec un lancement manuel :
c'est sans danger (verrou optimiste, `ON CONFLICT`), au pire un refus
dans le rapport.

---

## Prouver la cause (optionnel, cote WooCommerce et n8n)

Trois endroits, dans cet ordre :

1. **n8n d'abord** : les executions du workflow Lot 1 le 21/08 entre
   12h20 et 12h30. Une execution en erreur = Woo a livre, n8n a echoue
   avant l'INSERT — autre cause, autre correctif.
2. **WooCommerce > Etat > Journaux**, source `webhooks-delivery` (WC
   >= 3.3 y journalise chaque livraison si le seuil de log le permet).
   Chercher 451853 autour du 21/08 12h23. Absent : jamais mis en file.
   Present avec un code autre que 2xx : livre mais refuse.
3. **Outils > Actions planifiees**, hook `woocommerce_deliver_webhook_async`,
   statuts Echec / En retard autour de cette heure : les webhooks
   partent par Action Scheduler.

Hypothese la plus probable : le plugin d'etiquettes pose `completed`
sans passer par `$order->update_status()`, donc sans les hooks qui
alimentent `order.updated`. **Le test qui tranche** : sur la commande
de test de l'etape 5, generer une etiquette comme le fait l'equipe, et
regarder si n8n recoit un `order.updated` dans la minute. S'il n'arrive
pas, la cause est la — et ce workflow reste necessaire tant que le
plugin fait ca.
