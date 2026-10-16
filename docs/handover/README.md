# Handover documentation: CRM SAV CBDOO

English documentation for `france-cbdoo/cbdoo-crm-sav`, written for the October 2026 handover. It sits on top of the French documentation already in the repo (`CLAUDE.md`, `infra/*.md`, `*-stock.md`) and points into it. Every statement cites the file it comes from; anything no file proves is marked "unverified".

If you are an AI agent, start with [`../../AGENTS.md`](../../AGENTS.md), then come back here.

## The documents

| File | Content |
|---|---|
| [overview.md](overview.md) | Purpose, business context, users, what is live, project history, scope. |
| [architecture.md](architecture.md) | Components, runtime topology on the VPS, data flows (Mermaid), external services and how each is called. |
| [database.md](database.md) | The two PostgreSQL databases: tables, views, functions, roles and rights, every migration 001 to 028 (and 029 to 031 on the unmerged branch). |
| [n8n-workflows.md](n8n-workflows.md) | Every n8n workflow the CRM depends on: the 9 kept as files in `infra/`, and the ones that exist only inside n8n. Triggers, credentials, pending manual fixes. |
| [codebase.md](codebase.md) | Directory and module walkthrough, route catalogue, front-end screens, conventions, recipes for common changes, tests. |
| [setup.md](setup.md) | Local development from zero, Windows first. |
| [configuration.md](configuration.md) | Every environment variable and config file, where real values live, every external account. |
| [deploy.md](deploy.md) | How code reaches production, migrations, rollback, and how to move the deploy source from Saad's GitHub to this org repo. |
| [operations.md](operations.md) | Numbered day-to-day procedures: login problems, password reset, revoking sessions, health checks, backups, renewals. |
| [troubleshooting.md](troubleshooting.md) | Symptom, cause, how to confirm, fix. |
| [decisions.md](decisions.md) | Key design decisions and why, known limitations, open work. |

Also at the repo root: [`../../HANDOVER.md`](../../HANDOVER.md) (status, accounts, credentials by name, open questions) and [`../../CLAUDE.md`](../../CLAUDE.md) (frozen decisions, French).

## Reading order by role

### Manager (Michal, or whoever owns CBDOO's tools)

1. [overview.md](overview.md): what the CRM does, who uses it, what is live, who built what.
2. [`../../HANDOVER.md`](../../HANDOVER.md) section 10 and 13: open tasks and questions.
3. [deploy.md](deploy.md), section "Move the deploy source to the org repo": the one action that must happen before Saad's GitHub account goes away.
4. [operations.md](operations.md), sections 1 to 3: what to do if Jay cannot log in.
5. [decisions.md](decisions.md), section "Open work".

Michal's two questions from the handover thread ("how to plug the tablet to the computer" and "how to restart Catherine's access") are **not about this repo**. This repo contains no mention of a tablet or of Catherine (`git grep -i -E "tablet|catherine"` on `main` returns nothing). Both concern the shipping station ("Poste d'expédition") at the warehouse. Full procedures live in the org repos `france-cbdoo/cbdoo-station` (the station software, start with its `AGENTS.md`) and `france-cbdoo/cbdoo-pipeline`, and in the offline handover file `_HANDOVER/_docs/cbdoo-pipeline/HANDOVER.md`. In short, from that handover file (sections 1, 3 and 7):

- **The tablet** reaches the bench laptop over the warehouse network; none of the docs describes a cable between them. It runs Fully Kiosk Browser with the start URL `http://<bench laptop address>:8000/poste` (port 8000, LAN only; the station installer adds a Windows firewall rule for TCP 8000 on private networks only, per `france-cbdoo/cbdoo-station` `HANDOVER.md` "LAN", citing `cbdoo-station.iss`). The laptop address was `192.168.1.12` on 12/10/2026 and changed once already after the router crash of 9 October (no DHCP reservation yet, tracker item T01), so if the tablet shows nothing, check the laptop's current address first and update the Fully Kiosk start URL.
- **Catherine's access** is a web link to the page `/controle` on port 8001 of the bench laptop, published to the internet by Tailscale Funnel. The key in the link is stored in `cle_distante.txt` in `%LOCALAPPDATA%\CBDOO Station` on the laptop, and her full link is shown on the station's "Test du poste" page (`/devices`), card 6. To restart her access: on the laptop run `tailscale funnel --bg 8001` once (it survives reboots); to issue a new key, delete `cle_distante.txt` and restart the station, then send her the new link (the link is the key: never paste it in a group chat). The laptop must stay awake for her link to work. Jay has the same kind of link for the page `/sav`, with `cle_sav.txt`.

The CRM's own links to the station are the order-note format (see [architecture.md](architecture.md) and AGENTS.md rule 17) and the "Photos du colis (double contrôle)" / "Toutes les photos" links in the order panel (`src/PanneauCommande.jsx`, commit 1fdf9fd).

### Operator (Jay, or a colleague covering for him)

1. [operations.md](operations.md), sections 1 and 2: logging in and the on-screen banners.
2. [troubleshooting.md](troubleshooting.md), section "What Jay sees".
3. [overview.md](overview.md), section "The screens", for what each tab is for.

### Developer taking over

1. [`../../AGENTS.md`](../../AGENTS.md) rules section.
2. [overview.md](overview.md), then [architecture.md](architecture.md), then [database.md](database.md).
3. [`../../CLAUDE.md`](../../CLAUDE.md) (French, long, authoritative).
4. [setup.md](setup.md) and run `npm ci && npm run verifier && npm run bancs`.
5. [codebase.md](codebase.md) and [n8n-workflows.md](n8n-workflows.md).
6. [deploy.md](deploy.md) before the first production change.

### AI agent

1. [`../../AGENTS.md`](../../AGENTS.md) (rules, commands, repo map, glossary).
2. [codebase.md](codebase.md) section "Recipes" for the change you were asked to make.
3. [database.md](database.md) before writing SQL; [n8n-workflows.md](n8n-workflows.md) before touching `infra/n8n-*`.
4. [`../../CLAUDE.md`](../../CLAUDE.md) for the frozen rules (do not re-discuss them).

## What is not in this repo

Kept out of GitHub and available only in the offline handover package `_HANDOVER` (zip `CBDOO-LUMECAV/crm-sav.zip`, secrets in `_SECRETS/CBDOO-LUMECAV-SECRETS.zip`, per `_HANDOVER/README.md`):

- Real environment values (`/root/.env` or `/root/crm.env` on the VPS; never in any repo).
- `messages/Karol-message.txt`: access notes with plaintext production credentials (CRM login, VPS SSH, one secret key). In the secrets zip only. Treat them as compromised and rotate (`HANDOVER.md` section 8).
- Non-code files from Saad's `crm-sav` folder: Karol's spec `Modifier_la_commande_CRM_SAV.docx`, Saad's mockup `maquette-modifier-commande.html`, `catalogue-produits.txt`, `note-spec-questions.md`, an older zip of Karol's repo.
- The n8n workflows that exist only inside n8n (see [n8n-workflows.md](n8n-workflows.md)), the Tasker profiles on Jay's phone, the VPS `docker-compose.yml` `crm:` service block, and the backup script `backup_crm.sh`. None of these is in the repo or in the package; they must be copied from the VPS, n8n and the phone.
