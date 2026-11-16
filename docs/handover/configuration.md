# Configuration and external accounts

No real value is written here. Names, purposes, defaults and locations only.

## Where the real values live

- **VPS** `srv1048592.hstgr.cloud`: `/root/.env` (shared with n8n; the CRM only adds `CRM_`-prefixed names and never removes others) **or** a dedicated `env_file` such as `/root/crm.env`. Which one the `crm` service reads today is unverified. To find out without printing values (`infra/stock.md` section 3):

  ```bash
  grep -n -A40 '^  crm:' /root/docker-compose.yml | grep -nE 'env_file|environment|- CRM_|CRM_[A-Z_]+[=:]|\.env'
  docker inspect <crm container> --format '{{range .Config.Env}}{{println .}}{{end}}' | cut -d= -f1 | sort | grep -E '^CRM_'
  ```

- Compose reads `/root/.env` for substitution and passes to the container only the variables named in the `crm` service's `environment:` block, so the app never sees `WOO_CK`, `WOO_CS` or n8n tokens (`.env.example` header).
- Database role passwords: set by hand inside Postgres; copies are in the env file (inside the connection URLs) and in n8n credentials.
- n8n credentials: stored inside n8n (Karol's project, and Saad's personal project for one workflow).
- The handover secrets package: `_HANDOVER/_SECRETS/CBDOO-LUMECAV-SECRETS.zip` (contains `crm-sav/messages/Karol-message.txt` with a CRM login password, a VPS SSH password and a 64-character hex key; treat as compromised, rotate, then delete, `HANDOVER.md` section 8).

## Environment variables of the app

Read in `server.js` section 1 (lines 63 to 393), documented in `.env.example`. "Mandatory" means the server exits with code 1 and a `[config]` log line if it is missing or invalid.

