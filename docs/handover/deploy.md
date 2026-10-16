# Deploying to production

## How it works

- There is no CI/CD, no container registry, no release tag (the org repo has no git tags) and no version numbering in use (`package.json` says `0.1.0`). A "version" is a git commit; the running one is whatever `/root/crm-cbdoo` had checked out at the last `docker compose build crm`.
- The Docker image is **built on the VPS** from the git clone `/root/crm-cbdoo`, because the dev machine was an ARM Mac and the VPS is x86 (`Dockerfile` header, `CLAUDE.md` section 3).
- Database migrations are applied **by hand** with `psql` inside the Postgres container, then `db/grants.sql` is replayed.
- n8n workflows are **not** deployed by git: each change is pasted or imported in the n8n UI by a human.
- Deployments are done by a person with root SSH access to the VPS (the procedures are written for `/root`). In the docs, that person is Karol (`PLAN-stock.md` section 6 "Ce que Karol doit faire à la main"). Agents never connect to the VPS (`CLAUDE.md` section 2 rule 5).

Where to type, using the convention of the French docs: **[PC]** your development machine (the docs say [MAC]), **[VPS]** an SSH session on `srv1048592.hstgr.cloud` as root, **[DBeaver]** an SQL client connected through an SSH tunnel to `127.0.0.1:5432`, **[n8n]** the n8n web UI, **[browser]** the CRM.

## 0. One-time: move the deploy source to this org repo

Today `/root/crm-cbdoo` pulls from a remote named `saad` = `SaadLab06/crm-cbdoo`, Saad's personal GitHub (`infra/stock.md` section 4). When that repo is deleted or Saad's access is revoked, deployments stop working. The org copy `france-cbdoo/cbdoo-crm-sav` has all branches and the same history, plus `HANDOVER.md` and these docs on `main`.

How the VPS currently authenticates to GitHub (deploy key, token or personal SSH key) is **not documented anywhere** (`HANDOVER.md` section 13). The steps below are a suggested procedure, not one the authors ran; adapt them after looking at step 1's output.

1. **[VPS]** Look before changing anything:

   ```bash
   umask                                        # must print 0022
   git -C /root/crm-cbdoo remote -v             # expect origin (karol2508) and saad (SaadLab06)
   git -C /root/crm-cbdoo status --short --branch
   git -C /root/crm-cbdoo log --oneline -3      # the commit currently built
   ls -la /root/.ssh/ ; cat /root/.ssh/config 2>/dev/null ; ls -la /root/.git-credentials 2>/dev/null
   ```

   The URL scheme of `saad` (`https://` or `git@github.com:`) tells you whether a token or an SSH key is in use.

2. **[GitHub]** Give the VPS read access to `france-cbdoo/cbdoo-crm-sav`. A read-only **deploy key** on the repo is the least-privilege option (suggestion, standard GitHub practice, not something the authors documented): on the VPS `ssh-keygen -t ed25519 -f /root/.ssh/cbdoo_crm_deploy -N ''`, then add the content of `/root/.ssh/cbdoo_crm_deploy.pub` under the repo's Settings, Deploy keys, **without** "Allow write access". Then give git a host alias that uses that key, by appending to `/root/.ssh/config` (create it with mode 600 if missing):

   ```
   Host github-cbdoo-crm
       HostName github.com
       User git
       IdentityFile /root/.ssh/cbdoo_crm_deploy
       IdentitiesOnly yes
   ```

   Test with `ssh -T github-cbdoo-crm` (GitHub answers that the key authenticated, without shell access).

   **Keep the directory name.** The clone must stay at `/root/crm-cbdoo` even though the org repo is called `cbdoo-crm-sav`: the compose service builds from `build: ./crm-cbdoo`, relative to `/root` (`infra/build-et-deploiement.md` section 6). Add a remote to the existing clone (step 3); do not re-clone into a new folder.

3. **[VPS]** Add the remote and compare:

   ```bash
   git -C /root/crm-cbdoo remote add org git@github-cbdoo-crm:france-cbdoo/cbdoo-crm-sav.git   # host alias from step 2
   git -C /root/crm-cbdoo fetch org
   git -C /root/crm-cbdoo log --oneline -5 main org/main
   ```

   `org/main` should contain the VPS `main` (fast-forward possible). If the VPS `main` has commits that `org/main` lacks, stop and look: someone committed on the VPS.

4. From now on use `org` instead of `saad` in every command of section 2 below. Once one deployment from `org` has worked: `git -C /root/crm-cbdoo remote remove saad`, delete the credential found in step 1 (and revoke it on GitHub if it is a token or a key attached to Saad's account). The `origin` remote (`karol2508/crm-cbdoo`, Karol's older repo, no longer updated since 08/09/2026: `HANDOVER.md` sections 2, 3 and 5 give its head as 558de25 or 00c385c, both of that day) can be removed too.

