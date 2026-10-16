# Codebase walkthrough

All code is JavaScript (ES modules, `"type": "module"` in `package.json`), no TypeScript, no linter, no test framework. Identifiers, comments and in-repo docs are French; comments explain **why**, with dated incidents. Read a file's header comment before changing it: most of them state what must not be "simplified".

## Layout

```
/                         root modules shared by server and front, build config
├── server.js             the entire backend
├── src/                  React front (Vite)
├── db/                   schema dump, migrations, grants, checks, stock DB
├── infra/                ops docs + n8n specs and exports (French)
├── outils/               checks, benches, generators
├── reference/            visual prototype (not wired)
└── docs/handover/        this English documentation
```

## `server.js` section by section

Line numbers are approximate (file is about 7,870 lines on `main`).

| Lines | Section | Content |
|---|---|---|
| 1 to 57 | Imports | Express, `cookie-session`, argon2 `verify`, `node:crypto` (`timingSafeEqual`), `pg`, and the shared root modules. |
| 59 to 393 | **1. Configuration** | Reads every `CRM_*` variable and calls `refuser()` (logs `[config] ...` and `process.exit(1)`) when a mandatory one is missing or malformed. |
| 395 to 447 | **2. Pools** | `pool` (`CRM_DATABASE_URL`, `max: 5`, idle 30 s, connect timeout 5 s) and `poolStock` (`CRM_STOCK_DATABASE_URL`, `max: 2`). Both have an `'error'` listener so an idle connection dropped at night does not kill the process. |
| 450 to 534 | **3. HTTP app** | `trust proxy 1`, `x-powered-by` off, `cookieSession` (`crm_session`, 30 days, `secure` only in production), daily sliding renewal, `exigerSession` middleware (401 JSON), `express.static(dist)` with 1-year immutable caching, `index: false`. |
| 537 onward | **4. Routes** | Login/session/logout, then one block per tab (see the catalogue below). Banners `// ===` mark big blocks: Commandes list (about 4150), validation and journal (about 4540), order notes (about 4755), Modifier (about 5153), Stock SAV (about 5796). |
| about 7733 | **5. Fallbacks** | Unknown `/api/*` returns JSON 404 `{ erreur: 'route inconnue', chemin: <requested URL> }`; any other URL returns `dist/index.html` (written as a middleware, not `app.get('*')`, because Express 5 / path-to-regexp v8 rejects bare `*`). |
| about 7755 | **6. Start** | `app.listen(PORT, '0.0.0.0')`, logs `[demarrage] ...`, `verifierBase()` logs `[base] connexion etablie : crm_web@crm_cbdoo` or `[base] connexion IMPOSSIBLE` without exiting. **6 bis**: timers for Avis Garantis collection (30 min) and stock alerts (15 min), both `unref()`. |
| about 7831 | **7. Graceful stop** | On SIGTERM/SIGINT: `server.close()` then `pool.end()`, forced exit after 8 s (Docker kills after 10 s). Prevents the 5+5=10 connection overlap on redeploy. |

Key helpers (search by name):

- Phone and search: `echapperLike`, `numeroSansEspaces`, `suffixeTelephone` (strips non-digits and a leading 0, never a `33` prefix, see `infra/points-ouverts.md` "Numéro étranger"), `normaliserE164` (refuses rather than guesses).
- SMS: `SQL_ETAT_SMS` (must stay declared above `SQL_MESSAGES`), `numeroDestinataire`.
- Renvois and stock: `relayerRenvoiSheet`, `lireRenvoiPourSheet`, `corpsRenvoiSheet`, `normaliserLignesProduits`, `preparerLignesStock`, `ecrireMouvementsSaisie`, `contrePasserSaisie`, `envoyerLignesStock`, `normaliserRenvoi`, `verifierFiche`.
- Reviews: `normaliserAvisRecu`, `enregistrerAvis`, `creerTachesAvis`, `collecterAvisGarantis`.
- Orders: `SQL_COLONNES_STATUT_CRM`, `SQL_JOINTURES_STATUT_CRM` (fragments to add to any query whose orders are enriched), `detailsLivraison`, `poserCrm`, `journaliser`, `verrouillerCommande` (`FOR UPDATE`), `lireCommandeEnrichie(s)`, `idCommandeDe`.
- Notes and Modifier: `lireNotesCommande`, `lireAjoutsCommande`, `envoyerNoteWoo` (calls `CRM_WEBHOOK_COMMANDE_MODIFIER`, mode `ajouter` or `remplacer`), `uuidDerive`, `estUuidDerive`, `preparerLigneCatalogue`, `resolveurCatalogue`, `etatNoteClient`.
- Stock: `SQL_MOUVEMENTS_SAV`, `presenterMouvement`, `lireExportCommande` (calls `CRM_WEBHOOK_COMMANDE_LIRE`, interprets `woe_order_exported`), `envoyerMouvementStock`, `envoyerEtNoter`, `lireCommandePourStock`, `identifiantsBoutique`, `lireAlertesStock`, `signalerAlertesStock`.
- Customers and tasks: `ficheAvecEmail`, `repondreConflitEmail` (unique e-mail conflict returns the existing record id), `identifiant`, `etiquettes`.

