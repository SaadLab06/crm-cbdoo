-- =====================================================================
-- 018 — commandes : UPDATE au niveau COLONNE, comme la 014 l'exige
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Deux instructions de droits, aucune colonne, aucune donnee :
--     REVOKE UPDATE ON TABLE commandes FROM crm_web
--     GRANT  UPDATE (total_cts, maj_le, suivi_ecarte_le) ON commandes TO crm_web
--
-- POURQUOI ELLE EXISTE
--   La migration 016 (« Modifier la commande », 21/09/2026) a pose
--       GRANT UPDATE ON TABLE public.commandes TO crm_web;
--   c'est-a-dire le droit d'ecrire TOUTES les colonnes de `commandes` —
--   `statut`, `primo`, `client_id`, `tracking`, `pays`, tout ce que n8n
--   ecrit et que la frontiere entre l'appli et les workflows existe pour
--   proteger. La migration 014 avait pose la doctrine inverse, et pour
--   cette raison exactement : UPDATE au niveau colonne, jamais de table
--   (db/grants.sql, section 6 quater). db/verif-crm-web.sql le signalait
--   depuis le 21/09 : `update_de_table_NE_DOIT_PAS = t`.
--
--   Ce que le panneau ecrit reellement dans `commandes` (server.js, route
--   POST /api/commandes/:id/modifier) tient en une instruction :
--       UPDATE commandes SET total_cts = $2, maj_le = now() WHERE id = $1
--   Deux colonnes. Le grant dit desormais exactement cela, et c'est
--   PostgreSQL qui le fait respecter — pas notre discipline.
--
--   `suivi_ecarte_le` (migration 014, onglet Transporteur) reste accordee :
--   le REVOKE de table ne la touche pas (elle est posee par un grant
--   colonne distinct), elle est reprise ici pour que la liste soit lisible
--   d'un seul coup d'oeil.
--
-- CE QUI NE CHANGE PAS
--   Rien pour Jay. Le panneau fait la meme chose ; le banc
--   outils/bancs/route-commande-modifier.mjs le verifie, et l'UPDATE a ete
--   rejoue en local avec le role crm_web apres cette migration.
--   `lignes_commande` garde INSERT, UPDATE, DELETE (016) : la justification
--   ligne a ligne de la 016 n'est pas remise en cause.
--
-- REJOUABLE SANS EFFET DE BORD. db/grants.sql (section 7 bis) est mis en
--   coherence : un rejeu a froid donne le meme etat.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/018-commandes-update-colonnes.sql
--   puis rejouer db/grants.sql.
-- =====================================================================

BEGIN;

REVOKE UPDATE ON TABLE public.commandes FROM crm_web;
GRANT  UPDATE (total_cts, maj_le, suivi_ecarte_le) ON TABLE public.commandes TO crm_web;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : t, t, t, f, f, f.
-- ---------------------------------------------------------------------
SELECT has_column_privilege('crm_web', 'public.commandes', 'total_cts',       'UPDATE') AS ecrit_total_cts,
       has_column_privilege('crm_web', 'public.commandes', 'maj_le',          'UPDATE') AS ecrit_maj_le,
       has_column_privilege('crm_web', 'public.commandes', 'suivi_ecarte_le', 'UPDATE') AS ecrit_suivi_ecarte_le,
       has_column_privilege('crm_web', 'public.commandes', 'statut',          'UPDATE') AS ecrit_statut_NE_DOIT_PAS,
       has_column_privilege('crm_web', 'public.commandes', 'tracking',        'UPDATE') AS ecrit_tracking_NE_DOIT_PAS,
       has_table_privilege ('crm_web', 'public.commandes',                    'UPDATE') AS update_de_table_NE_DOIT_PAS;
