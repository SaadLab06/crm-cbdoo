-- =====================================================================
-- 026 — notes_commande.statut_crm (lot UX + stock du 29/09/2026, partie 0)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Une colonne nullable sur notes_commande : le code du statut CRM de la
--   commande AU MOMENT ou la note a ete ecrite (a_valider, prete, envoyee,
--   terminee, ancienne, en_attente, non_validee — statut-commande.js).
--   Rien d'autre. Aucune ligne existante modifiee : NULL = note ecrite
--   avant cette migration, statut inconnu.
--
-- POURQUOI ELLE EXISTE
--   Regle stock / statut (partie 0) : une commande « En attente » ou
--   « Non validée » n'a jamais de mouvement de stock — le panneau
--   Modifier n'ecrit que la note. Si la commande En attente devient payee
--   ENSUITE, ce que la note demandait (un ajout, un echantillon...) n'est
--   toujours pas en stock : il faut le signaler a Jay. Le statut CRM se
--   calcule a la lecture et ne se stocke pas (migration 019) — sauf ici,
--   fige sur la note, parce que c'est un fait passe : « ce jour-la, la
--   commande etait en attente ». Le serveur compare ensuite ce code au
--   statut courant pour lever l'alerte « note à reporter en stock »
--   (GET /api/stock/alertes, journal_actions action 'alerte_stock').
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/026-notes-commande-statut-crm.sql
--   Pas besoin de rejouer db/grants.sql : crm_web a deja SELECT, INSERT,
--   UPDATE sur notes_commande (migration 020).
-- =====================================================================

BEGIN;

ALTER TABLE public.notes_commande
    ADD COLUMN IF NOT EXISTS statut_crm text;

COMMENT ON COLUMN public.notes_commande.statut_crm IS
    'Code du statut CRM de la commande quand la note a ete ecrite (statut-commande.js). NULL = note anterieure a la migration 026. Sert a signaler une note ecrite « en_attente » sur une commande devenue payee : les gestes sont a reporter en stock.';

-- Les notes ecrites En attente sont peu nombreuses ; l'index partiel
-- garde la verification des alertes legere quelle que soit la taille de
-- la table.
CREATE INDEX IF NOT EXISTS ix_notes_commande_en_attente
    ON public.notes_commande (commande_id, cree_le)
    WHERE statut_crm = 'en_attente';

COMMIT;

-- Verification
SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'notes_commande' AND column_name = 'statut_crm';
