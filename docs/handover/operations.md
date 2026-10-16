# Operations: day-to-day procedures

The system is **live and in daily use** by Jay. It needs little routine care: most of the moving parts are n8n workflows and the VPS. Procedures marked **[Jay]** need no technical skill. The others need SSH root access to the VPS (**[VPS]**), DBeaver through an SSH tunnel (**[DBeaver]**), or the n8n UI (**[n8n]**). On-screen labels are quoted exactly as the app shows them (French).

## 1. [Jay] Log in

1. Open `https://crm.srv1048592.hstgr.cloud` in Chrome (PC).
2. The page shows "CRM SAV CBDOO", "Accès réservé" and a single field "Mot de passe". There is no user name.
3. Type the password and click **Se connecter**.
4. You should see the **File du jour** tab, the line "Connecté : Jay · téléphone SAV ..." and a **Se déconnecter** button (`src/Accueil.jsx`). You stay logged in for 30 days of activity, even across updates of the app. **Se déconnecter** means "I am leaving this computer": it also deletes every unsaved note draft kept in that browser (`infra/crm-session.md` section 5). An expired session does not delete drafts.

If it does not work:

| You see | Meaning | What to do |
|---|---|---|
| "Mot de passe incorrect." | The password is wrong. | Check Caps Lock, copy it again from the password manager. If it still fails, ask the technical contact to reset it (procedure 3). |
| "Connexion impossible. Reessayez dans un instant." | The app did not answer. | Wait one minute and retry. If it lasts more than five minutes, tell the technical contact (see [troubleshooting.md](troubleshooting.md) "The site does not load"). |
| The page does not load at all | Server, VPS or network down. | Same as above. |

There is no "forgot password" link and no user accounts. **Whoever has the password has access to every customer record** (`infra/crm-session.md` section 1). Sharing access with a colleague means sharing that one password.

## 2. [Jay] Banners and messages you may see

| Message | What it means | What to do |
|---|---|---|
| "Les données ne sont pas accessibles pour le moment." with a **Réessayer** button | The app works but cannot reach its database. Lists look empty because data is unavailable, **not** because there is nothing to do. | Click **Réessayer** after a minute. If it stays, tell the technical contact. |
| A card "... depuis l'affichage de cette liste." with **Actualiser** | Something new arrived (a call, a task, a mail). Screens never refresh on their own. | Click **Actualiser** when convenient. |
| At the bottom of File du jour: "Dernier appel reçu : <date>" | Proof that the phone still talks to the server. | Nothing. "Hors ouverture." is added outside opening hours. |
| Red card "Téléphone muet depuis plus de deux heures." | During opening hours, no event from the phone for more than 2 hours. Missed calls may be missing from the list. | Check the work phone: on, connected to the internet, Tasker running. If unsure, tell the technical contact. |
| A button reads **Réessayer** after **Enregistrer** / **Valider** | The save failed. Your text is kept on screen. | Click **Réessayer**. Never retype from scratch: a visible duplicate is better than a lost note. |
| Stock lines "En attente d'envoi", "Reçu par le stock", "Échec d'envoi" | State of each stock line sent to the stock database. | "Échec d'envoi": use the resend button in Stock SAV later; nothing is lost. |
| An SMS written after 21:00 | SMS are sent by the work phone between 08:00 and 21:00 (Paris time) only. | Nothing; it leaves the next morning. An SMS that failed 3 times is shown as blocked. |
| A mail reply that failed or timed out | The mail may or may not have been sent. | Reload the thread before sending again (`CLAUDE.md` section 5). |

## 3. [VPS] Reset Jay's password ("restart his access")

Source: `infra/crm-session.md` sections 1 and 3, `outils/generer-hash-argon2.js`.