Fast-forwarding to the org `main` brings `HANDOVER.md`, `AGENTS.md` and `docs/` into the clone. They do not change the image: the `Dockerfile` copies only named files and `src/` (they do enter the build context, because `.dockerignore` excludes `CLAUDE.md` and `README.md` but not these; harmless, since no `COPY` line names them).

## 1. Before deploying [PC]

1. `npm run verifier` must exit 0. Never push a deployable commit otherwise (`infra/build-et-deploiement.md` section 2 ter).
2. `npm run bancs` must have no `ECHEC` line; `npm run workflows` must report 0 drift.
3. If `package-lock.json` changed: check the Linux binaries are still listed ([setup.md](setup.md) section 7).
4. List what the release carries: new migrations in `db/migrations/` or `db/stock/`, new mandatory environment variables (search `refuser(` in `server.js`), n8n spec changes (`infra/n8n-*.md` "Correctif" sections), new shared root modules (Dockerfile).
5. Push to the repo the VPS pulls from (today `SaadLab06/crm-cbdoo`; after section 0, `france-cbdoo/cbdoo-crm-sav`).

## 2. Standard release [VPS]

Source: `infra/stock.md` sections 1, 2, 4, 11, 13 and `infra/build-et-deploiement.md` section 3. Each step says what you should see.

1. **Backup, if the release touches the database** (and preferably always):

   ```bash
   mkdir -p /root/sauvegardes
   docker exec crm-postgres pg_dump -U postgres -Fc crm_cbdoo > /root/sauvegardes/crm_cbdoo-$(date +%F-%H%M).dump
   ls -la /root/sauvegardes/
   ```

   You should see a file of several MB dated today. A 0-byte file means the dump failed: stop.

2. **Tag the running image** so you can go back without rebuilding:

   ```bash
   docker inspect --format '{{.Config.Image}} {{.Image}}' crm
   docker tag $(docker inspect --format '{{.Image}}' crm) crm:avant-$(date +%F)
   docker images | grep -E 'crm'
   ```

   If `docker inspect crm` says "No such object", get the real container name with `docker compose ps` (from `/root`) and use it in place of `crm` in the two `docker inspect` commands; by Compose's default naming it would be `root-crm-1` (inference, see [configuration.md](configuration.md) "VPS configuration").

3. **[DBeaver]** Run `db/etat-migrations.sql` on `crm_cbdoo` as `postgres`: one line per migration with `appliquee` t/f and the file to play.

4. **Update the code**, in a shell where `umask` prints `0022`:

   ```bash
   umask
   git -C /root/crm-cbdoo status --short --branch
   git -C /root/crm-cbdoo fetch saad              # "org" after section 0
   git -C /root/crm-cbdoo checkout main
   git -C /root/crm-cbdoo merge --ff-only saad/main
   git -C /root/crm-cbdoo log --oneline -3
   ls -l /root/crm-cbdoo/server.js                # must be -rw-r--r--
   ```

   If `status` is not clean, `git stash` and look. If `merge --ff-only` refuses, the VPS `main` diverged: compare with `git -C /root/crm-cbdoo log --oneline -5 main saad/main` before doing anything else. Older docs (`infra/build-et-deploiement.md` section 3) say `git -C /root/crm-cbdoo pull`. Do not use it: `pull` fetches from whatever remote `main` tracks, and nothing in the repo says which one that is; if it is still `origin` (`karol2508/crm-cbdoo`, the old repo stopped at 558de25, `infra/stock.md` section 4), a pull brings nothing new and the build silently reuses old code. Check with `git -C /root/crm-cbdoo rev-parse --abbrev-ref main@{upstream}` if in doubt, and always name the remote explicitly as above.

5. **Apply new migrations**, in number order, then replay the grants:

   ```bash
   docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 < /root/crm-cbdoo/db/migrations/NNN-name.sql
   docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1 < /root/crm-cbdoo/db/grants.sql
   ```

   `grants.sql` ends with a NOTICE "Droits poses ...". Stock database changes go to `-d stock_cbdoo` followed by `db/stock/grants.sql`. Re-run `db/etat-migrations.sql` (everything `t`) and `db/verif-crm-web.sql` (query 3 empty).

