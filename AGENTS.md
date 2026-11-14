# AGENTS.md: CRM SAV CBDOO (`france-cbdoo/cbdoo-crm-sav`)

Entry point for AI coding agents and for any developer who takes over this repo without being able to ask the previous team. Everything below is in English; the code, comments and most in-repo docs are in French. Facts carry the path they come from. "Unverified" means no file in the repo or the handover package proves it.

## What this repo is

- A single-user web CRM for **Jay**, the after-sales ("SAV") agent of the CBD shop **cbdoo.fr** (WooCommerce). One Node/Express process serves both the JSON API (`/api/*`) and the compiled React app, in one Docker container on CBDOO's Hostinger VPS (`CLAUDE.md` sections 1 to 3).
- Data lives in PostgreSQL 16 (database `crm_cbdoo`, plus a second database `stock_cbdoo` for stock movements). Self-hosted **n8n** fills the database from WooCommerce webhooks, Gmail, Tasker (an Android app on Jay's phone) and carrier APIs, and performs every external write on the CRM's behalf (`CLAUDE.md` section 4, `.env.example`).
- Live at `https://crm.srv1048592.hstgr.cloud` (`CLAUDE.md` section 2). Which commit and which migrations are deployed right now is unverified (`HANDOVER.md` section 2).
- Most code was written by Karol (CBDOO's in-house owner of the CRM); Saad wrote the "Modifier la commande" feature and its n8n workflow (`HANDOVER.md` section 1, `git log`).

## Fast answers

The eight questions a newcomer (human or agent) asks first, each with the doc that holds the full answer.

| Question | Short answer | Full answer |
|---|---|---|
| What is it, and is it live? | Jay's after-sales CRM; **live and used daily** at `https://crm.srv1048592.hstgr.cloud`. The exact commit and migrations running in production are unverified. | [overview.md](docs/handover/overview.md) "What is live" |
| How do I run it locally? | `npm ci`, then `npm run verifier` and `npm run bancs` (no database needed). For the UI: set the `CRM_*` variables in the shell (there is no `.env` loading), `npm run build`, `npm start`, open `http://localhost:3000`. A local Postgres 16 is optional. | [setup.md](docs/handover/setup.md) |
| How do I deploy? | No CI. A human with root SSH on the VPS fast-forwards `/root/crm-cbdoo` on `main`, applies new migrations by hand, then `docker compose build crm` and `docker compose up -d crm` from `/root`. | [deploy.md](docs/handover/deploy.md) section 2 |
| Where does each setting live? | App variables `CRM_*`: VPS env file (`/root/.env` or `/root/crm.env`, which one is unverified). Business thresholds: `config-metier.js`. n8n secrets and API keys: n8n credentials store. DB role passwords: inside Postgres plus copies in the env file and n8n. | [configuration.md](docs/handover/configuration.md) |
| Which external accounts does it need? | Hostinger VPS, GitHub, n8n (same VPS), WooCommerce REST key (inside n8n only), Gmail SAV mailbox, Google Sheet "Renvois", Google Drive (backups, station photos), GLS, Colissimo, Avis Garantis, Tasker on Jay's phone, IONOS (future domain). | [configuration.md](docs/handover/configuration.md) "External accounts" |
| How do I make a common change? | Two worked examples (new payment label, new call-qualification reason) plus recipes for routes, migrations, env vars, thresholds. | [codebase.md](docs/handover/codebase.md) "Worked examples" and "Recipes" |
| Which branch is live? | `main`. The VPS clone `/root/crm-cbdoo` builds its local `main`, fast-forwarded from the remote `saad` (= `SaadLab06/crm-cbdoo`, Saad's personal GitHub) per `infra/stock.md` section 4. `france-cbdoo/cbdoo-crm-sav` `main` is the SaadLab06 history (head c3cd95a when copied) plus `HANDOVER.md` (77fe761) and this documentation. `feat/transporteur-relais-colissimo` is not merged. | "Branches" below, [deploy.md](docs/handover/deploy.md) section 0 |
| What must an agent never do here? | SSH to the VPS, touch production data or n8n, re-architect, concatenate SQL, edit derived files, write WooCommerce order lines, add `DELETE`s, commit secrets. | "Rules and gotchas for agents" below |

## Read in this order

| # | File | Read it when |
|---|---|---|
| 1 | [`docs/handover/README.md`](docs/handover/README.md) | Always first: index and reading order by role. |
| 2 | [`HANDOVER.md`](HANDOVER.md) | Status at handover, accounts, credentials by name, open questions. Written on Saad's disk layout (paths prefixed `crm-cbdoo/crm-cbdoo/` are the repo root here); see the note in `docs/handover/overview.md` about which parts are outdated. |
| 3 | [`CLAUDE.md`](CLAUDE.md) | Before writing any code. French. Frozen architecture decisions, database traps, route contract, UI rules. It tells agents not to re-discuss decisions. |
| 4 | [`docs/handover/overview.md`](docs/handover/overview.md) | To understand the business, users, what is live and the history. |
| 5 | [`docs/handover/architecture.md`](docs/handover/architecture.md) | Components, runtime topology, data flows (Mermaid), external services. |
| 6 | [`docs/handover/database.md`](docs/handover/database.md) | Before any SQL: tables, roles, rights, migrations 001 to 028, the stock database. |
| 7 | [`docs/handover/n8n-workflows.md`](docs/handover/n8n-workflows.md) | Before touching anything n8n: every workflow, which ones are in the repo, which ones exist only in n8n. |
| 8 | [`docs/handover/codebase.md`](docs/handover/codebase.md) | Before changing code: file-by-file walkthrough, conventions, change recipes, tests. |
| 9 | [`docs/handover/setup.md`](docs/handover/setup.md) | To run it on a Windows (or Mac/Linux) machine from zero. |
| 10 | [`docs/handover/configuration.md`](docs/handover/configuration.md) | Every environment variable, config file and external account. |
| 11 | [`docs/handover/deploy.md`](docs/handover/deploy.md) | To ship a change to the VPS, roll back, or move the deploy source to this org repo. |
| 12 | [`docs/handover/operations.md`](docs/handover/operations.md) | Day-to-day procedures (password reset, sessions, backups, health checks). |
| 13 | [`docs/handover/troubleshooting.md`](docs/handover/troubleshooting.md) | When something is broken. |
| 14 | [`docs/handover/decisions.md`](docs/handover/decisions.md) | Why things are the way they are, known limits, open work. |

In-repo French references the docs above point into: `infra/build-et-deploiement.md`, `infra/stock.md`, `infra/crm-session.md`, `infra/crm-postgres.md`, `infra/crm-web-role.md`, `infra/points-ouverts.md`, `infra/n8n-*.md`, `brief-stock.md`, `PLAN-stock.md`, `DECISIONS-stock.md`.

## Quick reference

All `npm` scripts are copied from `package.json`. Run them from the repo root.

```bash
npm ci                      # install exactly what package-lock.json says (lockfileVersion 3)
npm run dev                 # vite on :5173, proxies /api to http://localhost:3000 (vite.config.js)
npm start                   # node server.js, listens on CRM_PORT (default 3000), serves dist/
npm run build               # vite build -> dist/
npm run verifier            # MANDATORY before any deploy push: node --check server.js
                            #   + outils/verifier-chargement.mjs (loads server.js with fake env)
                            #   + outils/verifier-composition.mjs + outils/verifier-dockerfile.mjs + vite build
npm run bancs               # 4 test benches, no database needed (Colissimo/Chronopost parsers, Modifier workflow code, Modifier route)
npm run banc:retours        # end-to-end "retours LUMECAV" bench (migration 034); needs 1 real Postgres DB + BANC_* env vars, else prints "[banc retours] non lance : ..." and exits 0 (infra/retours-lumecav.md section 4)
npm run banc:stock          # end-to-end stock bench; needs 2 real Postgres DBs + BANC_* env vars, else prints "[banc stock] non lance : ..." and exits 0
npm run workflows           # checks that the code blocks of 7 of the 9 infra/*.workflow.json match their infra/n8n-*.md specs (exit 1 on drift);
                            #   n8n-rattrapage-statuts and n8n-bienvenue-primo are NOT in its map (CARTE), so nothing checks them
npm run workflows -- --ecrire   # rewrites the JSON code blocks of those 7 from the specs
node outils/generer-hash-argon2.js   # interactive: prints the CRM_PASSWORD_HASH line (needs a real TTY)
```

There is no test framework and no linter. "Tests" are the `outils/` scripts above.

Deploy (on the VPS, typed by a human, never by an agent; source `infra/stock.md` sections 1, 4, 11, 13 and `infra/build-et-deploiement.md` section 3):

```bash
umask                                            # must print 0022
git -C /root/crm-cbdoo fetch saad                # remote "saad" = SaadLab06/crm-cbdoo today (see deploy.md to repoint)
git -C /root/crm-cbdoo checkout main
git -C /root/crm-cbdoo merge --ff-only saad/main
# only if the release carries a migration: back up first, then apply it and replay grants
mkdir -p /root/sauvegardes
docker exec crm-postgres pg_dump -U postgres -Fc crm_cbdoo > /root/sauvegardes/crm_cbdoo-$(date +%F-%H%M).dump
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 < /root/crm-cbdoo/db/migrations/NNN-....sql
docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 < /root/crm-cbdoo/db/grants.sql
cd /root && docker compose build crm && docker compose up -d crm && docker compose logs crm --tail=40
```

## Repo map

| Path | What it is |
|---|---|
| `server.js` | The whole backend (about 7,870 lines): config checks, two `pg` pools, session, every `/api` route, timers, graceful shutdown. |
| `src/` | React 19 front: `main.jsx` mounts `App.jsx` (session gate), `Accueil.jsx` (tabs and navigation stack), one file per screen, `api.js` (the only HTTP client), `format.js` (display formatting and labels). |
| `sms-segments.js`, `composition-commande.js`, `catalogue-boutique.js`, `mouvements-stock.js`, `libelles-commande.js`, `config-metier.js`, `statut-commande.js` | Root modules. `server.js` imports all seven; `src/` imports `sms-segments.js`, `composition-commande.js`, `mouvements-stock.js` and `statut-commande.js` directly, and gets `libelles-commande.js` and `config-metier.js` through `statut-commande.js`; `catalogue-boutique.js` is server-only. Each must be named in the `Dockerfile` `COPY` line of every stage that needs it (build stage: the six the front bundles; runtime stage: all seven). `npm run verifier` checks this. |
| `db/schema.sql` | `pg_dump` of `crm_cbdoo` after migrations up to 012 (commit 43334ab). Generated, do not hand-edit. |
| `db/migrations/001` to `028` | Incremental SQL, applied by hand, in order. No migration table. |
| `db/grants.sql` | Creates role `crm_web` (no password) and sets all its rights. Replay after every migration that creates an object. |
| `db/etat-migrations.sql`, `db/verif-crm-web.sql` | Read-only checks: which migrations are applied; are `crm_web` rights right. |
| `db/stock/` | Schema, grants and check for the second database `stock_cbdoo`. |
| `infra/` | Ops docs (French), n8n specs `n8n-*.md` and importable n8n exports `n8n-*.workflow.json` (for 7 of the 9 the spec is the source of truth and the JSON is derived; see rule 11), reference copies of the VPS compose file and Postgres container (31/07/2026, never deployed). |
| `outils/` | Pre-deploy checks, test benches (`bancs/`), password hash generator, n8n JSON sync tool. |
| `reference/crm_sav_cbdoo_prototype.jsx` | Original visual prototype with fake data. Wired to nothing. |
| `brief-stock.md`, `PLAN-stock.md`, `DECISIONS-stock.md` | Brief, plan and decisions D1 to D19 of the Stock SAV project. |
| `Dockerfile`, `.dockerignore`, `.env.example`, `package.json`, `package-lock.json`, `vite.config.js`, `index.html`, `.gitignore` | Build and config. `.env.example` holds fake values only. |
| `CLAUDE.md` | Frozen decisions for agents (French). |
| `HANDOVER.md` | Handover status written 2026-10-16. |
| `docs/handover/` | This English documentation set. |

## Rules and gotchas for agents

Invariants (break one and production breaks, sources in brackets):

1. **Do not re-architect.** `CLAUDE.md` freezes the stack (one container, Express, raw `pg`, React + Vite, no ORM, no PostgREST, no Supabase, n8n webhooks for external writes). If something looks wrong, say so and wait. [`CLAUDE.md` intro, section 3]
2. **Every SQL query is parameterized** (`$1, $2`). Never concatenate values into SQL. [`CLAUDE.md` section 3, `server.js` lines 441 to 447]
3. **Module-level constant order.** Any constant interpolated into a module-level SQL template must be declared above its first use, in the constants block near the top of `server.js`. Never duplicate a constant to fix an order problem. Symptom otherwise: `ReferenceError: Cannot access 'X' before initialization`, container in a restart loop (incident 07/08/2026). `node --check` does not catch it; `npm run verifier` does. [`CLAUDE.md` section 3, `infra/build-et-deploiement.md` section 2 ter]
4. **Run `npm run verifier` and get exit code 0 before every push that will be deployed.** [`infra/build-et-deploiement.md` section 2 ter]
5. **Shared root modules must be listed in the `Dockerfile`.** Build stage `COPY` for modules the front imports, runtime stage `COPY` for modules `server.js` imports. Forgetting it breaks the image build or the container start (incident 22/09/2026). `outils/verifier-dockerfile.mjs` checks it. [`Dockerfile`, `outils/verifier-dockerfile.mjs`]
6. **The CRM never edits WooCommerce order lines or totals.** The only WooCommerce write is text in `customer_note`, sent through the n8n webhook `crm-commande-modifier` (append mode, or replace mode for the "Note client" pencil). Definitive rule from Karol, 27/09/2026. [`DECISIONS-stock.md` D3, `infra/n8n-commande-modifier.md`]
7. **The app never holds WooCommerce API keys** (`WOO_CK`, `WOO_CS`). Anything that reads or writes WooCommerce with credentials goes through n8n. The public Store API (no credentials) is the only direct call. [`.env.example`, `catalogue-boutique.js`]
8. **No `DELETE` from the app**, except on `retours` and `renvois` (leaf tables, two-step confirmation in the UI). `mouvements_sav`, `journal_actions`, `notes_commande`, `avis` are never deleted; a wrong stock line is corrected by a contre-passation (reversal line). [`db/grants.sql` sections 6 bis, 6 ter, 7 ter, `DECISIONS-stock.md` D13]
9. **Database first, webhook second, never roll back after a webhook failure.** Jay's input must never disappear; the screen shows the failure and a retry button. [`CLAUDE.md` section 3 "Corollaire", `server.js` banners "STOCK SAV" and "NOTES DE COMMANDE"]
10. **Migrations are applied by hand.** No migration table. Check the real state with `db/etat-migrations.sql`, never infer it from the repo (lesson of 20/08/2026: migration 007 was in the repo but not applied). Replay `db/grants.sql` after every migration that creates a table, view or sequence; `crm_web` gets nothing by default. [`infra/points-ouverts.md` "Migration 007", `db/grants.sql` header]
11. **n8n specs are the source of truth, JSON is derived, for the 7 workflows the sync tool maps.** The map is the `CARTE` constant in `outils/synchroniser-workflows.mjs`: `stock-mouvement`, `commande-lire`, `commande-modifier`, `colis-decouverte`, `colis-polling`, `tache-livraison`, `colissimo-rattrapage`. For those, edit the SQL or JS block in `infra/n8n-<name>.md`, then run `npm run workflows -- --ecrire`, and never hand-edit `query` or `jsCode` fields in their JSON. The other two exports, `infra/n8n-rattrapage-statuts.workflow.json` and `infra/n8n-bienvenue-primo.workflow.json`, are **not** in the map: their specs say "Fichier a importer" and point at the JSON, so a change must be made in the JSON and described in the spec by hand, and no command checks that the two agree. Workflow JSON is imported into n8n by a human; credentials are attached in the n8n UI. [`outils/synchroniser-workflows.mjs` header and `CARTE`; first lines of `infra/n8n-rattrapage-statuts.md` and `infra/n8n-bienvenue-primo.md`]
12. **Agents never SSH into the VPS.** Write the command, say where to type it (Mac/PC terminal, VPS terminal, DBeaver, n8n UI, browser); a human runs it. [`CLAUDE.md` section 2 rule 5, section 8]
13. **VPS hard rules:** never `docker compose up -d` without the service name (it recreates n8n and loses WooCommerce webhooks); never `up --build`; never edit the `traefik` or `n8n` compose blocks; never `docker image prune` or `docker volume prune`; never `docker run` without `--network root_default`; never reopen port 5432; never run `git pull/fetch/merge` or `docker compose build` under a restrictive `umask`. [`CLAUDE.md` section 2, `infra/build-et-deploiement.md` sections 2 bis, 3, 4, `infra/crm-postgres.md` section 2a]
14. **Business time is Europe/Paris.** Use the helpers in `config-metier.js` (`partiesParis`, `instantParis`), never `Date#getHours()` (the container runs in UTC). [`config-metier.js` header]
15. **UI rule:** what adds is always available; what can destroy needs an explicit gesture (two-step confirmation, "Modifier" button). [`CLAUDE.md` sections 3 and 5]
16. **Unknown values never break a screen.** An unknown WooCommerce status shows raw in neutral style; an unknown slug falls back to "En attente" with a badge. [`CLAUDE.md` section 4, `statut-commande.js` header]
17. **Note format contract.** The text `composition-commande.js` writes into `customer_note` is parsed by the shipping station. The contract is `docs/CONTRAT_NOTE_COMMANDE.md` on the `main` branch of `france-cbdoo/cbdoo-station` (in `france-cbdoo/cbdoo-pipeline` it exists only on non-default branches such as `setup3/integration`, not on `main`; checked with `git ls-tree` on both org repos). Changes to `redigerNoteModification`, `normaliserNoteClient`, `analyserSegment` or `retirerAjoutDeLaNote` must stay compatible with that contract and be agreed with the station owners first. [`HANDOVER.md` section 12, commit 455593f]
18. **Never commit secrets or customer data.** No real `.env`, no password, token, webhook URL with a key, phone number or e-mail of a customer. `.gitignore` already excludes `.env` and `.env.*` except `.env.example`. [`CLAUDE.md` section 6, `.gitignore`]
19. **Never run anything against production yourself**: no SQL on the real database, no n8n import or activation, no `curl` to the production webhooks. Write the command, say where to run it, and let a human run it. [`CLAUDE.md` section 2 rule 5, section 8 "Dis toujours où taper"]

Generated or derived files, never edit by hand: `dist/` (Vite output, gitignored), `db/schema.sql` (pg_dump), the `query`/`jsCode` fields inside the 7 synced `infra/*.workflow.json` (derived from the specs; see rule 11 for the two that are not), `package-lock.json` (npm). `infra/docker-compose.vps.yml` and `infra/crm-postgres-inspect.txt` are snapshots of the VPS on 31/07/2026, not deployable files.

Secrets: never in git. Real values live on the VPS in `/root/.env` (shared with n8n, `CRM_` prefix) or in an `env_file` such as `/root/crm.env` (which one is used is unverified; `infra/stock.md` section 3 shows how to check without printing values). Database role passwords are set by hand. The handover's secret package is `_HANDOVER/_SECRETS/CBDOO-LUMECAV-SECRETS.zip`. Never print, log or return `CRM_SECRET_WEBHOOK_MAIL` or `CRM_SECRET_INGESTION_AVIS` (`server.js` lines 81 to 84). Never push a real `.env`.

Branches: `main` is the live/default branch of this org repo and contains the latest code (132 commits, head 77fe761; the newest code commit is c3cd95a of 16/10/2026). Production builds a branch named `main` too, but from the VPS clone, so "live" means "whatever `main` commit the VPS last built", which is unverified (check with `git -C /root/crm-cbdoo log --oneline -1` on the VPS). There are no git tags. `feat/transporteur-relais-colissimo` (4 commits, migrations 029 to 031) is **not merged**; whether it was deployed is unverified. `handover/uncommitted-2026-10-16` adds one read-only SQL diagnostic (`infra/releves/2026-09-19-etat-des-lieux.sql`) and a junk `.test` file. All other branches are already merged into `main`.

Where the VPS deploys from: the VPS clone `/root/crm-cbdoo` pulls from a remote named `saad` = `SaadLab06/crm-cbdoo` (Saad's personal GitHub), not from this org repo (`infra/stock.md` section 4). Moving it is an open action, see [`docs/handover/deploy.md`](docs/handover/deploy.md).

## Glossary

| Term | Meaning |
|---|---|
| SAV (service après-vente) | After-sales customer service. Jay is the SAV agent and the only user. |
| CBDOO | The client company; shop at cbdoo.fr (WooCommerce on WordPress). |
| Fiche (client) | Customer record (`clients` table) and its screen (`src/Fiche.jsx`). |
| File du jour | "Today's queue", the home screen: all open tasks (`a_faire`), not only today's. Plus orders to validate and late shipments at the top. |
| Tâche | Task (`taches`). Types: `rappeler` (missed call, "À rappeler"), `a_completer` (answered call to qualify, "À compléter"), `appeler_nouveau` (welcome call to a first-time buyer, "Appel de bienvenue"), `avis` (review not rated 5), or free text for manual tasks. Status `a_faire`, `fait`, `archivee`. |
| Qualification | The "Je suis en train d'appeler le client" panel that closes a call task: problem, outcome, customer feeling (`ressenti`), comment. Stored on `interactions` (migrations 005, 013). |
| Interaction | One timeline event (`interactions`): call in/out/missed, SMS in/out, mail in/out, chat, `note_vocale` (Jay's note after a call). |
| Primo / primo-client | First-time buyer (`commandes.primo`), verified by the `bienvenue-primo` workflow (migration 025). |
| Renvoi | A parcel re-sent to a customer (lost parcel etc.). Mirrored one-way to the Google Sheet "Renvois". |
| Retour | A parcel returned by a customer. Entered by hand. Statuses: `Retour programmé`, `En transit retour`, `Reçu à l'entrepôt`, `Jamais reçu`. |
| Colis / transporteur | Parcel / carrier. Carriers: Colissimo (La Poste, plugin "LPC" in WooCommerce), Chronopost, GLS. |
| Point relais | Pickup point. |
| Commande exportée | Order already exported by the warehouse via the WooCommerce plugin "Advanced Order Export for WooCommerce" (meta `woe_order_exported = 1`). |
| Note client / customer_note | The WooCommerce order's customer note. The only WooCommerce field the CRM writes. |
| Modifier (panneau) | The order panel where Jay says what to add (ajout, échantillon, échange) or remove (annulation) in a parcel. Writes a note plus stock movements; never order lines. |
| Statut CRM | Order status computed at read time (`statut-commande.js`): À valider, Prête à expédier, Ancienne, Envoyée, Terminée, En attente, Non validée. |
| Valider | Jay's validation of an order (`commandes_crm`, migration 019), which makes it "Prête à expédier". |
| Stock SAV / mouvement | Stock movement sent by the SAV to `stock_cbdoo`. Types: `annulation_export` (+), `echantillon` (-), `cadeau_ajout` (-), `echange_envoi` (-), `renvoi_colis_perdu` (-), `retour_revendable` (+), and technical `contre_passation`. |
| Contre-passation | Reversal entry that cancels an earlier stock line by its uuid (`annule_uuid`). The journal is never edited. |
| Palier / grammage / variété | Weight tier (the shop sells fixed weights such as 1, 4, 10, 20, 50, 100 g, per Saad's `note-spec-questions.md` in the offline handover package), weight in grams, and strain/variety name. Product names follow "VARIETE - N grammes" (`composition-commande.js`). The Modifier panel also accepts a free weight in whole grams up to 500 g (since 29/09/2026), entered as a single grams field (since 07/10/2026, commit cd9f385). |
| Échantillon / cadeau / échange | Sample / gift or extra item / replacement item. |
| Lot, Étape, Livrable | Project phases: "Lot" = work package (Lot 3 is this app), "Étape" = step within it, "Livrable" = deliverable. |
| Banc (d'essai) | Test bench script in `outils/bancs/`. |
| Relevé | A snapshot or measurement of production state (often dated). |
| Correctif | A dated fix section in an n8n spec that must be applied by hand in the n8n UI. |
| Tasker | Android automation app on Jay's work phone: reports calls/SMS to n8n and sends queued SMS. |
| Pouls / santé | `/api/pouls` (cheap counters to show a "du neuf · Actualiser" banner) and `/api/sante` (health). |
| Avis | Customer reviews (Google, Trustpilot, Avis Garantis). The tab is hidden (`actif: false`). |
| `crm_web`, `crm_app`, `stock_app`, `stock_lecture` | Postgres roles: app, n8n, n8n on stock DB, app read-only on stock DB. |