1. **[PC]** Choose the new password in the password manager (12 characters minimum; long and random, since nothing limits login attempts).
2. **[PC]** In the repo folder, after `npm ci`: `node outils/generer-hash-argon2.js`. Type the password twice. It prints one line starting with `CRM_PASSWORD_HASH=` with every `$` doubled. Copy that whole line. The password itself never leaves the PC.
3. **[VPS]** Find which file holds the CRM variables ([configuration.md](configuration.md) "Where the real values live"). Replace the `CRM_PASSWORD_HASH=` line in that file with the copied line, using an editor, without changing anything else. If you create the file or append to it, do it in a subshell: `(umask 077; ...)`.
4. **[VPS]** From `/root`: `docker compose up -d crm` (with the service name, always).
5. **[VPS]** Check: `docker compose exec crm node -e "console.log(process.env.CRM_PASSWORD_HASH?.slice(0,10))"` must print exactly `$argon2id$`. `$$argon2id` means remove the doubling; `argon2idv=19` or nothing means the `$` were eaten, double them (`infra/crm-session.md` section 1). `docker compose logs crm --tail=20` must show no `[config]` line.
6. **[Jay]** Log in with the new password.

Changing the password does **not** log out browsers that already have a session cookie. To also cut existing sessions, do procedure 4.

This is the only "access" the CRM has. The "Catherine access" Michal mentioned belongs to the shipping station (see [README.md](README.md)), not to this app.

## 4. [VPS] Log everyone out (lost or shared computer)

`POST /api/logout` only clears the cookie in the current browser. The only real revocation is rotating the signing key (`infra/crm-session.md` section 3):

1. `openssl rand -hex 32` and copy the output.
2. Replace the value of `CRM_SESSION_SECRET` in the env file (same care as procedure 3).
3. `cd /root && docker compose up -d crm`.
4. Every session is closed immediately, Jay's included; he logs in again with the same password.

## 5. Routine checks

Weekly, or when something feels wrong:

1. **[browser]** Logged in, open `https://crm.srv1048592.hstgr.cloud/api/sante`. Read: `base_joignable` is `true`; `tasker.dernier_evenement` is recent during opening hours; `sms.bloques` is 0; `woo.dernier_evenement` is recent (if it is old while orders exist in WooCommerce, the order webhook is dead); `doublons.numeros_partages` is 0 (the day it becomes 1, two customer records share a phone number, `infra/points-ouverts.md` point 4).
2. **[n8n]** Executions list: failed executions of the CRM workflows (the ones named "CRM CBDOO - ...", "CRM → ..."). See [n8n-workflows.md](n8n-workflows.md).
3. **[VPS]** Container health: `docker compose ps`; `docker inspect <crm container> --format '{{.State.OOMKilled}} redemarrages={{.RestartCount}}'`. A restart count that climbs without complaints may be a brute-force attack on the login (`infra/crm-session.md` section 4).
4. **[VPS]** Disk: `docker system df` and `df -h /` (68 GB were free on 31/07/2026).
5. **[VPS]** Backups: `ls -la /root/backups/` shows a dump dated today or yesterday, of plausible size (procedure 6).
6. **[DBeaver]** After any deployment: `db/etat-migrations.sql` (all `t`) and `db/verif-crm-web.sql` (query 3 empty).

## 6. Backups and restore

What exists (`infra/crm-postgres.md` sections 6 and 7.3): a script `backup_crm.sh` on the VPS (not in the repo) writes one `pg_dump -Fc` of `crm_cbdoo` per day to `/root/backups` (files named `crm_cbdoo_<YYYY-MM-DD>.dump`), copies it to Google Drive, and purges `evenements_woo` older than 30 days. Dumps contain data, not roles. Whether `stock_cbdoo` is included is unverified.

Manual backup before any risky change: `docker exec crm-postgres pg_dump -U postgres -Fc crm_cbdoo > /root/sauvegardes/crm_cbdoo-$(date +%F-%H%M).dump`, then `ls -la` to check it is not empty. Same with `stock_cbdoo`.

Restore: **there is no tested, written procedure** (`infra/crm-postgres.md` section 6). A restore from the Drive copy into a throwaway database worked on 30/07/2026, but the commands were not recorded. What is known: use `pg_restore` (never `psql`) on these `-Fc` files; after restoring onto a fresh volume, replay `db/grants.sql`, set the `crm_web` password again, and recreate `crm_app` by hand (no script exists, so its exact rights are unknown). Recommended next step (open point 7.1 of `infra/crm-postgres.md`): rehearse a restore from Drive into a throwaway database, write each command down, and add it to `infra/crm-postgres.md`. Also check that the throwaway database of 30/07 was deleted (`docker exec -it crm-postgres psql -U postgres -c "\l"`: anything other than `crm_cbdoo`, `stock_cbdoo`, `postgres`, `template0`, `template1` is suspect).

