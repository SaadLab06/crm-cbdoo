-- =====================================================================
-- 027 — notes_commande.genre / avant (lot UX + stock du 29/09/2026, partie 1)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Deux colonnes sur notes_commande, rien d'autre :
--     genre  'ajout'        la note s'est AJOUTEE a la suite de customer_note
--                           (le panneau Modifier, depuis le 27/09) — le
--                           defaut, donc toutes les lignes existantes ;
--            'remplacement' le texte de customer_note a ete REMPLACE par
--                           `texte` (le crayon du rectangle « Note client »).
--     avant  pour un remplacement : la note client telle qu'elle etait
--            juste avant. NULL pour un ajout.
--
-- POURQUOI ELLE EXISTE
--   Le crayon « Note client » (partie 1.2) remplace customer_note dans
--   WooCommerce — la SEULE ecriture Woo autorisee (regle du 27/09), sans
--   effet stock. La trace avant / apres doit rester lisible dans le CRM :
--   `avant` + `texte` sur la note, et une ligne journal_actions (action
--   'note', motif 'note_client'). Le serveur se sert aussi du dernier
--   remplacement reussi, s'il est plus recent que le dernier webhook Woo
--   recu, pour afficher la note client a jour sans attendre le webhook.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/027-notes-commande-remplacement.sql
--   Pas besoin de rejouer db/grants.sql (SELECT, INSERT, UPDATE deja
--   accordes a crm_web sur la table, migration 020).
-- =====================================================================

BEGIN;

ALTER TABLE public.notes_commande
    ADD COLUMN IF NOT EXISTS genre text NOT NULL DEFAULT 'ajout',
    ADD COLUMN IF NOT EXISTS avant text;

ALTER TABLE public.notes_commande
    DROP CONSTRAINT IF EXISTS notes_commande_genre_check;
ALTER TABLE public.notes_commande
    ADD CONSTRAINT notes_commande_genre_check CHECK (genre IN ('ajout', 'remplacement'));

COMMENT ON COLUMN public.notes_commande.genre IS
    'ajout = la note s''est ajoutee a la suite de customer_note (panneau Modifier) ; remplacement = customer_note a ete remplacee par texte (crayon « Note client »).';
COMMENT ON COLUMN public.notes_commande.avant IS
    'Pour un remplacement : la note client juste avant. NULL pour un ajout.';

COMMIT;

-- Verification
SELECT column_name, data_type, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'notes_commande'
   AND column_name IN ('genre', 'avant');
