# Points ouverts et cas valides

Deux registres.

**Les points ouverts** sont des sujets identifies, compris, et volontairement
non traites. Ils ne sont ni des bugs ni des oublis : chacun porte la raison de
l'attente et la question a trancher.

**Les cas valides** sont des decisions de conception qui paraissent
arbitraires en lisant le code, et qu'une donnee reelle a confirmees. Ils
existent pour qu'on ne les « simplifie » pas un jour de bonne foi.

Les points ouverts propres a un sujet restent dans leur fichier. Ce registre
les indexe, il ne les recopie pas.

---

## Points ouverts

### 1. Sept taches « rappeler » ouvertes pour un seul appelant

**Constate le 03/08/2026** sur la fiche ZZZ CRM TEST : sept taches `rappeler`
au statut `a_faire`, une par appel manque du meme numero.

**Ce n'est pas un defaut de l'appli.** Elle affiche fidelement ce que contient
`taches`. C'est le workflow n8n du Lot 2 qui cree une tache par appel manque,
sans verifier s'il en existe deja une ouverte pour ce client.

L'index d'idempotence `uq_taches_source (source_evenement_id,
COALESCE(client_id, 0))` ne protege pas de ce cas : il empeche deux taches pour
le MEME evenement, or chaque appel manque est un evenement different. Il fait
donc exactement ce pour quoi il a ete pose, et ce n'est pas ce qu'il faut ici.

**Pourquoi ca comptera vraiment a l'etape 3.** La file du jour est triee par
priorite puis `cree_le`. Un client qui appelle cinq fois en dix minutes —
comportement banal de quelqu'un qui n'arrive pas a joindre le SAV — placera
cinq entrees identiques en tete de la file de Jay, pour une seule personne a
rappeler. La file cesse d'etre une liste de choses a faire.

**La question a trancher, deux voies :**

| Voie | Ce qu'elle regle | Ce qu'elle laisse |
|---|---|---|
| **Regrouper a l'affichage**, par client et par type | La file redevient lisible sans toucher a la production | Les lignes continuent de s'accumuler en base. Et `taches.statut` n'ayant que `a_faire` et `fait`, **marquer le rappel fait a l'etape 2 n'en fermerait qu'UNE** : les six autres resteraient ouvertes pour toujours |
| **Dedoublonner dans n8n**, ne pas creer si une `rappeler` est deja `a_faire` sur ce client | Traite la cause. Rien a compenser en aval | Touche un workflow **en production**, donc a faire a froid et deliberement |

**Recommandation : la seconde.** Le regroupement a l'affichage paraît moins
risque, mais il deplace le probleme au lieu de le resoudre — et il devient
franchement mauvais des que l'etape 2 permettra de cloturer une tache, puisque
Jay devrait en fermer sept pour un seul rappel effectue.

Une troisieme voie existe et n'est pas recommandee : un index unique partiel
sur `taches (client_id, type) WHERE statut = 'a_faire'`. Il ferait echouer
l'insertion de n8n au lieu de la prevenir, ce qui casserait le workflow au
lieu de le corriger.

**STATUT AU 03/08/2026 : la voie retenue est la seconde, et l'echeance a
avance.** Ce n'est plus un sujet d'etape 3 mais un **PREREQUIS DE L'ETAPE 2** :
livrer la cloture de tache sans ce correctif livrerait une fonctionnalite qui
frustre des le premier usage.

La specification complete de la modification n8n — emplacement, requete,
verifications — est dans **`infra/n8n-tache-rappeler.md`**. La modification
elle-meme est faite par l'humain : Claude ne touche pas aux workflows de
production.

### 2. Une tache orpheline ne se rattache jamais quand la fiche apparait ensuite

**Constate le 04/08/2026.** La tache `id 2` porte `client_id = NULL` et
`numero_inconnu = +48533910267`. La fiche `73` (ZZZ CRM TEST) existe, avec ce
meme numero. La tache a ete creee le 30/07 a 18:01, **avant** la fiche.

Corrige a la main pour ce cas. **Le mecanisme, lui, reste entier.**

**Ce n'est pas un defaut de l'appli.** Elle affiche fidelement la base : la
tache n'est rattachee a personne, elle le dit. Mais rien, nulle part, ne
repare le rattachement quand la fiche apparait apres coup.

**Ca va se reproduire souvent.** Environ 15 nouveaux clients par jour, et
l'ordre naturel est precisement celui-la : **on appelle avant de commander.**
Quelqu'un telephone pour poser une question, ne joint personne — tache
orpheline —, puis commande dans la foulee, et WooCommerce cree sa fiche. C'est
le scenario decrit dans `n8n-tache-rappeler.md` section 4, « l'appelant passe
d'inconnu a connu » : la deduplication le gere pour les taches FUTURES, rien
ne repare les taches DEJA creees.

