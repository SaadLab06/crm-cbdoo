# Pas-a-pas — tache « appel de bienvenue » a J+7, dans n8n

> ## CE DOCUMENT A CHANGE DE ROLE LE 19/08/2026 — lire avant tout
>
> **Ce noeud n'est plus le principal. Il est devenu le FILET.**
>
> Le boss a demande l'appel **a la livraison** du colis. Ce noeud
> tombait a **J+2**, quand une livraison arrive plutot a J+2/J+4 : il
> aurait gagne la course a presque tous les coups, et **la
> fonctionnalite demandee ne se serait jamais declenchee**. Le noeud
> principal est desormais celui de `infra/n8n-tache-livraison.md`, qui
> lit `vue_colis`.
>
> **Ce noeud passe donc de 2 a 7 jours.** Ce qu'il attrape a J+7, ce
> sont les commandes que la livraison ne signalera **jamais** :
>
> - colis depose en point relais et **jamais retire** ;
> - **retour a l'expediteur** ;
> - colis perdu, ou statut transporteur qui ne bouge plus ;
> - commande sans aucun numero de suivi (note absente, plugin muet) ;
> - Colissimo bloque en `lpc_transit`.
>
> Ce sont exactement les clients qu'il faut appeler, et **ce sont les
> seuls que l'autre noeud ne verra pas**. Le supprimer les ferait
> disparaitre de la file en silence : personne ne remarque une tache
> qui n'a pas ete creee.
>
> **Trois modifications a reporter dans le noeud existant** (le SQL
> ci-dessous les porte deja) :
> 1. `interval '2 days'` → `interval '7 days'` ;
> 2. exclusion de `wait-transfert` ;
> 3. `ON CONFLICT DO NOTHING` avant le `RETURNING`.
>
> **Renommer le noeud** « Tache appel de bienvenue (primo **J+7**) » —
> un noeud dont le nom ment sur son delai est un piege pour celui qui
> le relira.

**Decision du 13/08/2026, arbitree contre la recommandation de restreindre,
et toujours valable :** chaque primo-client recoit une tache d'appel,
**quel que soit le statut de la commande** — a l'exception de celles
listees plus bas. L'objectif du cahier des charges est « au moins un
contact vocal par nouveau client » : ces taches SONT le travail de Jay,
pas du bruit dans sa file.

**Le volume attendu a change avec le role.** A J+2 c'etaient ~15 taches
par jour, soit tous les nouveaux clients. A J+7, la grande majorite a
deja ete appelee a la livraison et n'entre plus ici : **il ne doit en
rester qu'une poignee par jour.** Si ce noeud produit encore 15 taches
quotidiennes, c'est que le noeud de livraison ne tourne pas — la
requete qui le mesure est a l'etape 5.2 de
`infra/n8n-tache-livraison.md`.

Si le volume se revele intenable a l'usage, la discussion se rouvre avec
le boss — **pas par un filtre pose en douce dans cette requete.**

Ce document est un mode d'emploi a la souris, meme forme que
`n8n-a-completer.md`.

## Etape 0 — prerequis, AVANT de commencer

**L'appli deployee doit connaitre le type `appeler_nouveau`** (version du
13/08/2026 ou ulterieure — celle qui porte l'historique et les boutons du
panneau). C'est elle qui affiche le badge « Appel de bienvenue » et ouvre le
panneau de qualification a la cloture. Sur une appli plus ancienne, la tache
s'afficherait avec son type brut et se fermerait d'une simple coche, sans
qualification.

La migration 005 doit etre appliquee (meme prerequis que `a_completer`,
pour la meme raison : la cloture passe par le panneau).

**La migration 008 doit etre jouee AVANT de passer ce noeud en
`ON CONFLICT DO NOTHING`.** C'est elle qui cree l'index unique
`uq_taches_appeler_nouveau`. Sans l'index, le `ON CONFLICT` n'a rien a
attraper — il est inoffensif, mais il ne protege de rien, et on croirait
etre couvert. Dans l'autre sens il n'y a aucun risque : l'index peut
exister avant que le noeud ne soit modifie.

## Etape 1 — preparer le SQL

Copier le bloc ci-dessous et **remplacer `DATE-DE-MISE-EN-SERVICE` par la
date du jour de l'activation**, format `AAAA-MM-JJ`, apostrophes conservees.

