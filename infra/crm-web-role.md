# Le mot de passe de `crm_web`

`db/grants.sql` cree le role et pose ses droits, **mais pas son mot de passe**.
Tant que cette procedure n'est pas faite, `crm_web` existe, possede exactement
les droits voulus, et **ne peut pas se connecter**. C'est l'etat normal entre
les deux.

Le secret ne passe **ni par le depot, ni par Claude**. Il n'existe qu'a deux
endroits : le gestionnaire de mots de passe, et `/root/.env` sur le VPS.

---

## 1. Generer le mot de passe — [MAC], gestionnaire de mots de passe

**32 caracteres minimum, uniquement des lettres et des chiffres.**

La restriction a l'alphanumerique n'est pas de la superstition : ce mot de passe
finira dans une URL de connexion, `postgres://crm_web:MOTDEPASSE@...`. Un `@`,
un `/`, un `#`, un `?` ou un `:` y sont des separateurs — il faudrait les
encoder en `%40`, `%2F`, etc. Un jour ou l'autre quelqu'un oubliera de le faire,
et le message d'erreur parlera d'un hote introuvable, jamais du mot de passe.
32 caracteres alphanumeriques, c'est deja bien plus d'entropie qu'il n'en faut.

L'entree du gestionnaire doit dire de quoi il s'agit : `crm_web — PostgreSQL
crm_cbdoo — VPS srv1048592`.

---

## 2. Poser le mot de passe — route recommandee, [VPS]

Il n'y a pas de `psql` sur le Mac, seulement DBeaver. La bonne route passe donc
par le VPS, dans le conteneur lui-meme.

**[VPS]** — ouvrir un psql interactif dans le conteneur :

```
docker exec -it crm-postgres psql -U postgres -d crm_cbdoo
```

Ce que fait chaque morceau :

- `exec -it` — `-i` garde l'entree ouverte, `-t` alloue un terminal. Les deux
  sont necessaires : `\password` doit pouvoir demander une saisie masquee. Sans
  `-it`, la commande rend la main aussitot sans rien demander.
- `crm-postgres` — le nom du conteneur, celui du releve d'inspection.
- `psql -U postgres` — le client est fourni par l'image `postgres:16`, rien a
  installer. La connexion se fait par la socket Unix **interne au conteneur**,
  jamais par le reseau.
- `-d crm_cbdoo` — sans ca, psql ouvrirait la base `postgres`, pas la bonne.

En principe aucun mot de passe n'est demande : sur la socket locale, l'image
officielle fait confiance a l'utilisateur du conteneur. Si l'invite en reclame
un malgre tout, c'est celui de `POSTGRES_PASSWORD`, dans `/root/.env`.

A l'invite `crm_cbdoo=#` :

```
\password crm_web
```

Il demande le mot de passe deux fois, sans rien afficher pendant la frappe.
Puis `\q` pour sortir.

**Pourquoi cette route et pas un `ALTER ROLE`** : `\password` calcule
l'empreinte SCRAM **du cote client** et n'envoie au serveur que l'empreinte. Le
mot de passe en clair ne traverse jamais la connexion, n'apparait dans aucun
journal PostgreSQL, et ne reste dans aucun historique. C'est la seule maniere de
poser un mot de passe sans en laisser une trace quelque part.

### Repli — DBeaver — [MAC]

Si le VPS est inaccessible, connecte en `postgres` sur `crm_cbdoo` :

```sql
ALTER ROLE crm_web PASSWORD 'le-mot-de-passe-en-clair';
```

Ca marche, et c'est plus rapide. Mais le mot de passe en clair part alors sur la
connexion, et **reste dans l'historique de requetes de DBeaver** sur le disque du
Mac. Si tu prends ce repli, vide l'historique juste apres : `Window` →
`Query Manager`, puis supprime l'entree. C'est un repli, pas un choix
equivalent.

> A ne jamais faire, quelle que soit la route : ecrire ce `ALTER ROLE` dans
> `db/grants.sql` ou dans n'importe quel fichier du depot. C'est precisement ce
> que la separation des deux fichiers evite.

---

## 2 bis. Le plafond de connexions — deux nombres lies

| Ou | Reglage | Valeur |
|---|---|---|
| Base, `db/grants.sql` | `ALTER ROLE crm_web CONNECTION LIMIT` | **10** |
| Appli, livrable 2 | `max` du pool `pg` | **5** |

