-- =====================================================================
-- 024 — colis : le dernier incident vu par le transporteur
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Trois colonnes nullable sur `colis`. Aucune vue, aucun index, aucun
--   GRANT : crm_web lit deja toute la table (grants.sql, section 4), et
--   crm_app (n8n) l'ecrit deja.
--
-- POURQUOI ELLE EXISTE
--   Partie 3 du 24/09/2026. Le polling Chronopost ecrivait dans
--   dernier_code le DERNIER evenement de la timeline, quel qu'il soit —
--   y compris « SM : destinataire informe par SMS ou mail », qui n'est
--   pas un etat du colis. Colis 453341 : le vrai dernier etat est « A2 :
--   colis retarde a l'agence de distribution » depuis le 11/09, et le SM
--   qui a suivi l'a ecrase. Le correctif n8n (infra/n8n-colis-polling.md,
--   « Correctif du 24/09/2026 ») ignore desormais les notifications ; et
--   comme un incident peut etre suivi d'un evenement normal (colis
--   retarde, puis remis en livraison), il garde ICI le dernier incident
--   rencontre, meme quand dernier_code est passe a autre chose.
--
-- LES COLONNES
--   incident_code    le code Chronopost / GLS du dernier incident vu
--                    (A2, NA, AN, FI ; NOTDELIVERED...). NULL = jamais.
--   incident_label   son libelle, tel que le transporteur l'a rendu.
--   incident_le      sa date (eventDate du transporteur).
--   L'ecran ne s'en sert qu'au survol (onglet Transporteur) : le statut
--   affiche reste celui de dernier_code.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/024-colis-dernier-incident.sql
--   Puis, dans n8n, le correctif des deux noeuds Chronopost du workflow de
--   polling (le SQL d'ecriture prend deux parametres de plus). Sans la
--   migration, ce SQL echoue : jouer la migration D'ABORD.
-- =====================================================================

BEGIN;

ALTER TABLE public.colis
    ADD COLUMN IF NOT EXISTS incident_code  text,
    ADD COLUMN IF NOT EXISTS incident_label text,
    ADD COLUMN IF NOT EXISTS incident_le    timestamptz;

COMMENT ON COLUMN public.colis.incident_code IS
    'Le code du DERNIER incident vu dans la timeline du transporteur (Chronopost A2, NA, AN, FI), pose par le polling n8n (correctif du 24/09/2026). Survit a un evenement normal ulterieur : dernier_code dit l''etat courant, incident_code dit ce qui s''est passe. NULL = aucun incident vu.';

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : 3.
-- ---------------------------------------------------------------------
SELECT count(*) AS colonnes_incident
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'colis'
   AND column_name IN ('incident_code', 'incident_label', 'incident_le');
