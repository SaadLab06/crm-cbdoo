# Database reference

Two PostgreSQL 16 databases in the same container `crm-postgres` on the VPS: `crm_cbdoo` (the CRM) and `stock_cbdoo` (stock movements). Both are owned by the superuser `postgres`. There is no ORM and no migration table: SQL files are applied by hand, in order (`CLAUDE.md` section 4, `db/etat-migrations.sql` header).

The authoritative French references are `CLAUDE.md` section 4 ("Pièges vérifiés dans les données"), the header comments of every file in `db/`, and `DECISIONS-stock.md`.

## Roles

| Role | Used by | Database | Rights (summary) | Password |
|---|---|---|---|---|
| `postgres` | humans (psql in the container, DBeaver via SSH tunnel) | both | Owner of everything. Not used by any application. | Set at volume initialisation; `POSTGRES_PASSWORD` in the VPS env file (`infra/crm-postgres.md` section 2b) |
| `crm_app` | n8n (credential "Postgres CRM") | `crm_cbdoo` | All rights on all tables (`CLAUDE.md` section 4). **No script recreates it** (`infra/crm-postgres.md` section 5). Do not modify, do not reuse for the app. | Set by hand, stored in the n8n credential |
| `crm_web` | the CRM app (`CRM_DATABASE_URL`) | `crm_cbdoo` | Exactly what `db/grants.sql` grants, nothing by default. `CONNECTION LIMIT 10`. | Set by hand with `\password crm_web` (`infra/crm-web-role.md`); 32 alphanumeric characters |
| `stock_app` | n8n (credential "Postgres Stock") | `stock_cbdoo` | `SELECT` on `types_mouvement`, `SELECT, INSERT` on `mouvements`, `USAGE` on `mouvements_id_seq`, `EXECUTE` on `inserer_mouvement(jsonb)` (revoked from `PUBLIC`). No UPDATE, no DELETE, and the trigger refuses rewrites anyway. `CONNECTION LIMIT 10`. The n8n workflow uses only the function (`db/stock/grants.sql`, `infra/n8n-stock-mouvement.md`) | Set by hand (`infra/stock.md` section 7) |
| `stock_lecture` | the CRM app (`CRM_STOCK_DATABASE_URL`) | `stock_cbdoo` | `SELECT` on `types_mouvement`, `mouvements`, `vue_mouvements`, `vue_stock` only; `CONNECTION LIMIT 5` (`db/stock/grants.sql`) | Set by hand (`infra/stock.md` section 7) |

`db/stock/grants.sql` creates both stock roles if missing (LOGIN, NOINHERIT, no password), refuses to run on any database other than `stock_cbdoo`, revokes everything, regrants, and ends with a NOTICE for each role that still has no password.

Paired numbers (`infra/crm-web-role.md` section 2 bis): `crm_web` `CONNECTION LIMIT 10` (in `db/grants.sql` section 1 bis) goes with the app pool `max: 5` (`server.js` section 2). Keep the gap of 5 (room for a debug `psql` session and for the old and new containers overlapping during a redeploy). The SIGTERM handler that calls `pool.end()` exists for the same reason. Same logic for `poolStock` `max: 2` against the `stock_lecture` limit of 5.

## `crm_cbdoo`: tables

`db/schema.sql` is a `pg_dump` taken after migrations up to **012** (commit 43334ab). Tables, columns and constraints added by migrations 013 to 028 are only in those migration files.