**Pourquoi un plafond.** Si l'appli Node fuit ses connexions — un client jamais
relache dans une branche d'erreur, le bug le plus banal de `pg` — elle peut
consommer `max_connections` a elle seule. n8n ne joindrait plus la base, et on
perdrait des commandes WooCommerce a cause d'un bug dans l'ecran de Jay. Le
plafond rend ce scenario impossible : au-dela de 10, c'est l'appli qui est
refusee, et elle seule. La panne reste chez elle.

**Pourquoi 10 et 5, et pas 5 et 5.** La marge de 5 laisse la place a une session
`psql` de debogage pendant que l'appli tourne a plein. Sans elle, diagnostiquer
une fuite de connexions demanderait d'arreter l'appli — donc de perdre la panne
qu'on cherche a observer.

**Les deux nombres vont par paire. Si l'un bouge, l'autre doit bouger aussi**, en
gardant l'ecart de 5 :

- monter le pool a 8 sans toucher au plafond, et il ne reste plus que 2
  connexions de marge pour le debogage ;
- monter le plafond sans monter le pool ne sert a rien, le pool ne le remplira
  jamais ;
- descendre le plafond sous le pool, et l'appli prendra des refus de connexion
  en pleine journee, sous une forme peu parlante :
  `FATAL: too many connections for role "crm_web"`.

Le nombre 10 n'est ecrit qu'a un seul endroit, la section 1 bis de
`db/grants.sql`. Le nombre 5 le sera de meme cote appli.

### Le redeploiement est le moment ou la marge disparait — A TRAITER AU LIVRABLE 2

10 pour un pool de 5, c'est confortable en regime etabli. Ca ne l'est plus a
l'instant du redeploiement.

Si l'ancien processus est tue brutalement, ses 5 connexions ne sont pas
liberees a l'instant meme ou le nouveau en ouvre 5. Les deux series se
recouvrent : **5 + 5 = 10, exactement le plafond**. Le redeploiement echoue
alors sur `FATAL: too many connections for role "crm_web"` — et comme le
recouvrement depend d'un enchainement de millisecondes qu'on ne controle pas,
l'echec est **intermittent**. Il tombera une fois sur cinq, jamais quand on
l'observe, et ne ressemblera a rien de connu.

**Le correctif est cote appli, pas cote base : un gestionnaire `SIGTERM` qui
appelle `pool.end()` avant de sortir.** A implementer au livrable 2, avec un
renvoi vers cette section.

Le detail qui rend le correctif necessaire plutot que decoratif : quand Docker
arrete un conteneur, il envoie `SIGTERM`, puis attend le delai de grace — 10
secondes par defaut — avant de passer a `SIGKILL`. Sans gestionnaire, on s'en
remet a ce que le noyau ferme les sockets et a ce que PostgreSQL s'en apercoive.
C'est en general rapide, et c'est bien la le probleme : *en general*. Avec
`pool.end()`, la liberation est explicite, immediate, et ne depend plus du
moment ou l'ancien conteneur meurt.

**On ne monte PAS le plafond a 15.** Ce serait masquer le probleme : le
recouvrement existerait toujours, on ne le verrait simplement plus. Et le jour
ou l'appli fuira vraiment ses connexions, la fuite aurait 10 places pour
s'installer avant de se signaler, au lieu de 5.

### Controle en temps reel

`db/verif-crm-web.sql`, requete 5 pour le plafond, requete 5 bis pour les
connexions ouvertes. Si le compte depasse durablement 5, l'appli fuit.

---

## 3. Ou vit le mot de passe ensuite — [VPS]

Dans `/root/.env`, sur le VPS, sous la forme d'une URL de connexion complete :

```
CRM_DATABASE_URL=postgres://crm_web:LE_MOT_DE_PASSE@crm-postgres:5432/crm_cbdoo
```

Trois precisions :

- **`crm-postgres`** est le nom du conteneur, resolu par Docker sur le reseau
  `root_default`. Ce n'est pas `localhost` : depuis le conteneur de l'appli,
  `localhost` designerait l'appli elle-meme.
- **Le port 5432 est l'interne**, celui du reseau Docker. Le `127.0.0.1:5432`
  publie sur l'hote ne sert qu'a DBeaver via un tunnel, il n'est pas emprunte
  ici et ne doit jamais etre expose.
- **Le prefixe `CRM_`** evite toute collision avec les variables de n8n deja
  presentes dans ce meme `.env`.

`/root/.env` n'est jamais versionne. Le depot contient `.env.example`, avec la
liste des variables et des valeurs factices.

---

## 4. Verifier — connexion REELLE en crm_web — [VPS]

