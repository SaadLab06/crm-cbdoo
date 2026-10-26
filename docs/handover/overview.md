# Overview

## Purpose

The CRM SAV is the working screen of **Jay**, CBDOO's after-sales agent. It puts in one place what was scattered across WooCommerce, a Gmail mailbox, a work phone and a Google Sheet: who called, who wrote, which orders a customer has, which parcels are stuck, what Jay promised to do, and what he sent out of stock (`CLAUDE.md` section 1, `src/Accueil.jsx`).

Design constraints set at the start (`CLAUDE.md` sections 1 to 3):

- One user, about 15 new customers a day, no performance stake. Chrome, PC first, mobile later, no offline mode.
- Jay must never see the database or a technical tool.
- Zero recurring cost: everything runs on a VPS that is already paid for.
- "Who debugs this on a Sunday in six months" is the test for every choice (`CLAUDE.md` section 8). The original maintainer was described as good at SQL, Docker and system administration, not a daily JavaScript writer, which is why the code is heavily commented and the docs explain JS more than SQL.

## Business context

- CBDOO sells CBD flower and related products on **cbdoo.fr** (WooCommerce). Flower is sold in fixed weight tiers, not loose grams (`note-spec-questions.md` in the handover package, `composition-commande.js` header).
- Orders reach the CRM through WooCommerce webhooks handled by n8n ("Lot 1"). Until 22/08/2026 only first orders and orders of already-known customers entered; since then **all recent orders** enter, roughly 40 to 45 a day instead of about 13 (`infra/points-ouverts.md`, section "Ouverture du filtre d'entree des commandes"). Any metric on orders or customers changes population on that date.
- The SAV phone line is mostly used by people who have not ordered yet: a 07/08/2026 measurement found that all 24 numbers that had sent SMS had no customer record (`infra/points-ouverts.md`, "Cas reels valides"). That is why tasks and SMS are organised by phone number, not by customer.
- The warehouse prepares parcels at a shipping station (a separate project, org repos `france-cbdoo/cbdoo-station` and `france-cbdoo/cbdoo-pipeline`) that reads the WooCommerce `customer_note`. The CRM writes into that note when Jay adds or removes products in a parcel (`HANDOVER.md` section 12). The station photographs every parcel; the order panel links to those photos on Google Drive (`src/PanneauCommande.jsx`, `DOSSIER_PHOTOS`).
- Jay also uses a second tool that is **not** in this repo: a station page `/sav` on the bench laptop, reached through a Tailscale Funnel link with its own key (`_HANDOVER/_docs/cbdoo-pipeline/HANDOVER.md` sections 1 and 3). If Jay says "my SAV link does not work", check whether he means this CRM or that station page.

## People

| Person | Role, as the docs describe it |
|---|---|
| Jay | SAV agent, the only user (`CLAUDE.md` section 1). |
| Karol (commits as "Karol Kulig" and "Karol") | CBDOO's in-house owner of the CRM; wrote most of the code (127 of 132 commits on `main`), takes the business decisions ("décisions de Karol" in `DECISIONS-stock.md`). |
| Saad (commits as "SaadLab06") | Built "Modifier la commande" and its n8n workflow (8f121d5, 21/09/2026), the Dockerfile fix for shared root modules (8db9f2e, 22/09), the photo link (1fdf9fd, 14/10) and "retirer un ajout" (c3cd95a, 16/10), plus `HANDOVER.md` (77fe761); wrote the `customer_note` contract on the station side (`HANDOVER.md` section 1). Leaving. |
| Lukasz (also "Lukas") | Stock; future owner of a "CRM Stock" that will read `stock_cbdoo` (`brief-stock.md`, `DECISIONS-stock.md` D9). Asked for the photo link (commit 1fdf9fd). |
| Michal | CBDOO manager; asked for the handover documentation. |
| "le boss" / "la direction" | CBDOO direction; asked for the welcome call at delivery (decision of 19/08/2026, `infra/n8n-tache-livraison.md`). "À compléter" tasks are "la priorité de la direction" and are never auto-archived (`config-metier.js`, comment above `JOURS_ARCHIVAGE_TACHES`). |
| Catherine | Remote checker of parcel photos for the shipping station. Not a user of this CRM; her access belongs to the station (see [README.md](README.md)). |

