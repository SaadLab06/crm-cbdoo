# Specification — les SMS recus vers `interactions`

**Sujet Lot 2, pas Lot 3.** L'appli affiche fidelement `interactions` ; c'est la
chaine Tasker -> n8n qui ne remplit pas cette table pour les SMS.

**Modification a faire dans n8n, par l'humain.** Claude ne touche pas aux
workflows de production. Ce document dit QUOI faire, pas comment cliquer.

---

## 1. Le constat, verifie le 07/08/2026

```
 id   numero          recu_le       a_du_texte   a_une_interaction
 429  +33676975475  06/08 16:55     true         false
 428  +33676975475  06/08 16:55     true         false
 423  +33610399167  06/08 10:52     true         false
 421  +33610399167  06/08 10:47     true         false
 410  +33689861414  06/08 00:09     true         false
```

**Tasker fait son travail** : les evenements arrivent, normalises, **avec leur
texte**. C'est le workflow qui ne les traite pas — son nom le disait deja,
« Appels vers interactions et taches ».

Combine au constat sur les SMS sortants (`infra/points-ouverts.md`, point 6),
**la timeline etait trouee dans les deux sens** : ni ce que CBDOO repond, ni ce
que le client ecrit.

---

## 2. Ou la modification s'insere

```
  Toutes les 2 minutes
        |
  Creer les interactions        <- ce noeud ne traite QUE les appels.
        |                          C'est ICI qu'on ajoute les SMS recus,
        |                          ou dans un noeud SQL juste apres.
  Creer les taches Rappeler     <- inchange
        |
  Execute a SQL query (SMS appel manque)   <- inchange
```

**AVANT la creation des taches**, comme les interactions d'appel. La raison est
la meme qu'au document `n8n-tache-rappeler.md` : si une etape echoue, l'appel —
ou ici le SMS — doit deja etre enregistre. Une trace sans tache vaut mieux
qu'une tache sans trace.

Un noeud SQL supplementaire est preferable a une modification du noeud
existant : la requete des SMS n'a rien de commun avec celle des appels, et les
melanger rendrait les deux illisibles.

---

## 3. La requete

A executer avec le role **`crm_app`**, celui de n8n.

```sql
INSERT INTO interactions
    (client_id, numero_inconnu, type, date_interaction,
     duree_sec, contenu, envoye_auto, source_evenement_id)
SELECT
    ia.client_id,
    CASE WHEN ia.client_id IS NULL THEN e.numero END,
    'sms_recu',
    e.recu_le,
    NULL,
    e.texte,
    false,
    e.id
FROM evenements_tasker e
LEFT JOIN LATERAL identifier_appelant(e.numero) ia ON true
WHERE e.evenement = 'sms_recu'
  AND e.numero IS NOT NULL
  AND NOT EXISTS (
        SELECT 1 FROM interactions i
         WHERE i.source_evenement_id = e.id
  )
ON CONFLICT DO NOTHING
RETURNING id;
```

### Une seule instruction, comme pour les taches

Meme raisonnement anti-course : un noeud « chercher » suivi d'un noeud
« inserer » laisserait passer deux executions simultanees entre les deux. Un
`INSERT ... SELECT ... WHERE NOT EXISTS` est evalue en une passe.

### Chaque colonne, et pourquoi

| Colonne | Valeur | Raison |
|---|---|---|
| `client_id` | `identifier_appelant(e.numero).client_id` | voir section 4 |
| `numero_inconnu` | le numero **seulement si aucune fiche** | `interactions_check` impose qu'un des deux soit non nul ; les remplir tous les deux serait redondant |
| `type` | `'sms_recu'` | valeur du `CHECK`, verifiee dans `db/schema.sql` |
| `date_interaction` | **`e.recu_le`**, pas `now()` | la colonne a `DEFAULT now()` : sans valeur explicite, un rattrapage daterait tous les vieux SMS d'aujourd'hui et la timeline serait fausse |
| `duree_sec` | `NULL` | sans objet pour un SMS |
| `contenu` | **`e.texte`** | `interactions.contenu` est un `text` nullable — verifie dans le schema. C'est bien la colonne du message |
| `envoye_auto` | `false` | il s'agit d'un message RECU ; ce drapeau decrit un envoi automatique |
| `source_evenement_id` | `e.id` | la cle d'idempotence, section 5 |

### `e.numero IS NOT NULL` n'est pas de la prudence decorative

Si `numero` est nul — normalisation echouee cote Tasker — alors `client_id` et
`numero_inconnu` seraient tous deux nuls et **`interactions_check` ferait
echouer TOUTE l'instruction**, pas seulement cette ligne. Un seul SMS mal
normalise bloquerait la conversion de tous les autres.

Ces evenements sont donc ecartes. Combien : requete en section 6.

---

## 4. Le rattachement : `identifier_appelant()`, pas une jointure

