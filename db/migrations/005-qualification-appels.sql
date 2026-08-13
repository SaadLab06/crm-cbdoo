-- =====================================================================
-- 005 — qualification des appels (retour de demo du 11/08/2026)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Ajoute a interactions, NULLABLES, SANS DEFAUT :
--     qualif_probleme     text  — valeur stable parmi : livraison, produits,
--                                 information, grattage, paiement,
--                                 satisfaction, autre, sans_suite
--                                 (demarcheur, faux numero, sans reponse —
--                                 la sortie pour ce qui n'est pas un client)
--     qualif_issue        text  — valeur stable parmi : resolu, en_cours
--     qualif_commentaire  text  — le commentaire facultatif de Jay, TEL QUEL
--   Ajoute a taches :
--     interaction_id  integer  — la ligne d'interactions qui porte la
--                                qualification saisie a la cloture de la tache
--
-- POURQUOI SUR interactions ET PAS SUR taches
--   La qualification decrit L'APPEL : elle s'affiche sur la fiche client et
--   dans l'onglet Telephone, deux ecrans qui lisent interactions. La tache ne
--   fait que pointer la ligne qualifiee — c'est une liste de choses a faire,
--   pas un historique (meme separation que n8n-tache-rappeler.md, section 5).
--
-- POURQUOI qualif_commentaire ET PAS contenu
--   `contenu` porte deja le texte machine de n8n — « Appel manque.
--   Sonnerie 18 s. » — et c'est lui que la colonne « Contenu enregistre » de
--   l'onglet Telephone affiche. Y ecrire le commentaire de Jay ecraserait la
--   trace de l'appel ou melangerait texte machine et texte humain dans la
--   meme colonne. LA QUALIFICATION NE MODIFIE JAMAIS contenu.
--
-- PAS DE CHECK SUR LES VALEURS, DELIBEREMENT
--   Meme decision que retours.statut (migration 003) : listes fermees tenues
--   en LISTE BLANCHE COTE SERVEUR, 400 sinon. L'appli est le seul ecrivain de
--   ces colonnes — n8n ne les touche pas — et les libelles francais
--   n'existent que cote appli (src/format.js). Une valeur inconnue qui
--   passerait quand meme s'affiche BRUTE en ton neutre, sans casser l'ecran.
--
-- POURQUOI ON DELETE SET NULL SUR interaction_id
--   interactions est en ON DELETE CASCADE depuis clients. Une tache a
--   `numero_inconnu` peut pointer une interaction rattachee a une fiche : si
--   cette fiche etait supprimee (par `postgres` — l'appli n'a aucun DELETE),
--   l'interaction disparaitrait en cascade alors que la tache orpheline
--   resterait. SET NULL laisse la tache vivre sans sa qualification plutot
--   que de faire echouer la suppression. CASCADE serait faux : la tache
--   n'appartient pas a l'interaction, elle la reference.
--
-- POURQUOI C'EST SUR SUR DES TABLES EN PRODUCTION
--   ADD COLUMN sans defaut : modification du catalogue seul, pas de
--   reecriture. La contrainte REFERENCES sur une colonne NEUVE n'a aucune
--   ligne a valider — elle nait entierement NULL. Les deux ALTER prennent un
--   ACCESS EXCLUSIVE bref sur leur table, d'ou le lock_timeout : l'ordre
--   echoue au bout de 3 secondes au lieu de bloquer la file des requetes ;
--   on reessaie une minute plus tard.
--
-- REJOUABLE SANS EFFET : IF NOT EXISTS partout.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en tant que 'postgres'. Dans DBeaver, ou en psql.
--   SQL pur, aucune meta-commande : elle passe telle quelle dans DBeaver.
--
-- APRES
--   1. Verifier avec la requete de controle en fin de fichier.
--   2. db/schema.sql est mis a jour dans le meme commit que ce fichier.
--   3. db/grants.sql n'a PAS besoin d'etre rejoue : aucun objet n'est cree,
--      les droits de crm_web sur interactions et taches portent sur les
--      tables entieres, colonnes futures comprises.
--   4. ORDRE DE DEPLOIEMENT : cette migration se joue AVANT le git push du
--      code qui l'utilise. Les requetes du serveur nomment qualif_* : sur
--      une base sans ces colonnes, chaque lecture de fiche echouerait.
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

ALTER TABLE public.interactions ADD COLUMN IF NOT EXISTS qualif_probleme    text;
ALTER TABLE public.interactions ADD COLUMN IF NOT EXISTS qualif_issue       text;
ALTER TABLE public.interactions ADD COLUMN IF NOT EXISTS qualif_commentaire text;

ALTER TABLE public.taches
    ADD COLUMN IF NOT EXISTS interaction_id integer
        REFERENCES public.interactions(id) ON DELETE SET NULL;

COMMIT;


-- ---------------------------------------------------------------------
-- Controle. A jouer apres, dans la meme session ou une autre.
--
-- attendu : les quatre colonnes a true, fk_presente = true
-- ---------------------------------------------------------------------
SELECT
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.interactions'::regclass
               AND attname  = 'qualif_probleme'
               AND NOT attisdropped)     AS qualif_probleme_presente,
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.interactions'::regclass
               AND attname  = 'qualif_issue'
               AND NOT attisdropped)     AS qualif_issue_presente,
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.interactions'::regclass
               AND attname  = 'qualif_commentaire'
               AND NOT attisdropped)     AS qualif_commentaire_presente,
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.taches'::regclass
               AND attname  = 'interaction_id'
               AND NOT attisdropped)     AS interaction_id_presente,
    EXISTS (SELECT 1 FROM pg_constraint
             WHERE conrelid = 'public.taches'::regclass
               AND contype  = 'f'
               AND confrelid = 'public.interactions'::regclass)
                                          AS fk_presente;