## The screens

Tabs are declared in `src/Accueil.jsx` (`ONGLETS`). `actif: false` means the tab is not rendered at all.

| Tab (on-screen label) | What Jay does there | Main file |
|---|---|---|
| File du jour | Home screen. All open tasks (not only today's), orders to validate and late shipments at the top, "Fait aujourd'hui" section, Tasker heartbeat at the bottom ("Dernier appel reçu : ..."; red card "Téléphone muet depuis plus de deux heures." during opening hours). Ticking a call task opens the qualification panel. | `src/FileDuJour.jsx` |
| Clients | Customer table with search (name, phone, email, order number), pagination. Click opens the customer record (fiche). | `src/Clients.jsx`, `src/Fiche.jsx` |
| Commandes | Order list (50 per page, filters by period, payment, delivery, CRM status), validation block, "Modifier" panel (note to the warehouse plus stock movements), "Note client" pencil. | `src/Commandes.jsx`, `src/PanneauCommande.jsx`, `src/ModificationCommande.jsx`, `src/ValidationCommande.jsx` |
| Téléphone | Two sub-tabs: call history (all customers) and SMS conversations by number; "Nouveau message" to write to a number. SMS are queued, Tasker sends them. | `src/Telephone.jsx`, `src/HistoriqueAppels.jsx`, `src/Conversations.jsx`, `src/NouveauMessage.jsx` |
| Mails | Gmail threads (to handle / handled / all), reply in thread, "Traité" button. Sending goes through n8n. | `src/Mails.jsx` |
| Retours | Returns table typed by hand; status dropdown; on "Reçu à l'entrepôt" Jay confirms what is resellable, which creates stock movements. | `src/Retours.jsx` |
| Renvois | Re-sent parcels; each write is mirrored to the Google Sheet "Renvois"; products chosen from the catalogue create stock movements. | `src/Renvois.jsx` |
| Transporteur | Undelivered parcels of all carriers with a computed status (late shipping, late delivery, incident, at pickup point...). Read-only except "barrer" (hide a line). | `src/Transporteur.jsx` |
| Stock SAV | Manual stock movements, the "Mouvements" control table read from `stock_cbdoo`, resend and reversal buttons, stock alerts. | `src/Stock.jsx` |
| Historique | Journal of everything: order actions, calls, SMS, handled mails, closed tasks, archived tasks. Read-only. | `src/Historique.jsx` |
| Avis (hidden) | Reviews from Google, Trustpilot, Avis Garantis, manual linking to a customer. Written and deployed but hidden. | `src/Avis.jsx` |
| Règles SAV (hidden) | Placeholder for Lot 6. | none |

## What is live

- Production URL: `https://crm.srv1048592.hstgr.cloud` on CBDOO's Hostinger VPS (`CLAUDE.md` section 2). The planned domain `crm.cbdoo.fr` does not exist yet (DNS at IONOS, `CLAUDE.md` section 3).
- **Which commit is running and which migrations are applied is unverified.** `infra/stock.md` (23/09/2026) says production had never received Saad's work at that date and gives the procedure that deploys it with the Stock SAV work. Whether later work (lots A to E of 24/09, the 27/09 and 29/09 changes, the October commits) was deployed is unverified. Check on the VPS with `git -C /root/crm-cbdoo log --oneline -3` and in DBeaver with `db/etat-migrations.sql` (see [operations.md](operations.md)).
- Avis Garantis reviews are collected by the server every 30 minutes even though the Avis tab is hidden (`server.js` section 6 bis).

Dated evidence of what reached production, collected from the repo (none of it proves today's state; the checks above do):

| Date | What the files say | Source |
|---|---|---|
| 07/08/2026 | Migration 002 applied in production before it was committed; mails in production | `db/migrations/002-interactions-est-traite.sql` header, `CLAUDE.md` section 4 |
| August 2026 (committed 17/08) | Migration 006 applied in production outside the repo, before the one-off import of the 1,432 Sheet rows | `db/migrations/006-renvois-sheet.sql` header |
| 20/08/2026 | Migration 007 (`avis`) **not** applied although committed | `infra/points-ouverts.md` "Migration 007" |
| 23/09/2026 | Expected state: 008 to 015 applied, 016 to 018 not, `stock_cbdoo` not created; production had never received Saad's work (the VPS clone pulled `karol2508/crm-cbdoo`, stopped at 558de25) | `infra/stock.md` intro and section 2, `db/etat-migrations.sql` header |
| 24/09/2026 | A Chronopost status code was "ajouté en prod le 24/09 au soir" (n8n polling node) | `infra/n8n-colis-polling.md`, correctif C.1 comment |
| by 27/09/2026 | Migration 022 described as "déjà en prod"; a first dry run of the `bienvenue-primo` workflow was made "en prod" (its go-live order puts migration 025 before that run, so 025 was probably applied: inference) | `infra/n8n-bienvenue-primo.md`, "Mise en service, dans l'ordre" step 1 and "Allègement du 27/09/2026" |

### Repo state at handover (this org repo)

- `main` = 132 commits, last 77fe761 (2026-10-16, adds `HANDOVER.md`), on top of c3cd95a (2026-10-16, "retirer un produit ajouté") and 1fdf9fd (2026-10-14, Drive photo link). `git log refs/heads/main`.
- `HANDOVER.md` was written from Saad's local checkout before the last fetch. In this org repo, its statements "local `main` is 3 commits behind `origin/main`" and "last commit on local `main` is from 2026-09-30" are **outdated**: `main` here already contains c155a11 (07/10) and the two October commits by Saad that `HANDOVER.md` does not list. Its paths prefixed `crm-cbdoo/crm-cbdoo/` mean the repo root here.
- `feat/transporteur-relais-colissimo` (d9f0a41, 2026-10-05): 4 commits not in `main`, migrations 029 to 031 (Colissimo multi-label parcels, pickup-point state, "Colis non retiré" task). Status unverified.
- `handover/uncommitted-2026-10-16` (53a6e6c): one read-only diagnostic SQL file (`infra/releves/2026-09-19-etat-des-lieux.sql`) and a junk `.test` file, which existed only on Saad's machine.
- All other branches (`stock-sav`, `feat/ux-stock-lot2`, `feat/refonte-commandes-file`, `feat/primo-bienvenue`, `feat/rattrapage-statuts`, `feat/affichage-transporteurs-bienvenue`, `fix/bienvenue-recentes-leger`, `fix/modifier-unique-sans-lignes-woo`, `fix/statuts-mise-en-service`) have 0 commits not in `main`.
- Authors on `main`: Karol Kulig 95, Karol 32, SaadLab06 5 (`git shortlog -sne refs/heads/main`).

## History timeline

Built from `git log refs/heads/main` (dates are commit dates) and the dated sections of the in-repo docs.

| Date (2026) | What happened | Evidence |
|---|---|---|
| Before 31/07 | Lots 1 and 2 delivered by n8n: WooCommerce orders into `crm_cbdoo`, Tasker calls into `interactions`/`taches`, SMS queue. Postgres container created by hand. | `CLAUDE.md` section 2 |
| 31/07 | Lot 3 framed: `CLAUDE.md`, schema, Dockerfile, `crm_web` role, Postgres recreation doc (step 0). | commits 5c81b60 to 642b52f |
| 01/08 | Incident: restrictive `umask` made `server.js` unreadable in the image (EACCES). Fixed with `COPY --chmod=644`. | `infra/build-et-deploiement.md` section 2 bis |
| 03/08 | Login, logout, health; login screen; step 1 (search, customer record, timeline); step 2 (note after call, editable vigilance fields, closing tasks). | commits a3a2b17 to e1e8853 |
| 04/08 | Step 3: daily queue, tabs, Clients table, Commandes tab, manual tasks. | commits 2552434 to 0261440 |
| 07/08 | Migration 001 (email nullable), SMS from the app, Téléphone tab. Incident: `ReferenceError SQL_ETAT_SMS` took the app down; `npm run verifier` created. `/api/pouls`, Mails tab (read, reply, "traité"), Retours tab. | commits 629b944 to 2733e88, `infra/build-et-deploiement.md` section 2 ter |
| 11 to 13/08 | Demo feedback: call qualification (migration 005), task history, `a_completer` and `appeler_nouveau` task types. | commits 846739a, 1658914 |
| 17 to 18/08 | Renvois tab, then mirroring to the Google Sheet via n8n. | commits dd69d1f, 985efbb |
| 21 to 22/08 | Avis tab written, deployed and hidden (migration 007); delivery tracking project: table `colis`, `vue_colis` (008 to 012), n8n specs for discovery, polling, delivery task, Colissimo catch-up; Transporteur tab; order entry filter opened to all orders (22/08). | commits 15c3245 to 8d55b41, `infra/points-ouverts.md` |
| 22 to 25/08 | Parser bugs on Colissimo and Chronopost responses fixed; test benches added; customer feeling field (013); hide a parcel line (014). | commits e63951d, 1973471, ed8bc37, aaac971, 8648566 |
| 08/09 | Navigation stack with browser back support; written rollback procedure. | commits 558de25, 00c385c |
| 21 to 22/09 | Saad: "Modifier la commande" (Jay edits order products through n8n, migration 016); Dockerfile fix for shared root modules (incident 22/09). | commits 8f121d5, 8db9f2e |
| 23/09 | Stock SAV project on branch `stock-sav`: database `stock_cbdoo`, migrations 017 and 018, two n8n workflows, Stock SAV tab, `infra/stock.md` procedure. | commits d956e51 to ec5a16e, `PLAN-stock.md` section 6 |
| 24/09 | Lots A to E: orders list rework with server pagination, Jay's validation and order journal (019), order notes linked to stock (020), Transporteur statuses (021), task archiving (022), WooCommerce status catch-up workflow (023), carrier codes (024), welcome-call primo check workflow (025). | commits fea05a9 to 3e1528a |
| 27/09 | A test of the line-editing panel on order 457668 changed the order's total; definitive rule from Karol: the CRM never edits WooCommerce lines or totals. "Modifier" becomes note plus stock movements. | commits 7fd0383, d553e74, `DECISIONS-stock.md` D3 |
| 29/09 | Parts 0 to 5: stock/status rule (026), "Note client" pencil replace mode (027), renvois and returns linked to stock (028), several tracking numbers per order. | commits 2e19229 to aa04a8f |
| 30/09 | Note format aligned with the station contract ("contrat Saad"): whole grams everywhere. | commit 455593f |
| 05/10 | Branch `feat/transporteur-relais-colissimo` (not merged). | commits 435dfd8 to d9f0a41 |
| 07/10 | "Modifier": a single grams field; notes always state the total in grams. | commits cd9f385 to c155a11 |
| 14/10 | Link to the shipping-station photos on Google Drive from the order panel. | commit 1fdf9fd |
| 16/10 | "Retirer" an item added by mistake (reverses the stock line and removes its segment from the customer note); `HANDOVER.md` added; org copy made. | commits c3cd95a, 77fe761 |

## Scope

In scope of this repo: the web app (server and front), its database schema and rights, the n8n workflow specs and exports that were written for it, and the operational docs.

Explicitly out of scope, per `CLAUDE.md` section 9: Lot 4 (automatic checkout and payment SMS), Lot 5 beyond the delivery-tracking part already built (delivery SMS), Lot 6 (AI, transcription, reply drafts, SAV rules), Lot 7 (reviews and live chat; the Avis tab exists but is hidden), Lot 8 (indicators), fixing `crm_app` rights, moving `crm-postgres` into the compose file, the pending system packages and VPS reboot, auditing evolution-api and crawl4ai.

Not part of this repo but required for it to work: the n8n workflows that are not saved as files, the Tasker profiles on Jay's phone, the VPS compose service block and env file, the backup script. See [n8n-workflows.md](n8n-workflows.md) and [configuration.md](configuration.md).
