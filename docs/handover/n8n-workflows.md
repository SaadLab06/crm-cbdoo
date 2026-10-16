# n8n workflows

The CRM depends on n8n for everything that enters the database and for every external write. n8n runs on the same VPS (`https://n8n.srv1048592.hstgr.cloud`, container `root-n8n-1`) and the instance is shared with other projects (`_HANDOVER/README.md`). Restarting n8n loses WooCommerce webhooks, so its compose block is never touched (`CLAUDE.md` section 2 rule 6).

**Two kinds of workflows:**

1. **Kept as files in `infra/`** (9 workflows): a French spec `infra/n8n-<name>.md` and an importable export `infra/n8n-<name>.workflow.json`. For **7 of the 9** the spec is the source of truth and the JSON's SQL and JS blocks are derived from it by `npm run workflows -- --ecrire`: those are the 7 entries of the `CARTE` constant in `outils/synchroniser-workflows.mjs` (`stock-mouvement`, `commande-lire`, `commande-modifier`, `colis-decouverte`, `colis-polling`, `tache-livraison`, `colissimo-rattrapage`). The other two, `rattrapage-statuts` and `bienvenue-primo`, are **not** in that map: their specs open with "Fichier a importer" and point at the JSON, `npm run workflows` neither checks nor rewrites them, and nothing proves the JSON and the spec agree. Credentials are never in the JSON; they are placeholders (`MARQUEUR-A-REMPLIR`, `A-SELECTIONNER`, or a credential name) to pick in the n8n UI after import.
2. **Only inside n8n** (no export in the repo): the original Lot 1 and Lot 2 workflows and the mail, renvoi and SMS-queue plumbing. The repo has specs for some nodes added to them, but not the workflows themselves. **Export them from the n8n UI and keep a copy** (credentials are not included in n8n exports by default; unverified for this n8n version).

Which workflows are active today, and whether each dated "Correctif" was applied in the live n8n, is **unverified** for all of them. Check in the n8n UI (Workflows list, "Active" toggle, and open the nodes named below).

## Common conventions (from the specs)

- Webhooks the CRM calls are authenticated by n8n's **Header Auth** on the Webhook node, a credential whose placeholder name in the JSON starts with "x-crm-secret" and continues "le secret sortant du CRM", header `x-crm-secret`, value = `CRM_SECRET_WEBHOOK_MAIL`. Reason: `$env` returns nothing on this instance, so secrets are not checked in Code nodes (`outils/bancs/commande-modifier.mjs` header, `infra/n8n-commande-modifier.md` section 3.2).
- An inactive workflow answers only on `/webhook-test/...`, once per "Listen" click (`infra/stock.md` section 9).
- Postgres credentials: "Postgres CRM" (role `crm_app`, database `crm_cbdoo`) and "Postgres Stock" (role `stock_app`, database `stock_cbdoo`, host `crm-postgres`, port 5432, SSL disabled) (`infra/stock.md` section 8).
- WooCommerce credentials: a "WooCommerce API" credential (n8n type `wooCommerceApi`) and an HTTP Basic Auth credential whose placeholder name starts with "CBdooo" and says "cle API WooCommerce en Basic Auth" (ck/cs). The spec says the WooCommerce credential belongs to Karol's n8n account: if a dropdown is empty, the credential must be shared with the user who owns the workflow (`infra/n8n-commande-modifier.md` section 4, "Etat au 21/09/2026").
- Schedules run in the workflow's time zone. All nine JSON exports carry `settings.timezone = "Europe/Paris"`, and several specs ask to check it explicitly after import (`infra/n8n-colis-polling.md` section 2.0, `infra/n8n-tache-livraison.md` section 2.0).
- Real webhook URLs follow `https://n8n.srv1048592.hstgr.cloud/webhook/<path>`. The three the stock procedure set are written in `infra/stock.md` section 12 (`crm-commande-modifier`, `crm-stock-mouvement`, `crm-commande-lire`). They are not secret on their own: every call must carry the `x-crm-secret` header.

## Workflows kept in `infra/`

