# Pas-a-pas — tache d'appel a la livraison, dans n8n

**Chantier livraison (Lot 5 partiel).** Ce workflow est **le seul des
trois qui produise quelque chose de visible pour Jay** : il cree une
tache `appeler_nouveau` dans la File du jour quand le colis d'un
primo-client est livre.

C'est le troisieme et dernier document du chantier :

1. `n8n-colis-decouverte.md` — remplir `colis`.
2. `n8n-colis-polling.md` — faire vivre les statuts.
3. **`n8n-tache-livraison.md`** (ce fichier) — creer la tache.

**Aucune migration, aucune modification de l'appli.** Le type
`appeler_nouveau` existe deja (`src/format.js` : badge bleu « Appel de
bienvenue », panneau de qualification a la cloture), `taches.commande_id`
existe deja, et `vue_colis` a ete posee par la migration 008.

---

## AVANT TOUT — ce noeud est le PRINCIPAL, le J+7 est le filet

**Decision du 19/08/2026.** Le boss a demande l'appel **a la livraison**.
Le noeud J+2 decrit dans `infra/n8n-appel-nouveau-client.md` tombait a
48 h, quand une livraison arrive plutot a J+2/J+4 : il aurait gagne la
course presque a tous les coups, et **la fonctionnalite demandee ne se
serait jamais declenchee**.

Les deux noeuds restent, avec des roles renverses :

| Noeud | Role | Quand |
|---|---|---|
| **Tache d'appel a la livraison** (ce document) | **le principal** | des que le colis est livre, entre 9 h et 17 h |
| Tache de bienvenue (`n8n-appel-nouveau-client.md`) | **le filet** | J+7, pour les colis **jamais livres** |

Le filet a ete recule de **2 a 7 jours** pour cela. Ce qu'il attrape
maintenant : point relais non retire, retour expediteur, colis perdu,
statut qui ne bouge plus. Autrement dit **les clients que ce noeud-ci ne
verra jamais** — et qui sont precisement ceux qu'il faut appeler.

**Aucun des deux ne peut faire doublon avec l'autre**, et ce n'est plus
une affaire de discipline entre deux fichiers : depuis la migration 008,
l'index unique `uq_taches_appeler_nouveau` rend deux taches de bienvenue
sur la meme commande **impossibles en base**. Les deux requetes gardent
en plus leur `NOT EXISTS` (qui evite le travail inutile) et sont passees
en `ON CONFLICT DO NOTHING` (qui absorbe la collision sans faire echouer
le lot entier). Ceinture, bretelles, et les deux servent.

> **A quoi ressemble une collision, en pratique.** Un colis livre a J+8 :
> le filet a deja cree la tache a J+7, ce noeud-ci ne trouve rien a
> inserer et rend 0 item. C'est le fonctionnement normal, pas une panne.
> Le partage reel entre les deux se mesure a l'etape 5.2.

---

## Etape 0 — les verifications AVANT de commencer

**0.1 — La migration 008 est jouee, `grants.sql` rejoue apres elle.**
Le bloc de controle en fin de `db/migrations/008-colis-et-unicite-bienvenue.sql` rend `true`
partout.

**0.2 — Les deux autres workflows tournent depuis au moins 24 h.**
Ce noeud lit `vue_colis`. Si la decouverte ou le polling ne tournent
pas, la branche Chronopost/GLS de la vue est vide et **seul Colissimo
produira des taches**. Ce n'est pas une panne visible : le noeud sera
vert, avec moins d'items que prevu.

```sql
SELECT
    -- La decouverte a-t-elle rempli `colis` ?
    EXISTS (SELECT 1 FROM vue_colis
             WHERE transporteur IN ('chronopost', 'gls'))
        AS decouverte_a_tourne,
    -- Le polling a-t-il fait BOUGER au moins un de ces colis ? Un colis
    -- decouvert nait 'en_cours' : tant que tout est 'en_cours', on ne
    -- peut pas distinguer « le polling tourne et rien n'est encore
    -- livre » de « le polling n'a jamais tourne ».
    EXISTS (SELECT 1 FROM vue_colis
             WHERE transporteur IN ('chronopost', 'gls')
               AND etat <> 'en_cours')
        AS polling_a_produit_un_resultat;
```

**Les deux doivent etre `true`.** `decouverte_a_tourne` a `false` :
reprendre `n8n-colis-decouverte.md`. `polling_a_produit_un_resultat` a
`false` apres 24 h de colis decouverts : reprendre
`n8n-colis-polling.md` — ou attendre, si les colis decouverts sont tous
partis dans la journee.

