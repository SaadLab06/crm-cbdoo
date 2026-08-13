# Pas-a-pas — tache « a_completer » sur appel recu, dans n8n

**Etape D du retour de demo du 11/08/2026.** Chaque appel recu (entrant et
decroche) cree une tache `a_completer` dans la file du jour. Jay la coche, le
panneau de qualification s'ouvre, la validation clot la tache.

Ce document est un mode d'emploi a la souris, dans l'interface n8n. Le
raisonnement (pourquoi ce SQL, pourquoi ces garde-fous) est en annexe, en fin
de fichier — il n'est pas necessaire pour appliquer.

Les libelles exacts de l'interface peuvent varier legerement d'une version de
n8n a l'autre ; les etapes, non.

---

## Etape 0 — deux verifications AVANT de commencer, dans DBeaver

**0.1 — La migration 005 est appliquee.** Le panneau qui clot ces taches
ecrit dans les colonnes de la migration : activer le noeud avant elle
remplirait la file de taches impossibles a valider. Rejouer le controle en
fin de `db/migrations/005-qualification-appels.sql` : tout doit etre a
`true`.

**0.2 — Les appels decroches ont-ils une interaction ?**

```sql
SELECT a.premier_evenement_id, a.t_debut,
       EXISTS (SELECT 1 FROM interactions i
                WHERE i.source_evenement_id = a.premier_evenement_id) AS a_une_interaction
  FROM vue_appels_rattaches a
 WHERE a.sens = 'entrant' AND a.issue = 'joint'
 ORDER BY a.t_debut DESC
 LIMIT 20;
```

- Tout a `true` → parfait, continuer.
- Du `false` → la qualification de ces appels ira sur une ligne de note
  autonome au lieu de la ligne d'appel : rien ne se perd, mais la colonne
  « Qualification » de l'onglet Telephone restera vide sur ces lignes.
  **Continuer quand meme, mais le signaler** — la correction du workflow se
  decidera a part, a froid.

## Etape 1 — preparer le SQL

Copier le bloc ci-dessous dans un editeur de texte, et **remplacer
`DATE-DE-MISE-EN-SERVICE` par la date du jour**, au format `AAAA-MM-JJ`
(exemple : `2026-08-14`), en gardant les apostrophes autour.

**Ce remplacement est obligatoire.** Le workflow rebalaie tout l'historique
toutes les 2 minutes : sans cette date, le premier passage creerait une tache
pour chaque appel recu depuis l'origine, et la file de Jay se remplirait d'un
coup de dizaines de lignes a qualifier sur des appels dont personne ne se
souvient.

```sql
INSERT INTO taches
    (client_id, numero_inconnu, type, detail, priorite, statut, source_evenement_id)
SELECT
    CASE WHEN count(*) = 1 THEN max(a.client_id) END,
    CASE WHEN count(*) = 1 AND max(a.client_id) IS NOT NULL
         THEN NULL ELSE a.numero END,
    'a_completer',
    'Appel reçu le '
        || to_char(a.t_debut AT TIME ZONE 'Europe/Paris', 'DD/MM à HH24:MI')
        || ' depuis ' || a.numero,
    'moyenne',
    'a_faire',
    a.premier_evenement_id
FROM vue_appels_rattaches a
WHERE a.sens  = 'entrant'
  AND a.issue = 'joint'
  AND a.numero IS NOT NULL
  AND a.t_debut >= 'DATE-DE-MISE-EN-SERVICE'
GROUP BY a.premier_evenement_id, a.numero, a.t_debut
ON CONFLICT DO NOTHING
RETURNING id;
```

## Etape 2 — ajouter le noeud dans le workflow

1. Ouvrir n8n dans le navigateur : `https://n8n.srv1048592.hstgr.cloud`.
2. Dans la liste des workflows, ouvrir
   **« CRM CBDOO - Lot 2 - Appels vers interactions et taches »**.
3. Reperer le **dernier noeud Postgres de la chaine** — celui qui insere les
   taches « rappeler » (apres celui qui insere les interactions).
4. Survoler le petit rond gris a droite de ce noeud et tirer un trait vers le
   vide, ou cliquer le **+** qui apparait : le panneau de recherche de noeuds
   s'ouvre.
5. Taper **Postgres**, choisir le noeud Postgres, puis l'operation
   **« Execute a SQL query »** (parfois affichee « Execute Query »).
6. Dans le champ **Credential**, choisir dans le menu deroulant **la meme
   credential Postgres que les noeuds existants** du workflow — ne pas en
   creer une nouvelle. (C'est le role `crm_app` ; pour verifier, ouvrir un
   noeud Postgres existant et regarder le nom affiche dans son champ
   Credential.)