Les deux fonctionnent. `identifier_appelant()` est preferable pour trois
raisons :

1. **C'est deja la fonction de reference du projet.** Elle sert a nommer
   l'appelant dans la notification Tasker. Rattacher un SMS par une autre voie
   ferait exister deux definitions de « a qui appartient ce numero ».
2. **Elle traite deja le cas de plusieurs fiches** : elle rend la premiere plus
   un compte, la ou une jointure produirait plusieurs lignes et **dupliquerait
   l'interaction**. Avec un `LEFT JOIN` sur `clients`, un numero partage par
   deux fiches insererait deux interactions pour le meme SMS.
3. Elle est `STABLE` et sans effet de bord : utilisable en `LATERAL` sans
   risque.

**Le `LEFT JOIN LATERAL ... ON true` est indispensable.** Un `JOIN` simple
eliminerait les lignes sans correspondance, c'est-a-dire exactement les SMS de
numeros inconnus — ceux qu'on veut le plus voir.

### Quand plusieurs fiches partagent le numero

`identifier_appelant()` rend la **premiere**, et le SMS se rattache donc a une
seule des deux fiches, arbitrairement.

**C'est accepte, et c'est le contraire de ce qui a ete decide pour le
rattrapage des taches** — la, on exigeait « exactement une fiche », sinon rien.
La difference est reelle : le rattrapage des taches **modifie** une ligne
existante et peut la donner a la mauvaise personne. Ici on **cree** une trace,
et l'alternative — laisser `client_id` nul — rendrait le SMS invisible sur
**les deux** fiches. Un message affiche sur l'une des deux vaut mieux qu'un
message affiche sur aucune.

Cas theorique aujourd'hui : le compteur « numeros partages » de `/api/sante`
est a zero. Le jour ou il bouge, c'est l'ecran de fusion qu'il faut, pas un
changement ici.

---

## 5. L'idempotence : `ON CONFLICT` NE SUFFIT PAS

**C'est le point ou cette specification differe de celle des taches, et il faut
le lire avant de simplifier la requete.**

`uq_interactions_source` porte sur `(source_evenement_id, COALESCE(client_id, 0))`,
avec `WHERE source_evenement_id IS NOT NULL`.

La cle contient **`client_id`**. Or `client_id` d'un SMS **peut changer d'un
balayage a l'autre** : c'est le scenario deja documente au point 2 de
`points-ouverts.md` — quelqu'un ecrit avant d'avoir une fiche, puis commande,
et WooCommerce cree sa fiche.

Consequence, si l'on ne comptait que sur `ON CONFLICT` :

| Balayage | `identifier_appelant` | Cle indexee | Resultat |
|---|---|---|---|
| lundi | aucune fiche | `(429, 0)` | interaction creee |
| jeudi | fiche 88 trouvee | `(429, 88)` | **seconde interaction pour le meme SMS** |

L'index ne verrait aucun conflit : les deux cles different. Le meme message
apparaitrait deux fois dans la timeline, une fois orphelin et une fois
rattache.

**D'ou les DEUX garde-fous, comme pour les taches mais pour des raisons
differentes :**

| Clause | Question posee | Ce qu'elle empeche |
|---|---|---|
| `NOT EXISTS` sur `source_evenement_id` seul | **Cet evenement a-t-il deja produit une interaction, quelle qu'elle soit ?** | Le doublon quand l'appelant passe d'inconnu a connu |
| `ON CONFLICT DO NOTHING` | La meme cle existe-t-elle deja ? | La COURSE : deux executions simultanees passent toutes deux le `NOT EXISTS` |

**Ne retirer ni l'un ni l'autre.** Le `NOT EXISTS` est plus large mais ne
protege pas de la concurrence ; le `ON CONFLICT` protege de la concurrence mais
pas du changement de `client_id`.

---

## 6. Le rattrapage des evenements deja en base

### Compter d'abord

```sql
SELECT count(*)                        AS a_convertir,
       min(recu_le)                    AS plus_ancien,
       max(recu_le)                    AS plus_recent,
       count(*) FILTER (WHERE numero IS NULL)  AS ecartes_sans_numero,
       count(*) FILTER (WHERE texte  IS NULL)  AS sans_texte
  FROM evenements_tasker e
 WHERE e.evenement = 'sms_recu'
   AND NOT EXISTS (SELECT 1 FROM interactions i
                    WHERE i.source_evenement_id = e.id);
```

- `a_convertir` : ce que le premier passage va creer.
- `ecartes_sans_numero` : ignores par la clause `e.numero IS NOT NULL`. S'ils
  sont nombreux, c'est un sujet de normalisation cote Tasker, a traiter a part.
- `sans_texte` : ils seront convertis avec `contenu` nul. Une ligne « SMS recu »
  sans texte reste une information — on sait qu'un message est arrive.

