# La session de Jay — mot de passe et cookie

Un seul utilisateur, **pas d'identifiant**, pas de table de sessions. Deux
variables suffisent, toutes deux dans `/root/.env` sur le VPS :

| Variable | Ce que c'est | Ou elle se fabrique |
|---|---|---|
| `CRM_PASSWORD_HASH` | Empreinte argon2id du mot de passe de Jay | Sur le Mac, `node outils/generer-hash-argon2.js` |
| `CRM_SESSION_SECRET` | Cle qui signe le cookie de session | `openssl rand -hex 32` |

Ni inscription, ni recuperation, ni « mot de passe oublie ». Le mot de passe
vit dans le gestionnaire de mots de passe, et nulle part ailleurs.

---

## 1. Le mot de passe

### Le generer — [MAC]

```
node outils/generer-hash-argon2.js
```

Le mot de passe est saisi masque et **ne quitte jamais le Mac**. Seule
l'empreinte est affichee : elle est faite pour etre stockee en clair, c'est
tout son objet.

Prends le mot de passe dans le gestionnaire, ne l'invente pas a l'invite. Il
n'y a pas d'identifiant : **ce mot de passe seul est l'acces a la fiche de
tous les clients.**

### LE PIEGE DU CARACTERE `$`

Une empreinte argon2id ressemble a :

```
$argon2id$v=19$m=19456,t=2,p=1$c2VsLi4u$aGFzaC4uLg
```

Elle contient des `$`. Or **Docker Compose fait de la substitution de
variables sur le fichier `.env`** : sans protection, `$v`, `$m` et `$p`
seraient remplaces par du vide et l'empreinte arriverait tronquee dans le
conteneur.

### LA PARADE : DOUBLER LES `$` — verifiee en production le 03/08/2026

**Un fichier `env_file:` n'echappe PAS a la substitution.** C'est le point sur
lequel ce document se trompait : Compose applique la substitution de variables
**aussi** aux fichiers designes par `env_file:`, pas seulement au `.env` du
repertoire de projet. Passer par un fichier dedie change qui voit quels
secrets — ce qui reste un bon motif — mais ne resout rien du probleme des `$`.

La seule parade qui fonctionne est le **doublement** : `$$` que Compose reduit
a un seul `$` au moment de transmettre la variable au conteneur.

```
CRM_PASSWORD_HASH=$$argon2id$$v=19$$m=19456,t=2,p=1$$c2VsLi4u$$aGFzaC4uLg
```

Tous les `$` sont doubles, y compris ceux qui separent le sel et l'empreinte.
`node outils/generer-hash-argon2.js` produit directement la ligne sous cette
forme : elle se colle telle quelle, sans retouche.

C'est aussi pour cette raison que `CRM_DATABASE_URL` n'a jamais eu ce
probleme : le mot de passe de `crm_web` a ete impose en 32 caracteres
**alphanumeriques stricts**, donc sans `$`. Ce n'etait pas de la coquetterie.

### Verifier ce qui est REELLEMENT arrive dans le conteneur — [VPS]

```
docker compose exec crm node -e "console.log(process.env.CRM_PASSWORD_HASH?.slice(0,10))"
```

Attendu, exactement : `$argon2id$` — avec **un seul** `$` a chaque position.

Trois lectures possibles :

| Sortie | Diagnostic |
|---|---|
| `$argon2id$` | correct, le doublement a ete reduit comme prevu |
| `$$argon2id` | les `$` doubles n'ont PAS ete reduits : la substitution ne s'applique pas ici, retirer le doublement |
| `argon2idv=19` ou vide | les `$` simples ont ete manges : appliquer le doublement |

L'appli refuse de demarrer dans les deux cas fautifs, le probleme se voit donc
dans les journaux avant d'atteindre Jay.

### L'appli refuse de demarrer si l'empreinte est abimee

Le controle est au demarrage, pas a la connexion. Une empreinte qui ne
commence pas par `$argon2id$` provoque une sortie en code 1, avec le message
qui nomme les deux causes possibles. Le conteneur redemarre alors en boucle :
la panne est visible dans `docker compose logs crm`, et **jamais decouverte
par Jay devant un ecran de connexion qui refuse son mot de passe.**