Server-side limits worth knowing: 200 rows for timeline, queue and several lists; 50 customers per search page; 50 orders per page; 300 rows on the stock control screen; 40 lines per Modifier or stock entry; quantity max 20 per line; free weight max 500 g; whole grams only (2.5 g is refused, not rounded); SMS text max 1000 characters; mail body max 20,000; review text max 10,000 (`server.js` constants near each block).

### Route catalogue

All routes are under `/api` and require a session (`exigerSession`) except `POST /api/login`, `GET /api/session`, `POST /api/logout` and `POST /api/avis/ingerer` (secret header). Errors are JSON `{ erreur: '...' }`; a database failure usually returns 503 `{ erreur: 'donnees indisponibles' }`. Client functions in `src/api.js` have French names that match.

| Method and path | Purpose | Writes / calls |
|---|---|---|
| POST `/login` | Check password against `CRM_PASSWORD_HASH` (body `{ motDePasse }`, 1 kB). Does not touch the DB. | session cookie |
| GET `/session` | `{ ouvert }`, always 200. Front boots on it. | none |
| POST `/logout` | Clears the cookie (does not revoke it). | none |
| GET `/sante` | Health: last Tasker event, SMS waiting and blocked, SMS window open, last Woo webhook (excluding `rattrapage`), last order date, phone numbers shared by several records. 200 with `base_joignable: false` when the DB is down. | none |
| GET `/pouls` | Counters and max dates per screen, no business data; 503 if DB down. | none |
| GET `/colis` (`?anciens=1`) | Undelivered parcels for the Transporteur tab (15-day window unless `anciens=1`, 200 max), statuses computed by `calculerStatutColis`. | none |
| PATCH `/colis/:commandeId` | "Barrer" or restore a line (`commandes.suivi_ecarte_le`). | `commandes` |
| GET `/clients` | Search (`q`, `page`, `champ` in nom/telephone/email/commande, `fidelite`). | none |
| GET `/clients/:id` | Customer record, orders, lines, timeline (calls deduplicated against `vue_appels_rattaches`). | none |
| POST `/clients` | Create a record (typically for an unknown caller). | `clients` |
| PATCH `/clients/:id` | `note_sav`, `aime`, `evite`, `email`, `ville`; full arrays sent each time. | `clients` |
| POST `/clients/:id/note` | Note after a call: standalone `interactions` row of type `note_vocale`. | `interactions` |
| GET `/clients/:id/sms` | SMS states for a record, plus `fenetre_ouverte`. | none |
| GET `/appels` | Call history, all customers, same dedup as the timeline. | none |
| GET `/sms/conversations`, GET `/sms/fil?numero=` | SMS conversations by number; full thread (number as query parameter because E.164 starts with `+`). | none |
| GET `/numero?saisie=` | What the server understands from a typed number (E.164, record, existing thread). | none |
| POST `/sms` | Queue an SMS (refuses the pipe character `\|`). | `sms_sortants` |
| GET `/mails/conversations?filtre=a_traiter\|traites\|tous&q=` | Gmail threads; late if last message is an inbound mail older than 48 h. | none |
| GET `/mails/fil?thread=` | Full thread, handled state, linked customer and compact orders. | none |
| POST `/mails/traiter` | Mark thread handled. | webhook `CRM_WEBHOOK_MAIL_TRAITE` |
| POST `/mails/repondre` | Reply in thread (15 s timeout; a timeout is not proof of non-sending). | webhook `CRM_WEBHOOK_MAIL_ENVOI` |
| GET/POST `/retours`, PATCH/DELETE `/retours/:id` | Returns: list (`q` on both names), create, status change (with resellable quantities on "Reçu à l'entrepôt"), delete. | `retours`, `mouvements_sav`, `journal_actions`, stock webhook |
| GET/POST `/renvois`, PATCH/DELETE `/renvois/:id` | Renvois: list (200 max), create, partial update (incl. `traite` toggle), delete. | `renvois`, `mouvements_sav`, Sheet webhooks, stock webhook |
| GET `/avis`, GET `/avis/:id/candidats`, PATCH `/avis/:id`, POST `/avis/collecter` | Reviews list, customers who ordered on the review's order date (plus or minus one day), link/unlink, collect now. | `avis`, `taches` |
| POST `/avis/ingerer` | n8n deposits Google/Trustpilot reviews (one or a batch of 50; bad rows do not cancel the others). | `avis`, `taches` |
| GET `/commandes/libelles` (`?non_mappes=1`) | Raw payment/delivery labels and their short form, to complete `libelles-commande.js`. | none |
| GET `/commandes` | Orders: `page`, `q`, `periode` (`tout`, `aujourdhui`, `7j`, `30j`), `paiement`, `livraison`, CRM status filters. SQL filters what it can; the CRM status is computed in Node, then filtered and paginated in memory (`server.js` banner "ONGLET COMMANDES"). | none |
| POST `/commandes/:id/valider`, `/remettre-a-valider`, `/signaler` | Jay validates (only `processing`, else 409), undoes, or flags a problem (`MOTIFS_PROBLEME`). One transaction with the journal line. | `commandes_crm`, `journal_actions` |
| GET `/commandes/:id/details` | Enriched order, address and customer note from the last webhook, journal, notes, live additions. | none |
| GET `/commandes/a-traiter` | Orders to validate and late shipments for the top of the daily queue. | none |
| GET `/journal`, GET `/historique` | Order action journal; full history (calls, SMS, mails, tasks, actions) with `date`, `type`, `numero` filters. | none |
| GET `/produits` | Varieties and weight tiers from the shop catalogue (no prices, no ids). | Store API (cached 30 min) |
| POST `/commandes/:id/modifier` | The Modifier panel (body `{ uuid, lignes, commentaire }`). See [architecture.md](architecture.md). | `notes_commande`, `mouvements_sav`, `journal_actions`, Modifier webhook, stock webhook |
| PUT `/commandes/:id/note-client` | "Note client" pencil (body `{ texte }`, cut at 1,000 characters): replaces `customer_note` (mode `remplacer`). | `notes_commande`, Modifier webhook |
| POST `/commandes/:id/retirer-ajout` | Remove an item added from the panel by mistake (body `{ mouvement_id }`); reverses the stock line and cuts its segment from the note. | `mouvements_sav`, `notes_commande`, `journal_actions`, webhooks |
| GET `/stock/commande?numero=`, GET `/commandes/client?numero=` | Order (header, customer, lines) for the stock form; customer of an order number. | none |
| GET `/stock/mouvements?q=` | Jay's last 300 lines, matched against `stock_cbdoo`. | reads `stock_cbdoo` |
| POST `/stock/mouvements` | Manual entry (body `{ type, numero_commande, commentaire, lignes }`); 200 even if sending failed. | `mouvements_sav`, stock webhook, export-state webhook for annulations |
| POST `/stock/mouvements/:id/renvoyer` | Resend a failed line with the same uuid. | stock webhook |
| POST `/stock/mouvements/:id/annuler` | Reversal (`contre_passation`). | `mouvements_sav`, stock webhook |
| GET `/stock/alertes`, POST `/stock/alertes/ignorer` | Current stock alerts; ignore one (`{ cle }`). | `journal_actions` |
| GET `/file-du-jour` | All `a_faire` tasks (joined customer and order) plus the Tasker heartbeat (silence alert after 2 hours in opening hours). | none |
| GET `/taches/faites?date=`, GET `/taches/archivees` | Closed tasks of a day; archived tasks. | none |
| POST `/taches`, PATCH `/taches/:id` | Create a manual task; tick/untick (both directions allowed). | `taches` |
| POST `/taches/:id/qualifier` | Qualification panel; closes the task in one transaction (qualification on the original call interaction, or a standalone `note_vocale`). | `interactions`, `taches` |

