-- =====================================================================
-- 012 — commandes.livre_confirme_erreur : cesser d'interroger un colis
--       dont Colissimo a dit qu'il ne repondrait jamais
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Ajoute UNE colonne a `commandes`. Aucune vue n'est touchee, aucune
--   donnee n'est ecrite. C'est la plus petite migration du chantier.
--
-- POURQUOI
--   Le workflow de rattrapage Colissimo interroge timelineCompany colis
--   par colis. Quatre codes de retour signifient « ce colis-la ne
--   repondra jamais » :
--     104  colis hors plage client
--     105  colis inconnu
--     107  trop ancien (moins d'un an)
--     108  trop ancien (plus d'un an)
--   Sans memoire de cet echec, le colis serait redemande DEUX FOIS PAR
--   JOUR jusqu'a ce qu'il sorte de la fenetre — pour la meme reponse.
--   Cette colonne est cette memoire : renseignee, elle exclut le colis du
--   prochain balayage.
--
-- =====================================================================
-- POURQUOI UNE COLONNE DE PLUS, ET NON `livre_confirme_code`
--
-- La tentation etait de reutiliser `livre_confirme_code` (migration 011)
-- pour y ranger le code d'erreur. Elle est refusee, et pour une raison
-- ecrite noir sur blanc dans le COMMENT de cette colonne-la :
--     « POUR DEBOGUER, JAMAIS POUR DECIDER ».
-- Y mettre un code qui, lui, DECIDE d'arreter les interrogations
-- contredirait cette phrase le jour meme ou elle a ete ecrite. Une
-- colonne qui porte deux sens est une colonne dont personne ne sait plus
-- ce qu'elle veut dire — et c'est exactement le genre de derive que ce
-- depot passe son temps a rattraper.
--
-- Deux colonnes avec un sens chacune valent mieux qu'une colonne avec
-- deux sens :
--   livre_confirme_code    ce que Colissimo a dit quand il a confirme.
--                          Ne decide rien. Reste conforme a son COMMENT.
--   livre_confirme_erreur  pourquoi on a CESSE de demander. Decide.
-- =====================================================================
--
-- =====================================================================
-- CE QUI N'EST PAS UNE ERREUR TERMINALE — le piege a ne pas creuser
--
-- 401 (non authentifie) et 403 (non autorise) NE DOIVENT JAMAIS entrer
-- dans cette colonne.
--
-- Ce sont des pannes GLOBALES, pas des proprietes du colis : un mot de
-- passe change, un contrat suspendu, un credential mal recopie. Les
-- enregistrer colis par colis marquerait DEFINITIVEMENT comme
-- inexploitables tous les colis du lot en cours — et le jour ou le
-- credential serait repare, ils resteraient exclus pour toujours, en
-- silence, sans qu'aucune erreur ne se produise nulle part.
--
-- La regle du workflow est donc : 401/403 ARRETENT L'EXECUTION ENTIERE
-- et n'ecrivent rien. Un echec bruyant qu'on repare, plutot qu'un
-- classement silencieux qu'on ne remarque pas.
-- =====================================================================
--
-- REVENIR SUR UNE ERREUR TERMINALE
--   Si un 105 se revelait transitoire — un colis pas encore enregistre
--   chez Colissimo au moment ou on a demande —, il suffit de vider la
--   colonne pour le remettre dans le balayage :
--       UPDATE commandes SET livre_confirme_erreur = NULL
--        WHERE id = 'ID-DE-LA-COMMANDE';
--   C'est volontairement une action manuelle : si le cas se produit
--   souvent, ce n'est pas la ligne qu'il faut corriger, c'est la regle.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en 'postgres'. Instantanee : ADD COLUMN nullable sans
--   defaut ne reecrit pas la table.
--
-- APRES : NE PAS REJOUER grants.sql. Le GRANT SELECT sur `commandes` est
--   pose au niveau de la TABLE, il couvre la colonne nouvelle.
--
-- RETOUR ARRIERE
--   ALTER TABLE public.commandes DROP COLUMN livre_confirme_erreur;
--   Aucune vue ne la reference : la suppression n'entraine rien.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.commandes
    ADD COLUMN IF NOT EXISTS livre_confirme_erreur text;

COMMENT ON COLUMN public.commandes.livre_confirme_erreur IS
    'Code de retour Colissimo qui fait CESSER les interrogations de ce '
    'colis : 104 hors plage client, 105 inconnu, 107/108 trop ancien. '
    'Renseignee = le colis est exclu du balayage du workflow de '
    'rattrapage. La vider le remet dans le lot. '
    'N''Y METTRE JAMAIS 401 ni 403 : ce sont des pannes GLOBALES '
    '(credential, contrat), pas des proprietes du colis — les enregistrer '
    'ici exclurait definitivement tout un lot le jour d''une panne '
    'd''authentification, sans que rien ne le signale. Ces deux codes-la '
    'arretent l''execution entiere du workflow. '
    'Distincte de livre_confirme_code, qui ne decide rien et sert au '
    'debogage : deux colonnes a un sens valent mieux qu''une a deux sens.';

COMMIT;


-- =====================================================================
-- CONTROLE. A jouer APRES le COMMIT.
-- =====================================================================

-- 1) LA STRUCTURE, et l'absence d'effet ailleurs. Attendu : TOUT a true.
SELECT
    EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'commandes'
               AND column_name = 'livre_confirme_erreur')
        AS colonne_presente,
    -- La vue n'a pas bouge : cette migration ne la touche pas.
    (SELECT count(*) FROM information_schema.columns
      WHERE table_name = 'vue_colis') = 13
        AS vue_intacte,
    NOT EXISTS (SELECT 1 FROM public.commandes
                 WHERE livre_confirme_erreur IS NOT NULL)
        AS colonne_encore_vide,
    has_column_privilege('crm_web', 'public.commandes',
                         'livre_confirme_erreur', 'SELECT')
        AS crm_web_lit_la_colonne;


-- 2) LE LOT DE DEPART DU WORKFLOW DE RATTRAPAGE.
--    Sans attendu : c'est une lecture. C'est exactement ce que le premier
--    balayage interrogera — un appel API par ligne.
--    `tracking` NULL ferait sortir la ligne du lot : l'API exige un
--    parcelNumber. Apres la correction de la borne du 21/08/2026, il ne
--    devrait plus y en avoir.
SELECT cmd.id, cmd.numero_affiche, cmd.tracking, cmd.pays,
       v.expedie_le,
       now() - COALESCE(v.expedie_le, cmd.date_commande) AS age
  FROM public.vue_colis v
  JOIN public.commandes cmd ON cmd.id = v.commande_id
 WHERE v.transporteur = 'colissimo'
   AND v.etat = 'en_cours'
   AND cmd.tracking IS NOT NULL
   AND cmd.livre_confirme_erreur IS NULL
 ORDER BY COALESCE(v.expedie_le, cmd.date_commande);