Verifie en local le 01/08/2026 sur les trois cas : empreinte absente,
empreinte amputee de ses `$`, et mot de passe en clair colle a la place de
l'empreinte. Les trois sont attrapes.

### Les parametres argon2id, et pourquoi ils ne sont pas plus eleves

`m=19456` Kio, `t=2`, `p=1` — la ligne de base recommandee par l'OWASP.
Environ 20 ms par verification.

Monter `memoryCost` durcirait le cassage **hors ligne** de l'empreinte. Mais
pour l'obtenir, il faut avoir lu `/root/.env` — et qui lit ce fichier y trouve
aussi `CRM_DATABASE_URL`, donc la base entiere. L'empreinte n'est pas le
tresor.

En face, chaque Mio est consomme **par tentative de connexion** sur un service
expose. Monter ce parametre aggraverait la seule attaque reellement
disponible : la saturation memoire — cantonnee par la limite de la section 4,
mais pas empechee.

---

## 2. Le cookie de session

| Attribut | Valeur | Raison |
|---|---|---|
| Nom | `crm_session` | plus `crm_session.sig`, la signature |
| `HttpOnly` | oui | inaccessible au JavaScript de la page |
| `Secure` | **en production seulement** | voir ci-dessous |
| `SameSite` | `Lax` | pas envoye depuis un autre site |
| Duree | 30 jours **glissants** | renouvele au plus une fois par jour |

### Ce que le cookie contient, et pourquoi ce n'est pas grave

Le cookie est **signe, pas chiffre**. Son contenu se lit :

```json
{"ouvert":true,"vu":1785573520053}
```

C'est tout. Aucun secret, aucune donnee client, pas meme le mot de passe
hache. La signature `crm_session.sig` empeche de le **fabriquer**, ce qui est
la seule chose qui compte ici. Voir ce contenu en clair dans les outils du
navigateur est normal.

### `Secure` depend de l'environnement, et c'est le seul endroit

En production, `NODE_ENV=production` est pose par le `Dockerfile` et le cookie
est `Secure`. En developpement sur le Mac, on sert en `http://localhost` : un
cookie `Secure` y serait non seulement refuse par le navigateur, mais le
paquet `cookies` **leverait une exception** avant meme de l'envoyer.

### Pourquoi `app.set('trust proxy', 1)` est indispensable

Traefik termine le TLS et parle au conteneur en HTTP clair. Le paquet
`cookies` decide d'accepter un cookie `Secure` ainsi :

```js
var secure = this.secure === undefined
  ? req.protocol === 'https' || isRequestEncrypted(req)
  : Boolean(this.secure)
```

`isRequestEncrypted()` lit la socket brute, qui n'est pas chiffree ici. Reste
`req.protocol`, le getter d'Express, qui ne vaut `'https'` **que si
`trust proxy` est pose** — il lit alors `X-Forwarded-Proto`, envoye par
Traefik.

**Sans cette ligne, la connexion echouerait en production avec
« Cannot send secure cookie over unencrypted connection », et fonctionnerait
parfaitement en developpement.** C'est le pire genre de panne.

La valeur `1` signifie « un seul intermediaire de confiance » : Traefik, seul
a joindre ce conteneur puisqu'aucun port n'est publie sur l'hote.

---

## 3. Deconnecter Jay, ou revoquer une session

`POST /api/logout` efface le cookie du navigateur courant. **Ca ne revoque pas
le cookie**, qui resterait utilisable par quiconque en detiendrait une copie
jusqu'a son expiration.

**La seule revocation reelle est la rotation de `CRM_SESSION_SECRET`.** Il n'y
a pas de table a vider, pas de session a tuer : c'est la contrepartie assumee
d'une session sans etat cote serveur.

Rotation — [VPS] :

1. Produire la nouvelle cle : `openssl rand -hex 32`
2. Remplacer `CRM_SESSION_SECRET` dans `/root/.env`
3. `docker compose up -d crm` — recree le seul conteneur du CRM

