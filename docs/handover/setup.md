# Local setup from zero (Windows first)

The project was developed on a Mac (ARM) and deploys to x86 Linux (`CLAUDE.md` section 3). Nothing in it is Mac-specific, and the lockfile includes the Windows x64 native bindings (`@node-rs/argon2-win32-x64-msvc`, `@rolldown/binding-win32-x64-msvc`, `lightningcss-win32-x64-msvc` in `package-lock.json`). Running it on Windows was not documented by the authors; the steps below are derived from the scripts and are marked where unverified.

You can work at three levels:

| Level | Needs | Gives you |
|---|---|---|
| A. Checks only | Node + npm | `npm run verifier`, `npm run bancs`, `npm run workflows`. Enough for most code changes. |
| B. UI without a database | Level A + a few environment variables | The real server and UI on localhost; every data screen shows "Les données ne sont pas accessibles pour le moment." Useful for layout work. |
| C. UI with a local database | Level B + PostgreSQL 16 (Docker Desktop is easiest) | Empty but working app; required for `npm run banc:stock`. |

There are **no seed fixtures** in the repo: a local database is empty (the stock bench seeds its own rows). Production data contains customer personal data; do not copy a production dump to a laptop unless the owner agrees.

## 1. Prerequisites

| Tool | Version | Why |
|---|---|---|
| Git for Windows | any recent | clone |
| Node.js | **24.18.1** recommended (the version pinned in the `Dockerfile`); allowed range `>=22.12.0 <26.0.0` (`package.json` `engines`) | the Mac used 25.6.1, which is end-of-life (`infra/build-et-deploiement.md` section 5). A local build that passes does not prove the container build passes. |
| npm | the one shipped with Node 24 (npm 11 was used on the Mac, `infra/build-et-deploiement.md` section 1) | `npm ci` against `package-lock.json` (lockfileVersion 3) |
| Docker Desktop | optional, for level C | runs `postgres:16` locally |
| DBeaver | optional | the authors run the SQL checks in DBeaver (`db/grants.sql` says it is plain SQL with no psql meta-command, so it runs as is in DBeaver; `db/schema.sql` and the diagnostic script on the handover branch do contain psql meta-commands) |

Use PowerShell or Windows Terminal for the commands below. All commands run from the repo root: several bench scripts open files by relative path (for example `infra/n8n-colis-polling.workflow.json` in `outils/bancs/chronopost-timeline.mjs`).

## 2. Clone and install

```powershell
git clone https://github.com/france-cbdoo/cbdoo-crm-sav.git
cd cbdoo-crm-sav
npm ci
```

`npm ci` installs exactly the lockfile. Never replace it with `npm install` in the Dockerfile; locally, `npm install` is only acceptable if you deliberately change dependencies (then see section 7).

## 3. Level A: run the checks

```powershell
npm run verifier     # must end with exit code 0 and print "[controle] server.js se charge sans erreur." along the way
npm run bancs        # 4 benches, no database, no network
npm run workflows    # ends with "<N> blocs verifies, 0 ecart(s)." and exit 0; any "DIVERGE : <node>" line is a failure
```

What each does is in [codebase.md](codebase.md), section "Tests and checks". If `npm run verifier` fails with `Failed to load native binding`, `node_modules` came from another platform: delete it and run `npm ci` again (`infra/stock.md` section 15).

`outils/verifier-chargement.mjs` fills each missing `CRM_*` variable with a fake value using `??=` (lines 54 to 81) and always forces `CRM_PORT=0`, so in a shell where you already set the level B variables below it loads `server.js` with your values instead. That is harmless: the script calls `process.exit(0)` right after the import, before any timer or webhook runs; at most the startup check (`SELECT current_user`) may begin against your local database.

## 4. Level B: the real server and UI, no database

`server.js` does **not** read a `.env` file (there is no dotenv); variables must be in the process environment. It refuses to start if any mandatory variable is missing or malformed (`server.js` section 1). It does **not** refuse to start when the database is unreachable: it logs `[base] connexion IMPOSSIBLE` and keeps serving the UI (`server.js` section 6).

1. Generate a login hash for a local password (never reuse the production password):

   ```powershell
   node outils/generer-hash-argon2.js
   ```

   It asks twice for a password of at least 12 characters, then prints a line `CRM_PASSWORD_HASH=$$argon2id$$v=19$$...` with **doubled** `$` (for Docker Compose). For a local shell, use the value with **single** `$` (remove one `$` of each pair). The script needs a real terminal; if it says "Ce script attend un vrai terminal", run it from PowerShell or Windows Terminal rather than an editor console or a pipe.