**Aucun nombre attendu ici, volontairement.** `commandes` est une table
vivante — huit livraisons dans la seule journee du 20/08/2026. Un
controle qui attendrait « 17 lignes » deviendrait faux tout seul le
lendemain, et on s'arreterait en croyant a une panne.

**Le detail, si besoin** — sans attendu, c'est une lecture, pas un
controle :

```sql
SELECT transporteur, etat, count(*)
  FROM vue_colis GROUP BY 1, 2 ORDER BY 1, 2;
```

**0.3 — L'appli deployee connait `appeler_nouveau`.** Version du
13/08/2026 ou ulterieure, et migration 005 appliquee — meme prerequis
que le noeud J+2, pour la meme raison : la cloture d'une tache
`appeler_nouveau` passe par le panneau de qualification.

**0.4 — Lire la question en tete de document.** Elle change le sens de
ce qu'on met en service, pas son fonctionnement.

---

## Etape 1 — preparer le SQL

Copier le bloc ci-dessous et **remplacer `DATE-DE-MISE-EN-SERVICE` par
la date du jour de l'activation**, format `AAAA-MM-JJ`, apostrophes
conservees. **La meme date que dans les deux autres documents.**

> ### Ce qui se passe si on oublie les protections — LA BARRIERE FINALE
>
> **Ce noeud est le seul des quatre qui ecrive dans la File du jour.**
> Tout ce qui se deverse ici, Jay le voit.
>
> `vue_colis` contient deja des dizaines de livraisons Colissimo — 17 le
> 19/08/2026, 25 le 20 — et le nombre monte tous les jours. Ne te fie
> pas a ces chiffres : **le controle 3.2 te donne le compte reel du
> jour, par transporteur.** S'y ajouteront les colis GLS et Chronopost
> que le polling fera passer a `livre`.
>
> Sans protection, la **premiere execution** insere une tache pour
> chacune de ces livraisons `primo` : **des dizaines d'appels de
> bienvenue retroactifs tombent d'un coup dans la File du jour**, pour
> des clients livres il y a des semaines. Il n'y a pas de bouton
> « annuler » dans l'appli : les taches se ferment **une par une, a la
> main**, et chacune ouvre un panneau de qualification obligatoire. Le
> CRM devient inutilisable pour Jay pendant une demi-journee, et la
> confiance qu'il y met ne se repare pas aussi vite qu'une requete SQL.
>
> **DEUX PROTECTIONS INDEPENDANTES, PAS UNE.** C'est le changement du
> 21/08/2026, et il ne faut en retirer aucune des deux :
>
> | | Ce qu'elle arrete | Ce qu'elle NE VOIT PAS |
> |---|---|---|
> | `livre_le >= DATE-DE-MISE-EN-SERVICE` | tout l'historique anterieur a l'activation | un colis reactive plus tard avec un `livre_le` ancien mais posterieur a la borne |
> | `livre_le > now() - 7 days` | toute livraison vieille de plus d'une semaine, d'ou qu'elle vienne | rien, dans le cas qui nous occupe |
>
> Chacune, prise seule, suffirait aujourd'hui. Ensemble, elles couvrent
> aussi le cas que l'autre laisse passer — typiquement la **branche
> Chronopost activee dans deux semaines**, dont les colis peuvent avoir
> dormi 21 jours en `en_cours` avant d'etre polles d'un coup.
>
> **C'est la derniere barriere des quatre workflows.** Les autres
> (decouverte, polling) protegent de degats differents et **aucune ne
> remplace celle-ci** : Colissimo ne passe ni par l'une ni par l'autre —
> ses lignes livrees arrivent directement dans `vue_colis` depuis
> `commandes`. **Meme si les bornes des deux autres etaient parfaites,
> cette requete sans protection deverserait quand meme l'historique
> Colissimo.**
>
> Le retour arriere existe (etape 6) mais il se joue dans DBeaver, apres
> coup, sur des taches que Jay a peut-etre deja commence a traiter.