| Variable | Mandatory | Purpose | Validation / default | External system |
|---|---|---|---|---|
| `CRM_DATABASE_URL` | yes | Connection URL to `crm_cbdoo` as `crm_web`, host `crm-postgres`, port 5432 | non-empty. Password 32 alphanumeric characters (no `@ / : # ?` in a URL) | Postgres (`infra/crm-web-role.md`) |
| `CRM_PORT` | no | Listen port inside the container | default `3000` | Traefik reaches it on `root_default` |
| `CRM_SESSION_SECRET` | yes | Signs the session cookie. Rotating it logs everyone out (the only way to revoke sessions). | at least 32 characters; generate with `openssl rand -hex 32` (hex, not base64, which wraps lines) | none |
| `CRM_PASSWORD_HASH` | yes | argon2id hash of Jay's login password | must start with `$argon2id$` once in the container. In a Compose env file every `$` is **doubled** (`$$`). Generate with `node outils/generer-hash-argon2.js` | none |
| `CRM_WEBHOOK_MAIL_ENVOI` | yes | n8n webhook that sends a mail reply through Gmail | must start with `https://` | n8n, Gmail |
| `CRM_WEBHOOK_MAIL_TRAITE` | yes | n8n webhook that marks a Gmail thread handled (label `crm-traite`) | `https://` | n8n, Gmail |
| `CRM_SECRET_WEBHOOK_MAIL` | yes | Value of header `x-crm-secret` on **all** outgoing webhooks to n8n (mail, renvois, customer note, order read, stock). Same value in n8n's Header Auth credential. Never logged. | non-empty; generate with `openssl rand -hex 32` | n8n |
| `CRM_WEBHOOK_RENVOI_CREER`, `CRM_WEBHOOK_RENVOI_MODIFIER`, `CRM_WEBHOOK_RENVOI_SUPPRIMER` | yes | n8n webhooks mirroring renvois to the Google Sheet "Renvois" | `https://` | n8n, Google Sheets |
| `CRM_WEBHOOK_COMMANDE_MODIFIER` | yes | n8n webhook `crm-commande-modifier`: writes `customer_note` (append or replace). The `.env.example` comment still describes the old line-editing contract replaced on 27/09/2026. | `https://` | n8n, WooCommerce |
| `CRM_BOUTIQUE_URL` | yes | Shop root for the public Store API catalogue (`https://cbdoo.fr`, root only, no `/wp-json`) | `https://` | WooCommerce (public, no credentials) |
| `CRM_STOCK_DATABASE_URL` | yes | Read-only URL to `stock_cbdoo` as `stock_lecture` | non-empty | Postgres |
| `CRM_WEBHOOK_STOCK_MOUVEMENT` | yes | n8n webhook `crm-stock-mouvement` that inserts one stock line | `https://` | n8n, `stock_cbdoo` |
| `CRM_WEBHOOK_COMMANDE_LIRE` | yes | n8n webhook `crm-commande-lire` that reads an order's status and meta | `https://` | n8n, WooCommerce |
| `CRM_EXPORT_META_CLES` | no | Comma-separated WooCommerce meta names meaning "exported", tried in order | default `woe_order_exported`; empty value refused. Exported if the value is `1`, `yes`, `true`, `oui` or `exported` | Plugin "Advanced Order Export for WooCommerce" |
| `CRM_EXPORT_META_ABSENTE` | no | Meaning of a missing export meta | `non_exportee` (default) or `inconnue`. The startup error message says the default is `inconnue`, but the code default is `non_exportee` (`server.js` line 148 vs 350) | none |
| `CRM_UTILISATEUR_SAV` | no | Name written as "saisi par" on stock lines and journal | default `Jay` | none |
| `CRM_AVIS_GARANTIS_CLE` | yes | Public key of the Avis Garantis API (not secret; kept in env so a future private key needs no code move) | non-empty | Avis Garantis |
| `CRM_AVIS_GARANTIS_SCOPE` | no | Avis Garantis scope | default `site` | Avis Garantis |
| `CRM_SECRET_INGESTION_AVIS` | yes | Secret n8n must send in `x-crm-secret` to `POST /api/avis/ingerer` (inbound; distinct from the outbound secret) | at least 32 characters; constant-time comparison | n8n |
| `CRM_SECRET_EXPORT_POSTE` | yes | Secret the expedition station (Python app on the station laptop) must send in `x-crm-secret` to `POST /api/expedition/exports` (inbound, second sessionless route; migration 033) | at least 32 characters, and different from `CRM_SECRET_INGESTION_AVIS`, `CRM_SECRET_WEBHOOK_MAIL` and `CRM_SESSION_SECRET` (the server refuses to start otherwise); constant-time comparison | expedition station |
| `CRM_AVIS_TACHES_DEPUIS` | yes | Go-live date for review tasks (only reviews after it create a task) | `YYYY-MM-DD` and a real date; `.env.example` shows `2026-08-18` | none |
| `CRM_LUMECAV_URL`, `CRM_LUMECAV_APIKEY`, `CRM_LUMECAV_JETON` | no (all three or none) | The "retours LUMECAV" bridge (migration 034): the server polls the LUMECAV CRM every 2 minutes for returned parcels photographed at the warehouse, copies their photo, and sends back Jay's decision. Absent or empty, the bridge is off and the app starts as before (the only variables that never block startup); incomplete, the bridge stays off and the log names the missing one | URL: root only, `https://`. The other two are the two lines of the `lumecav_sav` key (gateway apikey, then token); the token is a secret and must never be logged | LUMECAV CRM (`france-cbdoo/lumecav-crm`, `deploy/sav-cle.sh`); see `infra/retours-lumecav.md` |
| `CRM_LUMECAV_MOUVEMENTS_DEPUIS` | no | Go-live date for sending Jay's stock lines (`mouvements_sav`) to the LUMECAV CRM through the same bridge (migration 035). Only lines created since that date are sent. Absent or unreadable: nothing is sent (no history), and the app still starts. No effect while the bridge is off | ISO date or timestamp, e.g. `2026-11-20T08:00:00+01:00`; never a past date "to catch up" | LUMECAV CRM (`sav_mouvement`); see `infra/retours-lumecav.md` section 2 bis |
| `NODE_ENV` | set by the `Dockerfile` (`production`) | Only effect: cookie `Secure` flag | do not set it locally | none |
| `BANC_ADMIN_CRM_URL`, `BANC_ADMIN_STOCK_URL`, `BANC_CRM_URL`, `BANC_STOCK_LECTURE_URL`, `BANC_STOCK_URL` | bench only | The five local database URLs `npm run banc:stock` needs (`outils/bancs/stock-mouvements.mjs`, `REQUISES`) | any one missing: the bench prints `[banc stock] non lance : ...` and exits 0 | local Postgres |
| `BANC_SECRET`, `BANC_PORT` | bench only, do not set | Read only by the fake n8n `outils/bancs/stock-faux-n8n.mjs` (defaults: port 3988 and a fake secret). `npm run banc:stock` starts that process itself and passes its own values (fake n8n on 3988, CRM server on 3989), so setting them in the shell has no effect on the bench | n/a | none |

