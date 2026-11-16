-- =====================================================================
-- 036 : retours.lumecav_note, lumecav_complement_le,
--       lumecav_complement_envoye_le (16/11/2026)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   retours.lumecav_note                  text : la note de Jay sur un colis
--                                         venu de LUMECAV.
--   retours.lumecav_complement_le         timestamptz : quand Jay a complete
--                                         le colis (motif, transporteur,
--                                         suivi, note) pour la derniere fois.
--   retours.lumecav_complement_envoye_le  timestamptz : quand ce complement
--                                         est arrive au CRM LUMECAV. NULL ou
--                                         plus ancien que lumecav_complement_le
--                                         = a (re)envoyer au prochain releve.
--
-- POURQUOI ELLE EXISTE
--   Lukasz, 16/11/2026 : Jay doit pouvoir ecrire sur le colis que LUMECAV
--   lui envoie (pourquoi il revient, transporteur, suivi, une note), et
--   revenir sur une decision prise par erreur. L'annulation n'a besoin
--   d'aucune colonne : elle vide lumecav_decision et supprime le renvoi.
--
-- APPLICATION
--   Apres la 035, AVANT le nouveau code (la liste lit lumecav_note).
--   Ne fait qu'ajouter trois colonnes NULL. Pas de droit a ajouter : crm_web
--   a deja SELECT, INSERT, UPDATE sur retours, les colonnes suivent la table.
-- =====================================================================

SET lock_timeout = '3s';

ALTER TABLE retours
    ADD COLUMN IF NOT EXISTS lumecav_note text,
    ADD COLUMN IF NOT EXISTS lumecav_complement_le timestamptz,
    ADD COLUMN IF NOT EXISTS lumecav_complement_envoye_le timestamptz;

SELECT count(*) AS colonnes_036
  FROM information_schema.columns
 WHERE table_name = 'retours'
   AND column_name IN ('lumecav_note', 'lumecav_complement_le', 'lumecav_complement_envoye_le');
