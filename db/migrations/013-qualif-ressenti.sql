-- =====================================================================
-- 013 — interactions.qualif_ressenti : l'etat du CLIENT, distinct de
--       l'etat du PROBLEME
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Ajoute UNE colonne a `interactions`. Aucune vue n'est touchee, aucune
--   donnee n'est ecrite, aucune contrainte n'est posee.
--
-- POURQUOI UNE QUATRIEME QUESTION, ET NON UN TROISIEME BOUTON DANS `issue`
--
--   « Probleme resolu » + « client mecontent » est un cas frequent, et
--   c'est celui qui compte le plus : le SAV a fait son travail et la
--   personne reste fachee. Il n'est PAS representable dans `qualif_issue`,
--   qui ne connait que 'resolu' et 'en_cours'.
--
--   Ce sont DEUX DIMENSIONS, pas trois valeurs d'une seule :
--       qualif_issue     ou en est LE PROBLEME
--       qualif_ressenti  ou en est LE CLIENT
--   Ajouter 'mecontent' a `issue` forcerait a choisir entre les deux et
--   perdrait l'information a chaque fois que les deux comptent.
--
-- =====================================================================
-- POURQUOI SUR `interactions` ET NON SUR `taches`
--
-- CLAUDE.md fige deja le partage depuis la migration 005 : « la
-- qualification des appels vit sur interactions, pas sur taches ». Mettre
-- trois reponses du panneau a un endroit et la quatrieme a un autre
-- decouperait un meme enregistrement en deux.
--
-- MAIS L'ARGUMENT QUI DECIDE SEUL EST AILLEURS : UN CLIENT RAPPELLE.
-- Deux appels, deux ressentis — mecontent lundi, satisfait mercredi. Sur
-- `interactions` chacun garde le sien, et l'evolution se lit dans la
-- timeline. Sur `taches`, le second ecraserait le premier : on perdrait
-- exactement ce qui a de la valeur. Un ressenti n'est pas un etat du
-- dossier, c'est un fait date.
--
-- La lecture est deja cablee : `taches.interaction_id` pointe
-- l'interaction qualifiee, et les requetes de la timeline, de la fiche et
-- de l'onglet Telephone ramenent deja le trio qualif_*.
-- =====================================================================
--
-- =====================================================================
-- FACULTATIF, ET C'EST UNE DECISION — PAS UN OUBLI
--
-- La colonne est NULLABLE, et la validation serveur ACCEPTE L'ABSENCE.
-- Jay ne sait pas toujours : un client expeditif, un message laisse, un
-- demarcheur. L'obliger produirait DES CLICS AU HASARD, c'est-a-dire des
-- donnees pires que pas de donnees — on croirait mesurer un ressenti, on
-- mesurerait une contrainte d'interface.
--
-- PIEGE POUR QUI TOUCHERA A LA ROUTE : `probleme` et `issue` sont
-- OBLIGATOIRES et leur test est `if (!LISTE.includes(x)) return 400`.
-- Recopier ce test pour `ressenti` le rendrait obligatoire en silence —
-- `[].includes(null)` est faux. Le test doit d'abord normaliser l'absence
-- en NULL, puis ne verifier la liste QUE si une valeur est presente.
--
-- Cote panneau, meme exigence : le choix doit rester RETIRABLE. Un
-- facultatif qui devient irreversible au premier clic n'est plus
-- facultatif — Jay clique « mecontent » par erreur et n'a plus aucun
-- moyen de revenir a « je ne sais pas ». D'ou la deselection au reclic,
-- ajoutee a ChoixBoutons pour cette ligne seulement.
-- =====================================================================
--
-- PAS DE CHECK, ET C'EST LE MEME CHOIX QUE POUR LES TROIS AUTRES
--   `qualif_probleme` et `qualif_issue` n'en ont pas non plus (migration
--   005). Les valeurs sont tenues par une liste blanche cote serveur
--   (RESSENTIS_APPEL) et les libelles francais par src/format.js, source
--   unique des boutons ET des badges. Ce serveur est le seul ecrivain de
--   ces colonnes : n8n n'y touche pas.
--   Consequence assumee : elargir la liste un jour ne coutera aucune
--   migration. Contrepartie : une ecriture SQL a la main peut y mettre
--   n'importe quoi, et l'affichage la rendra BRUTE plutot que de casser.
--
-- APRES : NE PAS REJOUER grants.sql.
--   Le GRANT SELECT, INSERT, UPDATE sur `interactions` est pose au niveau
--   de la TABLE : il couvre les colonnes nouvelles. Meme mecanique qu'aux
--   migrations 010 et 012, verifiee par le controle 2.
--
-- *** ORDRE DE DEPLOIEMENT — CETTE MIGRATION SE JOUE AVANT LE CODE. ***
--   La route POST /api/taches/:id/qualifier ecrira `qualif_ressenti` des
--   qu'elle sera deployee. Sur une base sans la colonne, CHAQUE validation
--   d'appel renverrait 500 — et le panneau garderait la saisie de Jay a
--   l'ecran sans qu'il comprenne pourquoi. Meme lecon qu'a la migration
--   005.
--   Dans l'autre sens il n'y a aucun risque : la colonne peut exister des
--   jours avant que quoi que ce soit l'ecrive.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en 'postgres'. Instantanee : ADD COLUMN nullable sans
--   defaut ne reecrit pas la table.
--
-- RETOUR ARRIERE
--   ALTER TABLE public.interactions DROP COLUMN qualif_ressenti;
--   Aucune vue ne la reference. A ne faire qu'APRES avoir redeploye une
--   version du code qui ne l'ecrit plus, sinon les validations tombent en
--   500 — l'ordre inverse du deploiement.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.interactions
    ADD COLUMN IF NOT EXISTS qualif_ressenti text;