Webhook URL format: `https://n8n.srv1048592.hstgr.cloud/webhook/<path>` for an active workflow; `/webhook-test/<path>` answers only for an inactive workflow in "Listen" mode (`infra/stock.md` sections 9 and 12). The real paths of the mail and renvoi webhooks are only in the VPS env file (the paths in `.env.example` are fake).

Verify a value reached the container without printing it, for example the hash prefix (`infra/crm-session.md` section 1):

```bash
docker compose exec crm node -e "console.log(process.env.CRM_PASSWORD_HASH?.slice(0,10))"   # expected exactly: $argon2id$
docker compose config crm 2>/dev/null | grep -E '^\s+CRM_[A-Z_]+' | sed 's/[:=].*//' | sort   # names only
```

## Constants in code that act as configuration

| File | Setting | Value (source) |
|---|---|---|
| `config-metier.js` | Shipping cut-off | weekdays 14:00, Saturday 10:00 Colissimo only, no Sunday (Paris time); public holidays ignored |
| `config-metier.js` | Late-shipping grace | next day 12:00 |
| `config-metier.js` | Max delivery days (business days) | Chronopost FR 1 / BE 4; Colissimo FR 3 / BE 4; GLS FR 2 / BE 5; default 5 |
| `config-metier.js` | `JOURS_ENVOYEE_SANS_NOUVELLES` | 21 |
| `config-metier.js` | `JOURS_ATTENTE_MAX` | on-hold 2, pending 2, wait-transfert 5 |
| `config-metier.js` | `MISE_EN_SERVICE` | 2026-09-24 (orders before it are never "À valider" or "late") |
| `config-metier.js` | `JOURS_ARCHIVAGE_TACHES` | appeler_nouveau 14, rappeler 7 (a_completer never) |
| `server.js` | Pool sizes | `max: 5` (crm_web), `max: 2` (stock_lecture); pair with role connection limits 10 and 5 |
| `server.js` | `SILENCE_TASKER_ALERTE` | `2 hours` |
| `server.js` | Webhook timeouts | mail and renvoi webhooks 15 s (`DELAI_WEBHOOK_MAIL_MS`), customer note 20 s, stock 15 s, order read 10 s, Avis Garantis 25 s |
| `server.js` | Timers | Avis Garantis every 30 min (first after 60 s), stock alerts every 15 min (first after 90 s) |
| `catalogue-boutique.js` | Catalogue cache | 30 min, 100 products per page, 20 pages max, 15 s per page |
| `src/pouls.js` | Polling | every 60 s while visible |
| `src/Accueil.jsx` | `TELEPHONE_SAV` | the SAV phone number shown in the UI |
| `src/PanneauCommande.jsx` | `DOSSIER_PHOTOS` | Google Drive folder of the shipping-station photos |
| `libelles-commande.js` | `PAIEMENTS` | payment label dictionary (PayU, Virement, Syspay) |
| `db/grants.sql` | `CONNECTION LIMIT` for `crm_web` | 10 |

## Build and runtime config files

| File | Role |
|---|---|
| `package.json` | Scripts, `engines` `>=22.12.0 <26.0.0`, exact dependency versions except `libphonenumber-js` (`^1.13.10`; the lockfile pins what is installed); `react`/`react-dom` deliberately in devDependencies (bundled by Vite, never loaded by Node). |
| `package-lock.json` | Must list Linux x64 glibc binaries for the VPS build. |
| `Dockerfile` | Two stages on `node:24.18.1-trixie-slim`: build (`npm ci`, copies shared modules, `npm run build`), runtime (`NODE_ENV=production`, `npm ci --omit=dev`, `COPY --chown=node:node --chmod=644` of `server.js` and the shared modules, `dist/` from the build stage, `USER node`, `EXPOSE 3000`, `CMD ["node", "server.js"]`). `--chmod` needs BuildKit. |
| `.dockerignore` | Keeps `db`, `infra`, `outils`, `reference`, `CLAUDE.md`, `README.md`, `.git`, `.env*` out of the image and build cache. |
| `.gitignore` | `.env`, `.env.*` (except `.env.example`), `node_modules/`, `dist/`, `.vite/`, logs, `tmp-*`, `.omc/`. |
| `vite.config.js` | Build to `dist/`, no sourcemaps; dev server 5173 with `/api` proxy to `localhost:3000`. |
| `index.html` | `lang="fr"`, `noindex, nofollow`, mounts `/src/main.jsx`. |

