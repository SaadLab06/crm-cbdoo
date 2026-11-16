-- =====================================================================
-- 035 : mouvements_sav.lumecav_le / lumecav_erreur (les lignes de stock de
--       Jay envoyees au CRM LUMECAV, 16/11/2026)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   mouvements_sav.lumecav_le      timestamptz : quand le CRM LUMECAV a
--                                  accuse reception de la ligne (200, y
--                                  compris « deja »). NULL = pas encore
--                                  recue, ou anterieure a la mise en service.
--   mouvements_sav.lumecav_erreur  text : le refus DEFINITIF du CRM LUMECAV
--                                  (400), en clair. Pose, la ligne n'est
--                                  plus envoyee.
--   Un index partiel sur les lignes ni recues ni refusees : c'est la seule
--   question que le releve pose a cette table, toutes les 2 minutes.
--
-- POURQUOI ELLE EXISTE
--   Quand Jay remplace un produit (panneau « Modifier » : « Enlever » +
--   « Échange »), le stock de LUMECAV doit le compter. Le serveur envoie
--   donc au CRM LUMECAV TOUTES ses lignes de mouvements_sav, sans tri, par
--   le meme pont que les retours (migration 034, memes trois variables) :
--   c'est le CRM LUMECAV qui decide quoi compter. Contrat :
--   infra/retours-lumecav.md, section 2 bis.
--
-- CE QUI NE CHANGE PAS
--   L'ecran de Jay, et le flux n8n crm-stock-mouvement vers stock_cbdoo :
--   envoi_statut, envoye_le, envoi_erreur gardent leur sens. Les deux
--   envois sont independants.
--
-- PAS D'HISTORIQUE
--   Rien ne part tant que CRM_LUMECAV_MOUVEMENTS_DEPUIS n'est pas pose, et
--   seules les lignes creees depuis cette date partent. Les lignes
--   anterieures gardent lumecav_le NULL pour toujours : c'est voulu.
--
-- APPLICATION
--   Apres la 034, AVANT le nouveau code (le releve lit ces colonnes).
--   Pas de droit a ajouter : crm_web a deja INSERT, UPDATE sur
--   mouvements_sav (db/grants.sql, 7 ter), les colonnes suivent la table.
--   Marche complete : infra/retours-lumecav.md, section 3.
-- =====================================================================

DO $$
BEGIN
    IF current_database() <> 'crm_cbdoo' THEN
        RAISE EXCEPTION
            'A jouer sur la base crm_cbdoo, pas sur "%". Rien n''a ete modifie.',
            current_database();
    END IF;
END
$$;

BEGIN;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.mouvements_sav
    ADD COLUMN IF NOT EXISTS lumecav_le     timestamptz,
    ADD COLUMN IF NOT EXISTS lumecav_erreur text;

CREATE INDEX IF NOT EXISTS ix_mouvements_sav_lumecav_a_envoyer
    ON public.mouvements_sav (cree_le, id)
    WHERE lumecav_le IS NULL AND lumecav_erreur IS NULL;

COMMENT ON COLUMN public.mouvements_sav.lumecav_le IS
    'Reception de la ligne par le CRM LUMECAV (200, « deja » compris). NULL = pas encore recue, ou anterieure a CRM_LUMECAV_MOUVEMENTS_DEPUIS.';
COMMENT ON COLUMN public.mouvements_sav.lumecav_erreur IS
    'Refus definitif du CRM LUMECAV (400), en clair. Pose, la ligne n''est plus envoyee.';

COMMIT;

-- Verification
SELECT count(*) AS colonnes_lumecav
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'mouvements_sav'
   AND column_name IN ('lumecav_le', 'lumecav_erreur');
-- A VOIR : 2
