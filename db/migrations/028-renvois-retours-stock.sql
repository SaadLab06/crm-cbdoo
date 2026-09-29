-- =====================================================================
-- 028 — renvois et retours relies au stock (lot UX + stock du 29/09/2026,
--       parties 3 et 4)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   renvois.uuid          uuid, UNIQUE (NULL autorise) : l'identifiant de la
--                         saisie, donne par le navigateur. Un nouvel essai
--                         apres un echec retrouve la ligne au lieu d'en
--                         creer une seconde. NULL sur les 1 432 lignes
--                         importees du Sheet et sur celles d'avant.
--   renvois.lignes        jsonb : les produits renvoyes, STRUCTURES —
--                         [{ variete, grammage, quantite, libre }]. Le texte
--                         `produits` (colonne du Sheet) en est GENERE.
--                         NULL = renvoi saisi en texte libre (historique,
--                         ou commande inconnue du CRM) : aucun mouvement.
--   retours.lignes        jsonb : les produits attendus, avec pour chacun la
--                         quantite et, une fois le retour recu, la quantite
--                         revendable confirmee par Jay —
--                         [{ variete, grammage, quantite, libre,
--                            revendable: null | 0..quantite }].
--   retours.recu_le       timestamptz : quand Jay a confirme la reception
--                         (le passage a « Reçu », avec le revendable).
--   mouvements_sav.renvoi_id, mouvements_sav.retour_id
--                         integer, SANS cle etrangere : le lien vers la
--                         saisie qui a cree le mouvement (renvoi ou retour),
--                         pour contre-passer les bons mouvements quand la
--                         saisie change ou disparait. Sans FK parce que
--                         renvois et retours restent des lignes FEUILLES
--                         (db/grants.sql, 6 bis et 6 ter) : leur DELETE ne
--                         doit rien entrainer, et un mouvement doit garder
--                         le numero du renvoi supprime — c'est de l'histoire.
--
-- POURQUOI ELLE EXISTE
--   Jay ne saisit plus les renvois et les retours a la main dans Stock SAV :
--   les mouvements naissent de ses gestes. Un renvoi enregistre = des
--   mouvements « Renvoi colis perdu » (−) ; un retour RECU = des mouvements
--   « Retour revendable » (+) pour la quantite revendable seulement. Un
--   renvoi modifie ou supprime contre-passe ses mouvements. RIEN DE
--   RETROACTIF : les lignes existantes ont `lignes` NULL.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/028-renvois-retours-stock.sql
--   Pas besoin de rejouer db/grants.sql : crm_web a deja INSERT, UPDATE,
--   DELETE sur renvois et retours (migrations 003, 004) et INSERT, UPDATE
--   sur mouvements_sav (017) ; les nouvelles colonnes suivent la table.
-- =====================================================================

BEGIN;

ALTER TABLE public.renvois
    ADD COLUMN IF NOT EXISTS uuid   uuid,
    ADD COLUMN IF NOT EXISTS lignes jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS uq_renvois_uuid ON public.renvois (uuid) WHERE uuid IS NOT NULL;

ALTER TABLE public.retours
    ADD COLUMN IF NOT EXISTS lignes  jsonb,
    ADD COLUMN IF NOT EXISTS recu_le timestamptz;

ALTER TABLE public.mouvements_sav
    ADD COLUMN IF NOT EXISTS renvoi_id integer,
    ADD COLUMN IF NOT EXISTS retour_id integer;
CREATE INDEX IF NOT EXISTS ix_mouvements_sav_renvoi ON public.mouvements_sav (renvoi_id) WHERE renvoi_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_mouvements_sav_retour ON public.mouvements_sav (retour_id) WHERE retour_id IS NOT NULL;

COMMENT ON COLUMN public.renvois.uuid IS
    'Identifiant de la saisie (navigateur) : un nouvel essai retrouve la ligne. NULL = historique.';
COMMENT ON COLUMN public.renvois.lignes IS
    'Produits renvoyes, structures : [{ variete, grammage, quantite, libre }]. Le texte `produits` en est genere. NULL = texte libre, aucun mouvement de stock.';
COMMENT ON COLUMN public.retours.lignes IS
    'Produits attendus : [{ variete, grammage, quantite, libre, revendable }]. revendable NULL tant que le retour n''est pas recu.';
COMMENT ON COLUMN public.retours.recu_le IS
    'Reception confirmee par Jay (statut Reçu + quantites revendables) : les mouvements + Retour revendable datent de la.';
COMMENT ON COLUMN public.mouvements_sav.renvoi_id IS
    'Le renvoi qui a cree ce mouvement (sans FK : le renvoi peut etre supprime, le mouvement reste).';
COMMENT ON COLUMN public.mouvements_sav.retour_id IS
    'Le retour qui a cree ce mouvement (sans FK, meme raison).';

COMMIT;

-- Verification
SELECT table_name, column_name, data_type
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND ((table_name = 'renvois' AND column_name IN ('uuid', 'lignes'))
        OR (table_name = 'retours' AND column_name IN ('lignes', 'recu_le'))
        OR (table_name = 'mouvements_sav' AND column_name IN ('renvoi_id', 'retour_id')))
 ORDER BY table_name, column_name;