| File (spec + JSON) | Name in n8n | Trigger | Does | Credentials | Pending manual fixes (spec sections) |
|---|---|---|---|---|---|
| `n8n-commande-modifier` | "CRM CBDOO - Commandes - Modifier la commande" | Webhook POST `crm-commande-modifier` (Header Auth) | Reads the WooCommerce order, writes **only** `customer_note` (append, or replace when `mode: 'remplacer'`), answers the CRM. | Header Auth x-crm-secret; WooCommerce Basic Auth (read/write) on "Lire la commande" and "Appliquer" | "Correctif du 27/09/2026" (customer_note only, ignore any line) and "Correctif du 29/09/2026" (`remplacer` mode). **The live workflow id `TT2Nqq6YX598J5CR` was created in Saad's personal n8n project**, inactive at creation on 21/09 (section 4). Move it to Karol's project before Saad's n8n user is removed. |
| `n8n-commande-lire` | "CRM → WooCommerce : lire une commande (statut, meta)" | Webhook POST `crm-commande-lire` (Header Auth) | GET the order, return status and scalar `meta_data` flat. The CRM decides "exported" from `woe_order_exported`. | Header Auth; WooCommerce Basic Auth (read is enough). "On Error = Continue (using regular output)" on the HTTP node. | none |
| `n8n-stock-mouvement` | "CRM → Stock : insérer un mouvement" | Webhook POST `crm-stock-mouvement` (Header Auth) | `SELECT inserer_mouvement(jsonb)` in `stock_cbdoo`, answers 200 / 409 duplicate / 400 refused. "Répondre au CRM" uses Response Code `{{ $json.http }}`. | Header Auth; Postgres Stock | none |
| `n8n-colis-decouverte` | "CRM CBDOO - Colis - Decouverte des numeros de suivi" | Schedule `0 * * * *` (hourly) | Colissimo tracking number from `evenements_woo.payload` into `commandes.tracking`; delivery country into `commandes.pays`; Chronopost/GLS numbers parsed from WooCommerce order notes into `colis`. Colissimo is decided first, without regex. | Postgres CRM; WooCommerce API | "Correctif du 29/09/2026: plusieurs numéros de suivi par commande" |
| `n8n-colis-polling` | "CRM CBDOO - Colis - Polling des statuts" | Schedule `0 9-19 * * *` | GLS (track-and-trace, batches of 10, OAuth2) and Chronopost (SOAP `trackSkybillV2`, no credential) statuses into `colis`. GLS put in service before Chronopost (decision 20/08). | Postgres CRM; "GLS - OAuth2" | "Correctif du 24/09/2026" C.1 to C.5 (Chronopost codes RI/DC/SM, last incident columns from migration 024) |
| `n8n-colissimo-rattrapage` | "CRM CBDOO - Colis - Rattrapage Colissimo" | Schedule `0 10,16 * * *` | Asks Colissimo `timelineCompany` whether parcels WooCommerce still shows in transit are delivered; writes `commandes.livre_confirme_*`. 401/403 stop the whole run. | Postgres CRM; "Colissimo - suivi" (HTTP custom auth) | On branch `feat/transporteur-relais-colissimo` only: correctif 05/10 (multi-label, pickup point). |
| `n8n-tache-livraison` | "CRM CBDOO - Colis - Tache d'appel a la livraison" | Schedule `0 9-17 * * *` | Creates `appeler_nouveau` tasks ("Appel de bienvenue") when a first-time buyer's parcel is delivered (reads `vue_colis`). The principal welcome-call trigger since 19/08. | Postgres CRM | On the branch only: correctif 05/10 (pickup point, "Colis non retiré"). Mandatory dry-run check in its section 3. |
| `n8n-rattrapage-statuts` | "CRM CBDOO - Rattrapage des statuts WooCommerce" | Manual trigger; schedules "Anneau chaud" `*/15 * * * *` and "Anneau froid" `0 6 * * *` (both **disabled** in the JSON) | Re-reads order statuses through the WooCommerce REST API and writes missed changes as if a webhook had arrived (updates `commandes.statut`, writes the full WooCommerce order as an `evenements_woo` row with topic `rattrapage`, traces every run in the migration 023 tables). For a caught-up first-time order older than 14 days it inserts an already-archived `appeler_nouveau` "tombstone" task, so no welcome call is ever created for an old order. Read-only on WooCommerce; never writes `sms_sortants`, `clients`, `colis`, `interactions`. Parameters node: `MODE` (`blanc` = dry run, `ecriture`), `ANNEAU`, `IDS`, `LIMITE`. | Postgres CRM (5 nodes); WooCommerce Basic Auth (2 nodes) | Go-live is the 8-step "Mise en service, dans l'ordre" in the spec. Requires migrations 022 and 023. |
| `n8n-bienvenue-primo` | "CRM CBDOO - Bienvenue - Verification primo et archivage" | Manual trigger; schedule `7,22,37,52 * * * *` (**disabled** in the JSON) | Confirms or corrects `commandes.primo` on three keys instead of the billing e-mail alone, archives open welcome tasks when the customer is not new or has reordered. Never creates tasks, never writes WooCommerce or `sms_sortants`. Parameters: `MODE`, `PORTEE` (`taches_ouvertes`, `recentes`), `IDS`. | Postgres CRM; WooCommerce Basic Auth | 8-step go-live in the spec. Requires migrations 022 and 025. |

The JSON files carry `active: false` or no `active` field; that says nothing about the live state.

## Specs for nodes inside workflows that are not in the repo