Sans cette borne, le premier balayage creerait une tache pour CHAQUE
primo-commande de l'historique — des centaines d'appels de bienvenue pour
des clients qui ont commande il y a des mois. Avec elle, seules les
commandes passees a partir de l'activation produisent une tache, chacune a
son J+7 : **les sept premiers jours ne creent donc rien, c'est normal.**
C'est la meme `DATE-DE-MISE-EN-SERVICE` que dans les trois documents du
chantier livraison — une seule date pour les quatre workflows.

```sql
INSERT INTO taches (client_id, commande_id, type, detail, priorite, statut)
SELECT
    cmd.client_id,
    cmd.id,
    'appeler_nouveau',
    'Appeler le nouveau client — première commande '
        || COALESCE(cmd.numero_affiche, cmd.id)
        || ' du ' || to_char(cmd.date_commande AT TIME ZONE 'Europe/Paris', 'DD/MM'),
    'moyenne',
    'a_faire'
FROM commandes cmd
WHERE cmd.primo
  -- taches_check exige un interlocuteur ; une commande orpheline
  -- (client_id remis a NULL) ne peut pas porter de tache.
  AND cmd.client_id IS NOT NULL
  -- Le statut est lu AU MOMENT DE LA CREATION : une commande annulee
  -- apres coup garde sa tache, et c'est acceptable — Jay le voit sur la
  -- fiche en appelant.
  -- Trois statuts exclus, pour deux raisons differentes.
  --   failed / cancelled : commande morte, on ne souhaite pas la
  --     bienvenue dessus. Decision du 13/08/2026.
  --   wait-transfert : EN ATTENTE DE VIREMENT BANCAIRE (sens confirme le
  --     19/08/2026). Le client n'a pas paye, rien ne lui est parti, il
  --     n'a RIEN recu. Ajout du 19/08/2026, qui revient sur la decision
  --     du 13/08 d'inclure ce statut — elle avait ete prise sans savoir
  --     ce que ce statut personnalise voulait dire. Un appel de
  --     bienvenue a quelqu'un qui n'a pas encore paye est au mieux
  --     embarrassant.
  --     `on-hold` reste INCLUS : la decision du 13/08 tient pour lui.
  AND cmd.statut NOT IN ('failed', 'cancelled', 'wait-transfert')
  -- Le J+7 : la tache apparait au premier balayage qui suit les 7 jours.
  -- C'EST CE DELAI QUI FAIT DE CE NOEUD UN FILET et non le noeud
  -- principal. Le ramener a 2 jours le remettrait devant le noeud de
  -- livraison et neutraliserait la fonctionnalite demandee par le boss.
  -- Ne pas y toucher sans relire l'encadre en tete de ce document.
  AND cmd.date_commande <  now() - interval '7 days'
  AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
  -- L'idempotence : une tache par commande primo, pour toujours. La cle est
  -- cmd.id — IMMUABLE, comme source_evenement_id pour les appels — et le
  -- NOT EXISTS ne filtre PAS sur le statut de la tache : une tache close ne
  -- ressuscite jamais.
  -- C'est aussi lui qui fait que ce noeud et celui de la livraison ne se
  -- marchent pas dessus : ils lisent la meme cle. Le premier qui passe
  -- cree, le second ne voit plus rien a faire.
  AND NOT EXISTS (
      SELECT 1 FROM taches t
       WHERE t.type = 'appeler_nouveau'
         AND t.commande_id = cmd.id
  )
-- AJOUT DU 19/08/2026. L'index unique uq_taches_appeler_nouveau
-- (migration 008) interdit desormais le doublon EN BASE : la
-- non-duplication ne repose plus sur le fait que ce NOT EXISTS et celui
-- du noeud de livraison restent identiques dans deux fichiers
-- differents. Sans ON CONFLICT, une collision leverait une erreur et
-- ferait echouer LE LOT ENTIER — les autres taches du meme passage
-- seraient perdues. Avec, la ligne en trop est ignoree, les autres
-- passent, et le RETURNING ne rend que ce qui a reellement ete insere.
ON CONFLICT DO NOTHING
RETURNING id;
```

## Etape 2 — ajouter le noeud dans le workflow

1. Ouvrir n8n : `https://n8n.srv1048592.hstgr.cloud`, workflow
   **« CRM CBDOO - Lot 2 - Appels vers interactions et taches »** — le meme
   que les autres taches automatiques : un seul declencheur a surveiller,
   un seul endroit ou chercher un dimanche.
2. Tirer un trait depuis le dernier noeud de la chaine (apres « Taches
   a_completer (appels recus) » si elle est deja en place, sinon apres le
   noeud des taches « rappeler »), chercher **Postgres**, operation
   **« Execute a SQL query »**.