## Shared root modules

These live at the root because both `server.js` and `src/` import them, and `server.js` cannot import from `src/` (only `server.js`, the root modules and `dist/` exist in the runtime image).

| Module | Exports (main) | Used by |
|---|---|---|
| `sms-segments.js` | `analyser(texte)` (GSM 03.38 segments, alphabet, culprit characters), `expliquer`, `SEPARATEUR_CANAL` (the pipe character) | server (refuses the pipe), `src/SaisieSms.jsx` (live warning) |
| `composition-commande.js` | `decouperProduit` ("VARIETE - N grammes"), `nommerProduit`, `VERBES_NOTE`, `redigerNoteModification`, `cleNom`, `estLigneProduit`, `analyserSegment`, `normaliserNoteClient`, `retirerAjoutDeLaNote` | server (note sent to WooCommerce), `src/ModificationCommande.jsx` (preview of the same note), `src/ValidationCommande.jsx` (`normaliserNoteClient`, `cleNom` to display the customer note). The `Dockerfile` comment still names `src/Commandes.jsx`; the imports above are the current truth. |
| `catalogue-boutique.js` | `normaliserNom`, `estCadeau`, `chargerCatalogue`, `catalogueBoutique` (30-min cache) | server only (runtime COPY only; also imported by `outils/verifier-composition.mjs`) |
| `mouvements-stock.js` | `TYPES_MOUVEMENT` (six types: code, label, sign for display, order required or not, products from order or catalogue, reminder text), `TYPE_CONTRE_PASSATION`, `typeMouvement`, `libelleType`, `grammesLigne`, `referenceTicket` (`SAV-<id>`), `sansMarqueCadeau`, `ETATS_ENVOI` | server, `src/Stock.jsx` |
| `libelles-commande.js` | `PAIEMENTS` (dictionary), delivery rule (six values: Chronopost/Colissimo/GLS x Domicile/Point relais, plus `Autre`), `normaliserLibelle`, `libellePaiement`, `libelleLivraison`, `transporteurDeCommande`, `MODES_LIVRAISON`, `TRANSPORTEURS` | `server.js` (computes the `paiement_court` and `livraison_court` fields it sends to the front, the Commandes filters, `GET /api/commandes/libelles`) and `statut-commande.js` (`transporteurDeCommande`), so it is also bundled into the front through that module. No `src/` file imports it directly; `src/Commandes.jsx` displays the server's precomputed fields. |
| `config-metier.js` | Shipping cut-offs (`HEURE_LIMITE_SEMAINE` 14:00 weekdays, `HEURE_LIMITE_SAMEDI` 10:00 Saturday for `TRANSPORTEURS_SAMEDI` = Colissimo only), grace before "late shipping" (`GRACE_RETARD_EXPEDITION`, next day 12:00), max delivery days per carrier and country (`DELAIS_LIVRAISON`, `DELAI_LIVRAISON_DEFAUT`), `JOURS_ENVOYEE_SANS_NOUVELLES` (21), `JOURS_ATTENTE_MAX`, `MISE_EN_SERVICE` (2026-09-24), `JOURS_ARCHIVAGE_TACHES`, Paris-time calendar helpers (`partiesParis`, `instantParis`, `jourParis`, `joursOuvresDepuis`) | `server.js` (`estAvantMiseEnService`, `JOURS_ARCHIVAGE_TACHES`) and `statut-commande.js` (`jourExpeditionPrevu`, `instantAlerteRetardExpedition`, `badgeAvantHeureLimite`, `joursCalendairesDepuis`, `joursOuvresDepuis`, `delaiLivraisonMax`, `JOURS_ENVOYEE_SANS_NOUVELLES`, `JOURS_ATTENTE_MAX`, `estAvantMiseEnService`), hence the front through `statut-commande.js`. No `src/` file imports it directly. |
| `statut-commande.js` | `STATUTS_CRM`, `calculerStatutCrm`, `enrichirCommande`, `calculerRetardExpedition`, `STATUTS_CRM_SANS_STOCK`, `stockAutorise`, `messageNoteSeule`, `SLUGS_WOO`, `MOTIFS_PROBLEME`, `ACTIONS_JOURNAL`, `STATUTS_COLIS`, `CODES_COLIS` (carrier codes), `calculerStatutColis`, `meilleurColis`, `rangColis` | server and front |