## VPS configuration (not in the repo)

| Item | What is known | Source |
|---|---|---|
| `/root/docker-compose.yml`, service `crm` | `build: ./crm-cbdoo` (context relative to `/root`), network `root_default`, Traefik labels with `traefik.enable=true`, rule ``Host(`crm.srv1048592.hstgr.cloud`)``, entrypoint `websecure`, resolver `mytlschallenge`, `restart: always`, `mem_limit: 512m`, `memswap_limit: 512m`. The full block is **not** in the repo; `infra/docker-compose.vps.yml` predates it. Take a copy from the VPS. | `CLAUDE.md` section 3, `infra/build-et-deploiement.md` section 6, `infra/crm-session.md` section 4, `HANDOVER.md` section 3 |
| Container and image names | Service `crm`. Docs use container names `crm` (`infra/stock.md`) and `crm-cbdoo` (`infra/crm-session.md`), and image `root-crm` (`infra/build-et-deploiement.md` section 2 bis). Real names unverified: run `docker compose ps` from `/root`. Hint (inference, not verified): the other containers are named `root-n8n-1` and `root-traefik-1`, which is Compose's default `<project>-<service>-<n>` naming with project `root`; without a `container_name:` line the CRM container would be `root-crm-1` and its image `root-crm`, which matches the image name in `infra/build-et-deploiement.md`. Commands in the docs that say `docker inspect crm` may need `root-crm-1` instead; `docker compose ...crm` commands use the service name and work either way. | as cited |
| Host address | `srv1048592.hstgr.cloud`, IPv4 `72.60.213.19`. Both the CRM and n8n names resolve there. | `CLAUDE.md` sections 2 and 3 |
| `crm-postgres` container | `postgres:16`, volume `crm_data`, `PGDATA=/var/lib/postgresql/data`, `127.0.0.1:5432`, `--restart unless-stopped`, networks `bridge` and `root_default` (legacy), no `POSTGRES_USER`. | `infra/crm-postgres.md`, `infra/crm-postgres-inspect.txt` |
| `/root/crm-cbdoo` | The production git clone. Remotes `origin` = `karol2508/crm-cbdoo` (old) and `saad` = `SaadLab06/crm-cbdoo` (current deploy source). How it authenticates to GitHub is unverified. | `infra/stock.md` section 4 |
| `/root/backups`, `backup_crm.sh` | Daily `pg_dump -Fc` of `crm_cbdoo`, Drive copy, purge of `evenements_woo` over 30 days. Script not in the repo. | `infra/crm-postgres.md` section 6 |
| `/root/sauvegardes` | Manual pre-deploy dumps (procedure in `infra/stock.md` section 1). | `infra/stock.md` |
| n8n environment | `WOO_CK`, `WOO_CS`, `WOO_WEBHOOK_SECRET`, `TASKER_WEBHOOK_TOKEN`, `GENERIC_TIMEZONE`, `SUBDOMAIN`, `DOMAIN_NAME` (belong to n8n, never reuse for the CRM), `SSL_EMAIL` (Traefik ACME); `WOO_URL` and `CRM_SECRET_WEBHOOK_MAIL` were expected by an early version of the Modifier workflow, but `$env` returns nothing on this instance. | `infra/docker-compose.vps.yml`, `infra/n8n-commande-modifier.md` section 4, `outils/bancs/commande-modifier.mjs` |

## External accounts the system needs