3. Credential : **la meme que les noeuds existants**, dans le menu
   deroulant. Ne pas en creer.
4. Coller le SQL de l'etape 1 — avec la vraie date.
5. Renommer le noeud : **« Tache appel de bienvenue (primo J+7) »**.
   Si le noeud existe deja sous le nom « ... (primo J+2) », le renommer :
   son delai a change, son nom doit le dire.
6. Verifier qu'aucun trait existant n'a bouge, puis **Save**.

## Etape 3 — verifier

1. **Tout de suite, dans DBeaver — le brouillon de ce que le noeud fera.**
   Rejouer le `SELECT` de l'etape 1 SANS la partie `INSERT INTO ... ` (de
   `SELECT` a la fin, en retirant aussi le `RETURNING`) : la liste rendue
   est exactement ce qui sera insere. Le jour de l'activation :
   **zero ligne** (aucune commande n'a encore 48 h dans la fenetre), et le
   noeud doit etre vert avec 0 item dans l'onglet Executions.
2. **A J+7 de la premiere commande suivant l'activation** : la tache
   apparait dans la File du jour — badge bleu « Appel de bienvenue », nom du
   client, numero en gros. La cocher ouvre le panneau de qualification ;
   `sans_suite` couvre le client injoignable.
3. **La cloture tient** : valider le panneau, attendre 4 minutes. La tache
   ne doit pas reapparaitre — la cle `commande_id` est immuable et le
   `NOT EXISTS` ignore le statut.
4. **Volume** : ~15 par jour en regime etabli. Si la file gonfle sans que
   Jay suive, la discussion est pour le boss — le filtre n'est pas la
   variable d'ajustement.

## Etape 4 — revenir en arriere si ca cloche

Clic droit sur le noeud → **Deactivate**, Save : plus aucune tache ne se
cree, le reste du workflow ne bouge pas. Les taches deja creees se ferment
dans l'appli (panneau, motif au choix) — aucune suppression, comme partout.

---

## Annexe — les choix, pour memoire

**Pourquoi n8n et pas l'appli.** L'appli n'a pas d'horloge : elle ne tourne
que quand Jay l'ouvre. Une tache « generee a l'affichage » referait la
divergence file/fiche documentee au point 2 de `points-ouverts.md` —
l'identite appartient a la donnee, pas a l'ecran qui la lit. Le workflow
Lot 2 balaie deja toutes les 2 minutes : un noeud de plus, zero
planification nouvelle.

**Pourquoi `date_commande` et pas `date_paiement`.** `date_paiement` est
nullable — elle ferait des trous silencieux. `date_commande` est NOT NULL,
toujours presente, et c'est le moment que le client percoit comme le debut
de la relation.

**`ON CONFLICT`, et pourquoi il n'y en avait pas avant.** Le 13/08/2026,
la non-duplication reposait sur le seul `NOT EXISTS` : il aurait fallu un
index unique sur `(type, commande_id)`, donc une migration, jugee superflue
a ce volume. Ce que ce choix laissait passer etait borne et benin — deux
executions qui se chevauchent, une tache en double, visible et fermable.

**Ce qui a change le 19/08/2026, ce n'est pas le volume, c'est le nombre
d'ecrivains.** Un DEUXIEME workflow cree desormais des taches
`appeler_nouveau` (`infra/n8n-tache-livraison.md`). La non-duplication
serait alors devenue une affaire de discipline entre deux fichiers
differents, modifiables a la souris, par une personne seule, six mois plus
tard — la seule regle du projet sans garantie en base. La migration 008
pose donc `uq_taches_appeler_nouveau`, et les deux INSERT passent en
`ON CONFLICT DO NOTHING`.

Le `NOT EXISTS` reste, il n'est pas devenu inutile : il evite d'envoyer a
PostgreSQL des lignes qu'il rejettera, et il garde le `RETURNING` lisible.
L'index, lui, est ce qui rend le doublon impossible. Le piege ensembliste
du NOT EXISTS (une ligne ne voit pas son propre lot) ne s'applique
toujours pas ici : une commande n'apparait qu'une fois par balayage.

**Priorite `moyenne`.** Un appel manque est quelqu'un qui attend deja ; la
bienvenue peut patienter derriere. Les « rappeler » restent `haute` et
passent devant dans le tri de la file.

**`cree_le` prend son defaut** (`now()`, l'heure d'insertion) — il n'y a pas
d'evenement anterieur a refleter, contrairement aux taches d'appel.
