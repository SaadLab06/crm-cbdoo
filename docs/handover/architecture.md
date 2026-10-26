# Architecture

## Components

| Component | Technology | Where it runs | Owns |
|---|---|---|---|
| CRM app (this repo) | Node 24.18.1, Express 5.2.1, `pg` 8.22.0, `cookie-session` 2.1.1, `@node-rs/argon2` 2.0.2; front React 19.2.8 built by Vite 8.2.0 (`package.json`, `Dockerfile`) | Docker service `crm` on the VPS, image built on the VPS from the clone `/root/crm-cbdoo` | The screens, the `/api` routes, every write Jay makes to the CRM's own tables |
| `crm-postgres` | Image `postgres:16`, volume `crm_data`, created by hand with `docker run`, bound to `127.0.0.1:5432` (`infra/crm-postgres.md`, `infra/crm-postgres-inspect.txt`) | VPS, outside the compose file on purpose | Databases `crm_cbdoo` and `stock_cbdoo` |
| n8n | Self-hosted, container `root-n8n-1`, `https://n8n.srv1048592.hstgr.cloud` (`CLAUDE.md` section 2, `infra/docker-compose.vps.yml`) | VPS, in `/root/docker-compose.yml`. The instance is shared with other CBDOO and non-CBDOO projects (`_HANDOVER/README.md`) | All ingestion (WooCommerce, Gmail, Tasker, carriers) and all external writes (Gmail send, Sheet, WooCommerce note, stock insert) |
| Traefik | Container `root-traefik-1`, ports 80/443, ACME resolver `mytlschallenge` (TLS-ALPN-01), `exposedbydefault=false` (`infra/docker-compose.vps.yml`) | VPS | TLS, routing by `Host()` label |
| Tasker | Android automation app on Jay's work phone (`CLAUDE.md` section 4) | Jay's phone | Reports calls and received SMS to n8n; picks the outgoing SMS queue every 2 minutes and sends from the phone |
| WooCommerce / WordPress | `https://cbdoo.fr` | CBDOO's web host (unverified which) | Orders, products, customer notes |
| Other VPS containers | gotenberg, evolution-api (WhatsApp), crawl4ai | VPS | Unrelated to the CRM. Do not touch (`CLAUDE.md` section 2) |

Host: Hostinger VPS "KVM 2", 8 GB RAM, Ubuntu, host name `srv1048592.hstgr.cloud` (`CLAUDE.md` section 2).

## Runtime topology

```mermaid
flowchart LR
    subgraph Internet
        JAY["Jay's browser (Chrome, PC)"]
        WOO["WooCommerce cbdoo.fr"]
        GMAIL["Gmail (SAV mailbox + review mailboxes)"]
        SHEET["Google Sheet 'Renvois'"]
        CARRIERS["Carrier APIs: GLS, Chronopost, Colissimo"]
        AG["Avis Garantis public API"]
        PHONE["Jay's phone (Tasker)"]
        DRIVE["Google Drive (station photos, DB backup copy)"]
    end

    subgraph VPS["Hostinger VPS srv1048592 (Docker network root_default)"]
        TRAEFIK["Traefik :443 (TLS-ALPN-01)"]
        CRM["crm container: node server.js :3000 (user node)"]
        N8N["n8n (root-n8n-1)"]
        PG[("crm-postgres :5432 (127.0.0.1 only)<br/>crm_cbdoo + stock_cbdoo")]
    end

    JAY -->|HTTPS crm.srv1048592.hstgr.cloud| TRAEFIK --> CRM
    CRM -->|"pool max 5, role crm_web"| PG
    CRM -->|"poolStock max 2, role stock_lecture (read only)"| PG
    CRM -->|"POST webhooks, header x-crm-secret"| N8N
    N8N -->|"POST /api/avis/ingerer, header x-crm-secret"| CRM
    CRM -->|"GET /wp-json/wc/store/v1/products (public)"| WOO
    CRM -->|"GET reviews every 30 min"| AG
    JAY -.->|"link only: photos du colis"| DRIVE
    WOO -->|order webhooks| N8N
    N8N -->|"REST API (Basic Auth / WooCommerce API credential)"| WOO
    N8N <-->|poll every 2 min, send, label| GMAIL
    N8N -->|append/update/delete rows| SHEET
    N8N -->|tracking| CARRIERS
    PHONE <-->|"call/SMS events, SMS queue"| N8N
    N8N -->|"roles crm_app, stock_app"| PG
```