### Convertir ou partir de maintenant ?

**Convertir.** Trois raisons :

1. **Rien a ecrire de plus.** La requete de la section 3 n'a aucun filtre de
   date : son premier passage rattrape tout l'historique. Se limiter au present
   demanderait d'AJOUTER une clause, donc du travail pour perdre de
   l'information.
2. **`date_interaction = e.recu_le`** place chaque message a sa vraie date. La
   timeline se remplit correctement, elle ne s'empile pas au jour du
   rattrapage.
3. **C'est precisement le contexte qui manque a Jay.** Un SMS d'il y a trois
   semaines explique l'appel d'aujourd'hui.

**Une precaution** : regarder `a_convertir` avant. Si le nombre est de l'ordre
de la centaine, le premier passage est instantane. S'il depassait plusieurs
milliers, il vaudrait mieux le faire a un moment choisi — mais vu la taille de
`evenements_tasker` aujourd'hui, c'est improbable.

---

## 7. Verifier apres modification

### 7.1 Plus aucun evenement orphelin

```sql
SELECT count(*) AS restants
  FROM evenements_tasker e
 WHERE e.evenement = 'sms_recu'
   AND e.numero IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM interactions i
                    WHERE i.source_evenement_id = e.id);
```

Attendu : `0`.

### 7.2 Aucun doublon

```sql
SELECT source_evenement_id, count(*) AS n
  FROM interactions
 WHERE type = 'sms_recu'
 GROUP BY source_evenement_id
HAVING count(*) > 1;
```

Attendu : **aucune ligne**. Une ligne ici signifierait que le `NOT EXISTS` a
ete retire ou contourne.

### 7.3 Le second passage ne cree rien

Attendre 4 minutes, soit deux balayages, puis rejouer 7.1 et compter les
interactions :

```sql
SELECT count(*) FROM interactions WHERE type = 'sms_recu';
```

Le nombre doit etre **identique** avant et apres. C'est le test du
retraitement : si le compte monte sans nouveau SMS, un garde-fou manque.

### 7.4 Les dates sont les vraies

```sql
SELECT i.id, i.date_interaction, e.recu_le,
       i.date_interaction = e.recu_le AS date_correcte
  FROM interactions i
  JOIN evenements_tasker e ON e.id = i.source_evenement_id
 WHERE i.type = 'sms_recu'
 ORDER BY i.id DESC LIMIT 20;
```

`date_correcte` doit etre vrai partout. Faux signifierait que `now()` a ete
laisse par defaut et que la timeline est datee du rattrapage.

### 7.5 Dans l'appli

Ouvrir une fiche dont le numero figure dans le releve de la section 1 —
`+33676975475`, `+33610399167`, `+33689861414`. Les SMS recus doivent
apparaitre dans l'historique, a leur date, avec la pastille « SMS reçu ».

---

## 8. AUCUN SMS NE PEUT APPARAITRE DEUX FOIS — verifie

Une fois cette correction en place, la timeline aura deux origines pour les
SMS. **Elles ne se recouvrent pas**, et voici pourquoi.

| Sens | Source | Autre source possible ? |
|---|---|---|
| **Recus** | `interactions`, type `sms_recu` | non — `sms_sortants` ne contient que du sortant |
| **Sortants** | `sms_sortants` | non — `interactions` n'a aucun `sms_envoye`, mesure a 0 le 07/08/2026, et cette specification n'en cree pas |

**Un second point, moins evident, verifie dans le code.** L'assemblage de la
timeline dedoublonne les appels en comparant `interactions.source_evenement_id`
aux `vue_appels_rattaches.premier_evenement_id`. Les interactions `sms_recu`
ont desormais un `source_evenement_id` non nul et entrent donc dans cet
ensemble.

Peuvent-elles faire disparaitre un appel par erreur ? **Non.** Les deux valeurs
sont des `evenements_tasker.id`, et chaque identifiant designe **une seule
ligne** : celui d'un SMS designe un evenement `sms_recu`, celui d'un appel un
evenement `sonnerie`. Une collision est impossible par construction.

**A refaire si la structure change.** Si un jour une interaction pouvait porter
le `source_evenement_id` d'un evenement d'appel sans etre elle-meme un appel,
ce raisonnement tomberait.

---

## 9. Ce que cette correction ne fait pas

- **Elle ne cree aucune interaction `sms_envoye`.** Les SMS sortants restent
  affiches depuis `sms_sortants`, et c'est voulu : les creer ici produirait
  exactement le doublon que la section 8 exclut. Voir l'avertissement en tete
  de la requete de timeline dans `server.js`.
- **Elle ne rattache pas retroactivement** les interactions creees avec
  `client_id` nul quand la fiche apparait ensuite. C'est le point 2 de
  `infra/points-ouverts.md`, meme mecanisme que pour les taches, meme piege
  d'index.
