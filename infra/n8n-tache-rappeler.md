# Specification — dedoublonnage de la tache « rappeler »

**Prerequis de l'etape 2, pas une suite.** Livrer la cloture de tache sans ce
correctif livrerait une fonctionnalite qui frustre des le premier usage : Jay
rappelle une fois, marque la tache faite, et six autres restent ouvertes pour
le meme appelant.

**Modification a faire dans n8n, par l'humain.** Claude ne touche pas aux
workflows de production. Ce document dit QUOI faire, pas comment cliquer.

---

## 1. Le principe : une seule instruction, pas un controle suivi d'une insertion

La tentation est d'ajouter un noeud « verifier si une tache existe » puis un
noeud « creer si non ». **Ne pas faire ca.** Deux appels manques arrivant a
quelques secondes d'intervalle — un appelant qui insiste, exactement le cas
qu'on veut traiter — peuvent tous deux passer le controle avant que l'un des
deux n'ait insere. On obtiendrait deux taches malgre le correctif, de facon
intermittente donc difficile a reproduire.

**Le controle et l'insertion doivent etre la MEME instruction SQL.** Un
`INSERT ... SELECT ... WHERE NOT EXISTS` est evalue en une passe : la course
n'existe pas. C'est aussi un noeud de moins.

---

## 2. Ou la modification s'insere

Le workflow « appel manque » du Lot 2 n'a pas ete relu ici — les exports JSON
ne sont pas encore au depot. L'emplacement est donc decrit par ce qui l'entoure,
a reporter sur les noeuds reels :

```
  evenement Tasker recu
        |
  identification de l'appelant        <- inchange
        |
  INSERT dans interactions            <- INCHANGE, et c'est essentiel
        |
  INSERT dans taches                  <- REMPLACE par la requete de la section 3
        |
  fin
```

**L'ordre compte.** L'interaction s'insere AVANT la tache. Si la tache est
ecartee par le garde-fou, l'appel reste enregistre. Dans l'autre ordre, un
echec sur l'interaction laisserait une tache sans trace de ce qui l'a causee.

**LE GARDE-FOU NE S'APPLIQUE QU'A LA TACHE.** L'insertion dans `interactions`
reste inconditionnelle, une ligne par appel manque, sans exception. C'est ce
qui garantit que l'information ne se perd pas — voir la section 5.

---

## 3. La requete

A executer avec le role **`crm_app`**, celui de n8n. Pas `crm_web`, qui est le
role de l'appli web et n'a rien a faire ici.

```sql
INSERT INTO taches
    (client_id, numero_inconnu, type, detail, priorite, statut, source_evenement_id)
SELECT
    $1, $2, 'rappeler', $3, 'haute', 'a_faire', $4
WHERE NOT EXISTS (
    SELECT 1
      FROM taches t
      LEFT JOIN clients c ON c.id = t.client_id
     WHERE t.statut = 'a_faire'
       AND t.type   = 'rappeler'
       AND ( c.telephone     = $5
          OR t.numero_inconnu = $5 )
)
ON CONFLICT DO NOTHING
RETURNING id;
```

### LES DEUX GARDE-FOUS SONT NECESSAIRES. NE PAS EN RETIRER UN.

**Correction du 03/08/2026.** La premiere version de cette specification
proposait de REMPLACER l'insertion existante par le `NOT EXISTS`, ce qui
aurait supprime le `ON CONFLICT DO NOTHING` d'origine. **Ca aurait introduit
une boucle de recreation toutes les deux minutes.** L'erreur venait d'avoir lu
`ON CONFLICT` comme une simple protection contre les doublons, alors qu'il
remplit une seconde fonction, invisible tant qu'on ne regarde pas le
declencheur.

Le workflow est declenche **toutes les 2 minutes** et **balaie
`vue_appels_rattaches` en entier, sans filtre de date**. Chaque passage
reexamine donc tous les appels manques de l'historique, y compris ceux traites
il y a des semaines.

Les deux clauses repondent a deux questions differentes :

| Clause | Question posee | Ce qu'elle empeche |
|---|---|---|
| `ON CONFLICT DO NOTHING` sur `uq_taches_source` | **Cet EVENEMENT a-t-il deja produit une tache ?** | Le RETRAITEMENT : recreer une tache pour un appel deja traite, a chaque balayage |
| `NOT EXISTS` sur le numero | **Cette PERSONNE a-t-elle deja un rappel ouvert ?** | L'EMPILEMENT : sept taches pour sept appels manques du meme numero |