Network facts (`CLAUDE.md` sections 2 and 3, `infra/crm-web-role.md` section 3):

- No port of the `crm` container is published on the host. Traefik reaches it over `root_default`. The router listens on `websecure` only; the 80 to 443 redirect is global.
- The app reaches Postgres by container name `crm-postgres` on port 5432 inside `root_default`, without SSL (traffic never leaves the Docker network). `127.0.0.1:5432` on the host is only for DBeaver through an SSH tunnel and must never be exposed.
- `app.set('trust proxy', 1)` is required: Traefik terminates TLS, and without it the `Secure` session cookie cannot be set (`server.js` lines 455 to 471, `infra/crm-session.md` section 2).

## Inside the app

```mermaid
flowchart TB
    subgraph Browser
        MAIN["src/main.jsx"] --> APP["App.jsx: session gate (GET /api/session), base banner (GET /api/sante)"]
        APP --> CONN["Connexion.jsx (password only)"]
        APP --> ACC["Accueil.jsx: tabs + navigation stack (history.pushState)"]
        ACC --> SCREENS["FileDuJour, Clients, Fiche, Commandes, Telephone, Mails, Retours, Renvois, Transporteur, Stock, Historique"]
        SCREENS --> API["api.js: fetch('/api/...') relative URLs"]
        ACC --> POULS["pouls.js: GET /api/pouls every 60 s while the tab is visible"]
        SCREENS --> SHARED["root modules: sms-segments, composition-commande, mouvements-stock, libelles-commande, config-metier, statut-commande"]
    end
    subgraph Server["server.js"]
        CFG["1. config checks (exit 1 if a mandatory CRM_* var is missing or malformed)"]
        POOL["2. pg pools: pool (crm_web, max 5), poolStock (stock_lecture, max 2)"]
        HTTP["3. Express: trust proxy, cookie-session, express.static(dist)"]
        ROUTES["4. /api routes (behind exigerSession, except login, session, logout, avis/ingerer)"]
        FALLBACK["5. unknown /api -> JSON 404; anything else -> dist/index.html"]
        START["6. listen 0.0.0.0:CRM_PORT, verifierBase(), timers (Avis 30 min, stock alerts 15 min)"]
        STOP["7. SIGTERM/SIGINT: server.close then pool.end (8 s guard)"]
    end
    API --> ROUTES
```

Session model (`server.js` section 3, `infra/crm-session.md`): one user, password only, no users table. The password is checked against `CRM_PASSWORD_HASH` (argon2id). The cookie `crm_session` (plus `crm_session.sig`) is signed, not encrypted, contains only `{"ouvert":true,"vu":<ms>}`, is `HttpOnly`, `SameSite=Lax`, `Secure` in production only, and lasts 30 days, renewed at most once a day. The only way to revoke sessions is to rotate `CRM_SESSION_SECRET`. `/api/login` and `/api/session` never touch the database, so Jay can log in and see the "data unavailable" banner even when Postgres is down.

Background work inside the server process (`server.js` section 6 bis): Avis Garantis collection every 30 minutes (first run 60 s after start), stock alerts every 15 minutes (first run 90 s after start). Both timers are `unref()` so they do not keep the process alive. The WooCommerce catalogue read from the Store API is cached in memory for 30 minutes (`catalogue-boutique.js`, `FRAICHEUR_MS`).

Browser storage: only note drafts, in `localStorage` under keys `crm-brouillon-note-<id>`, deleted on successful save and on explicit logout (`infra/crm-session.md` section 5, `src/brouillon.js`). List screens remember filters and scroll rank in a module-level store (`src/navigation.js`).

## External services and how they are called

Every outgoing webhook to n8n is an HTTPS `POST` with header `x-crm-secret: <CRM_SECRET_WEBHOOK_MAIL>` and a timeout. The secret is never logged or returned (`server.js` lines 81 to 84).