## Front end (`src/`)

- `main.jsx`: mounts `<App />` in `StrictMode`, injects a two-rule CSS reset and a visible keyboard focus outline.
- `App.jsx`: decides **session** only. Boots on `GET /api/session` (not `/api/sante`, so an expired session is not confused with a database outage), shows `Connexion` or `Accueil`, handles `SessionExpiree`, clears drafts on logout.
- `Accueil.jsx`: decides **navigation**. Tab list `ONGLETS` (with `actif`), the "data not accessible" banner, a navigation **stack** where each push calls `history.pushState`; popping happens only on `popstate`, so the browser back button and Android back gesture work. Back to root is refused once, then allowed (`CLAUDE.md` section 5 "La navigation"). Holds the SAV phone number constant `TELEPHONE_SAV`.
- `navigation.js`: module-level memory of list filters and the row **rank** to return to (`filtresMemorises`, `memoriserFiltres`, `useRetourEnPlace`, `installerRacine`).
- `pouls.js`: `usePouls()` (called once, in `Accueil.jsx`) polls `/api/pouls` every 60 s while the page is visible. Screens never refresh themselves. Today only `FileDuJour.jsx` receives the pulse and shows the card "<N ...> depuis l'affichage de cette liste." with an **Actualiser** button (`BandeauNouveautes`); `/api/pouls` also returns `appels` and `sms` groups (counters and latest dates) that no screen reads yet. The reference is reset after each of Jay's own writes (`battre`) so the banner never announces his own action.
- `api.js`: the only `fetch` wrapper (`appelerApi`), relative URLs, 401 becomes `SessionExpiree`, error objects carry `statut` and `donnees`.
- `format.js`: all display formatting (phones via `libphonenumber-js`, euros from cents, dates in Paris time, task and interaction labels, qualification lists `PROBLEMES_APPEL`, `ISSUES_APPEL`, `RESSENTIS_APPEL`, badge tones `tons`, review stars, carrier and country labels, loyalty badge).
- `palette.js`, `composants.jsx`: colours and fonts copied from the prototype; small components `Badge`, `Carte`, `TitreSection`, `Th`, `Td`, `Vide`, `Onglets`, `BoutonSecondaire`, `Numero`. Styling is inline style objects per file (`const styles = {...}`), no CSS framework.
- `brouillon.js`: note drafts in `localStorage` (keep it: it is the only protection against losing a note).
- Screens: `Connexion.jsx` (login form: one "Mot de passe" field, button "Se connecter", messages "Mot de passe incorrect." and "Connexion impossible. Reessayez dans un instant."), `FileDuJour.jsx` (home, task cards, "Fait aujourd'hui", Tasker heartbeat, archive by day), `Clients.jsx`, `Fiche.jsx` (block order follows **cost of error**, do not reorder), `FormulaireFiche.jsx`, `FormulaireTache.jsx` (expandable, never a modal), `Commandes.jsx`, `ValidationCommande.jsx` (shared with the daily queue), `PanneauCommande.jsx` (order panel, Drive photo links), `ModificationCommande.jsx` (Modifier entry with note preview), `ChoixProduits.jsx` (catalogue picker shared by Modifier, Renvoi and Retour), `Telephone.jsx`, `HistoriqueAppels.jsx`, `Conversations.jsx`, `NouveauMessage.jsx`, `SaisieSms.jsx`, `ChampSms.jsx`, `Mails.jsx`, `Retours.jsx`, `Renvois.jsx`, `Transporteur.jsx`, `Stock.jsx`, `Historique.jsx`, `Avis.jsx` (hidden), `SelecteurClient.jsx` (customer dropdown).