| Spec | Target workflow (in n8n only) | What to apply |
|---|---|---|
| `infra/n8n-tache-rappeler.md` | "CRM CBDOO - Lot 2 - Appels vers interactions et taches", node "Creer les taches Rappeler" | Version 2 (13/08/2026): corrected set-based SQL that deduplicates missed-call tasks by number. |
| `infra/n8n-a-completer.md` | Same Lot 2 workflow, new node | `a_completer` task for every answered call; needs migration 005 and a go-live date in the query. No deduplication, on purpose. |
| `infra/n8n-appel-nouveau-client.md` | Same Lot 2 workflow, welcome-call node | Since 19/08 it is the **J+7 safety net** (was J+2): catches parcels never collected, returned, lost, without tracking. |
| `infra/n8n-sms-recus.md` | Same Lot 2 workflow | Converts received SMS from `evenements_tasker` into `interactions` (`identifier_appelant()`, two-guard idempotence). Applied 07/08/2026 per `infra/points-ouverts.md` "Cas réels validés" (93 events converted). |
| `infra/n8n-avis-mails.md` | Two new workflows "Avis Trustpilot" and "Avis Google" | Read notification e-mails in two CBDOO staff Gmail mailboxes (addresses in the spec), POST to `/api/avis/ingerer` with `CRM_SECRET_INGESTION_AVIS`. Built or not: unverified (the Avis tab is hidden). |

## Workflows that exist only in n8n

Known from the docs, never exported to the repo (names in quotes are the ones the docs use; others unverified):

| Workflow | Evidence | Role |
|---|---|---|
| Lot 1, WooCommerce orders ("Decision primo" node) | `infra/points-ouverts.md` sections on Lot 1 and the 22/08 filter opening; `infra/n8n-bienvenue-primo.md` | Receives WooCommerce order webhooks, upserts `clients` (by e-mail), `commandes`, `lignes_commande`, stores `evenements_woo`, computes `primo`. "The most sensitive workflow of the system" (`n8n-bienvenue-primo.md`). |
| "CRM CBDOO - Lot 2 - Appels vers interactions et taches" | `infra/n8n-a-completer.md`, `infra/n8n-tache-rappeler.md` | Every 2 minutes: Tasker events into `interactions`, `rappeler` / `a_completer` / welcome J+7 tasks, received SMS. |
| Gmail ingestion | `CLAUDE.md` section 4 | Polls the SAV mailbox every 2 minutes, writes `mail_recu` / `mail_envoye`, mirrors label `crm-traite` to `est_traite`. |
| Mail send and mail "traité" webhooks | `.env.example`, `CLAUDE.md` section 5 | Targets of `CRM_WEBHOOK_MAIL_ENVOI` and `CRM_WEBHOOK_MAIL_TRAITE`. |
| Renvois to Google Sheet (3 webhooks) | `.env.example`, `CLAUDE.md` section 4 | Targets of `CRM_WEBHOOK_RENVOI_CREER/_MODIFIER/_SUPPRIMER`. The real webhook paths are only in the VPS env file. |
| SMS queue for Tasker | `CLAUDE.md` section 4 | Every 2 minutes: `prochain_sms_a_envoyer()`, prefixes the id, returns `id\|numero\|texte` to Tasker. A second GSM segment counter lives in n8n (`compteur_segments_sms.js` in the `custom_modules` volume or a Code node, `infra/points-ouverts.md` point 5). |
| Renvois one-shot import | `CLAUDE.md` section 4 | Imported 1,432 rows from the Sheet once; finished, manual trigger. |

`CLAUDE.md` section 6 planned to commit "the JSON exports of the 5 n8n workflows (secrets removed) and the written description of the 5 Tasker profiles (Tasker XML imports do not work, the only possible backup is written)". **Neither was done.** This is the biggest documentation gap of the system: rebuilding Lot 1, Lot 2 or the Tasker profiles from scratch is not possible from the repo.

## How to change a workflow that is kept in the repo

For the 7 workflows in the sync map:

1. Edit the SQL or JavaScript block in `infra/n8n-<name>.md`, in the section the sync tool maps (the map is the `CARTE` constant in `outils/synchroniser-workflows.mjs`; section titles are matched literally, so do not rename them).
2. Run `npm run workflows -- --ecrire`, then `npm run workflows` (must report no drift) and `npm run bancs` (the Colissimo, Chronopost and Modifier benches execute the code extracted from the JSON).
3. In the n8n UI, open the live workflow and paste the new block into the node of the same name (or re-import the JSON and re-attach credentials). The sync tool never changes node state, credentials, positions or retry settings (`outils/synchroniser-workflows.mjs` header).
4. Test on a test order first (the specs use order 457118, created by Karol for tests on 21/09/2026, `infra/n8n-commande-modifier.md` section 5).

For `rattrapage-statuts` and `bienvenue-primo` (not in the map): edit the node in the JSON export and the matching description in the spec in the same commit, by hand; `npm run workflows` will report nothing either way. Both workflows have a `MODE` parameter: run them with `MODE = 'blanc'` (dry run) first, as their "Mise en service, dans l'ordre" sections require.
