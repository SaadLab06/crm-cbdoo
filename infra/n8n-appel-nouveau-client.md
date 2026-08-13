# Pas-a-pas — tache « appel de bienvenue » a J+2, dans n8n

**Decision du 13/08/2026, arbitree contre la recommandation de restreindre :**
chaque primo-client recoit une tache d'appel a J+2 apres sa premiere
commande, **quel que soit le statut de la commande** — seuls `failed` et
`cancelled` sont exclus. L'objectif du cahier des charges est « au moins un
contact vocal par nouveau client » : ces taches SONT le travail de Jay, pas
du bruit dans sa file. ~15 nouveaux clients par jour, donc ~15 taches par
jour, et c'est assume. L'intention de l'appel est « bienvenue, merci, des
questions ? » — d'ou J+2, avant meme que le colis arrive, et non J+5.

Si le volume se revele intenable a l'usage (Jay en fait 5 sur 15), la
discussion se rouvre avec le boss — **pas par un filtre pose en douce dans
cette requete.**

Ce document est un mode d'emploi a la souris, meme forme que
`n8n-a-completer.md`. Aucune migration : `taches.commande_id` et le texte
libre de `taches.type` suffisent.

---

## Etape 0 — prerequis, AVANT de commencer

**L'appli deployee doit connaitre le type `appeler_nouveau`** (version du
13/08/2026 ou ulterieure — celle qui porte l'historique et les boutons du
panneau). C'est elle qui affiche le badge « Appel de bienvenue » et ouvre le
panneau de qualification a la cloture. Sur une appli plus ancienne, la tache
s'afficherait avec son type brut et se fermerait d'une simple coche, sans
qualification.

La migration 005 doit etre appliquee (meme prerequis que `a_completer`,
pour la meme raison : la cloture passe par le panneau).

## Etape 1 — preparer le SQL

Copier le bloc ci-dessous et **remplacer `DATE-DE-MISE-EN-SERVICE` par la
date du jour de l'activation**, format `AAAA-MM-JJ`, apostrophes conservees.

Sans cette borne, le premier balayage creerait une tache pour CHAQUE
primo-commande de l'historique — des centaines d'appels de bienvenue pour
des clients qui ont commande il y a des mois. Avec elle, seules les
commandes passees a partir de l'activation produisent une tache, chacune a
son J+2 : **les deux premiers jours ne creent donc rien, c'est normal.**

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
  -- Decision du 13/08/2026 : TOUTES les primo-commandes, y compris on-hold
  -- et wait-transfert. Seules failed et cancelled sont exclues — on ne
  -- souhaite pas la bienvenue sur une commande morte. Le statut est lu au
  -- moment de la creation : une commande annulee APRES J+2 garde sa tache,
  -- et c'est acceptable — Jay le voit sur la fiche en appelant.
  AND cmd.statut NOT IN ('failed', 'cancelled')
  -- Le J+2 : la tache apparait au premier balayage qui suit les 48 heures.
  AND cmd.date_commande <  now() - interval '2 days'
  AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
  -- L'idempotence : une tache par commande primo, pour toujours. La cle est
  -- cmd.id — IMMUABLE, comme source_evenement_id pour les appels — et le
  -- NOT EXISTS ne filtre PAS sur le statut de la tache : une tache close ne
  -- ressuscite jamais. Pas d'ON CONFLICT possible ici (aucun index unique
  -- sur ce couple, et pas de migration) : voir l'annexe pour ce que ca
  -- laisse passer, et pourquoi c'est accepte.
  AND NOT EXISTS (
      SELECT 1 FROM taches t
       WHERE t.type = 'appeler_nouveau'
         AND t.commande_id = cmd.id
  )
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
5. Renommer le noeud : **« Tache appel de bienvenue (primo J+2) »**.
6. Verifier qu'aucun trait existant n'a bouge, puis **Save**.

## Etape 3 — verifier

1. **Tout de suite, dans DBeaver — le brouillon de ce que le noeud fera.**
   Rejouer le `SELECT` de l'etape 1 SANS la partie `INSERT INTO ... ` (de
   `SELECT` a la fin, en retirant aussi le `RETURNING`) : la liste rendue
   est exactement ce qui sera insere. Le jour de l'activation :
   **zero ligne** (aucune commande n'a encore 48 h dans la fenetre), et le
   noeud doit etre vert avec 0 item dans l'onglet Executions.
2. **A J+2 de la premiere commande suivant l'activation** : la tache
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

**Pourquoi pas d'`ON CONFLICT`.** Il faudrait un index unique sur
`(type, commande_id)` — une migration, refusee sur ce lot et superflue a ce
volume. Ce que le `NOT EXISTS` seul laisse passer : deux executions du
workflow qui se chevaucheraient pourraient creer un doublon — cas rare
(balayages de 2 minutes, requete rapide), consequence benigne (une tache en
double, visible, fermable), a l'oppose des doublons silencieux du bug
« rappeler ». Accepte en connaissance de cause. Le piege ensembliste du
NOT EXISTS (une ligne ne voit pas son propre lot) ne s'applique pas ici :
une commande n'apparait qu'une fois par balayage.

**Priorite `moyenne`.** Un appel manque est quelqu'un qui attend deja ; la
bienvenue peut patienter derriere. Les « rappeler » restent `haute` et
passent devant dans le tri de la file.

**`cree_le` prend son defaut** (`now()`, l'heure d'insertion) — il n'y a pas
d'evenement anterieur a refleter, contrairement aux taches d'appel.