`reference/crm_sav_cbdoo_prototype.jsx` is the validated visual mock-up (1,139 lines of React with fake data). Its look is reused; its data model is wrong (orders nested in customers, national phone format). "La base fait foi" (`CLAUDE.md` section 7).

## `db/`, `infra/`, `outils/`

- `db/`: see [database.md](database.md).
- `infra/`: operations docs (`build-et-deploiement.md`, `crm-session.md`, `crm-postgres.md`, `crm-web-role.md`, `stock.md`, `points-ouverts.md`), n8n specs and exports (see [n8n-workflows.md](n8n-workflows.md)), VPS snapshots of 31/07/2026 (`docker-compose.vps.yml`, `crm-postgres-inspect.txt`).
- `outils/verifier-chargement.mjs`: imports `server.js` with fake env (`CRM_PORT=0`) to catch load-time errors; prints `[controle] server.js se charge sans erreur.` or `NE DEPLOIE PAS`.
- `outils/verifier-composition.mjs`: checks product-name parsing and note generation on real product names.
- `outils/verifier-dockerfile.mjs`: compares imports of `server.js` and `src/` with the `COPY` lines of both Dockerfile stages.
- `outils/synchroniser-workflows.mjs`: spec-to-JSON sync (`--ecrire` to write) for the 7 workflows listed in its `CARTE`; `n8n-rattrapage-statuts` and `n8n-bienvenue-primo` are not in it (see [n8n-workflows.md](n8n-workflows.md)).
- `outils/generer-hash-argon2.js`: password prompt (min 12 characters, typed twice), prints `CRM_PASSWORD_HASH=` with doubled `$`.
- `outils/bancs/`: `colissimo-timeline.mjs` and `chronopost-timeline.mjs` (run the parser code extracted from the workflow JSON against captured response shapes), `commande-modifier.mjs` (Modifier workflow code blocks), `route-commande-modifier.mjs` (the real `server.js` route with a fake `pg.Pool` and fake `fetch`), `stock-mouvements.mjs` and `stock-faux-n8n.mjs` (end-to-end stock bench on two real databases with a fake n8n that executes the spec code).

