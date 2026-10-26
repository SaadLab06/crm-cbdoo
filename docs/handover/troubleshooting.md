# Troubleshooting

Format: **symptom**, likely cause, how to confirm, fix. Commands marked [VPS] run as root on the VPS from `/root`; [DBeaver] means SQL as `postgres` through an SSH tunnel. Always keep the evidence first: `docker compose logs crm --tail=100` before replacing a container.

## What Jay sees

| Symptom | Likely cause | Confirm | Fix |
|---|---|---|---|
| "Les données ne sont pas accessibles pour le moment." on every screen | The app cannot reach `crm-postgres` | `docker compose logs crm --tail=40` shows `[base] connexion IMPOSSIBLE` or route errors; `docker ps` shows whether `crm-postgres` runs | See "Database" below. The app itself keeps running by design. |
| "Mot de passe incorrect." with the right password | `CRM_PASSWORD_HASH` was replaced or regenerated | [VPS] `docker compose exec crm node -e "console.log(process.env.CRM_PASSWORD_HASH?.slice(0,10))"` | Reset the password ([operations.md](operations.md) procedure 3). |
| "Connexion impossible. Reessayez dans un instant." or the page does not load | Container down or restarting, VPS down, Traefik issue | `docker compose ps` (state `Restarting`?), `docker compose logs crm --tail=40` | See "Container does not start". |
| Red card "Téléphone muet depuis plus de deux heures." | Jay's phone (Tasker) stopped reporting: phone off, no data, Tasker stopped, or the n8n Lot 2 workflow failing | `/api/sante` → `tasker.dernier_evenement`; n8n executions of the Lot 2 workflow | Restart Tasker / the phone; check n8n. Missed calls during the gap may never appear. |
| File du jour empty | Either nothing to do, or no data reaches it | The bottom line "Dernier appel reçu" must be recent; no red card | If the line is old, treat as the phone problem above. |
| Several "À rappeler" tasks for the same caller | The Lot 2 workflow created one task per missed call | `SELECT numero_inconnu, client_id, count(*) FROM taches WHERE type='rappeler' AND statut='a_faire' GROUP BY 1,2 HAVING count(*)>1;` | Apply the corrected SQL of `infra/n8n-tache-rappeler.md` (version 2) in the Lot 2 workflow; its section 5 cleans existing duplicates. |
| A task says "Aucune fiche client" although the customer has a record | The task was created before the record existed (caller phoned before ordering); nothing re-links it | `infra/points-ouverts.md` point 2 | Open the record from the Clients search. A periodic re-link in n8n is designed but not built (same point, "voie B"). |
| A welcome call ("Appel de bienvenue") for a long-time customer | `primo` computed from the billing e-mail only; a typo makes a "new" customer | `commandes.primo_motif`, `primo_verifie_le` (migration 025) | The `bienvenue-primo` workflow corrects it within 15 minutes when active ([n8n-workflows.md](n8n-workflows.md)). Archive the task by ticking it. |
| An SMS has not left | Written after 21:00 (leaves after 08:00); 3 failed tries; same `motif` to the same number the same UTC day (silently dropped); text contained the pipe character `\|` (refused) | `/api/sante` → `sms.en_attente`, `sms.bloques`, `sms.fenetre_ouverte`; `SELECT * FROM sms_sortants ORDER BY id DESC LIMIT 20;` | Wait for the window; for blocked SMS check the phone; resend with new text. |
| A sent mail does not appear, or "Envoyer" timed out | n8n mail workflow slow or down; a timeout does not mean it was not sent | Reload the thread; n8n executions of the mail-send workflow | Reload before resending (a visible duplicate is better than a lost reply). |
| Renvoi saved but the Google Sheet not updated (warning on screen, `sheet_ok: false`) | n8n renvoi webhook failed | n8n executions of the renvoi workflows | The row is safe in the CRM. Fix n8n; edit the row again (or fix the Sheet by hand). Edits made directly in the Sheet never come back to the CRM. |
| Modifier: note saved but "WooCommerce" part failed (`woo_ok` false) | `crm-commande-modifier` inactive, wrong credential, WooCommerce down | n8n executions; workflow active? | Fix n8n, then **Réessayer** in the panel (same uuid, redoes only what failed). |
| Modifier: "Commande non validée : note seule, stock inchangé" or "Commande en attente : ..." | Expected: orders "Non validée" / "En attente" never get stock movements (D18) | CRM status of the order | None. |
| Modifier: "Une ligne de cette saisie a été retirée depuis ..." (409) | Expected after "Retirer" on an added item or "Annuler" in Stock SAV | `server.js` around the `/modifier` route | Start a new entry. |
| "Retirer" an added item: "La note client n'est pas encore revenue de WooCommerce. Réessayez dans une minute." (409) | The CRM's copy of `customer_note` comes from the last WooCommerce webhook; right after a Modifier save, that webhook has not come back yet | `server.js` doc comment above `POST /api/commandes/:id/retirer-ajout` | Wait a minute and retry. Nothing was changed. |
| "Retirer" an added item: "Note client inconnue du CRM (aucun webhook WooCommerce récent) ..." (409) | No recent WooCommerce webhook for the order (for example `evenements_woo` purged after 30 days) | same | As the message says: fix the note in WordPress by hand, then "Annuler" the stock line in Stock SAV. |
| Stock SAV: annulation refused, "Réessayez dans un instant, votre saisie est conservée" | Export state unknown: `crm-commande-lire` or WooCommerce did not answer (D11) | n8n executions of `crm-commande-lire` | Fix n8n; retry. |
| Stock SAV: lines stay "Échec d'envoi" | `crm-stock-mouvement` inactive, Postgres Stock credential wrong, `stock_cbdoo` down | n8n executions; `infra/stock.md` section 10 `curl` test | Fix, then resend from Stock SAV (same uuid; a 409 duplicate counts as success). |
| Stock SAV: "La base Stock ne répond pas" | `CRM_STOCK_DATABASE_URL` wrong (password of `stock_lecture`) or `stock_cbdoo` missing | Logs `[stock] ...`; the stock pool connects only when the tab opens (`infra/stock.md` section 13) | Fix the URL in the env file, `docker compose up -d crm`. |
| Stock totals (`vue_stock`) look wrong | By design: sales (`source = 'export'`) are not recorded yet (D1) | `DECISIONS-stock.md` D1 | Not a bug until the sales feed is built. |
| A delivered Colissimo parcel stays in Transporteur | The LPC plugin did not switch to `lpc_delivered`; or the label was reprinted (second tracking number) | `commandes.statut`, `livre_confirme_le`; branch migration 029 header describes the reprint case | The Colissimo catch-up runs at 10:00 and 16:00; the reprint case is fixed only on the unmerged branch. "Barrer" hides the line meanwhile. |
| Chronopost/GLS parcels never update (`colis.dernier_check_le` NULL) | Response shape changed and the parser reads nothing (has happened 5 times, see bench headers) | `npm run bancs`; n8n execution output of "Lire l'etat Chronopost" / "Lire l'etat GLS" | Capture a real response, add it to the bench, fix the spec, `npm run workflows -- --ecrire`, paste into n8n. |
| Order statuses in the CRM lag behind WooCommerce | WooCommerce webhooks are lost for some changes (diagnosed 24/09/2026) | `infra/n8n-rattrapage-statuts.md` "Prouver la cause" | Activate the status catch-up workflow. |
| Two records for one person; `/api/sante` `numeros_partages` becomes 1 | Record created by phone without e-mail, then a WooCommerce order created a second one | `infra/points-ouverts.md` point 4 | Add the e-mail to the record before the next order; there is no merge screen (designed as the next step). |
| Google reviews arrive without stars | Google changed the star image file name the workflow reads | Avis tab (hidden) / `avis.note` NULL on Google rows | Update the parsing in `infra/n8n-avis-mails.md` and the workflow. |

