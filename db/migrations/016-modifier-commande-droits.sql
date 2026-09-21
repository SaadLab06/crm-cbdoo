-- =====================================================================
-- 016 — les droits d'ecriture sur les lignes de commande
-- =====================================================================
--
-- POURQUOI
--   L'onglet Commandes gagne « Modifier la commande » : Jay ajoute ou
--   enleve des produits sur une commande existante, sans passer par
--   WooCommerce a la main. Cahier des charges du 21/09/2026.
--
--   Jusqu'ici `commandes` et `lignes_commande` etaient en LECTURE SEULE
--   pour l'appli : n8n les alimente depuis WooCommerce, et c'est ecrit
--   noir sur blanc en tete de src/Commandes.jsx. Cette migration ouvre
--   l'ecriture, et le fait explicitement plutot qu'en passant.
--
-- QUI ECRIT QUOI, APRES CETTE MIGRATION
--   WooCommerce reste LA SOURCE DE VERITE. L'appli n'ecrit en base
--   qu'APRES que WooCommerce a accepte la modification, jamais avant.
--   Consequence voulue : une resynchronisation n8n plus tard reecrit
--   exactement la meme chose, et les deux ecrivains ne peuvent pas
--   diverger. L'ordre est une regle de code, pas une convention : il est
--   rappele a l'endroit de l'ecriture dans server.js.
--
--   Si l'appel a WooCommerce echoue, RIEN n'est ecrit en base et la
--   saisie de Jay reste a l'ecran. Meme regle que les mails et les
--   renvois : une donnee absente et visible vaut mieux qu'une donnee
--   presente et fausse.
--
-- LE DELETE, JUSTIFIE LIGNE A LIGNE
--   `db/grants.sql` pose une regle dure : aucun DELETE nulle part, hors
--   `retours` et `renvois`, et toute nouvelle demande se justifie une par
--   une. Voici celle-ci.
--
--   1. `lignes_commande` est une table FEUILLE. Son unique cle etrangere
--      SORT vers `commandes(id)`. Aucune table ne la reference : rien ne
--      casse et rien n'est orpheline par une suppression de ligne.
--      Verifie dans db/schema.sql le 21/09/2026.
--   2. Enlever un produit d'une commande EST la fonctionnalite demandee.
--      Il n'y a pas de contournement : WooCommerce lui-meme supprime la
--      ligne, il ne la desactive pas.
--   3. L'alternative `quantite = 0` a ete examinee et ecartee. Elle
--      afficherait « 0 x PRODUIT » dans le tableau, elle ferait diverger
--      la base de WooCommerce qui, lui, n'a plus la ligne, et elle
--      demanderait un filtre supplementaire dans chaque lecture, donc un
--      oubli possible dans chacune.
--   4. La suppression est toujours BORNEE A UNE COMMANDE et enfermee dans
--      la transaction qui reecrit ses lignes. Il n'existe aucun chemin
--      dans l'appli vers un DELETE sans `commande_id`.
--
--   Cette exception ne s'etend pas. Elle vaut pour `lignes_commande` et
--   pour les quatre raisons ci-dessus, pas au-dela.
--
-- CE QUE LA MIGRATION NE FAIT PAS
--   Aucun DELETE sur `commandes`. Modifier une commande n'est jamais la
--   supprimer, et une commande effacee orphelinerait ses `retours` et ses
--   `renvois` (ON DELETE SET NULL) en silence.
--   Aucune colonne ajoutee, aucun objet cree : la table porte deja tout
--   ce qu'il faut, `woo_line_id` compris, qui rattache chaque ligne a son
--   line_item WooCommerce.
--
-- REJOUABLE SANS EFFET DE BORD
--   Les GRANT sont idempotents. Ce fichier ne remplace pas grants.sql :
--   les memes lignes y sont ajoutees, sections 6 quater et 8 bis, pour
--   qu'un rejeu a froid du fichier de reference donne le meme etat.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/016-modifier-commande-droits.sql
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Les lignes de commande : lecture deja accordee, ecriture ici.
--    INSERT pour un produit ajoute, UPDATE pour un grammage change,
--    DELETE pour un produit entierement retire (voir l'en-tete).
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE, DELETE ON TABLE public.lignes_commande TO crm_web;

-- ---------------------------------------------------------------------
-- 2. La sequence qui va avec. Sans USAGE, l'INSERT echoue sur le
--    nextval() du DEFAULT, avec une erreur qui ne nomme pas la sequence.
--    Aucune regle ALTER DEFAULT PRIVILEGES n'existe pour crm_web, c'est
--    delibere : ce qui n'est pas accorde ici n'est pas accorde.
-- ---------------------------------------------------------------------
GRANT USAGE ON SEQUENCE public.lignes_commande_id_seq TO crm_web;

-- ---------------------------------------------------------------------
-- 3. L'en-tete de commande : UPDATE SEUL, pour `total_cts` et `maj_le`.
--    Modifier les produits change le total, et un total qui ne suit pas
--    ses lignes est pire qu'un total absent.
--    Ni INSERT ni DELETE : une commande NAIT chez WooCommerce et n'est
--    jamais creee ni effacee par l'appli.
-- ---------------------------------------------------------------------
GRANT UPDATE ON TABLE public.commandes TO crm_web;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Doit rendre six lignes :
--   lignes_commande -> INSERT, UPDATE, DELETE, SELECT
--   commandes       -> UPDATE, SELECT
-- ---------------------------------------------------------------------
-- SELECT table_name, privilege_type
--   FROM information_schema.role_table_grants
--  WHERE grantee = 'crm_web'
--    AND table_name IN ('commandes', 'lignes_commande')
--  ORDER BY table_name, privilege_type;
