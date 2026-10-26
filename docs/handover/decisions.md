# Decisions, limitations and open work

`CLAUDE.md` says its decisions are frozen and must not be re-discussed by an agent; if one looks wrong, say so and wait for an answer. `DECISIONS-stock.md` (D1 to D19) holds the stock decisions, "Karol relit, barre, corrige". `infra/points-ouverts.md` holds the open points and the "validated real cases" that look arbitrary in code but were confirmed by data. This page summarises them in English with their reasons.

## Key design decisions

### Platform

| Decision | Why | Source |
|---|---|---|
| One container serves both the JSON API and the compiled React app | One origin (no CORS), one Traefik route, one certificate, one thing to restart | `CLAUDE.md` section 3 |
| Express + raw `pg`, no ORM; all SQL parameterized | Simple to debug alone; the app receives form input, unlike n8n | `CLAUDE.md` section 3 |
| Rejected: n8n webhooks as the API, PostgREST, self-hosted Supabase | 15 to 25 click-built endpoints without versioning and with customer data in execution logs; RLS too hard to debug alone; eight more containers on a busy VPS | `CLAUDE.md` section 3 "Pourquoi pas autre chose" |
| Image built on the VPS from a git clone, no registry | Zero cost; ARM Mac vs x86 VPS | `CLAUDE.md` section 3, `Dockerfile` |
| Node pinned to a full tag (`24.18.1-trixie-slim`), Debian not Alpine | An image that changes underneath is an outage you cannot reproduce; no musl variant to debug | `Dockerfile` header |
| `crm-postgres` stays outside the compose file | Protects it from compose manipulations | `CLAUDE.md` section 2 |
| Zero recurring cost | Explicit rule | `CLAUDE.md` section 2 rule 1 |
| Container limited to 512 MB with no swap | A login flood (argon2 uses 19 MiB per check) kills only the CRM, not Postgres or n8n | `infra/crm-session.md` section 4 |

### Security and access

| Decision | Why | Source |
|---|---|---|
| One user, password only, argon2id hash in env (m=19456, t=2, p=1, OWASP baseline) | One SAV agent; higher memory cost would worsen the only realistic attack (memory exhaustion) | `infra/crm-session.md` section 1 |
| Stateless signed cookie, 30 days sliding; revocation only by rotating the key | Jay stays logged in across frequent redeploys | `CLAUDE.md` section 5 |
| The app never holds WooCommerce keys; n8n carries them | Fewer secrets in an Internet-exposed container | `.env.example`, `server.js` comments |
| Separate secrets for outgoing webhooks and the inbound review endpoint | A leak of one must not open the other | `.env.example` |
| No `DELETE` except on `retours` and `renvois` | Customer deletion would cascade silently (interactions, tasks, returns) and orphan orders; those two tables are leaf rows typed by Jay | `db/grants.sql` header, `CLAUDE.md` section 4 |
| `/api/login` and `/api/session` never touch the database | Jay can log in and see "data unavailable" during a DB outage | `server.js` section 4, `src/App.jsx` |
| The app refuses to start on bad config, but not on an unreachable database | A config error never fixes itself (loop is visible); a DB outage is usually transient and the UI must say so | `server.js` section 6 |

### Data and integrations