2. Set fake values for everything else, in the same PowerShell window. These mirror the fake values in `outils/verifier-chargement.mjs` lines 54 to 81; none is a real secret. Single quotes matter in PowerShell, because `$` inside double quotes is interpolated.

   ```powershell
   $env:CRM_PASSWORD_HASH = '<the hash from step 1, with single $ signs>'
   $env:CRM_SESSION_SECRET = 'local-dev-session-secret-at-least-32-chars'
   $env:CRM_DATABASE_URL = 'postgres://crm_web:LOCAL_PASSWORD@127.0.0.1:5432/crm_cbdoo'
   $env:CRM_STOCK_DATABASE_URL = 'postgres://stock_lecture:LOCAL_PASSWORD@127.0.0.1:5432/stock_cbdoo'
   $env:CRM_WEBHOOK_MAIL_ENVOI = 'https://controle.invalid/webhook'
   $env:CRM_WEBHOOK_MAIL_TRAITE = 'https://controle.invalid/webhook-traite'
   $env:CRM_SECRET_WEBHOOK_MAIL = 'local-dev-outgoing-secret'
   $env:CRM_WEBHOOK_RENVOI_CREER = 'https://controle.invalid/webhook-renvoi-creer'
   $env:CRM_WEBHOOK_RENVOI_MODIFIER = 'https://controle.invalid/webhook-renvoi-modifier'
   $env:CRM_WEBHOOK_RENVOI_SUPPRIMER = 'https://controle.invalid/webhook-renvoi-supprimer'
   $env:CRM_WEBHOOK_COMMANDE_MODIFIER = 'https://controle.invalid/webhook-commande-modifier'
   $env:CRM_WEBHOOK_COMMANDE_LIRE = 'https://controle.invalid/webhook-commande-lire'
   $env:CRM_WEBHOOK_STOCK_MOUVEMENT = 'https://controle.invalid/webhook-stock-mouvement'
   $env:CRM_BOUTIQUE_URL = 'https://cbdoo.fr'
   $env:CRM_AVIS_GARANTIS_CLE = 'cle-factice-locale'
   $env:CRM_SECRET_INGESTION_AVIS = 'local-dev-ingestion-secret-at-least-32-chars'
   $env:CRM_SECRET_EXPORT_POSTE = 'local-dev-export-poste-secret-at-least-32-chars'
   $env:CRM_AVIS_TACHES_DEPUIS = '2026-01-01'
   ```

   Notes:
   - Do **not** set `NODE_ENV=production` locally: in production the cookie is `Secure` and would not be set over plain `http://localhost` (`server.js` line 64, `infra/crm-session.md` section 2).
   - `CRM_BOUTIQUE_URL=https://cbdoo.fr` makes the "Modifier" product picker read the real public catalogue (read-only, no credentials). Use `https://controle.invalid` to stay offline.
   - With the fake webhook URLs, every action that goes through n8n (mail reply, Sheet mirror, customer note, stock send) fails, which is expected; the app shows the failure and keeps the input.
   - The Avis Garantis collector runs 60 s after start and every 30 minutes; with a fake key it logs a failure and retries later.

3. Start it, one of two ways:

   ```powershell
   npm run build
   npm start                 # http://localhost:3000 serves dist/ and /api
   ```

   or, for live reload, two terminals with the same variables in the first one:

   ```powershell
   npm start                 # terminal 1: API on :3000
   npm run dev               # terminal 2: Vite on http://localhost:5173, proxies /api to :3000 (vite.config.js)
   ```

4. Open the URL, log in with the local password. Without a database you should see the banner "Les données ne sont pas accessibles pour le moment." with a "Réessayer" button. That is the correct behaviour.

## 5. Level C: a local PostgreSQL 16

Using Docker Desktop. Use a different container name and a throwaway password; never point a laptop at production.

```powershell
docker run -d --name crm-pg-local -e POSTGRES_PASSWORD=localonly -p 127.0.0.1:5432:5432 postgres:16
docker cp db crm-pg-local:/tmp/db
docker exec crm-pg-local psql -U postgres -c "CREATE DATABASE crm_cbdoo"
docker exec crm-pg-local psql -U postgres -c "CREATE ROLE crm_app NOLOGIN"
docker exec crm-pg-local psql -U postgres -c "CREATE ROLE crm_web LOGIN"
docker exec crm-pg-local psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 -f /tmp/db/schema.sql
```

Why the two roles first: migrations 016 to 020 grant to `crm_web`, 023 and 025 grant to `crm_app`, and the check queries at the end of 013, 014, 017 to 021, 023 and 025 call `has_table_privilege('crm_web', ...)` or `has_column_privilege(...)`, which fail if the role does not exist, so both roles must exist before the migrations run; `db/grants.sql` itself names tables created up to migration 020, so it runs after them. In production `crm_app` exists already (created by hand, no script, `infra/crm-postgres.md` section 5). `docker cp` plus `psql -f` avoids Windows PowerShell re-encoding the UTF-8 SQL files when piping them.