## Conventions

1. Parameterized SQL only; module-level SQL fragments declared before first use; never duplicate a constant (`CLAUDE.md` section 3).
2. Whitelists on the server for every enumerated input (statuses, filters, motifs, types). The front may restrict too, but "a front is a suggestion" (`server.js` comment on `LIMITE_LIGNES_MODIFICATION`). Many enumerations have no `CHECK` in the database on purpose.
3. Writes that involve an external system: database first in a transaction, external call after COMMIT, record the outcome, never roll back Jay's input; idempotence by uuid generated in the browser and kept until full success (`uuidDerive` for per-line ids).
4. Concurrent clicks: `SELECT ... FOR UPDATE` on the order row (`verrouillerCommande`).
5. Logs are prefixed (`[config]`, `[base]`, `[login]`, `[stock]`, `[sante]`, `[arret]`, `[demarrage]`). Secrets never appear in logs or responses.
6. Statuses and delays are computed at read time, never stored (CRM status, parcel status, late flags).
7. Every shared rule lives in one root module used by both sides; never reimplement a rule in a second place (exceptions that exist and must be kept in sync are listed in the recipes).
8. UI: additive actions always available, destructive ones behind an explicit gesture; no modal for forms; "data unavailable" must never look like "no data".
9. Comments carry dates (DD/MM/YYYY) and the name of who decided.

## Worked examples (two common changes, end to end)

Both examples are code-only: no migration, no new environment variable, no n8n change. They follow the release procedure in [deploy.md](deploy.md) section 2 without its steps 5, 6 and 8.

### Example 1: a new payment method shows a long raw label in Commandes

Symptom: in the Commandes tab the "Paiement" column shows a cut-down raw label (the automatic fallback: text before " - " or "(") instead of a short name. Source of the rules: `libelles-commande.js` header and `libellePaiement()`.

1. **[browser, logged in]** Open `https://crm.srv1048592.hstgr.cloud/api/commandes/libelles?non_mappes=1`. The JSON lists `paiements` entries with `connu: false`: `brut` is the raw label, `n` the number of orders. (Same list in DBeaver: `SELECT paiement, count(*) FROM commandes GROUP BY 1 ORDER BY 2 DESC;`.)
2. **[PC]** In `libelles-commande.js`, add one entry to `PAIEMENTS`, for example `{ motif: 'paypal', court: 'PayPal' }`. Invariant: `motif` is compared with `startsWith` against the **normalised** raw label (lower case, accents removed, cut at the first ":", spaces collapsed, `normaliserLibelle()`), so write `motif` in lower case without accents and make it the beginning of the label. The first matching entry wins, so put longer, more specific motifs before shorter ones.
3. **[PC]** `npm run verifier` (exit 0). Nothing else references the dictionary: the server computes `paiement_court` (`server.js`, `libellePaiement(o.paiement).court`) and the filter list, the front only displays them.
4. Commit, push to the remote the VPS pulls from, deploy ([deploy.md](deploy.md) section 2, steps 4 and 7).
5. **[browser]** Reload the `non_mappes=1` URL: the label is gone from the list; the Commandes column and the "Paiement" filter show the short name.