Effet immediat : **toutes les sessions tombent**, Jay compris. Il se
reconnecte avec son mot de passe, qui n'a pas change.

A faire sans hesiter si un doute existe sur un poste ou un navigateur.

---

## 4. La limite memoire du conteneur — EN PLACE

`POST /api/login` n'a aucun garde-fou contre les tentatives repetees, et
**chaque verification argon2id en cours reserve 19 Mio**. Des requetes
concurrentes sur cette route consomment donc la memoire du conteneur
proportionnellement, sur un VPS qui heberge neuf conteneurs dont
`crm-postgres` et n8n.

Sans limite, c'est le **tueur de memoire du noyau** qui choisit sa victime, et
il ne choisit pas le fautif : il vise le plus gros consommateur. PostgreSQL et
n8n sont d'excellents candidats. Une attaque triviale sur l'ecran de connexion
de Jay pourrait donc arreter la base et faire perdre des commandes
WooCommerce.

Avec une limite, **le conteneur du CRM meurt seul, et redemarre seul**.

### Les lignes, dans le bloc `crm` de `/root/docker-compose.yml`

```yaml
    mem_limit: 512m
    memswap_limit: 512m
```

**Pourquoi 512 Mio.** L'arithmetique, plutot qu'un chiffre rond :

| Poste | Memoire |
|---|---|
| Node au repos : Express, pg, service des fichiers statiques | ~80 Mio |
| Une verification argon2id | 19 Mio |
| Marge pour le ramasse-miettes et les pics transitoires | ~100 Mio |

512 Mio laissent donc de la place a une vingtaine de connexions simultanees
avant l'arret — tres au-dela de l'usage d'un utilisateur unique — tout en
cantonnant les degats a 512 Mio sur les 8 Gio de la machine. Les neuf autres
conteneurs gardent 7,5 Gio quoi qu'il arrive.

**Pourquoi `memswap_limit` a la MEME valeur.** C'est le detail qui fait la
difference entre une limite qui protege et une limite decorative.
`memswap_limit` designe le total memoire + swap. **Laisse absent, Docker le
fixe au double de `mem_limit`** : le conteneur pourrait alors consommer
512 Mio de swap en plus. Il ne serait pas arrete, il **ramerait** — et le
swap, lui, est partage avec toute la machine. On obtiendrait le pire des deux
mondes : le CRM survit en agonisant et sature les entrees/sorties de
`crm-postgres`.

En posant la meme valeur, le conteneur n'a **aucun acces au swap** : il est
arrete net. Un arret franc et contenu vaut mieux qu'un ralentissement
generalise.

`restart: always` etant deja dans le bloc, le conteneur redemarre seul apres
un arret pour depassement.

### `mem_limit` ou `deploy.resources.limits` ?

Le fichier porte encore `version: "3.7"` en tete. **Docker Compose v2 ignore
entierement ce champ** — c'est la source de l'avertissement d'obsolescence — et
applique la Compose Specification, qui accepte `mem_limit`. La restriction
historique qui rendait `mem_limit` inoperant ne valait que pour
`docker stack deploy`, en mode Swarm, qui n'est pas utilise ici.

**Cela n'a pas ete eprouve sur la version de Compose du VPS.** La verification
ci-dessous n'est donc pas facultative — [VPS] :

```
docker inspect crm-cbdoo --format 'memoire={{.HostConfig.Memory}} swap={{.HostConfig.MemorySwap}}'
```

Attendu : `memoire=536870912 swap=536870912`.
**`memoire=0` signifie qu'aucune limite n'est appliquee.** Dans ce cas
seulement, remplacer les deux lignes par :

```yaml
    deploy:
      resources:
        limits:
          memory: 512m
```

puis reverifier avec la meme commande.

### Savoir qu'un arret pour depassement a eu lieu

```
docker inspect crm-cbdoo --format '{{.State.OOMKilled}} redemarrages={{.RestartCount}}'
```

