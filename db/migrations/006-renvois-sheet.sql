-- =====================================================================
-- 006 — renvois : colonnes de l'import Sheet et de l'onglet Renvois
-- =====================================================================
--
-- DEJA APPLIQUEE EN PRODUCTION. Cette migration a ete jouee HORS DEPOT,
-- avant l'import des 1 432 lignes du Google Sheet « Renvois » (aout 2026).
-- Elle est versee ici APRES COUP, pour la trace : le depot doit raconter
-- comment la base est devenue ce qu'elle est. La rejouer est sans effet
-- (IF NOT EXISTS partout) — c'est le seul cas ou on la jouerait : une
-- reconstruction de la base depuis les migrations.
--
-- CE QU'ELLE FAIT
--   Ajoute a renvois, pour porter le contenu du Sheet :
--     commande_numero  text  — numero de commande EN TEXTE LIBRE, sans FK.
--                              Le Sheet ne connait pas commandes.id, et son
--                              historique contient des numeros de toutes
--                              formes. Deliberement PAS le modele de
--                              retours.commande_id (vraie FK) : ici la
--                              fidelite au Sheet prime sur l'integrite.
--     client_nom       text  — le nom en texte libre quand aucune fiche
--                              n'est rattachee. Meme modele que
--                              retours.client_nom (migration 004) :
--                              exclusif avec client_id, normalise par le
--                              serveur, les deux peuvent etre nuls.
--     traite  boolean NOT NULL DEFAULT false
--                            — l'equivalent de la case a cocher du Sheet.
--                              Une nouvelle ligne nait non traitee.
--   Et deux index pour le tableau de l'onglet :
--     renvois_date_renvoi_idx      (date_renvoi DESC)  — le tri de l'ecran
--     renvois_commande_numero_idx  (commande_numero)   — la recherche
--
-- LES COLONNES HISTORIQUES
--   statut ('À expédier' par defaut) est INUTILISEE — ni lue ni ecrite par
--   l'appli, elle garde son defaut sur les INSERT. sheet_ligne_id (UNIQUE,
--   format commande_date) identifiait les lignes a l'import ; les lignes
--   creees par le CRM la laissent a NULL — l'index UNIQUE accepte plusieurs
--   NULL — jusqu'a ce que l'identite Sheet soit decidee avec les webhooks
--   n8n (etape 2 de l'onglet Renvois). date_renvoi reste nullable :
--   l'historique n'a souvent pas de date, le serveur l'exige seulement a
--   la creation — meme partage base/serveur que retours (migration 003).
--
-- POURQUOI C'EST SUR SUR UNE TABLE EN PRODUCTION
--   ADD COLUMN a defaut CONSTANT : modification du catalogue seul, pas de
--   reecriture (PostgreSQL 11+). CREATE INDEX sur 1 432 lignes : quelques
--   millisecondes. lock_timeout par la meme prudence que les migrations
--   001 a 005.
--
-- REJOUABLE SANS EFFET : IF NOT EXISTS partout.
--
-- OU LA JOUER
--   Nulle part en temps normal — deja en production. Sur crm_cbdoo, en tant
--   que 'postgres', si reconstruction.
--
-- APRES
--   1. db/schema.sql est mis a jour dans le meme commit que ce fichier.
--   2. db/grants.sql DOIT etre rejoue avec ce lot : il ajoute INSERT,
--      UPDATE, DELETE sur renvois et USAGE sur renvois_id_seq (sections
--      6 ter et 8) — sans quoi l'onglet Renvois lit mais n'ecrit pas.
-- =====================================================================


-- Garde-fou : cette migration n'a de sens que sur crm_cbdoo.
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

ALTER TABLE public.renvois ADD COLUMN IF NOT EXISTS commande_numero text;
ALTER TABLE public.renvois ADD COLUMN IF NOT EXISTS client_nom      text;
ALTER TABLE public.renvois ADD COLUMN IF NOT EXISTS traite          boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS renvois_date_renvoi_idx
    ON public.renvois (date_renvoi DESC);
CREATE INDEX IF NOT EXISTS renvois_commande_numero_idx
    ON public.renvois (commande_numero);

COMMIT;


-- ---------------------------------------------------------------------
-- Controle. A jouer apres, dans la meme session ou une autre.
--
-- attendu : les trois colonnes a true, les deux index a true
-- ---------------------------------------------------------------------
SELECT
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.renvois'::regclass
               AND attname  = 'commande_numero'
               AND NOT attisdropped)     AS commande_numero_presente,
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.renvois'::regclass
               AND attname  = 'client_nom'
               AND NOT attisdropped)     AS client_nom_presente,
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.renvois'::regclass
               AND attname  = 'traite'
               AND NOT attisdropped)     AS traite_presente,
    EXISTS (SELECT 1 FROM pg_class
             WHERE relname = 'renvois_date_renvoi_idx')
                                          AS index_date_present,
    EXISTS (SELECT 1 FROM pg_class
             WHERE relname = 'renvois_commande_numero_idx')
                                          AS index_commande_present;