COMMENT ON COLUMN public.interactions.qualif_ressenti IS
    'Etat du CLIENT a la fin de l''appel : satisfait | mecontent. '
    'DIMENSION DISTINCTE de qualif_issue, qui dit ou en est LE PROBLEME — '
    '« probleme resolu » + « client mecontent » est un cas frequent et '
    'important, non representable dans issue seule. '
    'FACULTATIF : NULL veut dire « Jay ne sait pas », pas « neutre ». '
    'L''obliger produirait des clics au hasard. La validation serveur doit '
    'donc accepter l''absence — ne PAS recopier le test de probleme et '
    'issue, qui sont obligatoires. '
    'Sans CHECK, comme qualif_probleme et qualif_issue (migration 005) : '
    'liste blanche RESSENTIS_APPEL cote serveur, libelles dans '
    'src/format.js. Sur interactions et non sur taches parce qu''un client '
    'qui rappelle a DEUX ressentis, et que c''est l''evolution qui a de la '
    'valeur.';

COMMIT;


-- =====================================================================
-- CONTROLE. A jouer APRES le COMMIT. Aucun nombre en dur.
-- =====================================================================

-- 1) LA STRUCTURE. Attendu : TOUT a true.
SELECT
    EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'interactions'
               AND column_name = 'qualif_ressenti')          AS colonne_presente,
    (SELECT is_nullable FROM information_schema.columns
      WHERE table_name = 'interactions'
        AND column_name = 'qualif_ressenti') = 'YES'         AS bien_nullable,
    -- Aucun CHECK n'a ete pose : la contrainte vit cote serveur, comme
    -- pour les deux autres colonnes de qualification.
    NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.interactions'::regclass
                   AND contype = 'c'
                   AND pg_get_constraintdef(oid) ILIKE '%qualif_ressenti%')
                                                             AS aucun_check_pose;


-- 2) LES DROITS. Attendu : les trois a true. Le GRANT est pose au niveau
--    de la table, il devrait couvrir la colonne nouvelle sans rien rejouer.
SELECT has_column_privilege('crm_web', 'public.interactions',
                            'qualif_ressenti', 'SELECT')     AS lecture,
       has_column_privilege('crm_web', 'public.interactions',
                            'qualif_ressenti', 'INSERT')     AS insertion,
       has_column_privilege('crm_web', 'public.interactions',
                            'qualif_ressenti', 'UPDATE')     AS mise_a_jour;


-- 3) LA MIGRATION EST INERTE. Attendu : true.
--    Rien n'ecrit encore cette colonne — le code n'est pas deploye.
SELECT NOT EXISTS (SELECT 1 FROM public.interactions
                    WHERE qualif_ressenti IS NOT NULL)       AS colonne_encore_vide;


-- 4) L'ETAT DE LA QUALIFICATION AUJOURD'HUI.
--    Sans attendu : c'est une lecture, le point de depart de la serie.
--    Apres quelques jours, `avec_ressenti` doit monter — et rester
--    INFERIEUR a `qualifiees`, puisque le champ est facultatif. S'il les
--    egale exactement, se demander si Jay ne clique pas par reflexe.
SELECT count(*) FILTER (WHERE qualif_probleme IS NOT NULL)   AS qualifiees,
       count(*) FILTER (WHERE qualif_ressenti IS NOT NULL)   AS avec_ressenti,
       count(*) FILTER (WHERE qualif_issue = 'resolu'
                          AND qualif_ressenti = 'mecontent') AS resolu_mais_mecontent
  FROM public.interactions;