7. Coller dans le champ **Query** le SQL prepare a l'etape 1 — avec la vraie
   date, plus de `DATE-DE-MISE-EN-SERVICE` dedans.
8. Renommer le noeud (double-clic sur son titre) :
   **« Taches a_completer (appels recus) »**.
9. Verifier le branchement : le nouveau noeud est relie **a la suite** du
   noeud d'insertion des taches « rappeler ». Rien d'autre ne change — aucun
   trait existant n'est deplace ou supprime.
10. Cliquer **Save** en haut a droite. Le workflow etant deja actif, le
    noeud tournera au prochain declenchement, dans les 2 minutes.

**Ne rien toucher d'autre** : ni les noeuds existants, ni leurs traits, ni
les credentials, ni le declencheur.

## Etape 3 — verifier que ca marche

1. **Tout de suite** : dans n8n, ouvrir l'onglet **Executions** du workflow
   et regarder la prochaine execution. Le nouveau noeud doit etre vert.
   Sa sortie affiche **0 item** tant qu'aucun appel n'a ete recu depuis la
   date de mise en service — c'est normal, ce n'est pas une panne.
2. **Essai reel** : depuis un telephone d'essai, appeler le SAV et
   **decrocher**. Raccrocher, attendre 2 a 4 minutes, puis dans DBeaver :

   ```sql
   SELECT id, type, detail, client_id, numero_inconnu, statut, cree_le
     FROM taches
    WHERE type = 'a_completer'
    ORDER BY cree_le DESC LIMIT 5;
   ```

   Attendu : **une** ligne pour l'appel d'essai. Elle doit aussi apparaitre
   dans la File du jour de l'appli, avec le badge « À compléter ».
3. **La cloture tient** : valider le panneau dans l'appli (n'importe quel
   motif), attendre 4 minutes — deux balayages — et rejouer la requete :
   la tache doit rester a `fait`, aucune nouvelle ne doit apparaitre.
4. **Un second appel recree une tache** : rappeler et decrocher. Une
   nouvelle ligne apparait. C'est voulu — une tache par appel, pas une par
   personne.

En cas de probleme : ouvrir l'execution en erreur dans l'onglet Executions,
cliquer le noeud rouge, lire le message Postgres affiche. Le noeud peut etre
desactive d'un clic droit → **Deactivate** sans toucher au reste du
workflow, le temps de comprendre.

---

## Annexe — pourquoi ce SQL est ecrit comme ca

*Cette partie est de la reference. Rien a faire dedans.*

**Une tache PAR APPEL, deliberement.** Volume constate : 5 a 8 appels par
jour. Contrairement a « rappeler », pas de deduplication par personne : deux
appels recus du meme numero sont deux echanges, donc deux qualifications.
Ne pas ajouter de `NOT EXISTS`.

**`ON CONFLICT DO NOTHING`** s'appuie sur `uq_taches_source`
(`source_evenement_id`, cle immuable) : le balayage suivant ne recree jamais
une tache deja produite pour le meme appel, meme close — meme mecanique que
la tache « rappeler », `n8n-tache-rappeler.md` section 3.

**La borne de date et le `ON CONFLICT` ne font pas double emploi** : la
borne empeche de traiter le passe une premiere fois, le `ON CONFLICT`
empeche de le retraiter indefiniment.

**`GROUP BY premier_evenement_id` et le `CASE count(*) = 1`** : la vue rend
une ligne par (appel × fiche rattachee). Un numero partage par plusieurs
fiches produirait plusieurs lignes pour le meme appel — on ne rattache que
si exactement une fiche correspond, sinon la tache reste sur le numero.
Rattacher a l'une des deux serait un choix arbitraire, et inserer les deux
creerait deux taches pour un appel.

**`a.numero IS NOT NULL`** : appelant masque. `taches_check` exige un
`client_id` ou un `numero_inconnu` ; sans numero ni fiche l'insertion
echouerait et ferait echouer tout le noeud. Un appel masque et decroche a
ete traite en direct — pas de tache.

**`priorite = 'moyenne'`** : l'appel a deja eu lieu. Les « rappeler »
restent `haute` et passent devant dans la file.

**`type = 'a_completer'`** : minuscules, underscore, exact. `taches.type`
est du texte libre sans contrainte ; l'appli reconnait cette chaine et rien
d'autre (`typeTache()` dans `src/format.js`).

**Le `detail` garde « depuis +33… »** : trace complete en base ; l'appli
retire cette mention a l'affichage, le numero etant deja en gros sur la
carte.

**L'insertion dans `interactions` reste inconditionnelle et inchangee** :
`interactions` est l'historique, `taches` la liste de choses a faire.
