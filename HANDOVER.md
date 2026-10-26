# CRM SAV CBDOO (folder `crm-sav`): handover

> **About this repo copy** (GitHub org `france-cbdoo`, 2026-10-16): copied from `SaadLab06/crm-cbdoo` with all branches and tags.
> Work that existed only on Saad's machine was pushed to: `handover/uncommitted-2026-10-16`.
> Credentials, raw customer data and large binaries are NOT in this repo; they are in the offline handover package (`_HANDOVER` zips; `_SECRETS` is shared separately). Wherever this doc says "this zip" or "SECRETS.zip", it means that package.

> A single-user web CRM for CBDOO's after-sales agent (Jay): Node/Express API plus React front in one Docker container on CBDOO's Hostinger VPS, fed by n8n workflows. Client: CBDOO (cbdoo.fr). Status: live in production, still being developed (mostly by Karol on the CBDOO side). Last activity: 2026-10-07 (last commit on `origin/main`, c155a11). The last commit on the local `main` branch is from 2026-09-30.

Most of the project documentation is in French, inside the repo. Read these first:
`crm-cbdoo/crm-cbdoo/CLAUDE.md` (fixed architecture decisions and data traps),
`infra/build-et-deploiement.md` (build, deploy, rollback), `infra/stock.md` (the last full production procedure),
`infra/points-ouverts.md` (open points register).

---

## 1. What it is