| Decision | Why | Source |
|---|---|---|
| Database first, external write after COMMIT, never roll back Jay's input; idempotence by uuid | "A visible duplicate is better than an invisible loss" | `CLAUDE.md` section 3, `server.js` banners |
| Phones stored in E.164 or NULL, written only by n8n; never strip a `33` prefix on search | A wrong number is a silent failure; foreign numbers exist | `CLAUDE.md` section 4, `infra/points-ouverts.md` "Numéro étranger" |
| SMS and tasks are organised by phone number, not by customer | All 24 numbers that wrote by SMS (07/08/2026) had no record | `infra/points-ouverts.md` "Cas réels validés" |
| Jay's note after a call is a standalone `note_vocale` interaction | Avoids racing the n8n workflow that creates the call row up to 2 minutes later | `CLAUDE.md` section 5 |
| Outgoing SMS read from `sms_sortants` in the timeline, never filtered on `envoye_le` | Tasker does not report sent SMS; filtering would hide every successful message | `infra/points-ouverts.md` point 6 |
| Renvois: the CRM writes, the Google Sheet is a one-way mirror | One writer; Sheet edits never come back | `CLAUDE.md` section 4 |
| Retours: typed by hand, no carrier API promised on screen | No data source exists; a fake promise destroys trust | `CLAUDE.md` section 5 |
| Reviews: collected automatically, linked to a customer **by hand** | No source gives an e-mail or order number; names are display names | `CLAUDE.md` section 4 |
| All recent orders enter the CRM since 22/08/2026 | The Transporteur tab needs every stuck parcel with a phone number; metrics change population on that date | `infra/points-ouverts.md` |
| CRM order status, delays and parcel status are computed at read time, never stored | WooCommerce statuses move and time passes; a stored status is wrong the next morning | `statut-commande.js` header |
| Order list pagination done in memory after computing statuses | Avoids a second implementation of the status rules in SQL; revisit above about 50,000 orders | `server.js` banner "ONGLET COMMANDES" |
| Orders older than `MISE_EN_SERVICE` (24/09/2026) are never "À valider" or late | Their history in the CRM is unreliable | `config-metier.js` section 5 |
| Old tasks are archived (welcome calls after 14 days, callbacks after 7), never `a_completer` | The queue was drowning; `a_completer` is the direction's priority | `config-metier.js` section 6, migration 022 |
| "Modifier" never changes WooCommerce lines or totals; it writes a note and stock movements | A test of the line-editing panel on order 457668 changed the order's total; Karol's definitive decision of 27/09/2026 | `DECISIONS-stock.md` D3 |
| Lot 1 is never modified; its `primo` is corrected afterwards by a separate workflow on three keys | Lot 1 receives the webhooks and is the most sensitive workflow | `infra/n8n-bienvenue-primo.md` |
| Missed WooCommerce status webhooks are caught up by a polling workflow | Works whatever the root cause, which is not proven | `infra/n8n-rattrapage-statuts.md` |
| Welcome call triggered at delivery, with a J+7 safety net | The J+2 version always fired before delivery | `infra/n8n-tache-livraison.md`, `infra/n8n-appel-nouveau-client.md` |

### Stock (`DECISIONS-stock.md`)

- Separate database `stock_cbdoo` in the same Postgres container, later owned by Lukasz's "CRM Stock".
- The stock base only adds lines; grams always positive; sign comes from the type, set by trigger (D5).
- Six SAV types plus a technical `contre_passation` with `annule_uuid` (D4). Nothing is ever updated or deleted (D13).
- The SAV sends, never reads stock, except the Mouvements control screen through a read-only role (D2).
- "Produit non envoyé" = partial cancellation of an exported order, sign + (D6). Gift lines count as flower, with the gift and promo text stripped (D10).
- Export state read live from WooCommerce (`woe_order_exported`), never from stored webhooks (D11). A duplicate uuid (409) counts as success (D12).
- Orders "Non validée" or "En attente" never get stock movements; alerts are raised, nothing is reversed automatically (D18).
- Renvois and returns create their movements themselves; returns only when received and only the resellable quantity (D19).

### User interface