Recreating the Postgres container (image update, network fix) is documented step by step in `infra/crm-postgres.md` section 2a. Never `docker volume prune` on this VPS.

## 7. Find out what is running

- **[VPS]** `git -C /root/crm-cbdoo log --oneline -1` and `git -C /root/crm-cbdoo branch --show-current` (the code of the last build, assuming nobody changed the clone since).
- **[VPS]** `docker inspect --format '{{.Created}}' <crm container>` for when it was started.
- **[DBeaver]** `db/etat-migrations.sql` for the database.
- **[n8n]** the "Active" toggle of each workflow.

## 8. Content and settings updates

| Need | How | Who |
|---|---|---|
| A new product, weight or price on the shop | Nothing to do: the catalogue is read live from the shop's public API and cached 30 minutes (`catalogue-boutique.js`). | automatic |
| A payment method shows an odd short label | Add it to `PAIEMENTS` in `libelles-commande.js`; `GET /api/commandes/libelles?non_mappes=1` lists unmapped labels. Deploy. | developer |
| Shipping cut-off times, delivery delays per carrier, archiving thresholds | `config-metier.js`, then deploy. | developer, on Karol's decision |
| A new carrier status code appears | `CODES_COLIS` in `statut-commande.js` and the polling spec (`infra/n8n-colis-polling.md` correctif C.4 lists unclassified codes). | developer |
| A staff number or e-mail must never get a welcome call | Table `exclusions_bienvenue` (migration 025), written by n8n / by SQL. | technical |
| Show the hidden Avis tab | Set `actif: true` on the `avis` entry of `ONGLETS` in `src/Accueil.jsx`, after checking migration 007 is applied and the review workflows run. Deploy. | developer, on decision |
| Change who appears as "saisi par" | `CRM_UTILISATEUR_SAV` in the env file (default `Jay`). | technical |

## 9. Renewals and dates to watch

| Item | Date / rule | Source |
|---|---|---|
| TLS certificates | Renewed automatically by Traefik (Let's Encrypt, TLS-ALPN-01). Nothing to do while `crm.srv1048592.hstgr.cloud` resolves to the VPS. | `CLAUDE.md` section 3 |
| Node 24 in the image | Active LTS until 20/10/2026, then maintenance until 30/04/2028. Node 26 becomes LTS on 28/10/2026; try it and move the `engines` ceiling deliberately. | `Dockerfile` header, `package.json` `//engines` |
| Hostinger VPS, IONOS domain, carrier contracts, Avis Garantis | Renewal dates and billing owners not in the repo (unverified). | `HANDOVER.md` section 9 |
| Credentials exposed in the handover notes | Rotate now: CRM login password (procedure 3), VPS SSH password (affects every project on that VPS), the 64-character key from `Karol-message.txt` (which secret it is is unverified). | `HANDOVER.md` sections 8 and 10 |
| Saad's accounts | Move the deploy source off `SaadLab06/crm-cbdoo` ([deploy.md](deploy.md) section 0) and revoke the GitHub credential the VPS uses for it; move n8n workflow `TT2Nqq6YX598J5CR` out of Saad's personal n8n project; remove his n8n user; remove his root SSH key `exoboost_vps` from the VPS once the successor has access; move the station photos Drive folder (probably in his personal Gmail) and update `DOSSIER_PHOTOS` if its address changes ([configuration.md](configuration.md) "External accounts"); revoke the shop REST key named "saad automatisation" **only after** checking which key the n8n WooCommerce credentials use (configuration.md, WooCommerce row). | `HANDOVER.md` sections 10 and 13, `_HANDOVER/README.md` (credentials table), `_HANDOVER/_docs/cbdoo-pipeline/HANDOVER.md` section 9 |

## 10. Jay's work phone (Tasker)

The phone reports calls and received SMS and sends the SMS queue every 2 minutes. Its five Tasker profiles are not documented in the repo (`CLAUDE.md` section 6 planned a written description; it was never added). If the phone is replaced, the profiles must be rebuilt by someone who knows them: ask Karol. Symptom of a broken phone link: the red "Téléphone muet" card and old `tasker.dernier_evenement` in `/api/sante`.