## Container does not start (restart loop)

| Log line (`docker compose logs crm --tail=40`) | Cause | Fix |
|---|---|---|
| `[config] CRM_... est absente, vide, ...` | Missing or malformed mandatory variable (or not passed through the compose `environment:` block) | Add it to the env file and, if needed, the `crm` block; `docker compose up -d crm` ([deploy.md](deploy.md) step 6). |
| `[config] CRM_PASSWORD_HASH ... ne ressemble pas a une empreinte argon2id` | `$` eaten by Compose substitution, or the plain password was pasted | Double every `$` in the env file (verified in production on 03/08/2026, `infra/crm-session.md` section 1). The startup message suggests single quotes instead; the documented and verified fix is doubling. |
| `ReferenceError: Cannot access 'X' before initialization` | A module-level constant is used before its declaration (incident 07/08/2026) | Move the declaration up (never duplicate it), `npm run verifier`, redeploy. Roll back meanwhile. |
| `EACCES` on `/app/server.js` or `package.json` | Files on the VPS disk were written under a restrictive umask and the `COPY --chmod=644` protection was removed or bypassed (incident 01/08/2026) | `docker run --rm --entrypoint sh root-crm -c 'ls -la /app'`: if `dist/` is 644 but `server.js` 600, the source disk is the cause. Restore `--chmod=644` in the Dockerfile; with `umask` 0022, re-checkout the files; rebuild (the build cache can hide the fix: rebuild without cache if needed). |
| `Cannot find module '/app/<root module>.js'` | A shared root module imported by `server.js` is missing from the runtime `COPY` line | Add it to the Dockerfile; `npm run verifier` checks this. |
| `[arret] delai de 8 s depasse, sortie forcee` at stop | Requests or pool did not close in time | Usually harmless; if the next start hits `too many connections`, see below. |