**Ce que ca coute a Jay.** La file affiche « Aucune fiche client » sur
quelqu'un qui en a une, la ligne n'est pas cliquable, et tout l'historique —
commandes, echanges, note SAV, ce qu'il faut eviter de dire — reste
inaccessible au moment ou il en a besoin. Il peut le retrouver par la
recherche, a condition de penser a chercher un numero que l'ecran vient de lui
presenter comme inconnu.

#### Les deux voies

| | **A. Rattachement au vol** (jointure a l'affichage) | **B. Rattrapage periodique** (n8n) |
|---|---|---|
| Principe | `LEFT JOIN clients ON telephone = numero_inconnu` dans la requete de la file | Un `UPDATE` qui pose `client_id` quand un client correspond |
| Ecriture | aucune | repare la donnee une fois pour toutes |
| Portee | **l'ecran ou la jointure est ecrite, et lui seul** | tous les consommateurs : appli, workflows, exports |
| Cout | recalcule a chaque affichage — negligeable a cette volumetrie | un traitement de plus dans un workflow de production |

#### Le defaut de la voie A que le tableau ne montre pas

La fiche lit ses taches par `WHERE client_id = $1`. Une jointure posee dans la
seule requete de la file **ferait diverger les deux ecrans** : la file
afficherait « Rappeler Teo Confortola », le clic ouvrirait sa fiche, et le
bloc « promesses en cours » y serait VIDE. Jay verrait la tache disparaitre en
cliquant dessus.

C'est pire que l'etat actuel. Un « Aucune fiche client » est desagreable mais
**vrai** ; deux ecrans qui se contredisent ressemblent a une panne et
n'apprennent rien.

Pour que la voie A tienne, la resolution devrait etre ecrite **a chaque
endroit qui lit `taches`** — la file, la fiche, et tout ecran a venir. Une
regle qu'il faut se rappeler d'appliquer partout est une regle qu'on oubliera
quelque part.

#### Le piege de la voie B, que CLAUDE.md avait deja vu

`CLAUDE.md`, section 4 : *« Toute reaffectation de `client_id` sur ces tables
entre en collision avec [les index d'idempotence]. Sujet reporte. »*

Concretement, `uq_taches_source` porte sur
`(source_evenement_id, COALESCE(client_id, 0))`. Passer `client_id` de `NULL`
a `73` fait passer la cle indexee de `(291, 0)` a `(291, 73)`. **Si une ligne
existe deja avec `(291, 73)`, l'`UPDATE` echoue.** Ce n'est pas theorique : si
la tache orpheline a ete CLOTUREE, le garde-fou `NOT EXISTS` de n8n ne la voit
plus, et un balayage ulterieur a pu creer une seconde tache pour le meme
evenement, cette fois avec le client connu.

Un `UPDATE` naif casserait donc, de facon intermittente, sur les cas les plus
anciens — exactement ceux qu'on cherche a reparer.

#### Le risque commun aux deux voies

`clients.telephone` **n'est ni unique ni contraint**. Rattacher sur le numero,
c'est affirmer une identite que la base n'affirme pas. Deux fiches partageant
un numero — ou un numero de mobile recycle, ce qui existe — feraient rattacher
la tache a la mauvaise personne, ou aux deux.

C'est precisement ce que surveille le compteur « numeros partages par
plusieurs fiches » de `/api/sante`, a zero aujourd'hui. **Aucune des deux voies
ne doit rattacher quand plusieurs fiches correspondent.**

#### Recommandation : la voie B, avec trois garde-fous

L'identite d'un appelant appartient a la DONNEE, pas a chaque ecran qui la
lit. La voie A la recalculerait indefiniment, a autant d'endroits qu'il y a de
lectures, et la premiere omission produirait une contradiction visible.

Trois conditions, sans lesquelles le rattrapage fait plus de mal que de bien :

1. **Une seule fiche correspondante.** Ne rattacher que si exactement un
   client porte ce numero. Zero ou plusieurs : ne rien faire, laisser
   l'orpheline visible.
2. **Ne pas heurter `uq_taches_source`.** Ecarter les lignes dont la cle
   cible existe deja. Un rattachement saute vaut mieux qu'un traitement qui
   echoue.
3. **Seulement les taches `a_faire`.** Reparer une tache close ne sert a
   personne — Jay ne la verra pas — et elargit inutilement la surface de
   collision.

**Emplacement naturel** : un noeud SQL de plus dans le workflow existant
« CRM CBDOO - Lot 2 - Appels vers interactions et taches », **avant** la
creation des taches. Il tourne deja toutes les 2 minutes et balaie deja tout :
ni nouvelle planification, ni nouveau workflow, et le rattrapage precede
logiquement la creation.

**Hors perimetre du Lot 3.** A traiter a froid, comme le correctif de
deduplication : c'est le meme workflow, et la meme prudence.

### 3. Une tache sans interlocuteur est impossible

**Contrainte du schema, pas defaut de l'appli.** `taches_check` impose
`client_id IS NOT NULL OR numero_inconnu IS NOT NULL` : une tache doit porter
sur quelqu'un.

**La plupart des cas rentrent dans le cadre.** « Verifier le colis de Mme X »
a un client. Et « rappeler le transporteur » **a un numero** — celui du
transporteur — qui va dans `numero_inconnu`, dont c'est exactement le sens :
un numero sans fiche. Ces deux-la se creent normalement depuis l'appli.

**Ce qui reste impossible** : les taches sans aucun interlocuteur, du genre
« commander des cartons » ou « relire les regles SAV ». C'est accepte pour
l'instant.

**Deux contournements ecartes, et pourquoi :**

| Contournement | Pourquoi non |
|---|---|
| Une valeur sentinelle dans `numero_inconnu` (`interne`, `-`) | Cette colonne est **affichee comme un numero de telephone** dans la file, et **lue par le garde-fou n8n** qui la compare a un E.164. On corromprait une colonne au sens defini pour contourner une contrainte. |
| Relacher le `CHECK` | Une migration sur une table en production, pour un besoin qui ne s'est pas encore presente. |

**Si le besoin devient reel**, la bonne voie est la migration — retirer
`taches_check` — et non un marqueur dans une colonne qui veut dire autre
chose. A decider a froid, avec un rejeu de `db/grants.sql` derriere puisque
toute migration en demande un.

### 4. Le doublon differe : fiche creee au telephone, commande Woo trois semaines plus tard

**Consequence assumee de la creation de fiche depuis l'appli**, pas un defaut.
Elle arrivera, il faut savoir quoi en faire quand elle arrivera.

**Le scenario, pas a pas.** Jay est au telephone avec quelqu'un qui n'est pas
en base. Il apprend son nom, cree la fiche : `Marie Dupont`, `+33612345678`,
**e-mail nul** — il ne l'a pas. Tout fonctionne : la tache est rattachee, et
`identifier_appelant()` nommera Marie au prochain appel.

Trois semaines plus tard, **Marie commande sur WooCommerce** avec
`marie@gmail.com`. L'import n8n rapproche sur l'e-mail — c'est la seule
contrainte unique disponible sur `clients` en dehors de la cle primaire, donc
necessairement la cible de tout `ON CONFLICT`. Il ne trouve rien, et **cree une
seconde fiche** portant le meme numero.

**Deux fiches, un numero.** Consequences immediates :

- `identifier_appelant()` renverra `Marie Dupont (+1 fiche(s))` ;
- le compteur « numeros partages par plusieurs fiches » de `/api/sante`
  **passera de 0 a 1** ;
- l'historique se coupe en deux : les appels d'avant sur une fiche, les
  commandes d'apres sur l'autre.

C'est exactement le seuil que `CLAUDE.md` designe depuis le cadrage : *« zero
aujourd'hui ; le jour ou ca passe a 1, il faudra un ecran de fusion »*. Le
compteur de `/api/sante` a ete construit pour voir venir ce jour-la — il va
enfin servir.

**A NOTER : la migration 001 n'y est pour rien.** Un e-mail genere du type
`inconnu+<numero>@cbdoo.local` aurait produit le meme doublon, puisqu'une
adresse inventee est aussi distincte d'une vraie qu'un `NULL`. Le doublon vient
de ce que l'import rapproche sur l'e-mail et sur rien d'autre.

#### Les trois parades, par cout croissant

| Parade | Ce qu'elle fait | Cout |
|---|---|---|
| **1. Jay saisit l'e-mail sur la fiche** quand il l'apprend | L'import suivant retrouve CETTE fiche, il n'y a jamais de doublon | **Deja en place** : `email` a ete ajoute a `PATCH /api/clients` et au bloc d'identite. Aucun workflow touche |
| **2. L'import Woo cherche par telephone** quand l'e-mail ne correspond pas | Traite la cause, y compris quand Jay n'apprend jamais l'adresse | Modification d'un workflow **en production**, a faire a froid. **Pas par `ON CONFLICT`** — `telephone` n'a pas de contrainte unique — mais par un repli dans l'etape de recherche, voir plus bas |
| **3. Ecran de fusion** | Repare apres coup, quel que soit le chemin | Le plus cher, et bloque par les index d'idempotence — voir le point 2 |

**La parade 1 ne couvre pas tout** : elle suppose que Jay obtienne l'adresse et
pense a la saisir. Elle reduit la frequence, elle n'elimine pas le cas.

**La parade 2 bute sur le meme obstacle que le point 2** : `clients.telephone`
n'est ni unique ni contraint. Rapprocher sur le numero, c'est affirmer une
identite que la base n'affirme pas — il faudrait n'accepter le rapprochement
que si **exactement une** fiche porte ce numero.

#### Ce que la lecture du workflow Lot 1 a confirme, le 04/08/2026

Le workflow procede en deux temps :

```sql
-- Chercher client en base
SELECT id FROM clients WHERE email = '...';
-- Upsert client
INSERT INTO clients (...) ON CONFLICT (email) DO UPDATE SET ...
```

**C'est bien l'e-mail, et rien d'autre.** Un `NULL` n'entrant jamais en
conflit, une fiche sans adresse est invisible pour cet upsert : la migration
001 ne peut pas casser le Lot 1.

#### UN NOM SAISI A LA MAIN N'EST PAS DEFINITIF

Le `DO UPDATE SET` protege `telephone`, `ville` et `woo_customer_id` par un
`COALESCE`. **Il ne protege PAS le nom** : `nom = EXCLUDED.nom` est
inconditionnel.

Consequence directe sur la parade 1 : si Jay cree la fiche « Marie Dupont » au
telephone puis saisit son e-mail, **la prochaine commande WooCommerce ecrasera
ce nom** par celui du compte Woo.

**C'est acceptable** — dans ce cas le nom de Woo est probablement le bon, il
vient du client lui-meme — mais il faut le savoir : un nom saisi a la main
tient jusqu'a la prochaine commande, pas au-dela.

La portee est etroite et vaut la peine d'etre precisee : le nom n'est pas
modifiable dans l'appli, `PATCH /api/clients` ne touche que `note_sav`, `aime`,
`evite`, `email` et `ville`. Le seul nom saisi a la main est donc celui de la
creation de fiche, et c'est exactement celui qui est expose. `note_sav`, `aime`
et `evite` ne sont jamais touches par l'import : la connaissance client de Jay
survit, seul l'etat civil est repris par Woo.

#### `woo_customer_id` ne peut pas servir de pivot

La colonne existe mais **n'a aucun index unique** — verifiable dans
`db/schema.sql`, les seules contraintes uniques sur `clients` sont
`clients_pkey` et `clients_email_key`.

Elle ne peut donc pas etre la cible d'un `ON CONFLICT`. **L'e-mail est le seul
pivot possible pour un upsert**, ce qui renforce la parade 1 : remplir
l'adresse est la seule facon de faire converger les deux sources.

**En revanche, la parade 2 n'est pas fermee — elle change seulement de forme.**
Elle ne peut pas s'ecrire `ON CONFLICT (telephone)`, faute de contrainte
unique. Mais le workflow fait deja une RECHERCHE separee avant son upsert :
c'est la, et non dans la clause de conflit, qu'un repli par telephone
s'insererait. En pseudo-code :

```
  SELECT id FROM clients WHERE email = ...        -- existant
  si rien trouve :
      SELECT id FROM clients WHERE telephone = ...  -- repli a ajouter
      si EXACTEMENT UNE ligne : UPDATE cette fiche (dont l'e-mail)
      sinon                   : INSERT comme aujourd'hui
```

Le garde-fou « exactement une » est le meme qu'au point 2 : `clients.telephone`
n'etant ni unique ni contraint, rapprocher sur le numero c'est affirmer une
identite que la base n'affirme pas.

La parade 2 reste donc **plus chere que la 1 et moins sure**, mais possible.
Ne pas la noter comme impossible : quelqu'un pourrait en avoir besoin.

#### Quand rouvrir ce sujet

**Quand `/api/sante` affichera 1 numero partage.** Pas avant : tant que le
compteur est a zero, le probleme est theorique et la parade 1 suffit. Quand il
bougera, la conversation portera sur la parade 2, et l'ecran de fusion
deviendra une question de temps.

### 5. Deux implementations du compteur de segments SMS

**Constate le 07/08/2026.** Il existe desormais deux compteurs de segments qui
appliquent la meme norme GSM 03.38 :

| Ou | Fichier | Lisible depuis le depot |
|---|---|---|
| n8n | `compteur_segments_sms.js`, volume `custom_modules` ou noeud Code | **non** |
| Appli | `sms-segments.js`, racine du depot | oui, avec ses cas de test |

Elles n'ont jamais ete comparees. **Si elles divergent, c'est celle de n8n
qu'on aligne**, pas l'inverse : celle du depot est versionnee, commentee et
verifiable — celle de n8n ne l'est pas.

Le risque n'est pas theorique : deux implementations de la meme regle divergent
toujours, en general sur un caractere rare qu'on decouvre le jour ou un client
recoit un message coupe en deux.

#### Procedure de comparaison

**1. Recuperer les trois gabarits de l'annexe A**, tels qu'ils sont ecrits dans
le workflow — texte exact, accents et apostrophes compris. Une apostrophe
courbe au lieu d'une droite change le resultat a elle seule.

**2. Les passer dans le compteur du depot** — [MAC], a la racine :

```bash
node -e "import('./sms-segments.js').then(m=>{for(const t of [
  'PREMIER GABARIT',
  'DEUXIEME GABARIT',
  'TROISIEME GABARIT',
]) { const a=m.analyser(t); console.log(a.segments,'seg', a.alphabet, a.unites+'/'+a.limite,
  a.coupables.join('')||'-', JSON.stringify(t.slice(0,40))); }})"
```

**3. Les passer dans le compteur n8n**, avec ses propres entrees, et comparer
**le nombre de segments** et **l'alphabet retenu**.

**4. En cas d'ecart**, chercher dans cet ordre — ce sont les trois causes qui
reviennent :

- l'apostrophe courbe `’` traitee comme la droite `'` (elle force l'UCS-2) ;
- les caracteres a DEUX septets oublies : `^ { } \ [ ~ ] |` et `€` ;
- les limites du message CONCATENE — 153 et 67, et non 160 et 70 — appliquees
  au message simple, ou l'inverse.

#### Ce qui rend l'ecart peu probable, sans le rendre impossible

Les trois gabarits sont des textes courts et maitrises, probablement en
alphabet GSM pur. **L'ecart n'apparaitra pas sur eux, mais sur un SMS manuel**
ou Jay ecrira « ça » ou une apostrophe courbe. C'est justement pour ces cas-la
que le compteur du depot nomme le caractere fautif.

Detail verifie le 07/08/2026 et contre-intuitif : **`Ça` avec majuscule reste
en GSM**, `ça` en minuscule fait basculer tout le message. Seul le `Ç`
majuscule figure dans la table de base.

### 6. La timeline etait trouee sur les SMS SORTANTS — y compris les automatiques

**Verifie le 07/08/2026, deux mesures sur la production :**

```sql
SELECT count(*) FROM evenements_tasker WHERE evenement = 'sms_envoye';  -- 0
SELECT count(*) FROM interactions      WHERE type      = 'sms_envoye';  -- 0
```

**Tasker ne remonte pas ses envois.** n8n ne cree donc aucune interaction
`sms_envoye`, et `interactions` n'a jamais contenu la moindre trace d'un SMS
sortant.

#### Le diagnostic de depart etait trop optimiste

On cherchait a reparer : « les SMS que Jay envoie depuis son telephone
n'apparaissent nulle part ». La realite est plus large : **les SMS AUTOMATIQUES
du dispositif non plus.** Confirmation de commande, reponse aux appels
manques — aucun n'existait ailleurs que dans `sms_sortants`, une table de file
d'attente que rien n'affichait.

Autrement dit, la timeline montrait ce que le client envoie, et **rien** de ce
que CBDOO repond, ni a la main ni automatiquement.

**Verser `sms_sortants` dans la timeline repare donc plus que prevu.** Tous les
SMS sortants deviennent visibles, automatiques compris, sans qu'aucun workflow
ait ete touche.

#### Consequence pour le code : ne jamais filtrer sur envoye_le

`sms_sortants` etant la SEULE source, le filtre `WHERE envoye_le IS NULL` —
envisage tant que la question n'etait pas tranchee — **ferait disparaitre
chaque SMS au moment precis ou il part**. Le message resterait visible tant
qu'il attend, puis s'effacerait une fois envoye.

C'est la panne la plus difficile a remarquer qui soit : **elle ne se voit que
sur les messages qui ont REUSSI**. L'avertissement est ecrit a l'endroit exact,
dans `server.js`, avec les deux mesures et leur date.

Ce filtre ne redeviendrait pertinent que si Tasker se mettait un jour a
signaler ses envois. **Dans ce cas seulement**, et apres avoir refait les deux
mesures.

---

### 7. LA LACUNE SYMETRIQUE : les SMS RECUS remontent-ils ?

**VERIFIE LE 07/08/2026 : la lacune est confirmee, cas 2.**

```
 id   numero          recu_le       a_du_texte   a_une_interaction
 429  +33676975475  06/08 16:55     true         false
 423  +33610399167  06/08 10:52     true         false
 410  +33689861414  06/08 00:09     true         false
```

Les evenements arrivent normalises **et avec leur texte** : Tasker fait son
travail. C'est le workflow qui ne traite que les appels — son nom le disait,
« Appels vers interactions et taches ».

**La timeline etait donc trouee dans les DEUX sens.** La voie retenue est la
premiere du tableau ci-dessous — corriger la chaine, pas lire les evenements
bruts depuis l'appli.

**La specification complete est dans `infra/n8n-sms-recus.md`** : requete en
une instruction, emplacement, rattachement par `identifier_appelant()`,
idempotence a deux garde-fous, rattrapage de l'historique et verifications.
La modification est faite par l'humain, dans n8n.

Ce qui suit reste pour memoire du raisonnement.

Si les SMS sortants n'ont jamais donne d'interaction, rien ne garantit que les
entrants en donnent. La timeline serait alors trouee **dans les deux sens**, et
ce ne serait plus un sujet Lot 3 mais **Lot 2** : c'est la chaine
Tasker -> `evenements_tasker` -> `interactions` qui serait en cause, pas
l'appli.

#### La requete

```sql
-- Combien de chaque cote ?
SELECT
  (SELECT count(*) FROM evenements_tasker WHERE evenement = 'sms_recu') AS evenements,
  (SELECT count(*) FROM interactions      WHERE type      = 'sms_recu') AS interactions;

-- Et surtout : chaque evenement a-t-il produit une interaction ?
SELECT e.id, e.numero, e.recu_le,
       (e.texte IS NOT NULL) AS a_du_texte,
       EXISTS (SELECT 1 FROM interactions i
                WHERE i.source_evenement_id = e.id) AS a_une_interaction
  FROM evenements_tasker e
 WHERE e.evenement = 'sms_recu'
 ORDER BY e.recu_le DESC
 LIMIT 20;
```

#### Lire le resultat

| `evenements` | `interactions` | Diagnostic | A qui c'est |
|---|---|---|---|
| 0 | 0 | **Tasker ne signale pas non plus les SMS recus.** Le canal SMS est invisible dans les deux sens. La correction est dans les PROFILS TASKER, pas dans n8n | Lot 2, cote telephone |
| > 0 | 0 | Tasker signale, **n8n ne convertit pas**. Le workflow ne traite que les evenements d'appel | Lot 2, cote workflow |
| > 0 | > 0, mais `a_une_interaction` faux sur des lignes | Conversion partielle — chercher ce qui distingue les lignes ratees | Lot 2, cote workflow |
| > 0 | > 0, tout a vrai | **Rien a faire.** La timeline affiche deja les SMS recus | — |

#### Si la lacune est confirmee, deux voies

| Voie | Ce qu'elle fait | Cout |
|---|---|---|
| **Corriger la chaine Tasker/n8n** | Les SMS recus deviennent des interactions, comme les appels. Toute la suite du projet en beneficie | Touche les profils Tasker ou un workflow **en production** |
| **Lire `evenements_tasker` depuis l'appli**, comme on lit `sms_sortants` | Repare l'affichage sans toucher a la production, par symetrie avec ce qui vient d'etre fait pour les sortants | Une source de plus dans la timeline, et une deuxieme facon de representer un SMS — donc un risque de doublon le jour ou la chaine serait corrigee |

**Recommandation, sous reserve du resultat : la premiere.** L'argument est
celui du point 2 — l'information appartient a la donnee, pas a chaque ecran qui
la lit. Et contrairement aux SMS sortants, ou `sms_sortants` etait la seule
source possible, ici la table `interactions` existe et attend d'etre remplie :
son `CHECK` accepte deja `sms_recu`.

### 8. Autres points ouverts, documentes ailleurs

| Sujet | Ou |
|---|---|
| `crm_app` n'a aucun script : irrecuperable si le volume est perdu | `crm-postgres.md`, section 5 |
| Procedure de restauration non documentee, test du 30/07 non note | `crm-postgres.md`, section 6 |
| Base jetable du test du 30/07 peut-etre encore presente | `crm-postgres.md`, section 7.2 |
| `evenements_tasker` non purgee par `backup_crm.sh` | `crm-postgres.md`, section 7.3 |
| Aucune limitation du nombre de tentatives sur `/api/login` | `crm-session.md`, section 4 bis |
| Node local en 25.6.1 (fin de vie) contre 24.18.1 dans le conteneur | `build-et-deploiement.md`, section 5 |
| `version: "3.7"`, `SSL_EMAIL`, `api.insecure`, `WOO_CK`/`WOO_CS` residuels | corrections d'hygiene du compose, mises de cote |

---

## Cas reels valides

### Les gens qui ECRIVENT ne sont pas ceux qui COMMANDENT

**Verifie le 07/08/2026**, apres conversion des SMS recus en interactions :

```
 93 evenements convertis, 0 restant, 0 doublon
 24 numeros distincts
 24 numeros SANS FICHE CLIENT — soit la totalite
```

**Ce n'est pas un defaut, c'est une information metier**, et elle est
structurante : le 07 83 34 82 95 est un numero de SAV, pas un canal de vente.
Les gens qui y ecrivent posent une question avant d'acheter, ou reagissent a un
SMS automatique. Ceux qui commandent passent par la boutique, et c'est
WooCommerce qui cree leur fiche.

#### Ce que ce chiffre valide retroactivement

Trois decisions prises separement, chacune pour ses propres raisons, se
trouvent justifiees par ce constat :

| Decision | Ce que le chiffre en dit |
|---|---|
| **Afficher les taches sans fiche dans la file**, avec le numero en gros et la mention « Aucune fiche client » | Ce n'est pas un cas marginal a tolerer : c'est **le cas majoritaire** du canal SMS |
| **Creer une fiche depuis le formulaire de tache** | Le seul moyen de nommer ces 24 personnes. Sans lui, elles restent des numeros pour toujours |
| **La migration 001, `email` nullable** | Aucune de ces 24 personnes n'a donne d'adresse. Exiger un e-mail rendait leur fiche impossible |

Autrement dit : ce qui ressemblait a des precautions pour des cas rares
adresse en realite la majorite des echanges ecrits.

#### Ce que ca implique pour la suite

**Toute vue du canal SMS doit etre organisee par NUMERO, pas par client.**
Grouper par `client_id` masquerait la totalite des conversations d'aujourd'hui.
Le numero est aussi la cle stable : une interaction creee avant l'apparition
d'une fiche garde `client_id` nul et `numero_inconnu` renseigne — voir le
point 2 — alors que le numero, lui, ne change jamais.

### Numero etranger : le prefixe 33 ne doit pas etre retire

**Verifie le 03/08/2026** sur un numero polonais reel, `+48533910267`,
normalise correctement par n8n et retrouve par la recherche.

`suffixeTelephone()` dans `server.js` retire les caracteres non numeriques,
puis un `0` en tete s'il y en a un — **et rien d'autre**. Retirer aussi un
prefixe `33` aurait paru plus direct pour une base majoritairement francaise,
et aurait rendu ce numero introuvable.

Le schema l'annoncait deja : `clients.telephone_motif` accepte la valeur
`pays_hors_perimetre:XX`, donc les numeros etrangers etaient prevus. La donnee
reelle le confirme.

**Ne pas « optimiser » cette fonction en y ajoutant un traitement du 33.**
La regle est : normaliser la SAISIE par suppression, jamais par
interpretation. Ce qui n'est pas retire ne peut pas etre retire a tort.

### Duree nulle sur un appel manque

**Verifie le 03/08/2026** : trois appels manques affiches avec leur duree de
sonnerie — 112 s, 151 s, 212 s.

`vue_appels_tasker` ne calcule `duree` que si l'appel a ete decroche ; elle
vaut donc `NULL` sur un appel manque, et c'est `duree_sonnerie` qui porte
l'information. Le `EXTRACT(EPOCH FROM duree)::int` de la timeline rend `NULL`
sans erreur, et l'affichage omet simplement la mention.

Ce cas n'avait pas pu etre eprouve avant le deploiement, faute de base locale.
Il l'est desormais.

---

## Migration 007 (avis) JAMAIS JOUEE EN BASE — decouvert le 20/08/2026

`db/grants.sql` echoue sur `relation "public.avis" does not exist`. La
migration `db/migrations/007-avis.sql` est dans le depot, l'onglet Avis
est ecrit cote appli, **mais le SQL n'a jamais ete applique a
`crm_cbdoo`**. Le chantier Avis est donc a moitie livre : du code qui
nomme des tables absentes.

**Comment l'erreur a ete faite, parce qu'elle se refera :** l'etat de la
base a ete DEDUIT du depot — presence de `007-avis.sql`, mention de
`avis` dans `db/schema.sql`, onglet ecrit — au lieu d'etre MESURE par une
requete. Le depot dit ce qui a ete ecrit, jamais ce qui a ete joue. La
seule source de verite sur l'etat de la base est la base :

```sql
SELECT to_regclass('public.avis')  AS avis,
       to_regclass('public.colis') AS colis;
```

**Ce que ca bloque aujourd'hui :** `db/grants.sql` n'est pas rejouable
tant que 007 n'est pas jouee — donc `crm_web` n'a de droit ni sur `avis`,
ni sur `colis`, ni sur `vue_colis`. Sans consequence sur le chantier
livraison, qui tourne entierement en `crm_app` (n8n).

**Ce que ca bloque le jour venu :** l'onglet Avis en production, et le
futur onglet Transporteur.

**Ordre a respecter quand on le traitera :** `007-avis.sql`, puis
`grants.sql`, puis `verif-crm-web.sql`. Verifier avant si l'appli
deployee reference deja `avis` — si oui, elle est en panne sur cet onglet
depuis sa mise en ligne, et personne ne l'a vu.

**A traiter hors du chantier livraison.**

---

## Ouverture du filtre d'entree des commandes — 22/08/2026

**AVANT CETTE DATE, LE CRM NE VOYAIT PAS TOUTES LES COMMANDES.** Le noeud
« Decision primo » du workflow Lot 1 ne laissait entrer que :

```js
a_traiter = commandeRecente && (primo || clientDejaEnBase)
```

Autrement dit : la premiere commande d'un client, et les suivantes
uniquement si sa fiche existait deja. Un habitue qui n'etait jamais entre
n'entrait jamais. Mesure du 21/08/2026 : **43 `order.created` recus, 13
commandes creees.**

Depuis le 22/08/2026, la condition tombe : **toutes les commandes
recentes entrent.**

### Pourquoi

L'onglet Transporteur doit montrer TOUS les colis bloques, pas seulement
ceux des primo-clients. Or un colis sans fiche client est inutile : Jay
verrait le probleme sans avoir le numero pour appeler. Une vue complete
des colis impose une base complete.

### *** LA RUPTURE DE SERIE, POUR LE LOT 8 ***

**Tout indicateur qui compte des commandes ou des clients change de
population le 22/08/2026.** Ce n'est pas un accident de mesure, c'est un
changement de perimetre — et il faut le savoir avant de lire une courbe.

| | Avant le 22/08/2026 | Apres |
|---|---|---|
| Commandes en base | primo-clients + clients deja connus | **toutes** |
| Volume quotidien | ~13 | ~40 a 45 |
| Part de commandes `primo` | **artificiellement haute** | reelle |

**LE PIEGE A NOMMER : le taux de primo va CHUTER BRUTALEMENT le
22/08/2026, et ce n'est PAS un effondrement commercial.** C'est
l'inverse : avant, le denominateur excluait presque tous les non-primo,
donc le taux mesurait le filtre et non la clientele. Apres, il mesure la
clientele.

Un graphique « part de nouveaux clients » trace sur la periode entiere
montrera une falaise a cette date. **Elle est due au perimetre, pas au
commerce.** Tout indicateur du Lot 8 doit donc soit demarrer au
22/08/2026, soit afficher cette date comme une coupure explicite.

`commandes.primo` reste JUSTE des deux cotes : le noeud Lot 1 le calcule
depuis l'historique WooCommerce (`anterieures.length === 0` sur
`billing.email`), pas depuis la presence en base. Un habitue entre donc
avec `primo = false`, et les deux noeuds qui creent des taches de
bienvenue — livraison et filet J+7 — l'ignorent, chacun portant son
propre `AND cmd.primo`. **Ce qui change n'est pas la valeur du booleen,
c'est la population sur laquelle on le compte.**

### Ce que l'ouverture n'a PAS change

Verification exhaustive du 22/08/2026, avant la bascule : **rien dans le
CRM n'envoie quoi que ce soit a partir d'une commande.**

- `sms_sortants` est le seul canal sortant vers le client. Un seul INSERT
  dans tout le depot, `POST /api/sms`, derriere `exigerSession` : Jay qui
  tape un message. Releve des motifs : `appel_manque` 35 (declenche par
  un appel, pas par une commande), `manuel:...` 3, `test` 1. **Aucun
  envoi automatique sur commande.**
- Les SMS des Lots 4 et 5 (checkout, paiement, livraison) **n'existent
  pas** — hors perimetre.
- Zero trigger en base. `prochain_sms_a_envoyer()` distribue la file, elle
  ne la remplit pas.
- Les 20 routes d'ecriture du serveur exigent toutes une session.

### Ce qu'il faut surveiller maintenant

**Les fiches en double.** L'import Woo rapproche sur l'e-mail et rien
d'autre (voir le point dedie plus haut). Trois fois plus de fiches creees
par l'import, c'est trois fois plus d'occasions de collision avec une
fiche que Jay a creee a la main depuis un appel, sans adresse.
**Le compteur `numeros_partages` de `/api/sante` est le temoin** : il
vaut zero depuis le cadrage, et `CLAUDE.md` designe son passage a 1 comme
le seuil de l'ecran de fusion. Il va enfin servir.

**La lisibilite des ecrans de Jay.** Clients et Commandes triplent. C'est
le vrai cout de cette decision, et il est assume.