| Call | Direction | Endpoint (variable) | Timeout | Notes |
|---|---|---|---|---|
| Send a mail reply | CRM to n8n | `CRM_WEBHOOK_MAIL_ENVOI` | 15 s (`DELAI_WEBHOOK_MAIL_MS`) | n8n sends via Gmail in the right thread, logs `mail_envoye` in DB, returns `{ ok, gmail_message_id, gmail_thread_id }`. A timeout is not proof of non-sending. |
| Mark thread handled | CRM to n8n | `CRM_WEBHOOK_MAIL_TRAITE` | 15 s | n8n sets Gmail label `crm-traite` and `interactions.est_traite = true` on the whole thread. |
| Renvoi created/updated/deleted | CRM to n8n | `CRM_WEBHOOK_RENVOI_CREER`, `_MODIFIER`, `_SUPPRIMER` | same as mails | n8n finds the Sheet row by the (order, date) pair from before the change. Failure leaves the DB row and shows `sheet_ok: false`. |
| Write customer note | CRM to n8n | `CRM_WEBHOOK_COMMANDE_MODIFIER` (path `crm-commande-modifier`) | 20 s (`DELAI_WEBHOOK_COMMANDE_MS`) | Body `{ commande_id, numero_affiche, note }` (plus mode `remplacer` for the pencil since 29/09). n8n reads the order and PUTs only `customer_note`. |
| Read an order (export state) | CRM to n8n | `CRM_WEBHOOK_COMMANDE_LIRE` (path `crm-commande-lire`) | 10 s (`DELAI_WEBHOOK_LECTURE_MS`) | Returns status and scalar `meta_data`; the CRM looks for `woe_order_exported`. |
| Insert a stock movement | CRM to n8n | `CRM_WEBHOOK_STOCK_MOUVEMENT` (path `crm-stock-mouvement`) | 15 s (`DELAI_WEBHOOK_STOCK_MS`) | One line per call with its uuid. 200 ok, 409 duplicate (treated as success), 400 refused by the stock DB. |
| Ingest reviews | n8n to CRM | `POST /api/avis/ingerer` | n/a | Only route without a session. Header `x-crm-secret` checked against `CRM_SECRET_INGESTION_AVIS` in constant time. Accepts one review or a batch of 50. |
| Product catalogue | CRM to WooCommerce | `${CRM_BOUTIQUE_URL}/wp-json/wc/store/v1/products?per_page=100&page=N` | 15 s per page, at most 20 pages | Public Store API, no credentials. Gives `product_id`, `variation_id` and weights. |
| Reviews collection | CRM to Avis Garantis | `https://api.guaranteed-reviews.com/public/v3/reviews/...` with `CRM_AVIS_GARANTIS_CLE` | 25 s (`AVIS_GARANTIS_DELAI`), at most 8 pages | Public key, not secret. The API returns only part of the history (1,588 of 1,975 on 18/08/2026, `CLAUDE.md` section 5). |
| Station photos | Browser link | Google Drive search URL and folder URL (constant `DOSSIER_PHOTOS` in `src/PanneauCommande.jsx`) | n/a | Needs a Google account with access to the folder. |

## Data flows

### Orders (WooCommerce to CRM)

```mermaid
sequenceDiagram
    participant W as WooCommerce
    participant N as n8n (Lot 1, not in repo)
    participant DB as crm_cbdoo
    participant R as n8n rattrapage-statuts
    W->>N: order webhook (created/updated)
    N->>DB: upsert clients (ON CONFLICT email), commandes, lignes_commande, evenements_woo
    Note over N,DB: since 22/08/2026 all recent orders enter; primo is computed from WooCommerce history by billing email
    R->>W: every 15 min (hot) and 06:00 (cold): GET orders?include=...
    R->>DB: write missed status changes as if a webhook arrived (evenements_woo topic 'rattrapage', rattrapages_statut)
```

Sources: `infra/points-ouverts.md` (Lot 1 upsert by email, filter opening), `infra/n8n-rattrapage-statuts.md`. `backup_crm.sh` purges `evenements_woo` older than 30 days (`infra/crm-postgres.md` section 7.3), so anything computed from it (`statut_depuis`, `expedie_le`) falls back to `date_commande` after 30 days (`server.js`, comment on `SQL_COLONNES_STATUT_CRM`).

### Calls and SMS