## Build fails on the VPS (`docker compose build crm`)

| Error | Cause | Fix |
|---|---|---|
| `[UNRESOLVED_IMPORT] Could not resolve '../<module>.js' in src/...` | Shared module missing from the **build-stage** `COPY` (incident 22/09/2026) | Add it to the Dockerfile build stage. |
| `Cannot find module @rolldown/binding-linux-x64-gnu` (or `lightningcss-linux-x64-gnu`) | Lockfile regenerated without Linux binaries | [setup.md](setup.md) section 7; `infra/build-et-deploiement.md` section 1. |
| `Unknown flag: chmod` | BuildKit disabled | Re-enable BuildKit, or replace with `--chown` plus `RUN chmod 644 ...` as the Dockerfile comment explains. |
| Build killed, other containers slow or killed | Memory pressure on the 8 GB VPS | `NODE_OPTIONS=--max-old-space-size=1024 docker compose build crm`, at a quiet time (`infra/build-et-deploiement.md` section 2). |

## Database

| Symptom | Cause | Confirm | Fix |
|---|---|---|---|
| `[base] connexion IMPOSSIBLE : ...` at start | Wrong `crm_web` password in `CRM_DATABASE_URL`, container not on `root_default`, `crm-postgres` stopped | [VPS] `docker run --rm -it --network root_default postgres:16 psql -h crm-postgres -U crm_web -d crm_cbdoo` then `SELECT current_user;` (`infra/crm-web-role.md` section 4) | Fix the password (`\password crm_web`, update the URL, `docker compose up -d crm`) or start `crm-postgres`. |
| A message mentioning `pg_hba.conf` | Authentication config of the container (never recorded) | as above | Do not edit blindly; investigate and document (`infra/crm-web-role.md` section 4). |
| `FATAL: too many connections for role "crm_web"` | Connection leak in the app, or old and new containers overlapping at redeploy | `db/verif-crm-web.sql` queries 5 and 5 bis; sustained count above 5 means a leak | Restart `crm`; find the leak. Do not raise the limit of 10 without raising the pool (pair rule, `infra/crm-web-role.md` section 2 bis). |
| `permission denied for table X` / `for sequence X_id_seq` | `db/grants.sql` not replayed after a migration, or the table is missing from it | `db/verif-crm-web.sql` | Add the grant to `grants.sql` if needed, replay it. |
| `grants.sql` fails with `relation "public.<table>" does not exist` | A migration it depends on was never applied (happened with 007 on 20/08/2026) | `db/etat-migrations.sql`; `SELECT to_regclass('public.avis');` | Apply the missing migration, then replay `grants.sql`. |
| `[base] ATTENTION : connecte en '<role>' et non 'crm_web'` | `CRM_DATABASE_URL` uses another role | log line | Use `crm_web`; never `crm_app` or `postgres`. |
| After recreating `crm-postgres`, tables are missing (`\dt` empty) | Wrong `PGDATA`: a new empty cluster was initialised next to the real data | `PGDATA` of `crm-postgres` (command in `infra/crm-postgres.md` section 1) must be `/var/lib/postgresql/data` | Stop, do not write anything, recreate with the right `PGDATA` (`infra/crm-postgres.md` sections 1 and 8). |
| `avis` errors in the logs every 30 minutes | Table `avis` missing (migration 007 not applied) or bad Avis Garantis key | log lines around the collection | Apply 007 + grants, or fix `CRM_AVIS_GARANTIS_CLE`. |

