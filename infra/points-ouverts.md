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

### 2. Autres points ouverts, documentes ailleurs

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