```sql
INSERT INTO taches (client_id, commande_id, type, detail, priorite, statut)
SELECT DISTINCT ON (v.commande_id)
    cmd.client_id,
    cmd.id,
    'appeler_nouveau',
    'Appeler le nouveau client — colis livré '
        -- livre_le est NULLABLE cote Colissimo (migration 008 : c'est
        -- l'horodatage du premier webhook 'lpc_delivered', absent sur
        -- l'historique anterieur a l'ingestion). Sans ce CASE, une seule
        -- date manquante rendrait TOUT le detail NULL — en SQL, une
        -- concatenation avec NULL vaut NULL — et Jay verrait une tache
        -- muette dans sa file. Cote Chronopost/GLS le CHECK en base
        -- garantit la date ; c'est bien Colissimo qui impose ce CASE.
        || CASE WHEN v.livre_le IS NOT NULL
                THEN 'le ' || to_char(v.livre_le AT TIME ZONE 'Europe/Paris',
                                      'DD/MM à HH24h')
                ELSE '(date inconnue)'
           END
        || ' (' || v.transporteur || ')'
        || ' — commande ' || COALESCE(cmd.numero_affiche, cmd.id),
    'moyenne',
    'a_faire'
FROM vue_colis v
JOIN commandes cmd ON cmd.id = v.commande_id
-- LA VUE, ET ELLE SEULE. Ce noeud ne connait ni la table colis, ni les
-- statuts 'lpc_*', ni Chronopost, ni GLS. Le jour ou un quatrieme
-- transporteur arrive, on ajoute une branche a vue_colis et cette
-- requete ne bouge pas d'un caractere.
WHERE v.etat = 'livre'
  -- Primo-client uniquement : c'est TOUT l'objet de ce chantier. Une
  -- livraison a un client fidele ne declenche rien.
  AND cmd.primo
  -- taches_check exige un interlocuteur ; une commande orpheline
  -- (client_id remis a NULL) ne peut pas porter de tache. Meme ligne
  -- que dans le noeud J+2.
  AND cmd.client_id IS NOT NULL
  -- Meme exclusion que le J+2 : on ne souhaite pas la bienvenue sur une
  -- commande morte. En pratique une commande livree n'est ni failed ni
  -- cancelled, mais la ligne coute zero et garde les deux noeuds
  -- alignes — c'est cet alignement qui garantit qu'ils ne divergeront
  -- pas un jour.
  -- 'wait-transfert' = EN ATTENTE DE VIREMENT BANCAIRE (sens confirme le
  -- 19/08/2026). Le client n'a pas paye, donc n'a rien recu : il ne doit
  -- JAMAIS declencher d'appel de bienvenue. En theorie il ne peut pas
  -- etre livre — mais 'en theorie' n'est pas un garde-fou, et cette ligne
  -- coute zero.
  AND cmd.statut NOT IN ('failed', 'cancelled', 'wait-transfert')
  -- LA BORNE. Sur v.livre_le, ET NON sur cmd.date_commande.
  -- CORRECTION DU 21/08/2026, qui renverse ce que ce document disait.
  --
  -- L'evenement qui declenche l'appel n'est pas la commande, c'est LA
  -- LIVRAISON : la borne doit porter sur ce qui declenche. Une commande
  -- du 18 livree aujourd'hui merite un appel ; la meme livree le 19 ne
  -- le merite plus. Une borne sur date_commande ne sait pas distinguer
  -- ces deux cas — elle les traite pareil, donc elle se trompe sur l'un
  -- des deux a coup sur.
  -- Pire, elle NEUTRALISE la fonctionnalite plusieurs jours : toutes les
  -- commandes deja en transit au moment de l'activation lui sont
  -- anterieures, donc exclues. Jay ne verrait sa premiere tache qu'une
  -- semaine plus tard.
  --
  -- POURQUOI C'ETAIT INTERDIT AVANT, ET POURQUOI CA NE L'EST PLUS.
  -- La regle « ne jamais borner sur livre_le » datait du temps ou la
  -- branche Colissimo de vue_colis lisait commandes.maj_le — une valeur
  -- MUTABLE, que le remplissage de commandes.tracking deplacait. Depuis
  -- que la vue la lit dans evenements_woo.recu_le, elle est IMMUABLE :
  -- la ligne d'evenement est ecrite une fois et jamais retouchee. La
  -- raison d'etre de l'interdiction a disparu avec elle.
  --
  -- CE QUI RESTE VRAI : livre_le est NULLABLE cote Colissimo (purge
  -- d'evenements_woo a 30 jours). Ce >= exclut donc les NULL en silence.
  -- ICI c'est le comportement VOULU — une livraison dont on a perdu la
  -- trace ne doit pas declencher d'appel. Mais pour toute requete qui
  -- devrait etre COMPLETE (futur onglet Transporteur, futurs
  -- indicateurs), l'avertissement tient toujours : borner sur livre_le
  -- pour SELECTIONNER UN EVENEMENT RECENT, jamais pour INVENTORIER UN
  -- HISTORIQUE.
  AND v.livre_le >= 'DATE-DE-MISE-EN-SERVICE'
  -- LE GARDE-FOU DE FRAICHEUR. Il ne remplace pas la borne, il la
  -- DOUBLE : deux protections independantes contre le meme deversement.
  -- Ce qu'il attrape et que la borne laisse passer :
  --   - la REACTIVATION D'UNE BRANCHE apres une pause. Un colis reste
  --     'en_cours' jusqu'a 21 jours ; reactiver Chronopost dans deux
  --     semaines fait poller d'un coup des colis dont le livre_le peut
  --     avoir 20 jours. Ils sont POSTERIEURS a la borne, donc elle ne
  --     les arrete pas. Seul ce garde-fou les arrete.
  --   - un rollback de polling (des colis repasses 'en_cours' puis
  --     redevenus 'livre' avec une date ancienne) ;
  --   - un UPDATE manuel malheureux.
  -- MARGE : en regime normal, livre_le a moins d'une heure quand ce
  -- noeud le voit (polling horaire, webhook Colissimo temps reel). Sept
  -- jours absorbent un week-end prolonge, une panne, une semaine de
  -- noeud desactive — sans jamais mordre sur un cas legitime.
  AND v.livre_le > now() - interval '7 days'
  -- L'IDEMPOTENCE — a la virgule pres celle du noeud J+2
  -- (infra/n8n-appel-nouveau-client.md). Les deux noeuds creent le meme
  -- type de tache et se lisent l'un l'autre a travers ce NOT EXISTS :
  -- le premier qui passe cree, le second ne voit plus rien a faire.
  -- Ne PAS filtrer sur t.statut : une tache close ne ressuscite jamais.
  AND NOT EXISTS (
      SELECT 1 FROM taches t
       WHERE t.type = 'appeler_nouveau'
         AND t.commande_id = cmd.id
  )
-- LE DEDOUBLONNAGE INTERNE AU LOT. Une commande expediee en deux colis
-- rend DEUX lignes dans vue_colis (c'est le contrat de la vue : une
-- ligne = un colis). Sans ce DISTINCT ON, l'INSERT creerait deux taches
-- pour la meme commande dans la MEME execution — le NOT EXISTS ne voit
-- pas les lignes de son propre lot, il lit la table telle qu'elle etait
-- avant la requete.
-- ORDER BY livre_le : sur deux colis, on retient la PREMIERE livraison.
ORDER BY v.commande_id, v.livre_le
-- LE FILET DE SECURITE EN BASE. L'index unique uq_taches_appeler_nouveau
-- (migration 008) interdit deux taches de bienvenue sur une meme
-- commande. Sans ON CONFLICT, une collision leverait une erreur et
-- FERAIT ECHOUER LE LOT ENTIER : les autres taches du meme passage
-- seraient perdues. Avec, la ligne en trop est silencieusement ignoree
-- et les autres passent.
-- Sans cible (pas de `(commande_id) WHERE ...`) : la forme courte
-- attrape n'importe quel conflit, il n'y a rien d'autre a attraper sur
-- cette table, et elle ne se desynchronise pas du predicat de l'index le
-- jour ou celui-ci evolue.
-- Le RETURNING reste honnete : il ne rend QUE les lignes reellement
-- inserees, pas celles absorbees par le ON CONFLICT.
ON CONFLICT DO NOTHING
RETURNING id, client_id, commande_id, detail;
```

