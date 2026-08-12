# Specification — tache « a_completer » sur appel recu

**Etape D du retour de demo du 11/08/2026.** Chaque appel recu (entrant et
decroche) cree une tache `a_completer` dans la file du jour. Jay la coche, le
panneau de qualification s'ouvre — le meme que pour un rappel — et la
validation clot la tache.

**Une tache PAR APPEL, deliberement.** Volume constate : 5 a 8 appels par
jour. Contrairement a la tache « rappeler », il n'y a PAS de deduplication par
personne : deux appels recus du meme numero dans la journee sont deux
echanges, donc deux qualifications. Ne pas ajouter de `NOT EXISTS` ici.

**Modification a faire dans n8n, par l'humain.** Claude ne touche pas aux
workflows de production. Ce document dit QUOI faire, pas comment cliquer.

**Prerequis : la migration `db/migrations/005-qualification-appels.sql` est
appliquee.** La tache elle-meme n'utilise aucune nouvelle colonne, mais le
panneau qui la clot ecrit `qualif_*` et `interaction_id` : activer ce noeud
avant la migration remplirait la file de taches impossibles a valider.

---

## 1. Ou ca s'insere

Dans le workflow existant « CRM CBDOO - Lot 2 - Appels vers interactions et
taches », qui tourne toutes les 2 minutes. **Un noeud SQL de plus, apres**
la creation des interactions — meme raison d'ordre que dans
`n8n-tache-rappeler.md`, section 2 : si la tache est ecartee, l'appel reste
enregistre.

**L'insertion dans `interactions` reste inconditionnelle et inchangee.**
`interactions` est l'historique, `taches` est la liste de choses a faire.

## 2. La requete — un seul noeud, une seule instruction

A executer avec le role **`crm_app`**, celui de n8n. Elle est AUTONOME : elle
balaie `vue_appels_rattaches` elle-meme, pas besoin de la brancher sur la
chaine d'identification existante.

```sql
INSERT INTO taches
    (client_id, numero_inconnu, type, detail, priorite, statut, source_evenement_id)
SELECT
    -- Rattacher SEULEMENT si exactement une fiche porte ce numero. Un numero
    -- partage par plusieurs fiches produit plusieurs lignes dans la vue pour
    -- le MEME appel : rattacher a l'une des deux serait un choix arbitraire,
    -- et inserer les deux creerait DEUX taches pour un appel (l'index
    -- uq_taches_source ne s'y opposerait pas, sa cle inclut client_id).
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

### `DATE-DE-MISE-EN-SERVICE` : a remplacer, et c'est OBLIGATOIRE

Le workflow balaie la vue EN ENTIER, sans filtre de date, toutes les 2
minutes — c'est documente dans `n8n-tache-rappeler.md`, section 3. Sans cette
borne, **le premier passage creerait une tache pour chaque appel recu de tout
l'historique** : la file du jour de Jay se remplirait d'un coup de dizaines
de lignes a qualifier sur des appels dont personne ne se souvient. Mettre la
date du jour de l'activation, au format `AAAA-MM-JJ`.

Elle ne fait pas double emploi avec le `ON CONFLICT` : lui empeche de
RETRAITER un appel deja tache (cle immuable `uq_taches_source`), la borne
empeche de TRAITER le passe une premiere fois.

### Les choix, ligne a ligne

| Choix | Pourquoi |
|---|---|
| `issue = 'joint'` seulement | Un appel manque a deja sa tache « rappeler ». Un appel `sortant` est un appel de Jay : s'il vient d'une tache, elle porte deja la qualification ; sinon il n'y a rien a imposer. |
| `a.numero IS NOT NULL` | Numero masque. `taches_check` exige `client_id` OU `numero_inconnu` : sans numero ni fiche, l'insertion echouerait et **ferait echouer tout le noeud**. Un appelant masque et decroche a ete traite en direct — pas de tache. |
| `priorite = 'moyenne'` | L'appel a deja eu lieu ; remplir le formulaire n'est pas plus urgent qu'une tache ordinaire. Les « rappeler » restent `haute` et passent devant. |
| `type = 'a_completer'` | **Minuscules, underscore, exact.** `taches.type` est du texte libre sans contrainte ; l'appli reconnait cette chaine et rien d'autre (`typeTache()` dans `src/format.js`). Voir la regle de normalisation, `n8n-tache-rappeler.md` section 3 bis. |
| `detail` avec « depuis +33… » | Meme composition que les taches « rappeler » existantes. L'appli retire « depuis … » a l'affichage (le numero est deja en gros sur la carte) : la trace en base reste complete. |
| `GROUP BY premier_evenement_id` | La vue rend UNE ligne par (appel × fiche rattachee). Le groupe ramene a une ligne par appel, et `count(*)` dit combien de fiches portent le numero. |

`RETURNING id` : une ligne par tache creee, zero si tout etait deja traite.
Rien n'echoue — l'absence de resultat EST la reponse.

## 3. Verifier AVANT d'activer : les appels recus ont-ils une interaction ?

Le panneau de qualification ecrit sur l'interaction de l'appel quand elle
existe (`source_evenement_id`), et c'est elle que l'onglet Telephone affiche.
Si le workflow ne cree PAS d'interaction `appel_entrant` pour les appels
decroches, l'appli se rabat sur une ligne `note_vocale` autonome — rien ne se
perd, mais la colonne « Qualification » de l'onglet Telephone resterait vide
sur la ligne de l'appel. A verifier :

```sql
SELECT a.premier_evenement_id, a.t_debut,
       EXISTS (SELECT 1 FROM interactions i
                WHERE i.source_evenement_id = a.premier_evenement_id) AS a_une_interaction
  FROM vue_appels_rattaches a
 WHERE a.sens = 'entrant' AND a.issue = 'joint'
 ORDER BY a.t_debut DESC
 LIMIT 20;
```

Si `a_une_interaction` est faux partout, le workflow ne convertit que les
appels manques — meme genre de lacune que les SMS recus
(`points-ouverts.md`, point 7). Le signaler avant d'activer le noeud : la
correction se decide a ce moment-la.

## 4. Verifier apres activation

**Essai a un appel.** Depuis un telephone d'essai, appeler le SAV et
DECROCHER. Attendre un balayage (2 minutes), puis :

```sql
-- Attendu : 1 tache, type a_completer, priorite moyenne
SELECT id, type, detail, client_id, numero_inconnu, source_evenement_id
  FROM taches
 WHERE type = 'a_completer'
 ORDER BY cree_le DESC LIMIT 5;
```

**La cloture ne doit rien ressusciter.** Valider le panneau dans l'appli
(la tache passe a `fait`), attendre 4 minutes — deux balayages. Le compte des
`a_completer` a `a_faire` pour ce numero doit rester a zero : c'est le
`ON CONFLICT` sur la cle immuable qui le garantit, exactement comme pour
« rappeler » (`n8n-tache-rappeler.md`, section 6.3).

**Un second appel recree une tache.** Rappeler et decrocher : nouvelle tache.
C'est le comportement voulu — une par appel, pas une par personne.

**L'historique n'a pas bouge.** Le nombre d'interactions `appel_entrant` ne
doit dependre en rien de ce noeud.