| Account | Used for | Owner / where the access is | Status |
|---|---|---|---|
| Hostinger VPS KVM 2 (`srv1048592.hstgr.cloud`) | Runs CRM, Postgres, n8n, Traefik (and unrelated services of other projects: the ExoBoost CRM, Evolution API, a quiz webhook, Zidna's workflows, per `_HANDOVER/README.md` "Shared infrastructure") | Owner unverified (`HANDOVER.md` section 9). A VPS SSH password is in the secrets package (to rotate). **Saad also has root SSH access with his own key `~/.ssh/exoboost_vps`**, which exists only on his machine (`_HANDOVER/README.md`, credentials table) | Shared with other projects: rotating SSH affects them. Remove Saad's public key from root's authorized SSH keys on the VPS once the successor has access (`_HANDOVER/README.md`) |
| GitHub | Code. `france-cbdoo/cbdoo-crm-sav` (this org copy), `SaadLab06/crm-cbdoo` (current deploy source, Saad's personal account), `karol2508/crm-cbdoo` (old) | Org `france-cbdoo`: who administers it after Saad leaves is unverified. VPS credential to `SaadLab06`: unknown type | Move the deploy source ([deploy.md](deploy.md) section 0) |
| n8n (`https://n8n.srv1048592.hstgr.cloud`) | All integrations | Karol's project; workflow `crm-commande-modifier` (id `TT2Nqq6YX598J5CR`) in Saad's personal project (`infra/n8n-commande-modifier.md` section 4). One n8n instance shared by CBDOO, ExoBoost and Zidna (`_HANDOVER/README.md`) | Transfer that workflow before Saad's n8n user is removed; never restart n8n for the CRM's sake |
| WooCommerce REST API key (ck/cs) | n8n reads orders, notes; writes `customer_note`; status catch-up | CBDOO; stored in n8n credentials ("WooCommerce API", Basic Auth "CBdooo"). The key must be **Read/Write**: a read-only key passes every GET and fails only on the PUT (`infra/n8n-commande-modifier.md` section 4 bis). `_HANDOVER/README.md` (credentials table) lists shop REST keys named "saad automatisation" (read_write) and "karol automatisation" in a copy of the shop database; which key the n8n credentials use is unverified | Before revoking Saad's key, check in WooCommerce (key list, "last access") and in n8n which key the CRM credentials hold, or every n8n workflow that calls WooCommerce stops (Modifier, order read, status catch-up, primo check, parcel discovery, and the Lot 1 primo search, per `infra/n8n-bienvenue-primo.md` intro) |
| WooCommerce plugins | "Advanced Order Export for WooCommerce" (export meta), Colissimo "LPC" plugin (`lpc_*` statuses, tracking meta) | CBDOO | none |
| Gmail: SAV mailbox | Mails tab (ingest, reply, label `crm-traite`) | CBDOO; address unverified | none |
| Gmail: two staff mailboxes | Google and Trustpilot review notifications (addresses in `infra/n8n-avis-mails.md`) | CBDOO staff | Only if the Avis workflows are built |
| Google Sheets "Renvois" | Mirror of the Renvois tab | Google account unverified | none |
| Google Drive: DB backups | Off-site copy of the daily `crm_cbdoo` dumps (`infra/crm-postgres.md` section 6) | Google account unverified | Find out before any account change |
| Google Drive: station photos | "Photos du colis (double contrôle)" and "Toutes les photos" links in the order panel (`DOSSIER_PHOTOS` and a Drive search URL in `src/PanneauCommande.jsx`; layout "one sub-folder per day, files `<commande>_<bac>.jpg`" per its comment) | Probably the station's "CBDOO - Journal des colis" / "Photos" Drive folder (same day-sub-folder layout in `software/google/journal_colis.gs` of the station repos), which the station handover lists as owned by **Saad's personal Gmail** (`_HANDOVER/_docs/cbdoo-pipeline/HANDOVER.md` section 9). The folder id in the CRM could not be matched in the station repos, so the match is an inference | If that folder moves to a CBDOO account, `DOSSIER_PHOTOS` must be updated and redeployed; anyone clicking the links needs a Google account with access |
| GLS (OAuth2 credential "GLS - OAuth2") | Parcel tracking | CBDOO carrier account (unverified) | none |
| Colissimo ("Colissimo - suivi", custom auth) | `timelineCompany` delivery confirmation | CBDOO carrier account (unverified) | none |
| Chronopost | `trackSkybillV2`, no credential | n/a | none |
| Avis Garantis | Public reviews API (key in `CRM_AVIS_GARANTIS_CLE`) | CBDOO | none |
| Tasker on Jay's Android phone | Calls, SMS in, SMS out | Jay's work phone; profiles not documented in the repo | Back them up in writing (`CLAUDE.md` section 6) |
| IONOS (cbdoo.fr DNS) | Future `crm.cbdoo.fr` | CBDOO, access "requested from a colleague" | Pending |
| Let's Encrypt (via Traefik) | TLS certificates | ACME e-mail in `SSL_EMAIL` | Automatic |

## Switching to `crm.cbdoo.fr` (when DNS exists)

From `CLAUDE.md` section 3: only when `dig +short crm.cbdoo.fr` returns the VPS address, change the `crm` router rule to ``Host(`crm.srv1048592.hstgr.cloud`) || Host(`crm.cbdoo.fr`)`` and recreate only the `crm` service. Never put a name that does not resolve yet in the rule: TLS-ALPN-01 validation would fail in a loop and Let's Encrypt caps failed validations at 5 per hour per name.