---

## Etape 2 — construire le workflow

> ### Il existe un JSON pret a importer
>
> **`infra/n8n-tache-livraison.workflow.json`** — deux noeuds, le fuseau,
> le cron 9 h – 17 h et les reglages de retry.
>
> **CE FICHIER-CI EST LA SOURCE DE VERITE.** Le JSON est produit **par
> extraction automatique** du bloc SQL de l'etape 1 : la requete y est
> byte pour byte identique. En cas de divergence, c'est le JSON qui a
> tort ; une modification se fait ici d'abord.
>
> Deux choses restent a faire a la main apres l'import : **selectionner
> le credential Postgres** (marque `A-SELECTIONNER`) et **substituer
> `DATE-DE-MISE-EN-SERVICE`** — une seule occurrence, dans l'unique
> noeud Postgres.

Creer un **nouveau workflow**, le nommer **« CRM CBDOO - Colis - Tache
d'appel a la livraison »** — ou l'importer, voir ci-dessus.

**Un workflow neuf, et non un noeud ajoute au polling.** C'est le point
le plus important de ce document apres la borne :

> **La planification EST la regle metier.** Il n'y a ni colonne
> d'echeance sur `taches`, ni notion de « tache programmee » dans
> l'appli : une tache apparait dans la File du jour a la seconde ou elle
> est inseree. La seule facon de dire « on n'appelle pas un client a
> 21 h », c'est de **n'inserer qu'aux heures ou l'on appelle**.
>
> D'ou la plage **9 h – 17 h**, plus etroite que celle du polling
> (9 h – 19 h). Un colis livre a 18 h 30 est vu par le polling a 19 h,
> mais sa tache n'est creee que le lendemain a 9 h. C'est exactement la
> regle « livre apres 17 h → rappel le lendemain matin », et elle
> n'existe nulle part ailleurs que dans cette expression cron.
>
> **Consequence a connaitre : ne jamais lancer ce workflow a la main en
> soiree.** Un « Execute Workflow » a 22 h insere les taches
> immediatement — le cron ne protege que les executions automatiques.