```mermaid
sequenceDiagram
    participant P as Jay's phone (Tasker)
    participant N as n8n (Lot 2, not in repo)
    participant DB as crm_cbdoo
    participant A as CRM app
    P->>N: call ring/answer/hangup, SMS received
    N->>DB: evenements_tasker (normalised E.164)
    N->>DB: every 2 min: interactions + taches 'rappeler' (missed) / 'a_completer' (answered), SMS received -> interactions
    A->>DB: POST /api/sms -> INSERT sms_sortants (motif 'manuel:<timestamp>')
    N->>DB: every 2 min: prochain_sms_a_envoyer() (08:00 to 20:59 Paris, max 3 tries)
    N->>P: "id|numero|texte"
    P->>P: sends the SMS from the SAV line
```

Sources: `CLAUDE.md` section 4 ("Le canal SMS, trois pièges"), `infra/n8n-tache-rappeler.md`, `infra/n8n-a-completer.md`, `infra/n8n-sms-recus.md`. Tasker does not report sent SMS, so the timeline reads outgoing SMS from `sms_sortants` directly and must never filter on `envoye_le IS NULL` (`infra/points-ouverts.md` point 6).

### Mails

n8n polls the SAV Gmail mailbox every 2 minutes and inserts `interactions` rows of type `mail_recu` / `mail_envoye` with `gmail_message_id` (unique) and `gmail_thread_id`. "Handled" is a property of the thread, stored as Gmail label `crm-traite` and mirrored to `est_traite`; a customer reply removes it on the n8n side. The app only reads, and writes through the two mail webhooks (`CLAUDE.md` sections 4 and 5).

### "Modifier" on an order (since 27/09/2026)

```mermaid
sequenceDiagram
    participant J as Jay (PanneauCommande / ModificationCommande)
    participant S as server.js POST /api/commandes/:id/modifier
    participant DB as crm_cbdoo
    participant N1 as n8n crm-commande-modifier
    participant W as WooCommerce
    participant N2 as n8n crm-stock-mouvement
    participant ST as stock_cbdoo
    J->>S: { uuid, lignes:[ajouter/enlever ...], commentaire }
    S->>DB: transaction: notes_commande (woo_ok pending), mouvements_sav (uuid derived per line, en_attente), journal_actions
    S->>N1: { commande_id, numero_affiche, note }
    N1->>W: GET order, PUT customer_note only
    S->>DB: notes_commande.woo_ok / woo_erreur
    S->>N2: one POST per stock line (same uuid on retry)
    N2->>ST: SELECT inserer_mouvement(jsonb)
    S->>DB: mouvements_sav.etat = envoye or echec
    S-->>J: 200 with note + movement states, even if Woo or stock failed ("Réessayer" redoes only what failed)
```

Source: `server.js` banners "NOTES DE COMMANDE" and "MODIFIER LA COMMANDE", `DECISIONS-stock.md` D3. Nothing is written to `lignes_commande`. For orders whose CRM status is "Non validée" or "En attente", only the note is written, no stock movement (`statut-commande.js` `STATUTS_CRM_SANS_STOCK`, D18). Since 16/10/2026 an added item can be removed again (`POST /api/commandes/:id/retirer-ajout`): the order row is locked, the stock line is reversed, the item's segment is cut out of `customer_note` in replace mode, then the journal is written (`server.js` doc comment above that route).

### Stock movements (Stock SAV tab, renvois, retours)

Order of writes, non-negotiable (`server.js` banner "STOCK SAV"): 1) `mouvements_sav` row in a transaction, state `en_attente`; 2) COMMIT; 3) webhook per line; 4) update state to `envoye` or `echec` with the error. Never a rollback after a send failure; the screen offers "Renvoyer". A 409 duplicate from n8n means the line is already in the stock DB, so it counts as sent (D12).

- Renvois: saving a renvoi with catalogue products writes the renvoi and its `renvoi_colis_perdu` movements in one transaction, then the Sheet webhook and the stock webhooks after COMMIT; editing products reverses live movements and creates new ones; deleting reverses (D19).
- Retours: no movement at creation. When the status becomes "Reçu à l'entrepôt", Jay confirms the resellable quantity per product; that quantity becomes `retour_revendable` (+) movements, the rest goes to the journal as `retour_recu` (D19).
- Stock alerts (every 15 min): orders with live SAV stock exits that later became "Non validée", and notes written while "En attente" on orders paid since. Shown at the top of Stock SAV with "Ignorer"; first appearance written to `journal_actions` as `alerte_stock`. The CRM never reverses anything automatically (D18).

