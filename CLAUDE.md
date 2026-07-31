# CRM SAV CBDOO — appli de Jay (Lot 3)

Ce fichier fige des décisions déjà prises. **Ne les rediscute pas, ne réinvente pas
d'architecture.** Si quelque chose ici te paraît faux, dis-le et attends une réponse.

---

## 1. Ce qu'on construit

Une appli web unique pour Jay, le SAV de CBDOO. Un seul utilisateur.
Environ 15 nouveaux clients par jour. Aucun enjeu de performance.

Jay ne doit **jamais** voir la base ni un outil technique.

Cible : navigateur Chrome, **priorité PC**, mobile plus tard.
Pas de mode hors connexion.

---

## 2. Infrastructure existante — NE PAS Y TOUCHER

Tout ci-dessous tourne en production et fonctionne. Les Lots 1 et 2 sont livrés.

| Élément | Valeur |
|---|---|
| VPS | Hostinger KVM 2, 8 Go, Ubuntu. Hôte `srv1048592.hstgr.cloud` |
| Base | PostgreSQL 16, conteneur `crm-postgres`, base `crm_cbdoo` |
| Port 5432 | lié à `127.0.0.1` — **ne jamais l'exposer sur Internet** |
| Réseau Docker | `root_default` — on joint la base par le nom d'hôte `crm-postgres` |
| n8n | conteneur `root-n8n-1`, 5 workflows en production |
| Traefik | `root-traefik-1`, ports 80/443, résolveur ACME `mytlschallenge` |
| Compose | `/root/docker-compose.yml` (contient traefik, n8n, gotenberg) |
| Secrets | `/root/.env` sur le VPS |

**`crm-postgres` n'est pas dans le compose.** Il a été créé à la main par `docker run`.
C'est volontaire pour l'instant : ça le met à l'abri de toute manipulation du compose.
Ne propose pas de l'y rapatrier.

**Le VPS héberge aussi** evolution-api (WhatsApp), crawl4ai et gotenberg, sans rapport
avec le CRM. Ne les touche pas.

### Règles absolues

1. **Zéro coût récurrent ajouté.** Aucun service payant, aucun abonnement. Le VPS est
   déjà payé, un conteneur de plus coûte zéro.
2. **Jamais d'identifiants PostgreSQL côté navigateur.**
3. **Ne jamais réouvrir le port 5432.**
4. **Jamais de `docker run` sans `--network root_default`** sur ce VPS : sans ça, le
   conteneur atterrit sur le réseau `bridge` par défaut et devient joignable par
   n'importe quel autre conteneur qui s'y trouve.
5. Tu tournes **sur le Mac, dans ce dépôt**. Tu ne te connectes jamais en SSH au VPS.
   Quand une commande doit être passée sur le VPS, tu l'écris et l'humain la colle
   lui-même, en sachant ce qu'elle fait.

---

## 3. Architecture retenue

**Un seul conteneur** qui sert à la fois l'API JSON et l'appli React compilée.
Pas de backend d'un côté et de front de l'autre.

Conséquences voulues : une seule origine (pas de CORS), une seule route Traefik, un seul
certificat, une seule chose à redémarrer.