### 2.0 — Le fuseau du workflow

**A faire en premier.** Menu **⋯** en haut a droite → **Settings** →
**Timezone** → **Europe/Paris**.

Sans ce reglage le workflow herite du fuseau de l'instance (souvent
UTC), et « 9 h – 17 h » devient « 11 h – 19 h » en ete : des taches
seraient creees a 19 h, ce que toute cette section existe pour empecher.
**Le reglage est par workflow** — le poser ici ne change rien aux
autres.

### 2.1 — Schedule Trigger

- Trigger Rules : **Custom (Cron)**.
- Expression : `0 9-17 * * *`
- Soit : a la minute 0 de chaque heure, de 9 h a 17 h incluses, heure de
  Paris. Neuf executions par jour.

### 2.2 — Postgres : « Creer les taches de livraison »

- Type **Postgres**, operation **Execute a SQL query**.
- Credential : **la meme que les noeuds Postgres existants**, dans le
  menu deroulant. Ne pas en creer.
- Coller le SQL de l'etape 1 — **avec la vraie date**.
- Settings, identiques aux autres noeuds Postgres du projet :
  - **Retry On Fail** : active
  - **Max Tries** : 3
  - **Wait Between Tries** : 2000
  - **On Error** : *Continue (using error output)*

Sortie : un item par tache creee, grace au `RETURNING`. **Zero item est
le cas normal** la plupart des heures.

**Un seul noeud, et c'est tout.** Pas de noeud de notification, pas de
mail : la tache apparait dans la File du jour, c'est l'interface de Jay.

**Enregistrer (Save), mais NE PAS activer.**

---

## Etape 3 — LE CONTROLE A BLANC, obligatoire

**A jouer dans DBeaver avant toute execution.** C'est le seul moment ou
l'on peut voir ce que le noeud fera sans qu'il le fasse.

### 3.1 — Ce que le noeud creerait, avec la borne

Reprendre le SQL de l'etape 1 **en retirant la premiere ligne**
(`INSERT INTO taches ...`) **et la derniere** (`RETURNING ...`), pour ne
garder que le `SELECT DISTINCT ON`. La liste rendue est **exactement**
ce qui sera insere.

**Le jour de l'activation, attendu : zero ligne.** Aucune commande
posterieure a la borne n'a encore ete livree. Si la liste contient des
lignes, les lire une par une avant de continuer.

### 3.2 — Ce qu'il creerait SANS la borne

Meme requete, **en retirant les deux lignes de protection** (`AND
v.livre_le >= ...` et `AND v.livre_le > now() - interval '7 days'`), et
en la remplacant par un `count(*)`. Cette version compte AUSSI par
transporteur et donne, dans les memes colonnes, l'effet de chaque
protection prise seule — c'est de quoi choisir la date en connaissance
de cause :

```sql
WITH candidats AS (
    SELECT DISTINCT ON (v.commande_id)
           v.commande_id, v.transporteur, v.livre_le, cmd.date_commande
      FROM vue_colis v
      JOIN commandes cmd ON cmd.id = v.commande_id
     WHERE v.etat = 'livre'
       AND cmd.primo
       AND cmd.client_id IS NOT NULL
       -- wait-transfert : virement bancaire non recu, rien n'est parti.
       AND cmd.statut NOT IN ('failed', 'cancelled', 'wait-transfert')
       AND NOT EXISTS (SELECT 1 FROM taches t
                        WHERE t.type = 'appeler_nouveau'
                          AND t.commande_id = cmd.id)
     ORDER BY v.commande_id, v.livre_le
)
SELECT transporteur,
       count(*)                                                  AS sans_aucune_protection,
       count(*) FILTER (WHERE livre_le >= 'DATE-DE-MISE-EN-SERVICE')
                                                                 AS avec_la_borne_seule,
       count(*) FILTER (WHERE livre_le > now() - interval '7 days')
                                                                 AS avec_le_garde_fou_seul,
       count(*) FILTER (WHERE livre_le >= 'DATE-DE-MISE-EN-SERVICE'
                          AND livre_le > now() - interval '7 days')
                                                                 AS ce_que_le_noeud_creera
  FROM candidats
 GROUP BY ROLLUP (transporteur)
 ORDER BY transporteur NULLS LAST;
```