- A web app used by **Jay**, CBDOO's SAV (after-sales) agent. It has one user, a password-only login and no sign-up (`CLAUDE.md` §1, §5).
- Visible tabs (`src/Accueil.jsx`): File du jour (daily task queue), Clients, Commandes, Téléphone (calls and SMS), Mails, Retours, Renvois, Transporteur (parcel tracking), Stock SAV, Historique. The Avis (reviews) and Règles SAV tabs exist but are hidden with `actif: false`.
- Data comes from a PostgreSQL 16 database (`crm_cbdoo`) that **n8n** fills from WooCommerce webhooks, Gmail, Tasker (an Android app on Jay's phone that logs calls and sends SMS) and carrier APIs. The app reads the database and writes only to its own tables. Everything that touches WooCommerce, Gmail, the Google Sheet "Renvois" or the stock database goes through n8n webhooks (`CLAUDE.md` §4, §5; `.env.example`).
- Since 27/09/2026 the only WooCommerce write the CRM makes is appending text to an order's `customer_note` (through n8n). It never edits order lines or totals (`infra/n8n-commande-modifier.md`, "Correctif du 27/09/2026").
- A second database, `stock_cbdoo`, lives in the same Postgres container. It is an append-only journal of stock movements that the SAV sends through n8n (`brief-stock.md`, `PLAN-stock.md`, `DECISIONS-stock.md`, `db/stock/`).
- **Saad's part:** the "Modifier la commande" feature (commits 8f121d5 and 8db9f2e, 21 and 22 Sep 2026), its n8n workflow `crm-commande-modifier`, the standalone mockup and the spec questions at the folder root. Saad also wrote the `customer_note` contract that the CRM's note format follows (commit 455593f is titled "Format de note (contrat Saad)"; the contract lives in the `cbdoo-pipeline` project). The repo history shows that Karol (Karol Kulig) wrote most of the code, before and after that feature. Karol appears to be CBDOO's in-house owner of the CRM: `infra/n8n-avis-mails.md` uses the mailbox karol@cbdoo.shop, and the docs refer to "décisions de Karol".
- People named in the docs: Jay (the SAV user), Karol (CRM owner on the CBDOO side), Lukasz (stock, future "CRM Stock"), Michal (team sheet, in the related `cbdoo-pipeline` contract).

## 2. Status: where it stands

- **Top level `E:/Saad/crm-sav` is not a git repo.** The app repo is the nested folder `crm-cbdoo/crm-cbdoo/`, which has its own `.git`.
- **Production:** live at https://crm.srv1048592.hstgr.cloud (`CLAUDE.md` §2, `messages/Karol-message.txt`). Which commit and which migrations are deployed right now is **unverified**. `db/etat-migrations.sql`, run in DBeaver, reports which migrations are applied.
- `infra/stock.md` (written 23/09/2026) says production had never received Saad's work at that date, and gives the step-by-step procedure that deploys it together with the Stock SAV work (migrations 016 to 018, the `stock_cbdoo` database, five new variables, three n8n workflows). Whether and when that procedure was run is **unverified**.
- **Current local branch:** `main` at 455593f (2026-09-30). It is **3 commits behind `origin/main`** (c155a11, 2026-10-07: "Modifier" reduced to a single grams field, note format fixes). There are no local commits that `origin` lacks (`git rev-list origin/main..main` = 0).
- **Remote-tracking branches present in the zipped `.git`** (11 branches on `origin`, plus `karol/main`). Their commits are in the local object store (checked with `git cat-file` and `git fsck --connectivity-only`), so they survive even if GitHub goes away:
  - `origin/main` (c155a11, 2026-10-07): the reference branch. The VPS deploys from this repo (see §3).
  - `origin/feat/transporteur-relais-colissimo` (d9f0a41, 2026-10-05): **not merged into main**. It has 4 commits and adds migrations 029, 030 and 031 (Colissimo multi-label parcels, pickup-point "au relais depuis X j", "Colis non retiré" task) plus spec correctifs dated 05/10 in `infra/n8n-colissimo-rattrapage.md` and `infra/n8n-tache-livraison.md`. Whether it was deployed or dropped is unverified.
  - All the other branches are already merged into `origin/main`: `stock-sav`, `feat/ux-stock-lot2`, `feat/refonte-commandes-file`, `feat/primo-bienvenue`, `feat/rattrapage-statuts`, `feat/affichage-transporteurs-bienvenue`, `fix/bienvenue-recentes-leger`, `fix/modifier-unique-sans-lignes-woo`, `fix/statuts-mise-en-service`, and `karol/main` (558de25, 2026-09-08, the old repo's head).
- **To start from the latest code** in the zip copy: `git checkout main && git merge --ff-only origin/main`.
- **Uncommitted changes:** none to tracked files. Untracked:
  - `infra/releves/2026-09-19-etat-des-lieux.sql`: a read-only diagnostic SQL script (SELECTs only) for the production database. It looks worth committing.
  - `infra/releves/.test`: a 34-byte test file with a timestamp. Junk.
- **Ignored files present in the working tree:** `dist/` (stale local front build), `tmp-faux.mjs`, `tmp-p1.mjs`, `tmp-p2.mjs` (throwaway mock servers with fake data, hardcoded to `/Users/karol/crm-cbdoo/dist`), and `.DS_Store` files. (`node_modules/`, `.claude/` and `.omc/` are also present but are left out of the zip.)
- **Git worktrees:** only the main one. **Stashes:** none.
- **Commit authors:** Karol Kulig (95 commits, 2026-07-31 to 2026-09-23), Karol (36 commits, 2026-09-24 to 2026-10-07), SaadLab06 (2 commits).

## 3. Where it lives

- **Live app:** https://crm.srv1048592.hstgr.cloud. The planned domain `crm.cbdoo.fr` does not exist yet: the DNS is at IONOS, and it may only be added to the Traefik rule once `dig +short crm.cbdoo.fr` returns 72.60.213.19 (`CLAUDE.md` §3).
- **Host:** Hostinger VPS "KVM 2" (8 GB), Ubuntu, host `srv1048592.hstgr.cloud`, IP 72.60.213.19 (`CLAUDE.md` §2).
  - The app container `crm` is a service added to `/root/docker-compose.yml`, on network `root_default` behind Traefik (`root-traefik-1`, ACME resolver `mytlschallenge`). It runs with `mem_limit: 512m` and `memswap_limit: 512m` (`infra/crm-session.md` §4).
  - **The `crm:` service block itself is not stored in the repo.** `infra/docker-compose.vps.yml` is a 31/07/2026 copy taken before the service was added. Fragments are in `CLAUDE.md` §3 (Traefik rule), `infra/crm-session.md` §4 (memory limit) and `infra/build-et-deploiement.md` §6 (`build: ./crm-cbdoo`). Take a copy from the VPS.
  - Postgres container `crm-postgres` (image `postgres:16`, volume `crm_data`, bound to 127.0.0.1:5432, superuser `postgres`) was created by hand with `docker run`. It is deliberately not in the compose file (`infra/crm-postgres-inspect.txt`, `infra/crm-postgres.md`).
  - n8n runs as `root-n8n-1` at https://n8n.srv1048592.hstgr.cloud.
  - The VPS also runs gotenberg, evolution-api (WhatsApp) and crawl4ai. These are unrelated to the CRM: do not touch them.
- **Production clone:** `/root/crm-cbdoo` on the VPS. Per `infra/stock.md` §4 it has two remotes: `origin` = `karol2508/crm-cbdoo` (old, no longer updated) and `saad` = `SaadLab06/crm-cbdoo`, which the doc calls "la référence". **Deployments pull from `saad`.** How the VPS authenticates to that private repo (deploy key, token or SSH key) is not documented anywhere in the folder (unverified).
- **Git remotes in this folder** (`crm-cbdoo/crm-cbdoo/.git/config`):
  - `origin` = https://github.com/SaadLab06/crm-cbdoo.git. **This is Saad's personal private GitHub account. The employer cannot access it and it may be deleted.** The `.git` folder in this zip is your copy of the full history.
  - `karol` = git@github.com:karol2508/crm-cbdoo.git (Karol's older repo, stopped at 558de25).
- **Action required:** before the SaadLab06 repo disappears, a repo owned by CBDOO or the company must become the deployment source. Push the history from this zip to it (for example `git push <new-remote> 'refs/remotes/origin/*:refs/heads/*'`), then repoint the remote on the VPS clone (`/root/crm-cbdoo`) and remove whatever GitHub credential the VPS uses for Saad's repo. Until that is done, `git fetch saad` on the VPS will fail as soon as the SaadLab06 repo is deleted or its access is revoked.

## 4. Tech stack

- **Runtime:** Node 24.18.1 in production (pinned in `Dockerfile`, image `node:24.18.1-trixie-slim`). `package.json` `engines`: `>=22.12.0 <26.0.0`. ES modules (`"type": "module"`).
- **API:** Express 5.2.1, `pg` 8.22.0 (no ORM, parameterized SQL only), `cookie-session` 2.1.1 (stateless signed cookie, 30 days), `@node-rs/argon2` 2.0.2 (argon2id password hash).
- **Front:** React 19.2.8 and Vite 8.2.0 with `@vitejs/plugin-react` 6.0.5. The build output `dist/` is served by Express. `libphonenumber-js` is a dev dependency.
- **Database:** PostgreSQL 16. Database `crm_cbdoo` (role `crm_web` for the app, `crm_app` for n8n) and database `stock_cbdoo` (roles `stock_app` for n8n, `stock_lecture` for the app).
- **Infra:** Docker Compose, a multi-stage Dockerfile built on the VPS (no registry), Traefik with Let's Encrypt (TLS-ALPN-01), self-hosted n8n.
- **Tests:** plain Node scripts in `outils/` (`npm run verifier`, `npm run bancs`, `npm run banc:stock`, `npm run workflows`). There is no test framework.

## 5. Folder map

Root `E:/Saad/crm-sav/`:
- `crm-cbdoo/crm-cbdoo/`: **the app repo** (git). Everything below is inside it unless noted.
  - `CLAUDE.md`: architecture decisions, infra facts, database traps, routes. About 910 lines, French. The main reference.
  - `server.js`: the whole API plus static serving (about 7,650 lines). Section 1 refuses to start if a mandatory variable is missing.
  - `src/`: React screens. `Accueil.jsx` holds the tabs and the navigation stack. `api.js` is the HTTP client. One file per tab (`FileDuJour.jsx`, `Fiche.jsx`, `Commandes.jsx`, `ModificationCommande.jsx`, `Stock.jsx`, `Transporteur.jsx`, `Mails.jsx`, and so on).
  - `sms-segments.js`, `composition-commande.js`, `catalogue-boutique.js`, `mouvements-stock.js`, `libelles-commande.js`, `config-metier.js`, `statut-commande.js`: root modules shared by the server and the front. **Each one must be listed in the `COPY` lines of the `Dockerfile`** (the build stage for the ones the front imports, the runtime stage for the ones `server.js` imports), or the build or the container start breaks (incident of 22/09/2026). `outils/verifier-dockerfile.mjs` checks this.
  - `db/schema.sql`: schema dump, refreshed after migrations 007 to 012 (commit 43334ab). `db/migrations/001` to `028`: incremental SQL, applied by hand. `db/grants.sql`: creates `crm_web` (without password) and its rights, re-run after every migration. `db/etat-migrations.sql`: shows which migrations are applied. `db/verif-crm-web.sql`: checks the rights. `db/stock/`: the `stock_cbdoo` schema (`001-base-stock.sql`), its grants and checks.
  - `infra/`: operations docs (`build-et-deploiement.md`, `crm-postgres.md`, `crm-session.md`, `crm-web-role.md`, `stock.md`, `points-ouverts.md`), n8n specs (`n8n-*.md`, which are the source of truth) and the derived n8n exports (`n8n-*.workflow.json`, credentials left as placeholders). `docker-compose.vps.yml` and `crm-postgres-inspect.txt` are reference copies of the VPS state from 31/07/2026 and are never deployed.
  - `outils/`: `verifier-chargement.mjs`, `verifier-composition.mjs` and `verifier-dockerfile.mjs` (pre-push checks), `bancs/` (test benches), `generer-hash-argon2.js` (produces `CRM_PASSWORD_HASH`), `synchroniser-workflows.mjs` (checks that the n8n JSON matches the specs).
  - `reference/crm_sav_cbdoo_prototype.jsx`: the original visual prototype with fake data. It is not wired to anything.
  - `brief-stock.md`, `PLAN-stock.md`, `DECISIONS-stock.md`: brief, plan and decisions (D1 to D19) of the Stock SAV project (23/09/2026 onward).
  - `Dockerfile`, `.dockerignore`, `.env.example` (template with fake values), `package.json`, `package-lock.json`, `vite.config.js`, `index.html`.
- `crm-cbdoo/__MACOSX/`: macOS archive metadata left over from unzipping. Junk.
- `crm-cbdoo.zip` (25 MB): an earlier archive of Karol's repo (its `.git` points to `karol2508/crm-cbdoo`, `main` at 00c385c of 2026-09-08), including `node_modules`, `.git` and a `.claude/settings.local.json`, with files dated up to 2026-09-20. It appears to be what `crm-cbdoo/` was extracted from. It contains only `.env.example`, no real `.env`. It is redundant with the extracted folder.
- `Modifier_la_commande_CRM_SAV.docx`, `maquette-modifier-commande.html`, `catalogue-produits.txt`, `note-spec-questions.md`, `messages/`: non-code files, see §11.

## 6. Run it locally

Prerequisites:
- Node between 22.12.0 and 25.x. Production uses 24.18.1 (`package.json` engines, `Dockerfile`). Use npm with the committed lockfile.
- PostgreSQL 16 with a `crm_cbdoo` database. Build it from `db/schema.sql`, then the later migrations from `db/migrations/` in order, then `db/grants.sql`. The test bench was built that way, from the schema plus migrations 012 to 017 plus grants (`PLAN-stock.md` §6, "Testé"). Then set a password for `crm_web` (`infra/crm-web-role.md`). `db/schema.sql` starts with a `\restrict` line written by a recent `pg_dump` (16.14), so load it with a recent `psql` 16 client; an older client rejects that line.
- For the Stock tab: a `stock_cbdoo` database built from `db/stock/001-base-stock.sql` and `db/stock/grants.sql`.

Commands (from `crm-cbdoo/crm-cbdoo/`, scripts checked against `package.json`):
```
npm ci
npm start            # node server.js : API on CRM_PORT (default 3000)
npm run dev          # vite on :5173, proxies /api to http://localhost:3000 (vite.config.js)
npm run build        # vite build -> dist/
npm run verifier     # node --check + load test + composition + Dockerfile check + vite build. Mandatory before any deploy push.
npm run bancs        # Colissimo/Chronopost timelines + "Modifier la commande" benches (no Postgres needed)
npm run banc:stock   # end-to-end Stock bench, needs two real Postgres DBs and the BANC_* variables, else prints "non lancé" and exits 0
npm run workflows    # checks that the n8n JSON exports match the .md specs
node outils/generer-hash-argon2.js   # reads a password, prints the CRM_PASSWORD_HASH line
```
Notes:
- `server.js` does **not** load a `.env` file (there is no dotenv). The variables must be in the process environment.
- The server refuses to start if any mandatory `CRM_*` variable from §8 is missing or malformed: webhook URLs and `CRM_BOUTIQUE_URL` must start with `https://`; `CRM_SESSION_SECRET`, `CRM_SECRET_INGESTION_AVIS` and `CRM_SECRET_EXPORT_POSTE` need at least 32 characters (and `CRM_SECRET_EXPORT_POSTE` must differ from the other secrets); `CRM_PASSWORD_HASH` must start with `$argon2id$`; `CRM_AVIS_TACHES_DEPUIS` must be a `YYYY-MM-DD` date. `outils/verifier-chargement.mjs` (lines 54 to 81) sets a complete set of fake values that pass these checks; you can copy it as a starting point for a local environment (webhook calls will then fail, which is expected).
- In `.env.example`, the `$` signs in `CRM_PASSWORD_HASH` are doubled for Docker Compose. When you set the variable directly, without Compose, each `$` must appear once (`.env.example` lines 59 to 72).
- Without `NODE_ENV=production` the session cookie is sent without the `Secure` flag, which is what lets the login work over plain http on localhost (`server.js` line 63).
- It was developed on a Mac (ARM) and deploys to x86 Linux. Read the lockfile platform check in `infra/build-et-deploiement.md` §1.

## 7. Deploy

Source: `infra/build-et-deploiement.md` §3 and §3 bis, and `infra/stock.md` §1, §4, §11, §13.
1. On the dev machine, `npm run verifier` must exit 0. Then push to the reference repo, which today is `SaadLab06/crm-cbdoo` (see §3).
2. On the VPS, before a deploy that carries a migration: dump the database (`docker exec crm-postgres pg_dump -U postgres -Fc crm_cbdoo > /root/sauvegardes/crm_cbdoo-<date>.dump`) and tag the running image (`infra/stock.md` §1).
3. On the VPS, from `/root`, in a shell where `umask` returns `0022`:
   `git -C /root/crm-cbdoo fetch saad`, `git -C /root/crm-cbdoo checkout main`, `git -C /root/crm-cbdoo merge --ff-only saad/main` (`infra/stock.md` §4). Older docs say `git -C /root/crm-cbdoo pull`.
4. Apply any new migration by hand: `docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 < /root/crm-cbdoo/db/migrations/NNN-....sql`, then re-run `db/grants.sql` the same way. Stock database changes go to `-d stock_cbdoo` with `db/stock/grants.sql`.
5. Run `docker compose build crm`, then `docker compose up -d crm`, then `docker compose logs crm --tail=40`. Look for no `[config]` lines and `[base] connexion etablie`.

Hard rules from the docs:
- Never `up --build`.
- Never `docker compose up -d` without the service name: it would recreate n8n and lose WooCommerce webhooks.
- Never change the `traefik` or `n8n` compose blocks.
- Never `docker image prune`.
- Never `docker run` without `--network root_default`.
- Never re-open port 5432.
- Never run `git pull`, `fetch`, `merge` or `docker compose build` under a restrictive `umask` (incident of 01/08/2026).

Rollback means rebuilding an older commit (`git checkout <sha>`, build, up). Then return the clone to `main`. Code rollback does not roll back migrations (`infra/build-et-deploiement.md` §3 bis, `infra/stock.md` §16).

n8n workflows are not deployed by git. Each `infra/n8n-*.workflow.json` is imported or edited by hand in the n8n UI, with credentials attached there. Several specs carry dated "Correctif" sections that must be applied by hand in the n8n UI: `n8n-commande-modifier.md` (27/09 and 29/09), `n8n-colis-decouverte.md` (29/09) and, on the unmerged branch only, `n8n-colissimo-rattrapage.md` and `n8n-tache-livraison.md` (05/10). Whether they were applied is unverified.

Database backups: daily `pg_dump -Fc` of `crm_cbdoo` to `/root/backups` by a script `backup_crm.sh` (on the VPS, not in the repo), with a copy to Google Drive (`infra/crm-postgres.md` §6, as observed on 31/07/2026). Restore uses `pg_restore`, never `psql`. **A tested restore procedure is not documented** (`infra/crm-postgres.md` §6); `infra/stock.md` §16 gives an untested, destructive full-restore command. Roles are not in the dumps. Whether `stock_cbdoo` (created after 23/09) is backed up is unverified.

## 8. Configuration and credentials

**This folder contains no real `.env` file, so SECRETS.zip has nothing for this project.** The real values live on the VPS, in `/root/.env` (shared with n8n, with `CRM_` prefixed names) or in an `env_file` such as `/root/crm.env`. Which of the two the compose file uses is unverified; `infra/stock.md` §3 shows how to check without printing values. The names below come from `.env.example` and the `process.env` reads in `server.js` (lines 63 to 179).

| Variable | What it is for | File inside SECRETS.zip |
|---|---|---|
| CRM_DATABASE_URL | Postgres URL, role `crm_web`, database `crm_cbdoo` (mandatory) | none (VPS env) |
| CRM_PORT | Listen port in the container (optional, default 3000) | none (VPS env) |
| CRM_SESSION_SECRET | Session cookie signing key, at least 32 characters. Rotating it logs Jay out. (mandatory) | none (VPS env) |
| CRM_PASSWORD_HASH | argon2id hash of Jay's login password, must start with `$argon2id$` (mandatory) | none (VPS env) |
| CRM_WEBHOOK_MAIL_ENVOI | n8n webhook that sends mail replies through Gmail (mandatory, https) | none (VPS env) |
| CRM_WEBHOOK_MAIL_TRAITE | n8n webhook that marks a mail thread as handled (mandatory, https) | none (VPS env) |
| CRM_SECRET_WEBHOOK_MAIL | `x-crm-secret` header for ALL outgoing webhooks to n8n. The same value is set in n8n. (mandatory, non-empty; the docs say to generate it with `openssl rand -hex 32`) | none (VPS env) |
| CRM_WEBHOOK_RENVOI_CREER / _MODIFIER / _SUPPRIMER | n8n webhooks that mirror Renvois to the Google Sheet (mandatory, https) | none (VPS env) |
| CRM_WEBHOOK_COMMANDE_MODIFIER | n8n webhook `crm-commande-modifier`, which appends to the WooCommerce `customer_note` (mandatory, https). The comment in `.env.example` still describes the old line-editing contract, replaced on 27/09. | none (VPS env) |
| CRM_BOUTIQUE_URL | Shop root for the public WooCommerce Store API catalogue, `https://cbdoo.fr` (mandatory) | none (VPS env) |
| CRM_AVIS_GARANTIS_CLE | Public key of the Avis Garantis API (mandatory, not secret per `.env.example`) | none (VPS env) |
| CRM_AVIS_GARANTIS_SCOPE | Avis Garantis scope, default `site` (optional) | none (VPS env) |
| CRM_SECRET_INGESTION_AVIS | Secret n8n uses to call `POST /api/avis/ingerer` (inbound), at least 32 characters (mandatory) | none (VPS env) |
| CRM_SECRET_EXPORT_POSTE | Secret the expedition station uses to call `POST /api/expedition/exports` (inbound, migration 033), at least 32 characters and different from the other CRM secrets (mandatory). The same value is set in the station's configuration. | none (VPS env) |
| CRM_AVIS_TACHES_DEPUIS | Start date for creating tasks from reviews, YYYY-MM-DD (mandatory) | none (VPS env) |
| CRM_STOCK_DATABASE_URL | Read-only Postgres URL, role `stock_lecture`, database `stock_cbdoo` (mandatory) | none (VPS env) |
| CRM_WEBHOOK_STOCK_MOUVEMENT | n8n webhook that inserts a stock movement (mandatory, https) | none (VPS env) |
| CRM_WEBHOOK_COMMANDE_LIRE | n8n webhook that reads a WooCommerce order's status and export meta (mandatory, https) | none (VPS env) |
| CRM_EXPORT_META_CLES | WooCommerce "exported" meta name(s), comma separated, default `woe_order_exported` (optional) | none (VPS env) |
| CRM_EXPORT_META_ABSENTE | Meaning of a missing export meta, `non_exportee` (default) or `inconnue` (optional) | none (VPS env) |
| CRM_UTILISATEUR_SAV | Name recorded as "saisi par", default `Jay` (optional) | none (VPS env) |
| NODE_ENV | Set to `production` by the `Dockerfile`; only controls the cookie `Secure` flag | none (set in image) |
| BANC_CRM_URL, BANC_STOCK_URL, BANC_STOCK_LECTURE_URL, BANC_ADMIN_CRM_URL, BANC_ADMIN_STOCK_URL, BANC_SECRET, BANC_PORT | Local-only settings for `npm run banc:stock` (`outils/bancs/stock-mouvements.mjs`, `outils/bancs/stock-faux-n8n.mjs`) | none (set by hand) |

Credentials kept outside the app's environment, which the successor also needs:
- Postgres roles `postgres`, `crm_app`, `crm_web`, `stock_app` and `stock_lecture`. Their passwords are set by hand (`infra/crm-web-role.md`, `infra/stock.md` §7). `crm_app` has no recreation script (`infra/crm-postgres.md` §5).
- The n8n instance environment, from `infra/docker-compose.vps.yml`: `WOO_CK`, `WOO_CS`, `WOO_WEBHOOK_SECRET`, `TASKER_WEBHOOK_TOKEN`, `SSL_EMAIL`, `SUBDOMAIN`, `DOMAIN_NAME`, `GENERIC_TIMEZONE`. `infra/n8n-commande-modifier.md` §4 adds `WOO_URL` and `CRM_SECRET_WEBHOOK_MAIL`.
- The n8n credentials themselves (names taken from the placeholders in `infra/n8n-*.workflow.json`): "WooCommerce API", a WooCommerce key in Basic Auth ("CBdooo, clé API WooCommerce en Basic Auth"), "Postgres CRM" (role `crm_app`), "Postgres Stock" (role `stock_app`), "GLS - OAuth2", "Colissimo - suivi", the Header Auth "x-crm-secret", and the Gmail accounts. Chronopost tracking needs no credential (`infra/n8n-colis-polling.md`).

**Hardcoded credentials found in files that ship in the project zip:**
- Hardcoded in `messages/Karol-message.txt` (line 3: CRM web login password; line 10: VPS SSH password; line 13: a 64-character hex "clé secret"), rotate or move to env. That file is not covered by the SECRETS.zip rules, so it ships inside the project zip. Treat these as compromised: change Jay's password (new `CRM_PASSWORD_HASH`), the SSH password, and whichever secret the hex key is, then delete the file. The message itself says security was changed after an earlier visit, so some of these may already be invalid (unverified).
- No other hardcoded secret was found (patterns checked: API key prefixes, JWTs, private keys, `password=`, `secret=`, `Bearer`, DB URLs with passwords, long hex strings). `.env.example` and the docs use placeholder values only. The `\restrict` key at the top of `db/schema.sql` is a pg_dump safety nonce, not a credential.

## 9. External services and accounts

| Service | What the CRM uses it for | Whose account (if known) |
|---|---|---|
| Hostinger VPS KVM 2 (`srv1048592.hstgr.cloud`, 72.60.213.19) | Runs the CRM, Postgres, n8n and Traefik | Unverified. The Karol message says "hostinger/vps il a les acces" without naming who. |
| n8n self-hosted (https://n8n.srv1048592.hstgr.cloud) | All integrations. 5 production workflows at the start, plus those specified in `infra/n8n-*.md` | Karol's n8n project. **The workflow `crm-commande-modifier` (id `TT2Nqq6YX598J5CR`) sits in Saad's personal n8n project (saadlabri123@gmail.com)** (`infra/n8n-commande-modifier.md` §4; it was created inactive on 21/09/2026). Transfer it before Saad's n8n user is removed. |
| WooCommerce / WordPress shop https://cbdoo.fr | Orders (webhooks into n8n), public Store API catalogue, `customer_note` writes through n8n. Plugins in use: "Advanced Order Export for WooCommerce" (meta `woe_order_exported`) and the Colissimo plugin (LPC meta). | CBDOO. The REST API key is the one "used for the CRM-SAV in n8n" (Karol message). |
| GitHub | `SaadLab06/crm-cbdoo` (current reference, Saad's personal account), `karol2508/crm-cbdoo` (old) | See §3 |
| Gmail | SAV mailbox polled by n8n every 2 minutes, label `crm-traite`; karol@cbdoo.shop (Google review emails); lukasz@cbdoo.shop (Trustpilot emails) | CBDOO mailboxes. The SAV mailbox address is unverified. |
| Google Sheets | Sheet "Renvois", written through n8n webhooks | Unverified |
| Google Drive | Off-site copy of the daily DB dumps | Unverified |
| Tasker (Android, Jay's phone) | Call events and the outgoing SMS queue, polled every 2 minutes | Jay's phone |
| Avis Garantis (api.guaranteed-reviews.com) | Review collection by the CRM server every 30 minutes | CBDOO |
| Trustpilot, Google Business Profile | Reviews arrive as notification emails parsed by n8n | CBDOO |
| Colissimo (ws.colissimo.fr), Chronopost (ws.chronopost.fr), GLS (api.gls-group.net) | Parcel tracking through n8n workflows. GLS uses an OAuth2 credential, Colissimo a custom-auth credential, Chronopost none. | CBDOO carrier accounts (unverified) |
| Let's Encrypt via Traefik | TLS certificates | ACME email in `SSL_EMAIL` |
| IONOS | DNS of cbdoo.fr. `crm.cbdoo.fr` is still pending. | CBDOO (access "demandé à un collègue", `CLAUDE.md` §3) |

## 10. Known issues, open tasks, next steps

1. **Deployment source is Saad's personal repo** (`saad` remote on the VPS clone). Migrate it to a repo the company or CBDOO owns, then repoint the VPS and remove the GitHub credential it uses. See §3.
2. **The n8n workflow `crm-commande-modifier` lives in Saad's personal n8n project.** Move it to Karol's project. Check that the 27/09 and 29/09 correctifs (customer_note only, `remplacer` mode) are applied in the live workflow.
3. **Rotate the credentials** exposed in `messages/Karol-message.txt`, then delete the file.
4. Local `main` is 3 commits behind `origin/main`. The branch `feat/transporteur-relais-colissimo` (migrations 029 to 031) is unmerged and its status is unknown.
5. Stock: `vue_stock` stays wrong until sales movements (`source = 'export'`) are recorded. That is the next planned step on the n8n side (`DECISIONS-stock.md` D1, `infra/stock.md` §17). Lukasz's "CRM Stock" read roles are still to be created.
6. n8n spec correctifs (see §7) must be applied by hand in the n8n UI; whether they are is unverified.
7. Open points listed in `infra/points-ouverts.md` §8:
   - `/api/login` has no rate limit (`crm-session.md` §4 bis).
   - The DB restore procedure is undocumented and the 30/07 restore test was not written down.
   - Role `crm_app` has no recreation script.
   - `evenements_tasker` is never purged by `backup_crm.sh`.
   - Local Node 25.6.1 versus 24.18.1 in production.
   - Compose hygiene: `version: "3.7"`, `api.insecure`, `SSL_EMAIL`, leftover `WOO_CK`/`WOO_CS`.
8. Hidden tabs: Avis (written, deployed, hidden) and Règles SAV (Lot 6). Lots 4 to 8 are out of scope (`CLAUDE.md` §9).
9. `crm.cbdoo.fr` is waiting for IONOS DNS access.
10. Saad's questions to Karol in `note-spec-questions.md`:
    - The shop sells only fixed weights.
    - Box contents are not stored anywhere.
    - Is there a test shop?

    Later commits changed the feature: "Modifier" became note plus stock movements (27/09), then a single grams field (07/10). Whether a WooCommerce test shop exists is unverified; the bench used real order 457118, which Karol created for testing.

## 11. Non-code files in this folder

- `Modifier_la_commande_CRM_SAV.docx`: Karol's French spec for the "Modifier la commande" panel (created 20/09/2026), with 2 screenshots (their content was not checked for customer data).
- `maquette-modifier-commande.html`: Saad's standalone HTML mockup of that spec. It has real product names and observed prices embedded, no network calls, and saves nothing.
- `catalogue-produits.txt`: 1,852 lines of `product variation name|price in cents` observed in sales. It was the data source for the mockup.
- `note-spec-questions.md`: Saad's draft message to Karol with open questions on the spec.
- `messages/Karol-message.txt`: access notes. **Contains plaintext credentials** (see §8).
- `crm-cbdoo.zip`: an older archive of the repo (see §5).
- `crm-cbdoo/crm-cbdoo/reference/crm_sav_cbdoo_prototype.jsx`: the original UI prototype, with fake customer data.
- Personal data in the repo: a few real-looking customer phone numbers appear in `infra/n8n-sms-recus.md` and `infra/points-ouverts.md` (sample query output), and `db/migrations/025-primo-verifie-exclusions-bienvenue.sql` lists internal staff phone numbers and email addresses used as exclusions. They are also in the git history.

## 12. Related projects

- **cbdoo-pipeline**: CBDOO's shipping station. Its `docs/CONTRAT_NOTE_COMMANDE.md` defines the `customer_note` grammar that this CRM's "Modifier" writes and that the station's label button reads (`label_button/button.py`). Any change to `composition-commande.js` (`redigerNoteModification`, `normaliserNoteClient`) must stay compatible with that contract, and the contract says changes are announced first to Saad, Michal, Lukas and Karol.
- **CBD**: the cbdoo.fr WordPress plugins (product page, B2B page) and design work. Same shop whose Store API the CRM reads; no direct code link.
- **cbdoo**: a Microsoft Clarity triage tool for cbdoo.fr. No code link.

## 13. Open questions for Saad

- Will you transfer `SaadLab06/crm-cbdoo` (with all branches) to Karol or the company before leaving, or should the successor push the zipped history to a new repo? Who has push access to it today (Karol's 2026-10 commits are on it)?
- How does the VPS clone `/root/crm-cbdoo` authenticate to `SaadLab06/crm-cbdoo` (deploy key, personal access token, an SSH key of yours)? It must be revoked once the remote is moved.
- Is the n8n workflow `TT2Nqq6YX598J5CR` active now, and has it been moved out of your personal n8n project?
- Was the `infra/stock.md` procedure (migrations 016 to 018, `stock_cbdoo`, five new variables) run in production, and when? Which commit and which migrations are live on the VPS right now? Was `feat/transporteur-relais-colissimo` deployed?
- Who wrote `messages/Karol-message.txt`, and are the three credentials in it still valid?
- Which Google account owns the Drive folder with the DB backups and the "Renvois" Sheet? Does `backup_crm.sh` also dump `stock_cbdoo`?
- Which accounts are in your name and must be revoked or handed over: your n8n user, any Hostinger or SSH access, any WooCommerce API key?
- Who at the employer is the contact for this project? Does Karol continue maintaining it alone, so that the employer's role is only to keep the code and the docs?

## 14. Packaging notes

_Added automatically when the zip was built._

- Left out of this zip as rebuildable or tool state: node_modules, virtualenvs (.venv, venv), caches (__pycache__, .pytest_cache, .next, .cache...), Rust/Tauri target/ build folders, AI-tool state folders (.claude, .omc, .tokensave, .serena, .playwright-mcp, .impeccable) and excalidraw.log.
- Moved to `_SECRETS/CBDOO-LUMECAV-SECRETS.zip` (same relative paths; credentials or raw customer data, share privately):
  - `crm-sav/messages/Karol-message.txt`