**Le point qui rend le `ON CONFLICT` irremplacable** : le `NOT EXISTS` filtre
sur `t.statut = 'a_faire'`. Des que Jay **clot** la tache, ce filtre ne trouve
plus rien — la condition redevient vraie, et le balayage suivant recreerait une
tache pour chacun des appels manques historiques de ce numero. Une tache close
reviendrait donc au bout de deux minutes, indefiniment, et clore ne servirait
plus a rien.

`ON CONFLICT`, lui, s'appuie sur `uq_taches_source (source_evenement_id,
COALESCE(client_id, 0))` — une cle **immuable**, qui ne depend pas du statut.
La ligne close reste en base, l'index la voit toujours, la reinsertion est donc
refusee pour toujours.

Autrement dit : `NOT EXISTS` seul serait **strictement pire que l'existant**.
Il reglerait l'empilement et creerait une panne plus grave a sa place.

> Si un jour quelqu'un juge le `ON CONFLICT` redondant parce que le `NOT
> EXISTS` « fait deja le travail » : les deux ne portent pas sur la meme
> chose. L'un identifie un evenement, l'autre un etat. L'etat change, pas
> l'evenement.

| Parametre | Contenu |
|---|---|
| `$1` | `client_id` de l'appelant, ou `NULL` s'il est inconnu |
| `$2` | `numero_inconnu` : le numero en E.164 si `$1` est `NULL`, sinon `NULL` |
| `$3` | le `detail` que le workflow compose deja aujourd'hui |
| `$4` | `source_evenement_id`, l'evenement de sonnerie |
| `$5` | **le numero en E.164, toujours renseigne**, y compris quand l'appelant est connu |

`RETURNING id` est ce qui permet a n8n de savoir ce qui s'est passe : **une
ligne** signifie tache creee, **zero ligne** signifie tache deja ouverte. Rien
n'echoue, il n'y a pas d'erreur a rattraper — l'absence de resultat EST la
reponse.

La contrainte `taches_check` impose qu'au moins un de `client_id` et
`numero_inconnu` soit non nul : la logique existante qui remplit l'un ou
l'autre reste inchangee.

### Verifier d'abord le libelle reel de `type`

**`taches.type` n'a AUCUNE contrainte, c'est du texte libre.** La requete
ci-dessus compare a `'rappeler'` en minuscules. Si le workflow ecrit
`'Rappeler'` ou `'rappel'`, le garde-fou ne verra jamais les taches existantes
et ne servira a rien — sans le moindre message.

A passer avant toute modification :

```sql
SELECT type, statut, count(*) AS n
  FROM taches
 GROUP BY type, statut
 ORDER BY n DESC;