**`ce_que_le_noeud_creera` est le seul chiffre qui engage quelque
chose** — c'est exactement ce qui tombera dans la file de Jay au premier
passage. Les trois autres colonnes servent a comprendre POURQUOI, et a
verifier que les deux protections sont bien independantes : chacune doit
deja faire tomber `sans_aucune_protection` a presque rien, toute seule.

**La ligne `ROLLUP` (transporteur a NULL) donne le total.** Le lire une
fois, de ses yeux, vaut tous les avertissements de ce document.

---

## Etape 4 — verifier, dans cet ordre

**4.1 — Une execution manuelle, EN JOURNEE.** Bouton **Execute
Workflow**. Le noeud doit etre **vert avec 0 item** le jour de
l'activation. S'il rend des items, ouvrir l'onglet de sortie et lire les
`detail` : ce sont des taches reellement creees, en base, visibles par
Jay des maintenant.

> **Ne pas faire ce test le soir.** Voir l'encadre du 2. Une execution
> manuelle ignore la plage horaire.

**4.2 — En base, ce qui est entre :**

```sql
SELECT t.id, t.cree_le, t.statut, t.detail,
       cl.nom, cl.telephone, cmd.numero_affiche,
       cmd.date_commande,
       v.livre_le, v.transporteur,
       now() - v.livre_le AS age_de_la_livraison
  FROM taches t
  JOIN clients cl    ON cl.id  = t.client_id
  JOIN commandes cmd ON cmd.id = t.commande_id
  LEFT JOIN vue_colis v ON v.commande_id = cmd.id AND v.etat = 'livre'
 WHERE t.type = 'appeler_nouveau'
 ORDER BY t.cree_le DESC
 LIMIT 20;
```

**Regarder les dates de LIVRAISON, pas les dates de commande.** La
requete ci-dessus les affiche cote a cote exprès : `date_commande` peut
legitimement etre ancienne — c'est meme le cas normal, un colis met
plusieurs jours a arriver. C'est `livre_le` qui doit etre posterieure a
la borne, et vieille de moins de sept jours. **Une seule livraison
ancienne dans cette liste = les protections n'ont pas ete substituees —
s'arreter et passer a l'etape 6.**

**4.3 — LE CONTROLE QUI COMPTE : l'idempotence.** Relancer **Execute
Workflow** immediatement apres 4.1. Le noeud doit rendre **0 item**.
S'il recree les memes taches, le `NOT EXISTS` ne fonctionne pas et **il
ne faut pas activer** : le workflow creerait neuf taches par jour et par
commande.

**4.4 — Le non-doublon avec le filet J+7.** Un client ne doit jamais
avoir deux taches de bienvenue pour la meme commande. Cette requete doit
rendre **zero ligne, toujours** :

```sql
SELECT commande_id, count(*) AS taches
  FROM taches
 WHERE type = 'appeler_nouveau'
   AND commande_id IS NOT NULL
 GROUP BY commande_id
HAVING count(*) > 1;
```

**Depuis la migration 008, cette requete ne PEUT plus rien rendre** :
l'index unique `uq_taches_appeler_nouveau` interdit le doublon en base.
La garder n'est donc plus une surveillance, c'est une **verification que
l'index existe bien et mord** — a jouer une fois apres la migration,
puis le jour ou l'on touche a l'un des deux workflows.

Le controle 5 en fin de `db/migrations/008-colis-et-unicite-bienvenue.sql` va plus loin : il
tente reellement l'insertion en double et annule. C'est celui qui prouve
que le garde-fou protege au lieu d'exister.

**4.5 — Dans l'appli, avec les yeux de Jay.** Ouvrir la File du jour :
badge bleu **« Appel de bienvenue »**, nom du client, numero en gros, et
le `detail` qui dit la date de livraison et le transporteur. Cocher la
tache doit ouvrir le panneau de qualification (et non la fermer d'un
coup) — c'est le comportement du type `appeler_nouveau`, deja en place.

**4.6 — Activer.** Bascule **Active**. Revenir dans **Executions** le
lendemain : les executions automatiques doivent tomber sur des **heures
rondes entre 9 h et 17 h heure de Paris**. Une execution a 18 h ou a
8 h veut dire que le fuseau du 2.0 n'a pas ete pose.

---

## Etape 5 — surveiller, une fois en service

### 5.1 — Le rythme

```sql
SELECT date_trunc('day', cree_le AT TIME ZONE 'Europe/Paris') AS jour,
       count(*) AS taches_creees
  FROM taches
 WHERE type = 'appeler_nouveau'
   AND cree_le > now() - interval '14 days'
 GROUP BY 1 ORDER BY 1 DESC;
```

Quelques taches par jour. Le plafond naturel est le nombre de
**primo-commandes** livrees ce jour-la — jamais davantage. Plutot qu'un
seuil en dur, la requete ci-dessus se lit a cote de celle-ci, qui donne
le plafond du jour :