- Node LTS (**fige la version exacte** dans le `Dockerfile` et le `package.json`)
- **Express** pour l'API
- **`pg`** en direct, **pas d'ORM**
- **React + Vite** pour l'appli, build statique servi par Express
- Dockerfile multi-étapes : build Vite, puis image d'exécution minimale
- Le service est ajouté à `/root/docker-compose.yml`, réseau `root_default`,
  labels Traefik, domaine `crm.cbdoo.fr` (DNS administré par l'équipe)

### Pourquoi pas autre chose

Ces pistes ont été examinées et écartées. Ne les repropose pas.

- **Webhooks n8n en guise d'API** : 15 à 25 endpoints construits à la souris, sans
  versionnement ni diff, session à bricoler dans des nœuds Code, données clients
  journalisées dans l'historique d'exécutions, et couplage de l'appli aux montées de
  version n8n — alors qu'on a justement cloisonné les workflows pour éviter ça.
- **PostgREST** : authentification par rôles PG et RLS, trop difficile à déboguer seul.
- **Supabase auto-hébergé** : huit conteneurs de plus sur une machine qui en a déjà neuf.

### Règle de code non négociable

**Toutes les requêtes SQL sont paramétrées (`$1, $2, …`). Jamais de concaténation de
chaînes.** Les workflows n8n concatènent avec une fonction d'échappement maison ; c'est
audité et sain là-bas, mais n8n ne reçoit pas de saisies de formulaire. L'appli, si.

---

## 4. Base de données

Le dump du schéma est dans `db/schema.sql`. **Lis-le avant d'écrire la moindre requête.**

11 tables, 3 vues, 2 fonctions. Toutes détenues par `postgres`.

`clients`, `commandes`, `lignes_commande`, `interactions`, `taches`, `renvois`,
`retours`, `demandes_chronopost`, `evenements_woo`, `evenements_tasker`, `sms_sortants`.

Vues : `vue_appels_tasker`, `vue_appels_rattaches`, `vue_crm`.
Fonctions : `identifier_appelant(text)`, `prochain_sms_a_envoyer()`.

### Rôles

- `postgres` — propriétaire de tout. N'est pas utilisé par les applications.
- `crm_app` — utilisé par n8n. A tous les droits sur toutes les tables. **Ne le modifie
  pas, ne le réutilise pas pour l'appli.**
- `crm_web` — **à créer**, c'est le rôle de l'appli.

`crm_web` reçoit, dans `db/grants.sql` :

- `SELECT` sur les 11 tables et les 3 vues
- `INSERT, UPDATE` sur `clients`, `taches`, `interactions`
- `INSERT` seul sur `sms_sortants` (n8n gère `pris_le` et `envoye_le`)
- `USAGE` sur les séquences correspondantes
- **aucun `DELETE`, nulle part**

`grants.sql` doit être **rejouable sans effet de bord**. Aucune règle
`ALTER DEFAULT PRIVILEGES` n'est posée pour `crm_web` : c'est délibéré, il ne reçoit que
ce qu'on lui accorde explicitement. Toute migration créant un objet doit donc être
suivie d'un rejeu de `grants.sql`.

Si une fonction `SECURITY DEFINER` est créée un jour : `EXECUTE` est accordé à `PUBLIC`
par défaut en PostgreSQL. Il faut `REVOKE ... FROM PUBLIC` puis `GRANT ... TO crm_web`.

### Pièges vérifiés dans les données — à respecter

**Clés étrangères hétérogènes.** `interactions`, `taches` et `retours` sont en
`ON DELETE CASCADE` ; `commandes` et `renvois` en `ON DELETE SET NULL`. Une suppression
de fiche client détruit donc silencieusement les unes et orpheline les autres.
**L'appli n'a aucun droit `DELETE`, et c'est pour cette raison.**

**Index d'idempotence.** `uq_interactions_source (source_evenement_id, COALESCE(client_id,0))`
et son jumeau sur `taches`. Toute réaffectation de `client_id` sur ces tables entre en
collision avec eux. Sujet reporté, pas d'écran de fusion dans ce lot.

**`clients.email` est UNIQUE et NOT NULL.** Jay ne peut donc pas créer une fiche depuis
un numéro inconnu sans adresse. Migration à prévoir pour rendre la colonne nullable
(plusieurs NULL sont autorisés dans un index UNIQUE en PostgreSQL). **Ne la fais pas
sans validation explicite.**

**`interactions.type`** accepte 9 valeurs : `appel_entrant`, `appel_sortant`,
`appel_manque`, `sms_recu`, `sms_envoye`, `mail_recu`, `mail_envoye`, `chat`,
**`note_vocale`**. La note de Jay après un appel utilise `note_vocale`.

**`taches.type`** n'a aucune contrainte, c'est du texte libre.
`taches.statut` ∈ `a_faire` | `fait` seulement — il n'y a pas d'état intermédiaire.

**`commandes.statut`** n'a pas de `CHECK`. Valeurs observées : `completed`, `on-hold`,
`wait-transfert`, `failed`, `cancelled`. `wait-transfert` est un statut personnalisé.
**Un statut inconnu doit s'afficher brut, en style neutre, sans jamais casser l'écran.**

**Téléphones stockés en E.164** (`+33642187703`). Le formatage lisible
(`06 42 18 77 03`) se fait à l'affichage, côté appli, jamais en base.

**`maj_le` n'a aucun trigger.** Toute écriture doit poser `maj_le = now()` elle-même.

### Le canal SMS — trois pièges

L'envoi de SMS n'est pas direct : l'appli insère dans `sms_sortants`, et Tasker vient
chercher la file toutes les 2 minutes. Un SMS part donc avec du retard, par conception.

1. **`uq_sms_numero_motif_jour (numero, motif, date)`** : deux SMS au même numéro le même
   jour avec le même `motif` — le second est avalé en silence. Tout SMS manuel doit
   porter un motif unique, du type `manuel:<horodatage>`.
2. **Le séparateur est `|`.** Le canal transmet `id|numero|texte` en texte brut à Tasker.
   **Un texte contenant `|` casse l'envoi.** L'API doit le refuser en entrée.
3. **`prochain_sms_a_envoyer()` ne sert rien entre 21h et 8h** (heure de Paris), et
   abandonne après 3 tentatives sans renseigner `erreur`. Les deux cas doivent être
   **visibles dans l'appli** : un SMS écrit à 21h qui partira demain matin, et un SMS
   mort au bout de 3 essais.

Contrainte de format : SMS en 1 segment, pas d'émoji, apostrophes droites.
`é` et `à` passent en alphabet GSM ; `î ï â ê ô û` et le `ç` minuscule font basculer tout
le message en Unicode et abaissent la limite de 160 à 70 caractères.

---

## 5. Les routes

Tout sous `/api`. Le reste du conteneur sert l'appli compilée.

**Session** — un seul utilisateur, pas de table. Hash argon2 dans `.env`, cookie de
session signé, `HttpOnly` + `Secure` + `SameSite=Lax`. Ni inscription, ni récupération.
- `POST /api/login`
- `POST /api/logout`

**File du jour**
- `GET /api/file-du-jour` — tâches `a_faire`, triées priorité puis `cree_le`, jointes
  client et commande, **y compris celles à `numero_inconnu`**
- `POST /api/taches`
- `PATCH /api/taches/:id`

**Clients**
- `GET /api/clients?q=` — recherche nom / email / téléphone
- `GET /api/clients/:id` — fiche + commandes + lignes + timeline
- `PATCH /api/clients/:id` — `note_sav`, `aime`, `evite`
- `POST /api/clients`

**Commandes**
- `GET /api/commandes`
- `GET /api/commandes/:id`

**Téléphone**
- `GET /api/appels` — lit `vue_appels_rattaches`
- `POST /api/clients/:id/note` — crée une `interactions` de type `note_vocale`
- `GET /api/clients/:id/sms`
- `POST /api/sms`
- `GET /api/sms/:id`

**Santé** — `GET /api/sante` : dernier événement Tasker reçu, SMS en attente, SMS bloqués
à 3 tentatives, dernière commande Woo, **nombre de numéros partagés par plusieurs fiches**
(zéro aujourd'hui ; le jour où ça passe à 1, il faudra un écran de fusion).

Aujourd'hui, si le téléphone de Jay cesse de parler au serveur, personne ne le voit.
C'est l'écran le moins spectaculaire et le plus utile.

### Une simplification par rapport au cahier des charges

Le CdC demande une « saisie rapide de l'issue d'un appel (joint, pas joint, à rappeler) ».
**Ce n'est plus nécessaire** : joint / manqué est déjà calculé par `vue_appels_tasker`
depuis les événements Tasker. Ce que Jay a réellement à saisir, c'est le contenu de
l'échange et la suite à donner.

Sa note est donc une **ligne `interactions` autonome de type `note_vocale`**, jamais une
modification de la ligne d'appel. Ça évite la course avec le workflow n8n qui ne crée
l'interaction que jusqu'à 2 minutes plus tard, et ça marche même pour un appel qui n'est
jamais remonté.

---

## 6. Découpage — une étape à la fois

**Ne travaille que sur l'étape en cours.** Ne prends pas d'avance sur les suivantes.

- **Étape 0 — socle.** Dépôt, `.gitignore`, Dockerfile, service dans le compose, route
  Traefik, TLS sur `crm.cbdoo.fr`, `db/grants.sql`, login, `GET /api/sante`.
  Rien de visible pour Jay. **C'est l'étape en cours.**
- **Étape 1 — lecture seule.** Recherche, fiche client, timeline, commandes.
  Aucune écriture : aucun risque d'abîmer des données pendant la prise en main.
- **Étape 2 — écriture légère.** Note après appel, `note_sav`/`aime`/`evite`, tâches.
- **Étape 3 — file du jour**, avec la tâche « Appeler le nouveau client ».
- **Étape 4 — SMS depuis l'appli**, avec l'état d'envoi visible et les trois garde-fous.
- **Étape 5 — dictée vocale.** À rediscuter : le besoin venait d'un usage mobile, or la
  cible est le PC, où taper deux lignes est peut-être plus rapide que dicter et corriger.

### Périmètre exact de l'étape 0

Livrables, rien de plus :

1. Squelette du dépôt : `package.json`, `Dockerfile`, `server.js`, config Vite,
   `index.html`, `.gitignore`, `.env.example`
2. `db/grants.sql` — création de `crm_web` et ses droits
3. `infra/crm-postgres.md` — la commande exacte de recréation du conteneur Postgres
   (image `postgres:16`, volume `crm_data`, `--network root_default`,
   `--restart unless-stopped`, publication sur `127.0.0.1:5432`). **Cette commande
   n'existe nulle part aujourd'hui.**
4. Le bloc à ajouter à `/root/docker-compose.yml`, en texte, à coller par l'humain
5. `POST /api/login`, `POST /api/logout`, `GET /api/sante`
6. Un écran de connexion et une page d'accueil vide

**Jamais dans le dépôt :** `.env`, mots de passe, jetons, clés API. `.gitignore` dès le
premier commit.

À verser au dépôt plus tard, hors étape 0 : les exports JSON des 5 workflows n8n
(secrets retirés) et la description écrite des 5 profils Tasker — les imports XML de
Tasker ne fonctionnent pas, la seule sauvegarde possible est écrite.

---

## 7. Le prototype

`crm_sav_cbdoo_prototype.jsx` — 1139 lignes, React pur, un seul fichier, sans librairie
externe, avec des données factices en dur.

**C'est une référence visuelle, pas une base fonctionnelle.** Les composants (palette,
Badge, Card, tableaux, navigation) sont réutilisables. Mais il n'implémente aucun des
besoins réels : ni saisie, ni dictée, ni appel réseau, ni persistance. `CLIENTS` y est une
constante de module passée en props, pas un état — le flux de données de chaque onglet est
à réécrire.

Son modèle de données diffère de la base : commandes imbriquées dans le client,
téléphones au format national. **La base fait foi.**

Dix onglets, dont **quatre seulement relèvent de ce lot** : File du jour, Clients,
Commandes, Téléphone.

Les six autres — Mails, Règles SAV, Retours, Renvois, Chronopost, Avis — appartiennent aux
Lots 5, 6 et 7. **On les masque** derrière une constante `ONGLETS_ACTIFS`, sans supprimer
le code. Ni visibles-mais-vides (Jay cliquerait dans le vide et perdrait confiance), ni
livrés (rien ne remplit ces tables, et trois d'entre elles n'existent même pas).

---

## 8. Comment travailler

- **Une étape à la fois.** Ne déborde pas sur la suivante.
- **Demande à voir avant de modifier** quelque chose qui existe.
- **Signale les décisions à trancher** au lieu de choisir seul, mais donne ta
  recommandation.
- **Dis toujours où taper** ce que tu produis : terminal du Mac, terminal du VPS, DBeaver,
  navigateur.
- **Vérifie avant d'affirmer.** Si tu as besoin d'un fichier ou d'une sortie de commande,
  demande-la.
- L'humain est bon en SQL, en Docker et en administration système. Il n'écrit pas de
  JavaScript au quotidien. Explique le JS, pas le SQL.
- **Il est seul à maintenir tout ça.** À chaque choix, la question est : « qui débogue
  ça un dimanche dans six mois ». La réponse est toujours lui, seul.

---

## 9. Hors périmètre de ce lot

Ne les traite pas, même si tu les croises.

- Lot 4 : SMS automatiques checkout et paiement
- Lot 5 : suivi colis transporteurs, SMS livraison
- Lot 6 : IA, transcription, brouillons de réponses, règles SAV
- Lot 7 : avis, livechat
- Lot 8 : indicateurs
- Corriger les droits de `crm_app` (à faire à froid, plus tard)
- Rapatrier `crm-postgres` dans le compose (à faire à froid, plus tard)
- Les 60 paquets système en attente et le redémarrage du VPS
- Auditer evolution-api et crawl4ai