- "What adds is always available; what can destroy needs an explicit gesture" (notes always open; `note_sav`, `aime`, `evite` behind "Modifier"; deletes in two steps) (`CLAUDE.md` sections 3 and 5).
- Customer record blocks are ordered by **cost of error**, not by data model (`src/Fiche.jsx` header).
- Forms expand in place, never modals (`src/FormulaireTache.jsx` header).
- "No data" must never look like "data unavailable" (`src/FileDuJour.jsx` header).
- Screens never refresh themselves; a banner announces news (`server.js` `/api/pouls` comment, `src/pouls.js`).
- Navigation is a stack synchronised with browser history; back to root refused once; return to the same **rank** in lists; no back arrow on two-pane screens **as long as both panes are visible** (conditional rule, to revisit for mobile) (`CLAUDE.md` section 5).
- Hidden tabs are not rendered at all (`actif: false`), never shown empty (`CLAUDE.md` section 7).

## Known limitations

| Limitation | Source |
|---|---|
| No rate limit on `POST /api/login`; brute-force protection relies only on password quality | `infra/crm-session.md` section 4 bis |
| No written, tested restore procedure; roles not in backups; `crm_app` cannot be recreated from any script | `infra/crm-postgres.md` sections 5 and 6 |
| Whether `stock_cbdoo` is backed up is unverified | `HANDOVER.md` section 7 |
| `evenements_tasker` is never purged (backups grow); `evenements_woo` is purged at 30 days, so `expedie_le`, `livre_le` (Colissimo) and `statut_depuis` fall back after a month | `infra/crm-postgres.md` section 7.3, `db/schema.sql` comment on `vue_colis` |
| Two of the nine n8n exports (`rattrapage-statuts`, `bienvenue-primo`) are outside the spec-to-JSON sync map, so nothing checks that their JSON and spec agree | `outils/synchroniser-workflows.mjs` (`CARTE`) |
| Lot 1, Lot 2, mail, Sheet and SMS-queue n8n workflows and the five Tasker profiles are not versioned anywhere | `CLAUDE.md` section 6, [n8n-workflows.md](n8n-workflows.md) |
| `vue_stock` is wrong until sales (`source = 'export'`) are fed | `DECISIONS-stock.md` D1 |
| No merge screen for duplicate customers; orphan tasks are not re-linked when a record appears; a task must have a person or a number | `infra/points-ouverts.md` points 2, 3, 4 |
| Avis Garantis public API returns only part of the history (1,588 of 1,975 on 18/08/2026) | `CLAUDE.md` section 5 |
| Two GSM segment counters (repo and n8n) never compared | `infra/points-ouverts.md` point 5 |
| PC only; two-pane screens need a back arrow before any mobile use | `CLAUDE.md` sections 1 and 5 |
| Public holidays ignored by the shipping calendar | `config-metier.js` section 1 |
| `crm_web` still holds INSERT/UPDATE/DELETE on `lignes_commande` (migration 016) although no code writes it since 27/09/2026 | `db/grants.sql` section 7 bis, `server.js` |
| `db/schema.sql` stops at migration 012 | commit 43334ab |
| Dev machine Node 25.6.1 (end of life) vs 24.18.1 in production; the `>=22.12.0` floor was never tested | `infra/build-et-deploiement.md` section 5 |
| Compose hygiene items left aside: `version: "3.7"`, Traefik `api.insecure=true`, `SSL_EMAIL`, leftover `WOO_CK`/`WOO_CS` | `infra/points-ouverts.md` section 8 |
| `crm-postgres` attached to both `bridge` and `root_default` (legacy of a `docker run` without `--network`) | `infra/crm-postgres.md` section 3 |
| Small doc/code inconsistencies: the `CRM_EXPORT_META_ABSENTE` error text names the wrong default; the `CRM_PASSWORD_HASH` error text suggests single quotes while the verified fix is doubling `$`; the `.env.example` comment of `CRM_WEBHOOK_COMMANDE_MODIFIER` describes the pre-27/09 contract; docs name the container `crm` and `crm-cbdoo` | `server.js` lines 148, 212 to 224, 346 to 352; `.env.example`; `infra/stock.md`; `infra/crm-session.md` |
| Personal data in the repo and its history: real-looking customer phone numbers in `infra/n8n-sms-recus.md`, `infra/points-ouverts.md` and `infra/n8n-tache-rappeler.md` (sample outputs and cases); staff phone numbers and e-mails in migration 025 and staff phone numbers in `infra/n8n-bienvenue-primo.md` (welcome-call exclusions). Do not copy them into new docs or issues | `HANDOVER.md` section 11 (first two files and 025), checked again for this review by searching the files for phone-number patterns |

