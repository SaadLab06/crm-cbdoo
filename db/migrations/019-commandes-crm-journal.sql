-- =====================================================================
-- 019 — commandes_crm (validation par Jay) + journal_actions (historique)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Deux tables, une sequence, des GRANT. Aucune table existante n'est
--   touchee. Aucune colonne n'est ajoutee a `commandes`.
--
-- POURQUOI ELLE EXISTE
--   Lot C du 24/09/2026 : Jay VALIDE les commandes payees (statut Woo
--   `processing`) avant qu'elles partent en preparation, et peut SIGNALER
--   un probleme (mauvaise adresse, note a ajouter, produit manquant,
--   autre). RIEN N'EST ECRIT DANS WOOCOMMERCE : le statut CRM se calcule
--   a la lecture (statut-commande.js) a partir du statut Woo ET de ce que
--   cette table sait. « A valider » = processing sans ligne ici, ou ligne
--   sans validee_le ; « Prete a expedier » = processing avec validee_le.
--
--   LE STATUT CRM N'EST PAS STOCKE, ET C'EST VOULU. Les statuts Woo
--   bougent, le temps passe : une colonne statut_crm serait fausse des le
--   lendemain. On ne garde ici que les FAITS que seul Jay produit.
--
-- commandes_crm — une ligne par commande touchee par Jay, jamais avant.
--   commande_id     la commande (FK, CASCADE : une commande effacee
--                   n'a plus rien a valider — et l'appli n'efface jamais
--                   une commande, elle n'en a pas le droit).
--   validee_le      NULL = pas validee. « Remettre a valider » le remet a
--                   NULL, le journal garde la trace.
--   validee_par     l'utilisateur (CRM_UTILISATEUR_SAV, « Jay »).
--   probleme_motif  liste blanche cote serveur (statut-commande.js,
--                   MOTIFS_PROBLEME), sans CHECK — meme regle que la
--                   qualification des appels. NULL = pas de probleme
--                   ouvert. La validation le remet a NULL.
--   probleme_detail le texte libre du signalement.
--   probleme_le     quand.
--
-- journal_actions — TOUT ce que Jay fait sur une commande (C5).
--   utilisateur, commande_id (SET NULL : l'historique survit a la
--   commande), commande_numero (le numero affiche, fige : c'est ce que
--   Jay lit), action (liste blanche cote serveur : validation,
--   remise_a_valider, signalement, note, mouvement_stock), motif,
--   detail, cree_le. INSERT seul pour l'appli : un journal ne se corrige
--   pas, il s'allonge.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/019-commandes-crm-journal.sql
--   puis rejouer db/grants.sql (les memes GRANT y sont ajoutes, pour
--   qu'un rejeu a froid donne le meme etat).
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.commandes_crm (
    commande_id      text        PRIMARY KEY
                                 REFERENCES public.commandes (id) ON DELETE CASCADE,
    validee_le       timestamptz,
    validee_par      text,
    probleme_motif   text,
    probleme_detail  text,
    probleme_le      timestamptz,
    maj_le           timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.commandes_crm IS
    'Ce que Jay a fait sur une commande : validation (validee_le) et probleme ouvert (probleme_*). Le statut CRM n''est PAS stocke, il se calcule a la lecture (statut-commande.js). Rien n''est ecrit dans WooCommerce. Ecrite par crm_web seulement.';
COMMENT ON COLUMN public.commandes_crm.probleme_motif IS
    'mauvaise_adresse | note_a_ajouter | produit_manquant | autre — liste blanche cote serveur, sans CHECK. NULL = aucun probleme ouvert ; la validation le remet a NULL.';

CREATE TABLE IF NOT EXISTS public.journal_actions (
    id               serial      PRIMARY KEY,
    utilisateur      text        NOT NULL,
    commande_id      text        REFERENCES public.commandes (id) ON DELETE SET NULL,
    commande_numero  text,
    action           text        NOT NULL,
    motif            text,
    detail           text,
    cree_le          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_journal_actions_cree_le
    ON public.journal_actions (cree_le DESC);
CREATE INDEX IF NOT EXISTS ix_journal_actions_commande
    ON public.journal_actions (commande_id);

COMMENT ON TABLE public.journal_actions IS
    'Le journal des actions de Jay sur les commandes (lot C5) : validation, remise_a_valider, signalement, note, mouvement_stock. INSERT seul : un journal s''allonge, il ne se corrige pas. commande_numero est fige a l''ecriture (c''est ce que Jay lit), commande_id survit en NULL a la disparition de la commande.';

-- Les droits. commandes_crm : lecture, creation, mise a jour (validation,
-- probleme). journal_actions : lecture et ajout, RIEN d'autre. Pas de
-- DELETE, nulle part : la regle de grants.sql ne recoit aucune exception.
GRANT SELECT, INSERT, UPDATE ON TABLE public.commandes_crm TO crm_web;
GRANT SELECT, INSERT         ON TABLE public.journal_actions TO crm_web;
GRANT USAGE ON SEQUENCE public.journal_actions_id_seq TO crm_web;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : t, t, f, t, f, f.
-- ---------------------------------------------------------------------
SELECT has_table_privilege('crm_web', 'public.commandes_crm',   'INSERT') AS crm_insere,
       has_table_privilege('crm_web', 'public.commandes_crm',   'UPDATE') AS crm_modifie,
       has_table_privilege('crm_web', 'public.commandes_crm',   'DELETE') AS crm_supprime_NE_DOIT_PAS,
       has_table_privilege('crm_web', 'public.journal_actions', 'INSERT') AS journal_insere,
       has_table_privilege('crm_web', 'public.journal_actions', 'UPDATE') AS journal_modifie_NE_DOIT_PAS,
       has_table_privilege('crm_web', 'public.journal_actions', 'DELETE') AS journal_supprime_NE_DOIT_PAS;