```

Reporter la valeur exacte dans la requete, **aux deux endroits** : celui qui
insere et celui qui compare. Ou profiter de l'occasion pour normaliser en
minuscules, ce qui est preferable a long terme mais demande alors de mettre a
jour les lignes existantes.

---

## 3 bis. TOUTE ECRITURE DE `taches.type` DOIT ETRE NORMALISEE

**Regle absolue, valable pour l'appli et pour toute voie d'ecriture future.**

Le garde-fou ci-dessus repose sur une comparaison **stricte** :
`t.type = 'rappeler'`. Or `taches.type` n'a **aucune contrainte**, c'est du
texte libre. Une tache ecrite `Rappeler`, `RAPPELER` ou `rappeler ` avec une
espace finale est donc **invisible** pour ce garde-fou.

Consequence : n8n recreerait une tache a chaque appel manque de ce numero, et
l'on retomberait exactement sur les sept taches empilees que ce correctif
elimine — **a cause d'une majuscule que personne ne voit a l'ecran**.

**`POST /api/taches` normalise donc le type COTE SERVEUR : `trim()` puis
minuscules.** Pas seulement dans le formulaire : un champ de saisie libre
finira toujours par recevoir une majuscule, et une validation qui ne vit que
dans l'interface se contourne au premier appel direct.

**Si une autre voie d'ecriture est ajoutee un jour** — import, second
workflow, script de reprise — elle doit appliquer la meme normalisation. Le
garde-fou n'est pas dans la base, il est dans une comparaison de chaine : il
ne protege que ce qui lui ressemble.

> Contrepartie assumee : `Rappeler` et `rappeler` ne peuvent pas coexister
> comme deux types distincts. La casse n'a aucun sens metier ici, l'echange
> est bon.

---

## 4. Sur le NUMERO, pas sur le client_id

**C'est la decision structurante de cette specification.**

Le garde-fou porte sur `c.telephone = $5 OR t.numero_inconnu = $5`, et non sur
`client_id = $1`. Quatre raisons, par ordre d'importance :

1. **L'unite de travail est la personne, pas la fiche.** Ce que Jay doit faire,
   c'est rappeler un numero. Une fiche est une representation de cette personne,
   et il peut y en avoir plusieurs. Dedoublonner par `client_id` recreerait
   exactement le probleme qu'on corrige, une tache par fiche au lieu d'une par
   appel.

2. **Le cas du numero partage arrive.** `GET /api/sante` compte les numeros
   portes par plusieurs fiches : il vaut zero aujourd'hui, et `CLAUDE.md`
   prevoit qu'un ecran de fusion devienne necessaire le jour ou il passe a 1.
   Un garde-fou par numero traverse ce jour-la sans rien changer.

3. **L'appelant peut passer d'inconnu a connu entre deux appels.** Premier
   appel manque : aucune fiche, tache creee avec `numero_inconnu`. Le client
   commande dans l'heure, n8n cree sa fiche. Deuxieme appel manque : il est
   maintenant connu, `client_id` est renseigne. Un garde-fou par `client_id`
   ne verrait pas la premiere tache et en creerait une seconde. Le garde-fou
   par numero les rattache toutes les deux.

4. **`identifier_appelant()` ne rend qu'une fiche** — `SELECT id FROM f LIMIT 1`
   apres un `ORDER BY id`. Sur un numero partage, le workflow ne connait donc
   qu'une des fiches, et laquelle depend d'un tri. Faire reposer la
   deduplication sur cette valeur, c'est la faire reposer sur un choix
   arbitraire.

**Cout de ce choix :** une jointure de plus dans le `NOT EXISTS`. Sur une table
qui contient quelques dizaines de lignes ouvertes, c'est nul.

**Aucun risque de regression aujourd'hui :** tant qu'aucun numero n'est partage,
un garde-fou par numero et un garde-fou par `client_id` se comportent a
l'identique. La difference n'apparait que le jour ou elle compte.

---

## 5. Ce qui est deja journalise, et qu'il ne faut pas casser

**Rien de nouveau n'est a journaliser.** Le compte des appels manques existe
deja, a deux endroits, et le correctif n'y touche pas :

| Table | Contenu | Granularite |
|---|---|---|
| `evenements_tasker` | les evenements bruts du telephone | 2 lignes par appel — sonnerie, raccroche |
| `interactions` | une ligne `appel_manque` par appel | **une par appel** |
| `taches` | ce qu'il reste a faire | **une par personne a rappeler** |

C'est la separation voulue : `interactions` est l'HISTORIQUE, `taches` est la
LISTE DE CHOSES A FAIRE. Sept appels manques doivent produire sept
interactions et une seule tache. C'est le meme principe que la note apres
appel, ligne `interactions` autonome plutot que modification de la ligne
d'appel.

**A ne pas casser :** l'insertion dans `interactions` reste inconditionnelle.
Si quelqu'un deplace un jour le garde-fou plus haut dans le workflow « pour
economiser une requete », il supprimera l'historique en croyant supprimer un
doublon.

### Retrouver le nombre d'appels derriere une tache

```sql
SELECT count(*) AS appels_manques_depuis
  FROM interactions i
 WHERE i.client_id = $1
   AND i.type = 'appel_manque'
   AND i.date_interaction >= (
       SELECT min(t.cree_le) FROM taches t
        WHERE t.client_id = $1 AND t.type = 'rappeler' AND t.statut = 'a_faire'
   );
```

L'appli pourra s'en servir a l'etape 3 pour afficher « Rappeler — 3 appels
manques » sur une seule ligne de la file du jour. **Ce n'est pas requis par ce
correctif**, c'est une possibilite qu'il ouvre.

---

## 6. Verifier apres modification

### 6.1 Releve avant

```sql
SELECT coalesce(c.telephone, t.numero_inconnu) AS numero,
       count(*) AS taches_ouvertes
  FROM taches t
  LEFT JOIN clients c ON c.id = t.client_id
 WHERE t.statut = 'a_faire' AND t.type = 'rappeler'
 GROUP BY 1
 ORDER BY 2 DESC;