```sql
SELECT date_trunc('day', date_commande AT TIME ZONE 'Europe/Paris') AS jour,
       count(*) FILTER (WHERE primo) AS primo_commandes
  FROM commandes
 WHERE date_commande > now() - interval '14 days'
 GROUP BY 1 ORDER BY 1 DESC;
```

**Une journee de taches nettement au-dessus du nombre de primo-commandes
recentes = quelque chose s'est deverse** : verifier immediatement 4.4 et
l'etape 6.

### 5.2 — Le partage entre les deux noeuds

C'est la requete qui repond, avec un chiffre, a la question posee en
tete de document. L'heure de creation les distingue : ce noeud-ci ne
tourne qu'entre 9 h et 17 h, mais surtout son `detail` commence par
« Appeler le nouveau client — colis livré ».

```sql
SELECT CASE WHEN detail LIKE '%colis livré%' THEN 'a la livraison'
            ELSE 'J+2' END              AS origine,
       count(*)                          AS taches
  FROM taches
 WHERE type = 'appeler_nouveau'
   AND cree_le > now() - interval '30 days'
 GROUP BY 1;
```

**A regarder apres deux semaines.** Si « a la livraison » vaut zero, le
J+2 fait tout le travail et la question de l'encadre initial se tranche
avec ce chiffre en main.

---

## Etape 6 — retour arriere

**Desactiver** : bascule **Active** → off. Plus aucune tache n'est
creee. Les taches deja creees restent — elles sont dans la file de Jay,
et rien ne les distingue d'une tache legitime pour l'appli.

**Effacer des taches creees par erreur** — typiquement apres une borne
mal substituee. C'est le geste le plus delicat du chantier : ces lignes
sont **dans l'ecran de Jay**, et il en a peut-etre deja traite.

**Workflow desactive**, dans DBeaver, **et dans cet ordre** :

```sql
-- 1. REGARDER. Combien, et lesquelles ont deja ete traitees.
SELECT count(*)                                    AS total,
       count(*) FILTER (WHERE statut = 'fait')     AS deja_traitees_par_jay,
       min(cree_le)                                AS premiere,
       max(cree_le)                                AS derniere
  FROM taches t
  JOIN commandes cmd ON cmd.id = t.commande_id
 WHERE t.type = 'appeler_nouveau'
   AND v.livre_le < 'DATE-DE-MISE-EN-SERVICE';

-- 2. Les lire, avant de les perdre.
SELECT t.id, t.cree_le, t.statut, t.detail, cl.nom,
       cmd.date_commande, v.livre_le, v.transporteur
  FROM taches t
  JOIN commandes cmd ON cmd.id = t.commande_id
  LEFT JOIN clients cl ON cl.id = t.client_id
  LEFT JOIN vue_colis v ON v.commande_id = cmd.id AND v.etat = 'livre'
 WHERE t.type = 'appeler_nouveau'
   AND v.livre_le < 'DATE-DE-MISE-EN-SERVICE'
 ORDER BY t.cree_le;

-- 3. Puis, seulement si la liste est bien celle qu'on veut perdre.
--    NE PAS supprimer celles que Jay a deja traitees : elles portent son
--    travail (la qualification est sur l'interaction liee, mais la trace
--    de la tache close a de la valeur). On ne supprime que le a_faire.
DELETE FROM taches t
 USING vue_colis v
 WHERE v.commande_id = t.commande_id
   AND v.etat = 'livre'
   AND t.type = 'appeler_nouveau'
   AND t.statut = 'a_faire'
   AND v.livre_le < 'DATE-DE-MISE-EN-SERVICE';
```

> **Ce DELETE se joue en `postgres`, pas depuis l'appli.** `crm_web`
> n'a aucun droit `DELETE` sur `taches` — seules `retours` et `renvois`
> font exception (`db/grants.sql`, sections 6 bis et 6 ter). C'est
> volontaire, et ce document ne demande pas de l'assouplir.

> **L'ordre compte, si le polling est aussi a defaire.** Supprimer les
> taches **d'abord**, remettre les colis a `en_cours` **ensuite** —
> l'inverse ferait recreer les taches au passage suivant, puisque le
> `NOT EXISTS` ne les verrait plus. Voir la section « retour arriere »
> de `n8n-colis-polling.md`.

---

## Annexe — les choix, pour memoire