| Table | Purpose | Written by | Notes and traps |
|---|---|---|---|
| `clients` | Customer records | n8n (upsert from WooCommerce, `ON CONFLICT (email)`), app (`note_sav`, `aime`, `evite`, `email`, `ville`, new records) | `email` is UNIQUE and nullable since 001. Phones stored in E.164 or NULL, never approximate; `telephone_brut`, `telephone_type`, `telephone_motif` are written by n8n only. `telephone` is neither unique nor constrained. `maj_le` has no trigger: every app write sets `maj_le = now()` itself. A name typed by Jay is overwritten by the next WooCommerce order (`infra/points-ouverts.md` point 4). |
| `commandes` | Orders (local copy of what Lot 1 ingested, not the shop's whole history) | n8n; app writes only `suivi_ecarte_le` (and has column UPDATE on `total_cts`, `maj_le`) | `statut` has no CHECK; observed values include `completed`, `on-hold`, `wait-transfert` (custom), `failed`, `cancelled`, `processing`, `pending`, `refunded`, `lpc_transit`, `lpc_delivered`, `lpc_anomaly` (`CLAUDE.md`, `statut-commande.js` `SLUGS_WOO`). An unknown status must display raw. Added columns: `pays` (010), `livre_confirme_le/code/verifie_le` (011), `livre_confirme_erreur` (012), `suivi_ecarte_le` (014), `primo_verifie_le`, `primo_motif` (025). |
| `lignes_commande` | Order lines | n8n | Since 27/09/2026 the app never writes it, although `crm_web` still holds INSERT/UPDATE/DELETE from migration 016 (`db/grants.sql` section 7 bis). |
| `evenements_woo` | Raw WooCommerce webhook payloads | n8n | Purged after 30 days by `backup_crm.sh`. Rows with `topic = 'rattrapage'` come from the status catch-up workflow and are excluded from the "last Woo event" health indicator (`server.js` `/api/sante`). |
| `interactions` | Timeline: calls, SMS, mails, chat, `note_vocale` | n8n (calls, SMS received, mails), app (notes, qualification) | Nine `type` values (`CLAUDE.md` section 4). Mail columns: `sujet`, `email_expediteur`, `email_destinataire`, `transfere_par`, `gmail_message_id` (unique partial index), `gmail_thread_id`, `est_traite` (002). Qualification columns `qualif_probleme`, `qualif_issue`, `qualif_commentaire` (005), `qualif_ressenti` (013), no CHECK: whitelists in `server.js` (`PROBLEMES_APPEL`, `ISSUES_APPEL`, `RESSENTIS_APPEL`). `contenu` is never modified by qualification. |
| `evenements_tasker` | Raw phone events from Tasker | n8n | Source of `vue_appels_tasker` and `vue_appels_rattaches`. Never purged by the backup script (open point). |
| `taches` | Tasks | n8n (call tasks, delivery tasks), app (manual tasks, closing, qualification link) | `type` is free text; `statut` in `a_faire`, `fait`, `archivee` (022). CHECK `taches_check`: a task needs `client_id` or `numero_inconnu` or `avis_id` (007). Never store a pseudo-id in `numero_inconnu` (it is read as a phone everywhere). Unique partial indexes: `uq_taches_source`, `uq_taches_avis`, `uq_taches_appeler_nouveau` (one welcome call per order). |
| `sms_sortants` | Outgoing SMS queue | app (INSERT only), n8n/Tasker (`pris_le`, `envoye_le`, `tentatives`, `erreur`) | Unique index `uq_sms_numero_motif_jour (numero, motif, UTC date)`: a second SMS with the same motif the same day is silently dropped, so manual SMS use motif `manuel:<timestamp>`. The pipe character `\|` is forbidden (it is the channel separator). |
| `retours` | Customer returns, typed by Jay | app only | One of the two tables where the app may DELETE. `statut` whitelist in `server.js` (`STATUTS_RETOUR`). `commande_id` is a real FK; `client_nom` (004) is exclusive with `client_id`. `lignes`, `recu_le` added by 028. |
| `renvois` | Re-sent parcels | app only (historical rows imported once from the Sheet) | Second DELETE exception. `commande_numero` is free text without FK. `traite` boolean is the Sheet checkbox. `statut` is unused. `uuid`, `lignes` added by 028. |
| `demandes_chronopost` | Chronopost requests (columns `commande_id`, `tracking`, `motif`, `date_demande`, `statut`) | unverified (no file in the repo writes or reads it) | SELECT granted to `crm_web`; no `.js`/`.jsx` file queries it. Listed as SAV data that cannot be rebuilt (`infra/crm-postgres.md` section 5). |
| `avis` | Reviews from Google, Trustpilot, Avis Garantis (007) | app only (collection and `/api/avis/ingerer`) | Dedup key `(source, source_avis_id)`. No DELETE. `note` nullable (fallback when Google's star image name changes). `lang` stored, never read. |
| `colis` | One row per Chronopost or GLS tracking number (008) | n8n | Read-only for the app (it reads `vue_colis`). `incident_code`, `incident_label`, `incident_le` added by 024. Colissimo enters this table only with branch migration 029. |
| `mouvements_sav` | The app's local log of each stock line sent to `stock_cbdoo` (017) | app (INSERT, UPDATE of send state) | No DELETE ever; corrections are reversals. Columns include `uuid`, `type`, `variete`, `produit`, `product_id`, `variation_id`, `grammage`, `quantite`, `grammes`, `reference`, `commande_id`, `saisi_par`, `annule_uuid`, `envoi_statut` (`en_attente`, `envoye`, `echec`), `envoi_tentatives`, `envoye_le`, `envoi_erreur`; `renvoi_id`, `retour_id` (028, no FK). |
| `commandes_crm` | Jay's validation and open problem per order (019) | app | `validee_le`, `validee_par`, `probleme_motif`, `probleme_detail`, `probleme_le`. The CRM status itself is never stored, it is computed (`statut-commande.js`). |
| `journal_actions` | Journal of Jay's actions (019) | app (INSERT only); migration 022 also inserts | Actions whitelist `ACTIONS_JOURNAL` in `statut-commande.js`. Feeds the Historique tab. |
| `notes_commande` | Notes the CRM wrote to WooCommerce `customer_note` (020) | app | `woo_ok`, `woo_erreur` = state of the WooCommerce copy; `statut_crm` (026) = order CRM status when written; `genre` (`ajout` or `remplacement`) and `avant` (previous note) (027). |
| `passages_rattrapage`, `rattrapages_statut` | Trace of the WooCommerce status catch-up workflow (023) | n8n (`crm_app`) | Not read by the app; no grant to `crm_web`. |
| `exclusions_bienvenue` | Phones/e-mails excluded from welcome calls (025) | n8n | Migration 025 seeds internal staff contacts (personal data, also in git history). No grant to `crm_web`. |

## Views and functions

| Object | What it does |
|---|---|
| `vue_appels_tasker` | Builds calls from Tasker events; computes answered vs missed, `duree` (NULL for missed calls) and `duree_sonnerie`. |
| `vue_appels_rattaches` | Calls joined to customer records. `nb_fiches_rattachees` is 1 (not 0) for a call without a record: test `client_id IS NULL` instead (`CLAUDE.md` section 4). |
| `vue_crm` | One row per order joined to its customer (name, e-mail, phone, city, status, primo, total in euros, number of lines). Predates the app (Lots 1 and 2); granted to `crm_web`, but no `.js`/`.jsx` file in the repo queries it. |
| `vue_colis` | All parcels, all states, three carriers (008, extended by 009 `expedie_le`, 010 `pays`, 021 `lpc_anomaly`). `livre_le` and `expedie_le` are recomputed from `evenements_woo` and become NULL after the 30-day purge; `pays` does not. Comment in `db/schema.sql`. |
| `identifier_appelant(text)` | Finds the customer for a phone number; used by n8n. |
| `prochain_sms_a_envoyer()` | Serves the SMS queue to Tasker: nothing between 21:00 and 08:00 Paris time, gives up after 3 tries without filling `erreur`. Not `SECURITY DEFINER`; `crm_app` calls it through `PUBLIC`. Never `REVOKE ... FROM PUBLIC` on it, or SMS stop in production (`CLAUDE.md` section 4). |

## Rights of `crm_web` (`db/grants.sql`)

The script runs in one transaction, refuses to run on any database other than `crm_cbdoo`, creates `crm_web` if missing (LOGIN, no password), sets `CONNECTION LIMIT 10`, revokes everything `crm_web` holds, then grants:

- SELECT on 17 tables (`clients`, `commandes`, `lignes_commande`, `interactions`, `taches`, `renvois`, `retours`, `demandes_chronopost`, `evenements_woo`, `evenements_tasker`, `sms_sortants`, `avis`, `colis`, `mouvements_sav`, `commandes_crm`, `journal_actions`, `notes_commande`) and 4 views (`vue_appels_tasker`, `vue_appels_rattaches`, `vue_crm`, `vue_colis`).
- INSERT, UPDATE on `clients`, `taches`, `interactions`, `avis`.
- INSERT, UPDATE, DELETE on `retours` and `renvois`.
- INSERT only on `sms_sortants`.
- INSERT, UPDATE, DELETE on `lignes_commande` (from 016, now unused by the code); UPDATE on columns `total_cts`, `maj_le`, `suivi_ecarte_le` of `commandes`.
- INSERT, UPDATE on `mouvements_sav`, `commandes_crm`, `notes_commande`; INSERT only on `journal_actions`.
- USAGE on 11 sequences.

It never contains a password and never touches `crm_app`, `postgres` or `PUBLIC`. It must be replayed after any migration that creates an object, and it fails with `relation ... does not exist` if a table it names is missing (this is how the unapplied migration 007 was discovered on 20/08/2026, `infra/points-ouverts.md`).

Checks: `db/verif-crm-web.sql` (run as `postgres` in DBeaver; query 3 must return no row, `update_de_table_NE_DOIT_PAS = f`, queries 5 and 5 bis show the connection limit and open connections).

## Migrations

Apply with (VPS, from `/root`): `docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 < /root/crm-cbdoo/db/migrations/NNN-....sql`, then replay `db/grants.sql` the same way if the migration created a table, view or sequence. Find what is applied with `db/etat-migrations.sql` (covers 008 to 028 plus whether `stock_cbdoo` and its roles exist).

| # | File | What it does | Notes |
|---|---|---|---|
| 001 | `001-email-nullable.sql` | `clients.email` nullable (unique index kept) | Lets Jay create a record for a caller without e-mail |
| 002 | `002-interactions-est-traite.sql` | `interactions.est_traite` (mail thread handled) | Applied in production on 07/08 before being committed |
| 003 | `003-retours-produit-date.sql` | `retours.produit`, `retours.date_retour` | Nullable in DB, required by the server |
| 004 | `004-retours-client-nom.sql` | `retours.client_nom` free-text name | Exclusive with `client_id` |
| 005 | `005-qualification-appels.sql` | Call qualification columns on `interactions` (`qualif_probleme`, `qualif_issue`, `qualif_commentaire`) and `taches.interaction_id` (FK to the `interactions` row that carries the qualification typed when the task was closed, `ON DELETE SET NULL`) | Demo feedback 11/08 |
| 006 | `006-renvois-sheet.sql` | Columns for the Sheet import and Renvois tab | Applied outside the repo before the import of 1,432 rows, committed afterwards |
| 007 | `007-avis.sql` | Table `avis`, `taches.avis_id`, widened `taches_check`, `uq_taches_avis` | Was **not** applied as of 20/08/2026 (`infra/points-ouverts.md`); current state unverified |
| 008 | `008-colis-et-unicite-bienvenue.sql` | Table `colis`, view `vue_colis`, unique welcome-call index | Delivery tracking project |
| 009 | `009-vue-colis-expedie-le.sql` | `vue_colis.expedie_le` | View only |
| 010 | `010-commandes-pays.sql` | `commandes.pays` and its exposure in `vue_colis` | Filled once by the discovery workflow |
| 011 | `011-colissimo-livraison-confirmee.sql` | `commandes.livre_confirme_le` and related | Colissimo delivery confirmed by the API |
| 012 | `012-colissimo-erreur-terminale.sql` | `commandes.livre_confirme_erreur` | Stops polling parcels Colissimo will never answer for; never store 401/403 there |
| 013 | `013-qualif-ressenti.sql` | `interactions.qualif_ressenti` | Customer feeling, distinct from problem state |
| 014 | `014-commandes-suivi-ecarte.sql` | `commandes.suivi_ecarte_le` (the file only adds the column and checks; the column UPDATE grant lives in `db/grants.sql` section 6 quater, so replay `grants.sql` after it) | "Barrer" a line in Transporteur |
| 015 | `015-verifie-le-comment.sql` | Fixes a COMMENT | No behaviour change |
| 016 | `016-modifier-commande-droits.sql` | `crm_web` write rights on `lignes_commande`, UPDATE on `commandes` | Saad's original "Modifier" design; superseded in practice since 27/09. Must run **before** 018 |
| 017 | `017-mouvements-sav.sql` | Table `mouvements_sav` | Stock SAV |
| 018 | `018-commandes-update-colonnes.sql` | Narrows `commandes` UPDATE to columns | Fixes 016's table-wide grant (D16) |
| 019 | `019-commandes-crm-journal.sql` | Tables `commandes_crm`, `journal_actions` | Validation by Jay, history |
| 020 | `020-notes-commande.sql` | Table `notes_commande` | Order notes |
| 021 | `021-vue-colis-anomalie.sql` | `vue_colis` includes `lpc_anomaly` as `anomalie` | View only |
| 022 | `022-archivage-taches.sql` | `taches.statut` accepts `archivee`; archives old tasks (welcome calls over 14 days, callbacks over 7 days, never `a_completer`) and journals each | One transaction; shows what it will archive first |
| 023 | `023-rattrapages-statut.sql` | Tables `passages_rattrapage`, `rattrapages_statut` | Grants to `crm_app` (role must exist) |
| 024 | `024-colis-dernier-incident.sql` | `colis.incident_code`, `incident_label`, `incident_le` | Last carrier incident |
| 025 | `025-primo-verifie-exclusions-bienvenue.sql` | `commandes.primo_verifie_le`, `primo_motif`; table `exclusions_bienvenue` | Grants to `crm_app`; seeds staff contacts |
| 026 | `026-notes-commande-statut-crm.sql` | `notes_commande.statut_crm` | Stock/status rule (D18) |
| 027 | `027-notes-commande-remplacement.sql` | `notes_commande.genre`, `avant` | "Note client" pencil (replace mode) |
| 028 | `028-renvois-retours-stock.sql` | `renvois.uuid`, `renvois.lignes`, `retours.lignes`, `retours.recu_le`, `mouvements_sav.renvoi_id`, `retour_id` | Renvois and returns linked to stock (D19) |
| 029 | branch only: `029-colis-colissimo.sql` | Colissimo parcels in `colis`, one row per tracking number | On `feat/transporteur-relais-colissimo`, not in `main` |
| 030 | branch only: `030-colis-point-relais.sql` | Pickup-point state, `colis.retire_le` / `retire_par` | Same branch; partly corrected by 031 |
| 031 | branch only: `031-colissimo-relais-retrait.sql` | Colissimo: delivered = picked up; `colis.relais_depuis` from the timeline | Same branch |

Ordering rules learned the hard way (`infra/stock.md` section 6): 016 before 018. Rollback of code never rolls back a migration; decide database rollback line by line (`infra/build-et-deploiement.md` section 3 bis).

## `stock_cbdoo`

Created by `CREATE DATABASE stock_cbdoo ENCODING 'UTF8'`, then `db/stock/001-base-stock.sql` and `db/stock/grants.sql` (`infra/stock.md` section 5). Check with `db/stock/verif-stock.sql` (query 2 returns no row, query 3 lists seven types).

- `types_mouvement`: the only list of accepted types, with their sign: `annulation_export` (+1), `echantillon` (-1), `cadeau_ajout` (-1), `echange_envoi` (-1), `renvoi_colis_perdu` (-1), `retour_revendable` (+1), `contre_passation` (NULL, technical). Column `source` in `sav`, `export`, `technique`.
- `mouvements`: append-only journal. `uuid` unique (idempotence), `source` (`sav` today, `export` reserved for sales), `type`, `sens` (set by trigger, never by the sender), `variete`, `produit`, `product_id`, `variation_id`, `grammage`, `quantite`, `grammes` (> 0), `reference` (order number or `SAV-<id>`), `commande_id`, `saisi_par`, `saisi_le`, `recu_le`, `annule_uuid` (only for `contre_passation`, unique: a line can be reversed once), `commentaire`.
- Triggers: `trg_avant_insertion_mouvement` sets the sign and copies product, grams and reference for a reversal; `trg_refuser_reecriture_mouvement` refuses UPDATE and DELETE.
- Views: `vue_mouvements`, `vue_stock` (sum per variety; wrong until sales are recorded, D1).
- `inserer_mouvement(p jsonb)`: the only entry point n8n uses; returns ok, duplicate or a refusal reason.

## Backups

Daily `pg_dump -Fc` of `crm_cbdoo` into `/root/backups` by a script `backup_crm.sh` on the VPS (not in the repo), with a copy on Google Drive; it also purges `evenements_woo` older than 30 days (`infra/crm-postgres.md` section 7.3). Restore with `pg_restore`, never `psql`. Roles are not in these dumps. A restore was tested on 30/07/2026 from the Drive copy into a throwaway database (11 customers and 13 orders found), but the commands were not written down (`infra/crm-postgres.md` section 6). Whether `stock_cbdoo` is backed up is unverified. See [operations.md](operations.md).