Delivery labels do **not** work this way: they are computed by a rule (carrier named in the label, else `commandes.transporteur`, else "24h" means Chronopost; "relais" means pickup point). Change `libelleLivraison()` only on a decision, and rerun the URL above to see the effect on `livraisons`.

### Example 2: add a reason to the call-qualification panel

Request: Jay wants a new "Problème" button, say "Retour produit", in the panel "Je suis en train d'appeler le client". The stored value is free text in `interactions.qualif_probleme` (migration 005, no `CHECK`), so no migration is needed.

1. **[PC]** `server.js`, section "4 quater. QUALIFICATION DES APPELS": add the stable value (lower case, ASCII, underscores) to the whitelist, for example `'retour'`, in `const PROBLEMES_APPEL = [...]`. Keep `'autre'` and `'sans_suite'` last.
2. **[PC]** `src/format.js`: add `{ valeur: 'retour', texte: 'Retour produit' }` to `PROBLEMES_APPEL` **before** the `autre` entry (the array order is the button order; the comment there says the two fallbacks close the list). Optional `texteBadge` gives a shorter label for table badges.
3. The two lists must stay identical in values: the server refuses any value not in its list (`POST /api/taches/:id/qualifier` returns 400 `probleme invalide`), and a value missing from `format.js` has no button and, if already stored, shows as a raw neutral badge (`badgesQualification()` in `src/format.js`). `CLAUDE.md` section 4 and the header of `db/migrations/005-qualification-appels.sql` also list the values; update them in the same commit so the docs stay true.
4. **[PC]** `npm run verifier`, then deploy as in example 1.
5. **[browser]** File du jour: tick an "À compléter" task, the panel shows the new button; save; the badge appears on the customer record (`src/Fiche.jsx`), in the call history (`src/HistoriqueAppels.jsx`) and on the closed task (`src/FileDuJour.jsx`), the three users of `badgesQualification()`.

Removing or renaming a value is not the same change: rows already stored with the old value would fall back to the raw neutral badge. Keep old values in `format.js` if you rename.

## Recipes

### Add an API route

1. Add it in `server.js` in the block of its tab, after any constants it needs (constants first, routes after).
2. Put `exigerSession` and `express.json({ limit: '...' })` on it; validate every input against a whitelist; use `pool.query(text, params)`.
3. Return JSON; on DB failure log with a prefix and return 503 `{ erreur: 'donnees indisponibles' }`.
4. Add the client function in `src/api.js`.
5. If it writes a new table or column, check `db/grants.sql` gives `crm_web` the right (see "Add a migration").
6. `npm run verifier`.

### Add a migration

1. Create `db/migrations/0NN-short-name.sql` (next number after 028 on `main`; 029 to 031 are taken on the unmerged branch, so coordinate before reusing those numbers). Follow the existing header style: what it does, why, how to apply, a verification query at the end.
2. If it creates a table, view or sequence the app uses: add the grants to `db/grants.sql` (and to the read list if needed). If n8n writes it, grant to `crm_app` explicitly as 023 and 025 do.
3. Add a line to `db/etat-migrations.sql` testing a structural trace of the migration, and update `db/verif-crm-web.sql` if rights changed.
4. Apply it on the VPS by hand (`deploy.md`), then replay `db/grants.sql`, then check with `db/etat-migrations.sql`.
5. Optionally refresh `db/schema.sql` with a `pg_dump --schema-only` from production (it currently stops at 012).

### Add a shared root module

1. Create it at the root (not in `src/`).
2. Add it to the `COPY` line of the build stage if the front imports it, and of the runtime stage if `server.js` imports it (`Dockerfile`).
3. `npm run verifier` (the Dockerfile check fails otherwise).

### Add an environment variable