**Pourquoi la vue et pas la table.** Ce noeud ne sait pas qu'il existe
des transporteurs. Il lit `vue_colis` avec `etat = 'livre'`, et la vue
se charge de reunir les lignes `colis` (Chronopost, GLS) et les
commandes `lpc_delivered` (Colissimo). Colissimo n'a pas de ligne dans
`colis` et n'en aura jamais : sans la vue, ce noeud porterait un `OR
cmd.statut = 'lpc_delivered'` en dur, qu'il faudrait penser a modifier
le jour ou le plugin change de vocabulaire.

**Pourquoi pas de test `livre_le IS NOT NULL`.** Le CHECK
`colis_livre_a_une_date` (migration 008) rend impossible un colis
`livre` sans date, et la branche Colissimo de la vue ne pose `livre_le`
que sur `lpc_delivered`. La garantie est en base, elle n'a pas a etre
repetee ici — la repeter donnerait a croire qu'elle peut manquer.

**Pourquoi le `detail` cite le transporteur et l'heure.** Jay appelle en
regardant sa file. « colis livré le 19/08 à 14h (chronopost) » lui dit
en un coup d'oeil si l'appel a du sens maintenant. Un detail generique
l'obligerait a ouvrir la fiche pour savoir de quoi il parle, a chaque
appel.

**Pourquoi `priorite = 'moyenne'`.** Meme choix que le J+2. Un appel de
bienvenue n'est pas une urgence — il ne doit pas passer devant un client
qui rappelle pour un probleme. La priorite est modifiable a la main dans
l'appli si besoin.

**Ce que ce workflow ne fait pas.** Il n'envoie aucun SMS, aucun mail,
ne modifie ni `colis` ni `commandes`, et ne ferme aucune tache. Il
insere des lignes dans `taches`, et rien d'autre.

---

## Correctif du 05/10/2026 — Point relais : l'appel part au RETRAIT (partie B)

**Ce qui change, et où.** L'essentiel est dans la base, pas dans n8n :
la migration 030 apprend à `vue_colis` l'état `relais`. Pour une commande
en mode Point relais, un colis déposé au relais (Chronopost AB, GLS
DELIVEREDPS, Colissimo « vous attend dans votre point de retrait » lu dans
la timeline par le rattrapage — migration 031) a désormais
`etat = 'relais'`, et ne passe `livre` qu'au retrait — RI Chronopost,
livré Colissimo (chez Colissimo, « livré » / lpc_delivered EST le retrait,
vérifié le 05/10 sur trois colis réels), ou le clic « Retiré » de Jay dans
l'onglet Transporteur (GLS, Colissimo) — avec `livre_le` = la date du
retrait. Après 14 jours sans retrait connu (délai de garde réel en relais
commerçant), le colis est tenu pour retiré (`etat = 'livre'`, `livre_le` =
la date du dépôt) ; le CRM dit « Terminée · non confirmé ». Domicile :
rien ne change.

**Conséquence pour ce workflow.** Le nœud « Creer les taches de
livraison » filtre `v.etat = 'livre'` : **sans rien changer**, l'appel de
bienvenue d'une commande Point relais part au retrait, plus au dépôt.
Deux détails :
- Le cas « tenu pour retiré » à 14 jours **ne déclenche pas d'appel** :
  `livre_le` (la date du dépôt) a plus de 7 jours, le garde-fou de
  fraîcheur l'écarte. C'est voulu — pas de retrait connu, pas de
  bienvenue. Si tu veux un appel quand même, dis-le : il suffit que la vue
  pose `livre_le = relais_depuis + 14 jours`.
- Chronopost RI est maintenant `livre` dans la vue (il ne l'était jamais :
  453474, RI depuis le 22/09, jamais appelé). Ces colis déclenchent donc
  l'appel au retrait.

**Le seul changement de texte (cosmétique, le JSON du dépôt l'a) :** dans
« Creer les taches de livraison », remplacer

```sql
    'Appeler le nouveau client — colis livré '
```
par
```sql
    'Appeler le nouveau client — '
        || CASE WHEN v.mode_relais THEN 'colis retiré ' ELSE 'colis livré ' END
```
`v.mode_relais` est une colonne de la vue depuis la 030 (true quand le
mode de livraison contient « relais » — et, Colissimo, quand la meta LPC
`lpc_forced_shipping_address_on_relay` est posée, 031). Rien d'autre ne bouge : ni le
J+2, ni le polling (AB, RI, DELIVEREDPS sont déjà écrits tels quels dans
`colis`), ni la découverte.

**Vérifier.** Un GLS DELIVEREDPS sur une commande Point relais :
`SELECT etat, livre_le, mode_relais, relais_depuis FROM vue_colis WHERE
commande_id = '…';` → `relais`, `livre_le` NULL, pas de tâche. Clic
« Retiré » dans le CRM → `livre`, `livre_le` = maintenant → la tâche part
au passage suivant, détail « colis retiré le … ».