`db/verif-crm-web.sql` interroge le catalogue : il dit ce que les droits
**autorisent**. Il ne dit ni si `pg_hba.conf` accepte la connexion, ni si le mot
de passe fonctionne. **Ce sont trois pannes distinctes**, et les deux dernieres
ne se voient qu'en se connectant pour de vrai.

**[VPS]** — se connecter comme le fera l'appli, depuis un conteneur jetable
place sur le meme reseau :

```
docker run --rm -it --network root_default postgres:16 psql -h crm-postgres -U crm_web -d crm_cbdoo
```

- `--rm` : le conteneur disparait a la sortie.
- `--network root_default` : indispensable. Sans lui, le nom `crm-postgres` ne
  se resout pas — c'est exactement le chemin que prendra l'appli.
- `-h crm-postgres` : par le reseau, pas par la socket. C'est ce trajet-la qui
  passe par `pg_hba.conf`, donc c'est celui qu'il faut eprouver.
- Le mot de passe est demande a l'invite : il ne passe pas par la ligne de
  commande, ou il serait visible dans `ps` et dans l'historique du shell.

Trois preuves a enchainer a l'invite. Noter d'abord le prompt `crm_cbdoo=>` :
le `>` au lieu du `#` signale qu'on n'est pas superutilisateur.

**Preuve 1 — la connexion aboutit et l'identite est la bonne :**

```sql
SELECT current_user, current_database(), inet_server_addr() AS via_reseau;
```

Attendu : `crm_web | crm_cbdoo`, et une adresse IP non nulle qui confirme qu'on
est bien passe par le reseau.

**Preuve 2 — la lecture passe :**

```sql
SELECT count(*) AS nb_clients FROM clients;
```

Attendu : un nombre. S'il tombe `permission denied for table clients`,
`db/grants.sql` n'a pas ete joue, ou pas sur la bonne base.

**Preuve 3 — la suppression est refusee, sans toucher aux donnees :**

```sql
BEGIN;
DELETE FROM clients WHERE id = -1;
ROLLBACK;
```

Attendu, immediatement :

```
ERROR:  permission denied for table clients
```

**Pourquoi ce test ne peut rien casser, deux garde-fous independants :**

1. `id = -1` ne peut correspondre a aucune ligne : la sequence part de 1 et
   n'emet jamais de valeur negative. Et surtout, PostgreSQL verifie les droits
   **avant** d'evaluer la clause `WHERE` — l'erreur tombe donc avant qu'une
   seule ligne ne soit examinee. C'est ce qui rend la preuve valable : le refus
   porte sur le droit, pas sur l'absence de lignes.
2. Le `BEGIN` / `ROLLBACK` enveloppe malgre tout l'operation. Si le droit avait
   ete accorde par erreur — le cas meme que ce test cherche a exclure — la
   suppression serait annulee.

Le `ROLLBACK` est a passer meme apres l'erreur : la transaction reste ouverte en
etat avorte tant qu'on ne la ferme pas, et psql refusera toute requete suivante
avec `current transaction is aborted`. Puis `\q`.

**Ce que prouve l'enchainement des trois :** `pg_hba` accepte, le mot de passe
est bon, les droits de lecture sont poses, et le `DELETE` est hors de portee.
Le controle complet droit par droit reste `db/verif-crm-web.sql`, a jouer en
`postgres`.

> Si la connexion est refusee avec un message mentionnant `pg_hba.conf`, ne
> modifie rien : signale-le. La configuration d'authentification du conteneur
> n'a pas ete relevee, et elle se corrige proprement plutot qu'a tatons.
>
> Si le message est `FATAL: too many connections for role "crm_web"`, ce n'est
> pas une panne d'authentification : le plafond de 10 est atteint, l'appli fuit
> ses connexions. Voir la section 2 bis.

---

## 5. Changer le mot de passe plus tard

1. Generer le nouveau dans le gestionnaire — [MAC]
2. Rejouer l'etape 2 — [VPS] ou [MAC]
3. Mettre a jour `CRM_DATABASE_URL` dans `/root/.env` — [VPS]
4. Recreer le seul conteneur du CRM pour qu'il relise la variable — [VPS]

Les connexions deja ouvertes continuent de fonctionner : PostgreSQL ne verifie
le mot de passe qu'a l'ouverture. L'appli ne tombera donc pas a l'instant du
changement, mais a sa premiere reconnexion. Fais-le a un moment choisi, pas un
vendredi soir.

Rejouer `db/grants.sql` a ce moment-la est inutile et sans risque : le fichier
ne contient aucune instruction `PASSWORD`, et son bloc `DO` ne recree pas un
role existant.