1. Read it near the top of `server.js` section 1; if mandatory, add a `refuser()` check with a message that says where to set it.
2. Document it in `.env.example` with a fake value and why it exists.
3. Add a fake value to `outils/verifier-chargement.mjs` (and to the bench env in `outils/bancs/route-commande-modifier.mjs` / `stock-mouvements.mjs` if they start the server).
4. On the VPS: add the value to the env file and, if the compose service uses `environment:` with substitution, a `- CRM_X=${CRM_X}` line in the `crm` block (`infra/stock.md` section 12). Deploy. A missing mandatory variable makes the container loop with a `[config]` line.

### Change business thresholds (cut-off times, delivery days, archiving)

Edit `config-metier.js` only. Note that the archiving thresholds are also copied into `db/migrations/022-archivage-taches.sql` (a one-time migration) and referenced by `infra/n8n-rattrapage-statuts.md` (tombstone at 14 days).

### Map a new payment or delivery label

`GET /api/commandes/libelles?non_mappes=1` lists unmapped raw labels; add a `{ motif, court }` entry to `PAIEMENTS` in `libelles-commande.js` (delivery uses a rule, not a dictionary; see the file header).

### Change the call qualification lists or problem motifs

Call qualification values exist twice: server whitelists `PROBLEMES_APPEL`, `ISSUES_APPEL`, `RESSENTIS_APPEL` in `server.js` and labels with the same names in `src/format.js`. Change both. Order problem motifs and journal actions are single-sourced in `statut-commande.js`.

### Add or reinterpret a carrier code

`CODES_COLIS` and `calculerStatutColis` in `statut-commande.js` (codes inventory and meanings in the comments, e.g. Chronopost `RI` is delivered at pickup point). The n8n polling spec has the matching parser (`infra/n8n-colis-polling.md`, correctif 24/09).

### Change the note written to WooCommerce

`composition-commande.js` (`VERBES_NOTE`, `redigerNoteModification`, `normaliserNoteClient`, `retirerAjoutDeLaNote`). The shipping station parses this text: the contract is `docs/CONTRAT_NOTE_COMMANDE.md` on `main` of `france-cbdoo/cbdoo-station` (in `france-cbdoo/cbdoo-pipeline` only on non-default branches such as `setup3/integration`). Keep the grammar compatible and agree changes with the station owners first. Run `npm run verifier` (composition checks) and `npm run bancs` (route bench).

### Add a stock movement type

It is a business decision (the base refuses unknown types on purpose). Needed: an `INSERT INTO types_mouvement` in a new `db/stock/` migration plus `db/stock/grants.sql` replay, the type in `TYPES_MOUVEMENT` in `mouvements-stock.js`, and the server's handling in the Stock SAV block. Record the decision in `DECISIONS-stock.md`.

### Change an n8n workflow

See [n8n-workflows.md](n8n-workflows.md) "How to change a workflow". Never hand-edit code fields in the JSON.

### Add a tab

Add the screen file in `src/`, an entry in `ONGLETS` in `src/Accueil.jsx` (with `actif`), its back-label in the labels map of `Accueil.jsx`, and its counters in `/api/pouls` if it needs the "du neuf" banner (group by screen, counters and dates only).

## Tests and checks

| Command | Needs | What it proves | Failure looks like |
|---|---|---|---|
| `npm run verifier` | nothing (no DB, no network) | `server.js` parses and **loads**, composition checks pass, Dockerfile copies every shared module, Vite builds | `NE DEPLOIE PAS`, non-zero exit |
| `npm run bancs` | nothing | Carrier response parsers on captured shapes; Modifier workflow code sends only `customer_note`; Modifier route writes note + stock and nothing to `lignes_commande`, idempotent retries, failures surfaced | a line `ECHEC`, non-zero exit |
| `npm run banc:stock` | two local Postgres 16 DBs and `BANC_*` vars | Stock SAV end to end (63 checks when last run in a container, `infra/stock.md` section 15) | `ECHEC`; "[banc stock] non lance : ..." with exit 0 is **not** a failure (the variables are missing, nothing ran) |
| `npm run workflows` | nothing | JSON code blocks equal the specs, for the 7 workflows in the sync map (not `rattrapage-statuts`, not `bienvenue-primo`) | `DIVERGE`, exit 1 |

None of these touches the real database, n8n or WooCommerce, and none proves a route's SQL against the real schema. "Everything not executed has not been verified" (`infra/build-et-deploiement.md` section 2 ter): a visual check against a mock server once hid a server crash.