## Open work

Ordered by urgency for the handover.

1. **Move the deploy source** from `SaadLab06/crm-cbdoo` to `france-cbdoo/cbdoo-crm-sav` and revoke the credential the VPS uses for Saad's repo ([deploy.md](deploy.md) section 0).
2. **Move the n8n workflow `crm-commande-modifier`** (id `TT2Nqq6YX598J5CR`) out of Saad's personal n8n project; check the 27/09 and 29/09 correctifs are in the live version (`HANDOVER.md` section 10).
3. **Rotate the credentials** from `Karol-message.txt` (CRM password, VPS SSH password, the hex key), then delete the file (`HANDOVER.md` section 8). Remove Saad's own root SSH key (`exoboost_vps`) from the VPS once someone else has access (`_HANDOVER/README.md`).
   - **Secure the station photos link** in the same pass: the Drive folder behind "Photos du colis (double contrôle)" is probably in Saad's personal Google account; move it to a CBDOO account and update `DOSSIER_PHOTOS` in `src/PanneauCommande.jsx` if its address changes ([configuration.md](configuration.md) "External accounts").
4. **Establish what is live**: deployed commit, applied migrations (`db/etat-migrations.sql`), active workflows and applied correctifs ([operations.md](operations.md) section 7).
5. **Decide on `feat/transporteur-relais-colissimo`** (Colissimo multi-label, pickup-point state, "Colis non retiré"; migrations 029 to 031 and n8n correctifs of 05/10).
6. **Get everything that lives only on servers into version control** (without secrets): exports of the Lot 1, Lot 2, mail, Sheet, SMS-queue and review workflows; the `crm:` compose block; `backup_crm.sh`; a written description of the Tasker profiles; a `pg_dumpall --roles-only` style definition of `crm_app` (`infra/crm-postgres.md` section 5).
7. **Rehearse and document a restore** from the Drive copy (`infra/crm-postgres.md` section 7.1) and confirm `stock_cbdoo` is backed up.
8. **Stock**: feed sales (`source = 'export'`) through n8n into `mouvements` with `inserer_mouvement`; create read roles for Lukasz's CRM Stock in `db/stock/grants.sql` (`infra/stock.md` section 17).
9. **Login rate limiting** (needs a decision on lockout rules, `infra/crm-session.md` section 4 bis).
10. **`crm.cbdoo.fr`** once IONOS DNS access exists ([configuration.md](configuration.md) last section).
11. Product backlog from the docs: duplicate-record merge screen and phone fallback in the Lot 1 import (`infra/points-ouverts.md` point 4); periodic re-link of orphan tasks (point 2); `evenements_tasker` purge policy (a business decision, `infra/crm-postgres.md` section 7.3); hidden tabs Avis and Règles SAV; Lots 4 to 8 (`CLAUDE.md` section 9).
12. Housekeeping: align the dev Node version; try Node 26 after it becomes LTS (28/10/2026, `package.json`); consider revoking the unused `lignes_commande` write grants (suggestion, needs a migration and a `grants.sql` change); refresh `db/schema.sql`; consider adding `rattrapage-statuts` and `bienvenue-primo` to the `CARTE` of `outils/synchroniser-workflows.mjs` so their JSON is checked like the other seven (suggestion).

Questions only Saad could answer are listed in `HANDOVER.md` section 13 (who has push access, how the VPS authenticates to GitHub, whether the stock procedure was run, who owns the Drive and Sheet, which accounts are in his name).
