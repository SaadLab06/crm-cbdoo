-- =====================================================================
-- 034 : retours venus de LUMECAV (le pont « retours LUMECAV », 14/11/2026)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   retours.transporteur    devient NULLABLE. LUMECAV photographie un colis
--                           ferme et ne saisit pas le transporteur : un
--                           retour venu de LUMECAV n'en a pas. Les retours
--                           saisis par Jay le portent toujours (le serveur
--                           l'exige a la creation, liste blanche).
--   retours.lumecav_*       douze colonnes, toutes NULL sur un retour saisi
--                           a la main. Ecrites par le serveur seul (le
--                           releve periodique et la route de decision).
--     lumecav_retour        le numero du colis a LUMECAV (« SAV 12 »), ecrit
--                           au feutre sur le colis. UNIQUE : c'est la cle
--                           d'idempotence du releve, un colis rendu deux
--                           fois par LUMECAV ne cree jamais deux lignes.
--     lumecav_type          'retour_client' | 'non_livre'.
--     lumecav_commande      le numero de commande LU SUR L'ETIQUETTE par
--                           LUMECAV, tel quel. Il peut etre absent ou faux :
--                           commande_id n'est pose que si le CRM connait
--                           cette commande.
--     lumecav_commentaire   le commentaire de LUMECAV, s'il y en a un.
--     lumecav_pris_le       quand LUMECAV a accuse reception de la prise
--                           (appel sav_retour_pris). NULL = a rappeler.
--     lumecav_decision      'remise_en_stock' | 'renvoi', le geste de Jay.
--     lumecav_decision_le   quand Jay a decide.
--     lumecav_decision_envoyee_le  quand LUMECAV a recu la decision. NULL
--                           avec une decision = envoi a retenter.
--     lumecav_decision_erreur  le refus DEFINITIF de LUMECAV (400), en
--                           clair. Pose, l'envoi n'est plus retente.
--     lumecav_statut        le statut du colis vu chez LUMECAV (recu,
--                           envoye au SAV, decide, traite), tel que rendu.
--     lumecav_traite_le, lumecav_resume  quand et comment LUMECAV a traite.
--
--   retours_photos          une ligne par photo du colis ferme. La ligne
--                           nait avec le retour (chemin connu) ; `octets`
--                           est rempli quand la copie est faite, et le
--                           releve retente tant qu'il est NULL.
--     retour_id             le retour, SANS cle etrangere : retours reste
--                           une table FEUILLE (db/grants.sql, 6 bis), comme
--                           mouvements_sav.retour_id (migration 028).
--     chemin                le chemin de la photo dans le stockage de
--                           LUMECAV (« colis/<uuid>/photo/colis-1794.jpg »).
--     type_mime, octets     la copie. NULL tant qu'elle n'est pas faite.
--     essais, erreur        le compte des copies ratees et la derniere
--                           raison, pour ne pas retenter sans fin.
--
-- POURQUOI ELLE EXISTE
--   Un colis retour photographie a LUMECAV (ecran « + Retour SAV » du CRM
--   LUMECAV) arrive seul dans l'onglet Retours de Jay, et la decision de
--   Jay (remise en stock ou renvoi) repart a LUMECAV. C'est le serveur du
--   SAV qui va chercher, toutes les deux minutes ; LUMECAV n'appelle jamais.
--   Contrat : infra/retours-lumecav.md.
--
-- AUCUN MOUVEMENT DE STOCK
--   Le stock d'un retour venu de LUMECAV se compte UNE fois, dans le CRM
--   LUMECAV, a l'ouverture du colis. Ces lignes ont `lignes` NULL : la
--   route de statut n'ecrit de mouvement « Retour revendable » que pour un
--   retour a produits structures, et elle refuse en plus tout changement de
--   statut sur un retour LUMECAV.
--
-- APPLICATION, ET L'ORDRE COMPTE (comme la 033)
--   1. CETTE migration, PUIS le rejeu de db/grants.sql (crm_web ne voit pas
--      retours_photos avant le rejeu).
--   2. SEULEMENT ENSUITE le nouveau code. GET /api/retours lit les colonnes
--      lumecav_* et retours_photos : deploye avant la migration, l'onglet
--      Retours repondrait 503. L'ancien code ignore ces colonnes.
--   Marche complete : infra/retours-lumecav.md, section « Mise en ligne ».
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

ALTER TABLE public.retours ALTER COLUMN transporteur DROP NOT NULL;

ALTER TABLE public.retours
    ADD COLUMN IF NOT EXISTS lumecav_retour              text,
    ADD COLUMN IF NOT EXISTS lumecav_type                text,
    ADD COLUMN IF NOT EXISTS lumecav_commande            text,
    ADD COLUMN IF NOT EXISTS lumecav_commentaire         text,
    ADD COLUMN IF NOT EXISTS lumecav_pris_le             timestamptz,
    ADD COLUMN IF NOT EXISTS lumecav_decision            text,
    ADD COLUMN IF NOT EXISTS lumecav_decision_le         timestamptz,
    ADD COLUMN IF NOT EXISTS lumecav_decision_envoyee_le timestamptz,
    ADD COLUMN IF NOT EXISTS lumecav_decision_erreur     text,
    ADD COLUMN IF NOT EXISTS lumecav_statut              text,
    ADD COLUMN IF NOT EXISTS lumecav_traite_le           timestamptz,
    ADD COLUMN IF NOT EXISTS lumecav_resume              text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_retours_lumecav_retour
    ON public.retours (lumecav_retour) WHERE lumecav_retour IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.retours_photos (
    id        serial      PRIMARY KEY,
    retour_id integer     NOT NULL,
    chemin    text        NOT NULL,
    type_mime text,
    octets    bytea,
    essais    integer     NOT NULL DEFAULT 0,
    erreur    text,
    cree_le   timestamptz NOT NULL DEFAULT now(),
    copie_le  timestamptz,
    UNIQUE (retour_id, chemin)
);

COMMENT ON COLUMN public.retours.lumecav_retour IS
    'Numero du colis a LUMECAV (« SAV 12 »). NULL = retour saisi a la main par Jay. Cle d''idempotence du releve.';
COMMENT ON COLUMN public.retours.lumecav_commande IS
    'Numero de commande lu sur l''etiquette par LUMECAV, tel quel. commande_id n''est pose que si le CRM la connait.';
COMMENT ON COLUMN public.retours.lumecav_decision IS
    'Decision de Jay pour un retour LUMECAV : remise_en_stock | renvoi. Envoyee a LUMECAV (lumecav_decision_envoyee_le), retentee tant que NULL.';
COMMENT ON COLUMN public.retours.lumecav_decision_erreur IS
    'Refus definitif de LUMECAV (400), en clair. Pose, l''envoi n''est plus retente.';
COMMENT ON TABLE public.retours_photos IS
    'Photos du colis ferme d''un retour venu de LUMECAV, copiees dans cette base. retour_id SANS FK (retours reste une table feuille). octets NULL = copie a faire.';

COMMIT;

-- Verification
SELECT
    (SELECT is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'retours' AND column_name = 'transporteur') AS transporteur_nullable,
    (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'retours' AND column_name LIKE 'lumecav\_%') AS colonnes_lumecav,
    to_regclass('public.retours_photos') AS retours_photos,
    to_regclass('public.uq_retours_lumecav_retour') AS index_unique;
-- A VOIR : YES | 12 | retours_photos | uq_retours_lumecav_retour