`stock_cbdoo` only adds lines; the sign comes from the type (`types_mouvement.sens`, set by trigger). `vue_stock` is **wrong until sales (`source = 'export'`) are recorded**, which is not built (D1).

### Parcel tracking

```mermaid
flowchart LR
    EW["evenements_woo.payload<br/>(lpc_outward_parcel_number, shipping.country)"] -->|"decouverte, hourly"| CMD["commandes.tracking, commandes.pays"]
    NOTES["WooCommerce order notes (Chronopost/GLS numbers)"] -->|"decouverte, hourly, WooCommerce API"| COLIS["table colis"]
    COLIS -->|"polling 09:00-19:00 hourly"| GLS["GLS track-and-trace (OAuth2)"]
    COLIS -->|"polling 09:00-19:00 hourly"| CHR["Chronopost trackSkybillV2 (no credential)"]
    CMD -->|"rattrapage 10:00 and 16:00"| COL["Colissimo timelineCompany (custom auth)"]
    COL --> LC["commandes.livre_confirme_le"]
    GLS --> COLIS
    CHR --> COLIS
    COLIS --> VC["vue_colis (all carriers)"]
    LC --> VC
    VC -->|"tache-livraison 09:00-17:00 hourly"| T["taches 'appeler_nouveau' for primo customers at delivery"]
    VC --> UI["Transporteur tab and statut CRM"]
```

Sources: `infra/n8n-colis-decouverte.md`, `infra/n8n-colis-polling.md`, `infra/n8n-colissimo-rattrapage.md`, `infra/n8n-tache-livraison.md`, cron expressions from the `infra/*.workflow.json` files. Colissimo has no polling: its state comes from WooCommerce statuses `lpc_transit`, `lpc_delivered`, `lpc_anomaly` set by the LPC plugin, completed by the twice-daily catch-up because the plugin does not always switch to delivered.

### Reviews

Google and Trustpilot reviews arrive as notification e-mails in two CBDOO staff mailboxes; two n8n workflows parse them and POST to `/api/avis/ingerer`. Avis Garantis is collected by the server itself. Reviews rated other than 5 (unknown rating included) create an `avis` task, only for reviews after `CRM_AVIS_TACHES_DEPUIS` (`infra/n8n-avis-mails.md`, `CLAUDE.md` section 4). Whether the two n8n review workflows were built and activated is unverified.

## Storage and data model

Two PostgreSQL databases in the same container. Full reference in [database.md](database.md).

- `crm_cbdoo`: customers (`clients`), orders (`commandes`, `lignes_commande`, `evenements_woo`), communications (`interactions`, `evenements_tasker`, `sms_sortants`), work (`taches`), SAV logs (`retours`, `renvois`, `demandes_chronopost`), reviews (`avis`), parcels (`colis`), and the app's own tables added from migration 017 on (`mouvements_sav`, `commandes_crm`, `journal_actions`, `notes_commande`) plus n8n-side tables (`rattrapages_statut`, `passages_rattrapage`, `exclusions_bienvenue`).
- `stock_cbdoo`: `types_mouvement`, `mouvements` (append-only journal), views `vue_mouvements`, `vue_stock`, function `inserer_mouvement(jsonb)` (`db/stock/001-base-stock.sql`).

Who writes what (`db/grants.sql`, `CLAUDE.md` section 4):

| Writer | Role | Writes |
|---|---|---|
| CRM app | `crm_web` | `clients` (note_sav, aime, evite, email, ville, new records), `taches`, `interactions` (notes, qualification), `avis`, `retours`, `renvois`, `sms_sortants` (insert only), `mouvements_sav`, `commandes_crm`, `journal_actions` (insert only), `notes_commande`, `commandes.suivi_ecarte_le` |
| n8n | `crm_app` | Everything ingested: `clients`, `commandes`, `lignes_commande`, `evenements_woo`, `evenements_tasker`, `interactions` (calls, SMS, mails), `taches` (calls, delivery), `colis`, `commandes.tracking/pays/livre_confirme_*`, SMS queue state, catch-up tables |
| n8n | `stock_app` | `stock_cbdoo.mouvements` via `inserer_mouvement(jsonb)` only |
| CRM app | `stock_lecture` | Nothing; reads `stock_cbdoo` for the Mouvements control screen |