`db/schema.sql` already contains migrations 001 to 012 (commit 43334ab). Apply the rest in order:

```powershell
foreach ($n in 13..28) {
  $f = Get-ChildItem db/migrations -Filter ("{0:D3}-*.sql" -f $n)
  docker exec crm-pg-local psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 -f "/tmp/db/migrations/$($f.Name)"
}
docker exec crm-pg-local psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 -f /tmp/db/grants.sql
```

`db/schema.sql` starts with a `\restrict` line written by `pg_dump` 16.14; an older `psql` rejects it (`HANDOVER.md` section 6). The `psql` inside a current `postgres:16` image is fine. The authors rebuilt a test database the same way, from the schema plus migrations 012 to 017 plus grants (`PLAN-stock.md` section 6), which shows replaying 012 is harmless. Whether 013 to 028 all apply cleanly on an empty database in one go is unverified; stop at the first error and read that migration's header.

Set the password of `crm_web` (interactive, nothing in shell history), then the stock database:

```powershell
docker exec -it crm-pg-local psql -U postgres -d crm_cbdoo
#   at the prompt:  \password crm_web     then  \q
docker exec crm-pg-local psql -U postgres -c "CREATE DATABASE stock_cbdoo ENCODING 'UTF8'"
docker exec crm-pg-local psql -U postgres -d stock_cbdoo -v ON_ERROR_STOP=1 -f /tmp/db/stock/001-base-stock.sql
docker exec crm-pg-local psql -U postgres -d stock_cbdoo -v ON_ERROR_STOP=1 -f /tmp/db/stock/grants.sql
docker exec -it crm-pg-local psql -U postgres -d stock_cbdoo
#   at the prompt:  \password stock_app   \password stock_lecture   \q
```

Then put the real local passwords in `CRM_DATABASE_URL` and `CRM_STOCK_DATABASE_URL` (32 alphanumeric characters is the production rule; locally anything without `@ / : # ?` works) and restart `npm start`. The log should show `[base] connexion etablie : crm_web@crm_cbdoo`. Verify rights with `db/verif-crm-web.sql` and `db/stock/verif-stock.sql` in DBeaver (connect as `postgres` to `127.0.0.1:5432`).

### The end-to-end stock bench

`npm run banc:stock` needs the two databases above and these variables (`outils/bancs/stock-mouvements.mjs` header); without them it prints `[banc stock] non lance : ...` and exits 0:

```powershell
$env:BANC_ADMIN_CRM_URL     = 'postgres://postgres:localonly@127.0.0.1:5432/crm_cbdoo'
$env:BANC_ADMIN_STOCK_URL   = 'postgres://postgres:localonly@127.0.0.1:5432/stock_cbdoo'
$env:BANC_CRM_URL           = 'postgres://crm_web:<pw>@127.0.0.1:5432/crm_cbdoo'
$env:BANC_STOCK_LECTURE_URL = 'postgres://stock_lecture:<pw>@127.0.0.1:5432/stock_cbdoo'
$env:BANC_STOCK_URL         = 'postgres://stock_app:<pw>@127.0.0.1:5432/stock_cbdoo'
npm run banc:stock
```

Do not set `BANC_SECRET` or `BANC_PORT`: the bench starts the fake n8n (`outils/bancs/stock-faux-n8n.mjs`) itself and passes its own values. Ports 3988 (fake n8n) and 3989 (the CRM server the bench imports) must be free (`outils/bancs/stock-mouvements.mjs`, constants `PORT_N8N` and `PORT`). The bench writes test rows into both databases; use it only on local databases.

## 6. Mac and Linux

Same steps with `export NAME='value'` instead of `$env:NAME = 'value'`, and `psql -f` directly if a recent client is installed. The original author's notes assume a Mac terminal ("[MAC]" in the French docs) and DBeaver.

## 7. If you change dependencies

The VPS builds with `npm ci` on Linux x64 glibc. After any change to `package-lock.json`, check it still lists the Linux binaries (`infra/build-et-deploiement.md` section 1):

```powershell
(Select-String -Path package-lock.json -Pattern 'linux-x64-gnu').Count   # must be > 0
Select-String -Path package-lock.json -Pattern '"[^"]*linux-x64-gnu"' -AllMatches | ForEach-Object { $_.Matches.Value } | Sort-Object -Unique
# expected to include "@rolldown/binding-linux-x64-gnu" and "lightningcss-linux-x64-gnu" (and "@node-rs/argon2-linux-x64-gnu")
```

If they are missing, regenerate for the target with `npm install --os=linux --cpu=x64 --libc=glibc --package-lock-only` and check that the Windows and Mac entries survived (the remediation was never needed so far, `infra/build-et-deploiement.md` section 1).
