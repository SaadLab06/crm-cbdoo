# What's next: cbdoo-crm-sav

**Status:** live. Production still deploys from Saad's personal GitHub.

_Short list, updated 2026-10-24. Full detail: `HANDOVER.md` (section 10) and `docs/handover/`._

## To do

- [ ] Repoint the VPS deployment to `france-cbdoo/cbdoo-crm-sav` and remove the old GitHub credential.
- [ ] Move the n8n workflow `crm-commande-modifier` to Karol's n8n project; check the 27/09 and 29/09 fixes are live.
- [ ] Rotate the credentials in `messages/Karol-message.txt`, then delete the file.
- [ ] Stock view stays wrong until sales movements are recorded (next n8n step). Create Lukasz's "CRM Stock" read roles.
- [ ] Merge or drop `feat/transporteur-relais-colissimo`.
- [ ] Hardening: rate limit on `/api/login`, write down the DB restore procedure, recreation script for role `crm_app`.

## Waiting on someone else

- [ ] IONOS DNS access for `crm.cbdoo.fr`.