6. **Add new environment variables** if the release needs some, following the file the compose service really reads (`infra/stock.md` sections 3 and 12). Secrets files are written in a subshell so the restrictive umask dies with it:

   ```bash
   (umask 077; cat >> /root/crm.env <<'EOF'
   CRM_NEW_VARIABLE=value
   EOF
   )
   umask        # back to 0022
   ```

   If the service uses `environment:` with `${...}` substitution, also add `- CRM_NEW_VARIABLE=${CRM_NEW_VARIABLE}` to the `crm` block. Check names only with `docker compose config crm 2>/dev/null | grep -E '^\s+CRM_[A-Z_]+' | sed 's/[:=].*//' | sort`.

7. **Build, then switch**, from `/root`:

   ```bash
   cd /root
   docker compose build crm
   docker compose up -d crm
   docker compose logs crm --tail=40
   ```

   You should see `[demarrage] a l'ecoute sur le port 3000` and `[base] connexion etablie : crm_web@crm_cbdoo`, and **no** `[config]` line. A `[config] CRM_... est absente` line means a variable is missing: the new container restarts in a loop; fix step 6 and run `docker compose up -d crm` again.

8. **[n8n]** Apply any workflow change the release carries (paste the code block from the spec into the node, or import the JSON and re-attach credentials), then activate. See [n8n-workflows.md](n8n-workflows.md).

9. **[browser]** Log in at `https://crm.srv1048592.hstgr.cloud`, open the tabs the release touched. While logged in, `https://crm.srv1048592.hstgr.cloud/api/sante` shows the health JSON (`base_joignable: true`, recent Tasker and Woo dates).

Hard rules (all from `CLAUDE.md` section 2 and `infra/build-et-deploiement.md`):

- Build then `up -d`, never `up --build` (the old container keeps serving during the build).
- Never `docker compose up -d` without the service name (it would recreate n8n and lose WooCommerce webhooks).
- Never edit the `traefik` or `n8n` blocks; never `docker image prune` (the machine hosts other projects); never `docker volume prune`.
- Never run `git pull/fetch/merge` or `docker compose build` with a restrictive umask (incident of 01/08/2026: unreadable `server.js`, EACCES at start).
- First build on a fresh machine: check `free -h && docker system df && df -h /`; if available memory is under 1.5 GB, use `NODE_OPTIONS=--max-old-space-size=1024 docker compose build crm` (`infra/build-et-deploiement.md` section 2).

## 3. Rollback [VPS]

Source: `infra/build-et-deploiement.md` section 3 bis, `infra/stock.md` section 16.

1. Keep the evidence first: `docker compose logs crm --tail=100` (the log disappears with the replaced container).
2. **Fast path, if you tagged the image in step 2:** `docker tag crm:avant-<date> <image name the compose uses>` (the name from `docker inspect --format '{{.Config.Image}}' crm`), then `docker compose up -d crm`. Then move the clone back too (`git -C /root/crm-cbdoo checkout <previous sha>`), otherwise the next build rebuilds the new code. This path was prepared by `infra/stock.md` but its execution is not reported anywhere.
3. **Guaranteed path:** `git -C /root/crm-cbdoo log --oneline -5`, `git -C /root/crm-cbdoo checkout <sha before the bad one>`, `docker compose build crm`, `docker compose up -d crm`.
4. After the fix is pushed: `git -C /root/crm-cbdoo checkout main`. A clone left in detached HEAD keeps rebuilding the old commit silently.
5. **The database does not roll back with the code.** Ask whether the release touched `db/`. Additive migrations (new tables or columns) usually do not prevent an older image from running (`infra/stock.md` section 16). A full restore is destructive: `docker exec -i crm-postgres pg_restore -U postgres -d crm_cbdoo --clean --if-exists < /root/sauvegardes/<file>.dump`, only knowingly; this exact command is written in `infra/stock.md` but was never tested.

## 4. Image hygiene

Each build leaves untagged images. Watch `docker system df`; if reclaimable space grows, list `docker images --filter "dangling=true"` and `docker rmi` only the ids you read. Never a global prune (`infra/build-et-deploiement.md` section 4).

## 5. Is the unmerged branch in production?

`feat/transporteur-relais-colissimo` (migrations 029 to 031) is not in `main`. To know whether it was ever deployed:

- **[VPS]** `git -C /root/crm-cbdoo branch --show-current` and `git -C /root/crm-cbdoo log --oneline -1` (is the built commit d9f0a41 or one of its parents 39ff128, f7e850c, 435dfd8?).
- **[DBeaver]** `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'colis' AND column_name IN ('retire_le', 'relais_depuis');` (030 adds `retire_le`, 031 adds `relais_depuis`, per their headers). No rows means 030 and 031 were not applied.

If it was not deployed, merging it is a product decision (it changes how pickup-point parcels and welcome calls behave) and needs its n8n correctifs of 05/10 too.