## Deployment

| Symptom | Cause | Fix |
|---|---|---|
| "My fix has no effect" after a deploy | The VPS clone is in detached HEAD from an earlier rollback, so the update does nothing; or someone ran a bare `git pull`, which follows `main`'s configured upstream (possibly the old `origin`, `karol2508/crm-cbdoo`) instead of `saad` | `git -C /root/crm-cbdoo status`; `git -C /root/crm-cbdoo log --oneline -1` (is your commit there?); then `checkout main`, `fetch saad` (or `org`), `merge --ff-only saad/main`, rebuild ([deploy.md](deploy.md) section 2 step 4). |
| `git fetch saad` fails (authentication or not found) | `SaadLab06/crm-cbdoo` deleted or access revoked | Move the deploy source to the org repo ([deploy.md](deploy.md) section 0). |
| `merge --ff-only` refuses | The VPS `main` has commits of its own | Compare `git log --oneline -5 main saad/main`; never force without understanding. |
| n8n lost WooCommerce webhooks after a deploy | Someone ran `docker compose up -d` without the service name (recreates n8n) | Always `docker compose up -d crm`. Catch up statuses with the status catch-up workflow. |
| Certificate errors / Traefik retries in a loop | A host name in the `crm` router rule does not resolve yet (Let's Encrypt limit: 5 failed validations per hour per name) | Remove the name until `dig +short <name>` returns the VPS address (`CLAUDE.md` section 3). |
| `OOMKilled true`, rising restart count | Memory limit 512 MB reached, possibly repeated login attempts (each argon2 check reserves 19 MiB) | `docker inspect <crm container> --format '{{.State.OOMKilled}} redemarrages={{.RestartCount}}'` | There is no login rate limit yet (open point). Check access logs; rotate the password if attacked. |

## Local development

| Symptom | Cause | Fix |
|---|---|---|
| Login fails locally ("Connexion impossible") and the server log mentions "Cannot send secure cookie over unencrypted connection" | `NODE_ENV=production` set locally: the cookie becomes `Secure` and the `cookies` package refuses to send it over `http://localhost` (`infra/crm-session.md` section 2) | Unset `NODE_ENV`. In production the same error would mean `app.set('trust proxy', 1)` was removed. |
| `node outils/generer-hash-argon2.js` says "Ce script attend un vrai terminal" | stdin is not a TTY (pipe, editor console) | Run it in PowerShell or Windows Terminal. |
| `Failed to load native binding` | `node_modules` installed on another platform | Delete `node_modules`, `npm ci`. |
| `npm run bancs` fails to open `infra/...workflow.json` | Script run from another directory | Run from the repo root (npm scripts do). |
| `\restrict` error while loading `db/schema.sql` | `psql` older than the `pg_dump` 16.14 that wrote it | Use the `psql` inside a current `postgres:16` image. |
