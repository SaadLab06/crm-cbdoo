# Pas-a-pas — corriger le dedoublonnage de la tache « rappeler » dans n8n

**Version 2, du 13/08/2026.** La version 1 de ce document specifiait une
insertion PAR APPEL, en parametres `$1`-`$5`. **La production n'a jamais ete
ecrite comme ca** : le noeud « Creer les taches Rappeler » balaie
`vue_appels_rattaches` en UNE instruction ensembliste. Ce document decrit
desormais ce qui tourne reellement, les quatre trous constates les
12-13/08/2026, et la correction. Le raisonnement de fond (dedoublonner par
numero, garder l'`ON CONFLICT`, ne jamais toucher aux interactions) reste
valable et est conserve en annexe.

Ce document est un mode d'emploi a la souris, dans l'interface n8n, meme
forme que `n8n-a-completer.md`. Les libelles exacts peuvent varier d'une
version de n8n a l'autre ; les etapes, non.

---

## 1. Les quatre trous du SQL actuel — constat du 12-13/08/2026

Cas reel : le +3271374073 a produit QUATRE taches « rappeler » le 12/08 en
23 minutes, chaine strictement identique, type exact — verifie en base.

**Trou 1 — le `NOT EXISTS` ne voit pas son propre lot.** Une instruction SQL
s'execute sur une photographie de la base prise a son debut. L'insertion
etant ensembliste, deux appels du meme numero dans le meme balayage sont
testes tous les deux contre l'etat d'AVANT l'instruction : aucun ne voit la
tache que l'autre est en train de creer, les deux passent. C'est la cause
des paires du 12/08 (appels a 90 secondes d'ecart).

**Trou 2 — le frere de rafale ressuscite.** Meme corrige du trou 1 (une
seule tache par lot), l'appel ecarte du lot n'a pas de tache : une fois la
tache du lot CLOSE, plus rien ne le bloque — ni le `NOT EXISTS` (plus de
tache `a_faire`), ni l'`ON CONFLICT` (son evenement n'a jamais ete tache).
Le balayage suivant lui cree une tache pour un appel deja traite.

**Trou 3 — la cle de conflit change quand l'appelant devient connu.**
`uq_taches_source` porte sur `(source_evenement_id, COALESCE(client_id, 0))`.
Un appelant inconnu commande, sa fiche apparait, la vue rattache
retroactivement ses appels : le MEME evenement passe de la cle `(E, 0)` a la
cle `(E, 73)`. Une fois la premiere tache close, l'`ON CONFLICT` ne bloque
plus rien et l'evenement regenere une tache. Latent aujourd'hui, mais c'est
le scenario nominal du projet — on appelle avant de commander.

**Trou 4 — le balayage retente tout l'historique.** Aucune borne de date :
chaque cycle de 2 minutes retente l'insertion de chaque appel manque de
l'historique dont la tache est close. L'`ON CONFLICT` les bloque mais
consomme un identifiant de sequence par tentative — ~370-390 par cycle
constates, ~4 300 en 23 minutes. Sans danger a court terme (sequence
integer, ~20 ans a ce rythme), mais c'est du travail jete a chaque cycle.

## 2. Le SQL corrige

A coller tel quel a l'etape 4, **apres avoir remplace
`DATE-DE-CORRECTION`** par la date du jour de l'application, format
`AAAA-MM-JJ`, apostrophes conservees.

```sql
INSERT INTO taches (
    client_id, numero_inconnu, type, detail,
    priorite, statut, cree_le, source_evenement_id
)
SELECT
    n.client_id, n.numero_inconnu, 'rappeler', n.detail,
    'haute', 'a_faire', n.t_debut, n.premier_evenement_id
FROM (
    SELECT
        a.client_id,
        CASE WHEN a.client_id IS NULL
             THEN COALESCE(a.numero, a.numero_brut, 'numero_masque') END AS numero_inconnu,
        'Appel manque le '
            || to_char(a.t_debut AT TIME ZONE 'Europe/Paris', 'DD/MM a HH24:MI')
            || ' depuis ' || COALESCE(a.numero, 'un numero masque')
            || CASE WHEN a.client_id IS NULL THEN ' (aucune fiche client)' ELSE '' END AS detail,
        a.t_debut,
        a.premier_evenement_id,
        COALESCE(a.numero, a.numero_brut, 'numero_masque') AS cle_numero,
        -- Trou 1 : au plus UNE tache par numero et par balayage. On garde
        -- l'appel le plus RECENT du lot — voir la section 3, l'ordre DESC
        -- n'est pas un detail. Le dernier critere departage le cas du numero
        -- partage par plusieurs fiches (deux lignes de vue pour le MEME
        -- appel — l'ancien SQL en aurait fait DEUX taches) : le choix de la
        -- fiche reste arbitraire, comme identifier_appelant(), mais il est
        -- deterministe, et il n'y a qu'UNE tache.
        row_number() OVER (
            PARTITION BY COALESCE(a.numero, a.numero_brut, 'numero_masque')
            ORDER BY a.t_debut DESC, a.premier_evenement_id DESC, a.client_id
        ) AS rang
    FROM vue_appels_rattaches a
    WHERE a.est_termine AND a.issue = 'manque'
      -- Trou 4 : ne considerer que les appels posterieurs a la correction.
      -- L'historique d'avant est fige : ni tache, ni tentative, ni
      -- consommation de sequence.
      AND a.t_debut >= 'DATE-DE-CORRECTION'
) n
WHERE n.rang = 1
  -- Garde-fou par NUMERO, jamais par client_id (annexe A.1). Deux volets :
  --   statut = 'a_faire'          -> cette personne a deja un rappel ouvert
  --   source_evenement_id >= ...  -> un appel AU MOINS AUSSI RECENT de ce
  --                                  numero a deja sa tache, ouverte OU
  --                                  close. C'est ce qui empeche le frere
  --                                  de rafale ecarte (trou 2) et le meme
  --                                  evenement sous une autre cle de
  --                                  conflit (trou 3) de ressusciter apres
  --                                  cloture. Les identifiants d'evenements
  --                                  croissent avec le temps : « >= » se lit
  --                                  « pas plus ancien que ».
  AND NOT EXISTS (
      SELECT 1
        FROM taches t
        LEFT JOIN clients c ON c.id = t.client_id
       WHERE t.type = 'rappeler'
         AND COALESCE(c.telephone, t.numero_inconnu) = n.cle_numero
         AND ( t.statut = 'a_faire'
            OR t.source_evenement_id >= n.premier_evenement_id )
  )
-- Conserve : deux executions du workflow qui se chevaucheraient (un balayage
-- long) tenteraient le meme evenement en parallele ; l'index uq_taches_source
-- en refuse un. En regime normal, le NOT EXISTS filtre AVANT — l'ON CONFLICT
-- ne consomme donc quasiment plus de sequence.
ON CONFLICT DO NOTHING;
```

Deux changements assumes par rapport au SQL en place, a connaitre :

- **`AT TIME ZONE 'Europe/Paris'` dans le `detail`.** L'ancien `to_char`
  rendait l'heure dans le fuseau du serveur PostgreSQL, quel qu'il soit. Si
  ce fuseau etait deja Paris, rien ne change ; sinon, les nouvelles taches
  porteront enfin l'heure locale. Deterministe dans les deux cas, et aligne
  sur `n8n-a-completer.md`.
- **`'numero_masque'` est conserve** a l'identique. C'est une entorse au
  contrat de `numero_inconnu` (les points ouverts refusent les sentinelles
  dans cette colonne), mais elle est en production depuis le debut et la
  retirer changerait le comportement pour les appelants masques. A trancher
  un autre jour, pas dans une correction de bug.

## 3. L'ordre `DESC` du rang n'est pas un detail

C'est la piece qui fait tenir les trous 2 et 3 avec le meme `>=`.

La tache du lot est donnee a l'appel **le plus recent** : son
`source_evenement_id` est le plus grand de la rafale. Tous les appels plus
anciens du meme numero — les freres ecartes — verifient alors
`t.source_evenement_id >= leur evenement` pour toujours, tache ouverte ou
close : ils ne reviennent jamais. Un appel **nouveau**, lui, porte un
identifiant plus grand que tout ce qui est en base : rien ne le bloque des
que la tache precedente est close. Une promesse tenue n'empeche pas la
suivante, mais un appel deja couvert ne revient pas.

Avec un rang ASC (le plus ancien du lot garde la tache), les freres PLUS
RECENTS ne seraient bloques que par le `statut = 'a_faire'` — et
ressusciteraient a la cloture. Ne pas « corriger » cet ordre.

Cas couverts, pour memoire : tache manuelle de Jay (`source_evenement_id`
NULL — bloque par son seul statut tant qu'elle est ouverte, comme avant) ;
appelant devenu connu (trou 3 — l'ancienne tache du meme numero porte le
meme evenement, `>=` le voit quel que soit `client_id`) ; doublons de la
periode cassee (leurs taches closes bloquent leurs propres evenements, et la
borne de date fige tout ce qui precede de toute facon).

## 4. Appliquer, a la souris

1. **Sauvegarde d'abord.** Le JSON du workflow est deja telecharge — le
   garder. Ouvrir en plus le noeud « Creer les taches Rappeler », copier
   TOUT le champ Query et le coller dans un fichier texte local. C'est le
   retour arriere le plus rapide.
2. Ouvrir n8n : `https://n8n.srv1048592.hstgr.cloud`, workflow
   **« CRM CBDOO - Lot 2 - Appels vers interactions et taches »**.
3. Double-cliquer le noeud **« Creer les taches Rappeler »**.
4. Selectionner tout le contenu du champ **Query** et le remplacer par le
   SQL de la section 2 — avec la vraie date a la place de
   `DATE-DE-CORRECTION`.
5. Ne toucher ni a la credential, ni aux branchements, ni aux autres noeuds.
6. **Save** en haut a droite. Le workflow est actif : le nouveau SQL tourne
   au prochain declenchement, dans les 2 minutes.
7. Enchainer avec la reprise des doublons ouverts (section 5), puis les
   verifications (section 6).

## 5. Reprise : les doublons encore ouverts

La correction empeche les nouveaux doublons, elle ne resorbe pas ceux de la
periode cassee. Dans DBeaver :

```sql
-- 5.1 Releve : quels numeros ont plusieurs rappels ouverts ?
SELECT COALESCE(c.telephone, t.numero_inconnu) AS numero,
       count(*) AS taches_ouvertes,
       array_agg(t.id ORDER BY t.cree_le) AS ids
  FROM taches t
  LEFT JOIN clients c ON c.id = t.client_id
 WHERE t.statut = 'a_faire' AND t.type = 'rappeler'
 GROUP BY 1
HAVING count(*) > 1
 ORDER BY 2 DESC;
```

```sql
-- 5.2 Nettoyage : clore les plus recentes, GARDER LA PLUS ANCIENNE —
-- elle porte la date de la premiere promesse. AUCUNE suppression, jamais :
-- passer a 'fait' conserve l'historique et sort la ligne de la file.
WITH doublons AS (
    SELECT t.id,
           row_number() OVER (
               PARTITION BY COALESCE(c.telephone, t.numero_inconnu)
               ORDER BY t.cree_le
           ) AS rang
      FROM taches t
      LEFT JOIN clients c ON c.id = t.client_id
     WHERE t.statut = 'a_faire' AND t.type = 'rappeler'
)
UPDATE taches
   SET statut = 'fait', fait_le = now()
 WHERE id IN (SELECT id FROM doublons WHERE rang > 1);
```

Rejouer le 5.1 apres : **zero ligne attendu**, et il doit le rester. Toute
ligne qui reapparait plus tard signale que le garde-fou ne tient plus.

## 6. Verifier que ca marche

1. **Rafale.** Depuis un telephone d'essai, laisser sonner sans decrocher
   **deux fois en moins de deux minutes**. Attendre un balayage. Attendu :
   **UNE** tache — c'etait le bug — et **deux** interactions `appel_manque`
   (l'historique ne doit jamais etre dedoublonne).
2. **Cloture sans resurrection.** Clore la tache dans l'appli (motif
   `sans_suite`), attendre 4 minutes, soit deux balayages. Attendu : aucune
   tache ne reapparait — ni pour l'appel tache, ni pour le frere de rafale
   ecarte. C'est le test des trous 2 et 3.
3. **Un nouvel appel cree une tache.** Troisieme appel manque, apres la
   cloture. Attendu : une nouvelle tache. Une promesse tenue n'empeche pas
   la suivante.
4. **La sequence ne brule plus.** `SELECT last_value FROM taches_id_seq;`
   note, puis re-execute 10 minutes plus tard : la valeur doit etre quasi
   stable (elle bougeait de ~1 800 par 10 minutes avant la borne).

## 7. Revenir en arriere si ca cloche

Rouvrir le noeud, recoller l'ANCIEN SQL garde a l'etape 4.1, Save. L'etat
d'avant est integralement restaure — la correction ne touche ni table, ni
index, ni donnee, seulement le texte de la requete du noeud. (Les
clotures de la section 5 restent faites, et c'est voulu : ce sont des
doublons dans tous les cas.) En dernier recours, le JSON telecharge se
reimporte : menu du workflow → Import from File.

---

## Annexe — le raisonnement conserve de la version 1

**A.1 Sur le NUMERO, pas sur client_id.** L'unite de travail est la
personne, pas la fiche : l'appelant peut passer d'inconnu a connu entre deux
appels, un numero peut porter plusieurs fiches, et `identifier_appelant()`
ne rend qu'une fiche arbitraire sur numero partage. Dedoublonner par
`client_id` recreerait une tache par fiche au lieu d'une par personne.

**A.2 Les interactions restent inconditionnelles.** `interactions` est
l'HISTORIQUE — une ligne par appel manque, sans exception, inseree par le
noeud precedent. `taches` est la LISTE DE CHOSES A FAIRE — une par personne.
Sept appels manques doivent produire sept interactions et une tache. Si
quelqu'un deplace un jour le garde-fou plus haut dans le workflow « pour
economiser une requete », il supprimera l'historique en croyant supprimer un
doublon.

**A.3 Toute ecriture de `taches.type` reste normalisee.** Le garde-fou
compare `t.type = 'rappeler'` strictement, et la colonne est du texte libre :
une majuscule ou une espace le rendrait aveugle sans le moindre message.
`POST /api/taches` normalise (trim + minuscules) ; toute voie d'ecriture
future doit faire pareil. Verifie le 13/08/2026 : les quatre doublons
portaient bien `rappeler`, longueur 8 — ce n'etait pas la cause, mais la
regle tient.

**A.4 Ce que l'`ON CONFLICT` couvre encore.** Avec le `NOT EXISTS` elargi,
il ne bloque plus le quotidien ; il reste la ceinture contre deux executions
du workflow qui se chevauchent. Le retirer serait sans effet visible jusqu'au
jour ou un balayage lent en croiserait un autre.
