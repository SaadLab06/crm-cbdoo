-- =====================================================================
-- 020 — notes_commande : les notes de commande ecrites depuis le CRM
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Une table, une sequence, des GRANT. Aucune table existante n'est
--   touchee.
--
-- POURQUOI ELLE EXISTE
--   Lot D du 24/09/2026. Jusqu'ici, la seule « note de commande » que le
--   CRM produisait etait celle du panneau « Modifier la commande »,
--   ajoutee a customer_note dans WooCommerce par n8n (crm-commande-
--   modifier) et STOCKEE NULLE PART cote CRM. Decision de Karol : une note
--   ajoutee depuis le CRM est ecrite ICI **et** part vers customer_note
--   Woo par le meme mecanisme. La base d'abord, le webhook ensuite, jamais
--   de rollback — meme regle que les renvois et le stock : une note en
--   base sans son reflet Woo vaut mieux qu'une note perdue, et `woo_ok`
--   dit a l'ecran si le reflet a eu lieu.
--
-- LES COLONNES
--   commande_id      la commande (SET NULL : la note survit, comme le
--                    journal) ; commande_numero fige a l'ecriture.
--   texte            la note, telle que Jay l'a tapee.
--   auteur           CRM_UTILISATEUR_SAV.
--   mouvement        le type de mouvement de stock DEMANDE par la note
--                    (annulation_export, echantillon, cadeau_ajout,
--                    echange_envoi, renvoi_colis_perdu — codes de
--                    mouvements-stock.js, liste blanche cote serveur, sans
--                    CHECK) ou NULL (« Aucun », le defaut). La note ne cree
--                    PAS le mouvement : elle ouvre la saisie Stock SAV
--                    preremplie, et c'est Jay qui la valide, dans l'onglet
--                    Stock — c'est LA qu'est ecrite la ligne mouvements_sav.
--   woo_ok           NULL = pas encore tente, true = customer_note a jour,
--                    false = echec (woo_erreur dit quoi).
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/020-notes-commande.sql
--   puis rejouer db/grants.sql.
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.notes_commande (
    id               serial      PRIMARY KEY,
    commande_id      text        REFERENCES public.commandes (id) ON DELETE SET NULL,
    commande_numero  text,
    texte            text        NOT NULL,
    auteur           text        NOT NULL,
    mouvement        text,
    woo_ok           boolean,
    woo_erreur       text,
    cree_le          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notes_commande_texte_check CHECK (length(btrim(texte)) > 0)
);

CREATE INDEX IF NOT EXISTS ix_notes_commande_commande
    ON public.notes_commande (commande_id, cree_le DESC);

COMMENT ON TABLE public.notes_commande IS
    'Les notes de commande ecrites depuis le CRM (lot D). Chaque note est stockee ici ET ajoutee a customer_note WooCommerce par le webhook crm-commande-modifier (woo_ok dit si le reflet a eu lieu). `mouvement` = le type de mouvement de stock demande par la note, ou NULL ; le mouvement lui-meme est saisi et valide par Jay dans l''onglet Stock SAV. Aucun DELETE.';

-- Lecture, ajout, et l'etat du reflet Woo. Pas de DELETE.
GRANT SELECT, INSERT, UPDATE ON TABLE public.notes_commande TO crm_web;
GRANT USAGE ON SEQUENCE public.notes_commande_id_seq TO crm_web;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : t, t, f.
-- ---------------------------------------------------------------------
SELECT has_table_privilege('crm_web', 'public.notes_commande', 'INSERT') AS insere,
       has_table_privilege('crm_web', 'public.notes_commande', 'UPDATE') AS modifie,
       has_table_privilege('crm_web', 'public.notes_commande', 'DELETE') AS supprime_NE_DOIT_PAS;