```

Aujourd'hui, cette requete doit montrer la ligne a 7 constatee le 03/08/2026.

### 6.2 Essai a deux appels

Depuis un telephone d'essai, laisser sonner sans decrocher, **deux fois de
suite**. Puis :

```sql
-- Attendu : 1
SELECT count(*) FROM taches t
  LEFT JOIN clients c ON c.id = t.client_id
 WHERE t.statut = 'a_faire' AND t.type = 'rappeler'
   AND (c.telephone = '+33...' OR t.numero_inconnu = '+33...');

-- Attendu : 2  — l'historique NE DOIT PAS avoir ete dedoublonne
SELECT count(*) FROM interactions
 WHERE type = 'appel_manque' AND date_interaction > now() - interval '10 minutes';
```

**Ce deuxieme controle est le plus important des deux.** Un correctif qui
ramene la tache a 1 mais l'interaction a 1 aussi n'a pas dedoublonne : il a
supprime de l'historique.

### 6.3 Essai apres cloture — DEUX controles, pas un

**Premier controle : la cloture ne doit RIEN ressusciter.**

Passer la tache a `fait`, puis **attendre au moins 4 minutes**, soit deux
balayages complets. **Aucune tache ne doit reapparaitre.**

C'est le test du garde-fou `ON CONFLICT`, et le seul qui detecte la boucle de
recreation decrite en section 3. Le `NOT EXISTS` seul echouerait ici : la
tache close ne satisfait plus son filtre `statut = 'a_faire'`, et tous les
appels manques historiques de ce numero redeviendraient eligibles.

```sql
SELECT count(*) FROM taches
 WHERE type = 'rappeler' AND statut = 'a_faire'
   AND numero_inconnu = '+33XXXXXXXXX';
```

Attendu : `0`, et il doit le rester au balayage suivant. Si le compte remonte
a 1 sans nouvel appel, le `ON CONFLICT` a ete perdu.

**Second controle : un NOUVEL appel doit bien creer une tache.**

Provoquer ensuite un troisieme appel manque. **Une nouvelle tache doit
apparaitre** : c'est un evenement inedit, absent de `uq_taches_source`, et le
`NOT EXISTS` ne trouve aucune tache ouverte. Une promesse tenue ne doit pas
empecher la suivante.

Les deux controles ensemble prouvent que les garde-fous se completent au lieu
de se recouvrir : le premier verifie qu'on ne retraite pas le passe, le second
qu'on n'ignore pas le present.

### 6.4 Detecteur de regression, a rejouer plus tard

La requete du 6.1 doit renvoyer **zero ligne** une fois les doublons existants
resorbes. Toute ligne qui reapparait signale que le garde-fou ne fonctionne
plus — un libelle de `type` qui a change, ou un noeud remis dans le desordre.

---

## 7. Les sept taches deja presentes

**Le correctif empeche les nouveaux doublons, il ne resorbe pas les anciens.**

Les sept lignes constatees le 03/08/2026 sont sur la fiche ZZZ CRM TEST, donc
sans consequence metier. Elles restent neanmoins un cas a trancher, et la
decision appartient a l'humain.

Les regarder avant toute chose :

```sql
SELECT t.id, t.client_id, t.numero_inconnu, t.detail, t.cree_le, t.source_evenement_id
  FROM taches t
  LEFT JOIN clients c ON c.id = t.client_id
 WHERE t.statut = 'a_faire' AND t.type = 'rappeler'
 ORDER BY coalesce(c.telephone, t.numero_inconnu), t.cree_le;
```

Deux facons de faire, si nettoyage il y a : passer les plus recentes a `fait`
en gardant la plus ancienne — la plus ancienne porte la date de la premiere
promesse, c'est elle qui doit rester —, ou les laisser telles quelles
puisqu'elles sont sur une fiche d'essai.

**Aucune suppression.** `taches` est en `ON DELETE CASCADE` depuis `clients`,
et rien ne justifie d'effacer une trace ici : passer a `fait` conserve
l'historique et sort la ligne de la file du jour. C'est la meme logique que
l'absence totale de `DELETE` pour `crm_web`.