`true` signale un depassement. Un `RestartCount` qui grimpe sans que Jay ne se
plaigne de rien est le signe d'une attaque en cours sur `/api/login`.

---

## 4 bis. Point ouvert — la force brute reste possible

**A consigner, pas a traiter dans l'etape 0.**

**La limite memoire cantonne les degats, elle n'empeche pas l'attaque.** Elle
garantit que le CRM tombe seul au lieu d'emporter la base ; elle ne ralentit
en rien quelqu'un qui essaie des mots de passe.

Une verification argon2id prend environ 20 ms, soit une cinquantaine de
tentatives par seconde et par connexion. C'est derisoire face a un mot de
passe long tire d'un gestionnaire, et tout a fait suffisant face a un mot de
passe court choisi de tete. **La protection contre la force brute repose donc
entierement sur la qualite du mot de passe.** C'est une raison de plus de le
prendre dans le gestionnaire et de ne jamais l'inventer a l'invite.

La parade manquante est une limitation du nombre de tentatives par adresse,
dans l'appli. Elle demande du code et une decision : que faire d'une adresse
bloquee, combien de temps, et comment ne pas s'enfermer dehors soi-meme. **A
trancher a froid, hors etape 0.**

---

## 5. Ce que l'appli ecrit sur le poste de Jay

Depuis l'etape 2, l'appli conserve des **brouillons de note** dans le
`localStorage` du navigateur, sous les cles `crm-brouillon-note-<id>`.

### Ce qu'ils contiennent

Le texte que Jay est en train de taper apres un appel : **des donnees clients
en clair, sur le disque du poste**. Ce n'est pas chiffre, et ca n'a pas a
l'etre — le poste est le sien, et le navigateur y est deja connecte a
l'application avec un cookie de 30 jours.

### Pourquoi ils existent

Jay vient de raccrocher et tape trois lignes. Sans brouillon, elles
disparaissent si l'enregistrement echoue, si la session a expire, s'il ferme
l'onglet par reflexe, ou si le navigateur plante. **Une note perdue est
invisible et definitive** : personne ne saura jamais qu'elle a existe.

### Quand ils sont effaces

| Evenement | Brouillon efface ? |
|---|---|
| La note est enregistree avec succes | **oui**, immediatement |
| Jay clique « Se deconnecter » | **oui**, tous les brouillons |
| L'enregistrement echoue | non — c'est tout l'interet |
| La session expire | non — le texte doit survivre a la reconnexion |
| Rechargement, fermeture d'onglet, plantage | non |

La deconnexion explicite est traitee comme un geste par lequel Jay dit qu'il
quitte le poste. L'expiration de session, elle, ne veut rien dire de tel :
elle arrive toute seule, souvent au mauvais moment.

### Ce qui n'est PAS conserve sur le poste

Ni mot de passe, ni empreinte, ni donnee de commande, ni contenu de fiche. Le
cookie de session lui-meme ne contient que `{"ouvert":true,"vu":...}` —
section 2. Seul le brouillon en cours de saisie est stocke.

### A ne pas « corriger »

`src/brouillon.js` porte un avertissement en tete. La restriction habituelle
sur `localStorage` vise les artefacts executes en bac a sable, ou l'API
n'existe pas. **Elle ne s'applique pas ici** : cette appli tourne sur son
propre domaine, dans un vrai navigateur. Retirer `localStorage` de ce fichier
retirerait la seule protection contre la perte d'une note.

---

## 6. Recapitulatif des controles au demarrage

L'appli sort en **code 1**, sans servir une seule requete, si :

- `CRM_DATABASE_URL` est absente ou vide
- `CRM_SESSION_SECRET` est absente ou fait moins de 32 caracteres
- `CRM_PASSWORD_HASH` est absente ou ne commence pas par `$argon2id$`

Une **base injoignable** ne fait PAS sortir l'appli : elle reste debout, sert
l'interface, et le signale dans `/api/sante` avec `base_joignable: false`.
Deux pannes de nature differente, deux traitements differents — le detail est
commente dans `server.js`.
