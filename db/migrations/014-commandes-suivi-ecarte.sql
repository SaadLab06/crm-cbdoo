-- =====================================================================
-- 014 — commandes.suivi_ecarte_le : barrer une ligne de l'onglet
--       Transporteur, sans jamais toucher au suivi lui-meme
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Ajoute UNE colonne a `commandes`. Aucune vue n'est touchee, aucune
--   donnee n'est ecrite.
--
-- POURQUOI
--   L'onglet Transporteur montre les colis non livres. Certains n'appellent
--   plus d'action de Jay : un renvoi est parti, un remboursement est fait,
--   il a eu le client au telephone. La ligne reste vraie — le colis n'est
--   toujours pas livre — mais elle n'a plus rien a lui demander.
--   Jay la BARRE : elle reste visible, avec un trait, et passe EN BAS de la
--   liste. Un clic la reactive. Le haut de l'ecran garde ce qui demande une
--   action.
--
-- =====================================================================
-- *** CETTE COLONNE N'EST PAS DANS vue_colis, ET C'EST DELIBERE. ***
--
-- `vue_colis` est lue par le noeud n8n qui cree les taches d'appel a la
-- livraison. Exposer `suivi_ecarte_le` dedans poserait la tentation a
-- portee de main : dans six mois, quelqu'un qui veut « ne pas creer de
-- tache sur un colis ecarte » l'ajouterait au WHERE, et un client dont le
-- colis arrive enfin ne serait jamais appele — sans qu'aucune erreur ne se
-- produise nulle part.
--
-- BARRER EST UNE DECISION D'AFFICHAGE, PAS UNE DECISION METIER. Si le
-- colis est livre et que le client est primo, la tache se cree, barre ou
-- non. La route de l'onglet lit cette colonne depuis son propre
-- JOIN commandes ; le noeud de taches ne la recoit pas.
--
-- LE NOEUD NE PEUT PAS VOIR CE QU'IL NE RECOIT PAS. C'est la meme methode
-- que le synchroniseur de workflows (21/08/2026) : rendre impossible
-- plutot que surveiller. Une garantie structurelle tient six mois, une
-- consigne non.
-- =====================================================================
--
-- =====================================================================
-- PORTEE : LA COMMANDE, PAS LE COLIS — a savoir avant de s'en etonner
--
-- `vue_colis` rend UNE LIGNE PAR COLIS : une commande expediee en deux
-- colis a deux lignes. Cette colonne etant sur `commandes`, la barrer en
-- barre DEUX.
--
-- C'est le bon niveau pour les cas reels — « j'ai rembourse », « je l'ai
-- eu au telephone » sont des decisions de commande, pas de colis. Mais si
-- un jour il faut barrer un colis sur deux, ce ne sera pas en modifiant
-- cette colonne : il faudra une table de liaison. Ne pas essayer de faire
-- porter deux sens a un timestamp.
--
-- POURQUOI UN timestamptz ET NON UN BOOLEEN : meme cout, une information
-- de plus. NULL = ligne active ; sinon, l'instant ou Jay a ecarte. Le jour
-- ou l'on voudra savoir « depuis quand cette ligne traine barree », la
-- reponse sera deja en base.
-- =====================================================================
--
-- =====================================================================
-- *** LE GRANT EST AU NIVEAU COLONNE, ET C'EST LE PREMIER DU DEPOT. ***
--
-- `commandes` appartient au webhook du Lot 1. Jusqu'ici `crm_web` n'y
-- avait que SELECT — l'appli n'a JAMAIS ecrit sur cette table. Ce serait
-- la premiere fois.
--
-- db/grants.sql pose donc :
--     GRANT UPDATE (suivi_ecarte_le) ON TABLE public.commandes TO crm_web;
--
-- et surtout PAS un GRANT UPDATE de table entiere, qui donnerait a l'appli
-- le droit d'ecraser `statut`, `primo`, `client_id`, `tracking` — c'est-a-
-- dire exactement ce que la frontiere avec n8n existe pour empecher. Le
-- grant colonne dit la verite : cette colonne-la et rien d'autre, et c'est
-- PostgreSQL qui le fait respecter.
--
-- CONSEQUENCE PRATIQUE, A CONNAITRE : la route PATCH ne peut PAS poser
-- `maj_le = now()` comme le font les noeuds n8n. Le grant le lui interdit.
-- Ce n'est pas une omission — barrer une ligne ne modifie aucune donnee
-- metier, et `maj_le` doit continuer de dire quand la COMMANDE a change.
--
-- ORDRE : jouer cette migration, PUIS rejouer db/grants.sql. L'inverse
-- echouerait sur une colonne inexistante — sans degat, grants.sql est en
-- transaction, mais autant ne pas y passer.
-- =====================================================================
--
-- *** ORDRE DE DEPLOIEMENT : LA 014 ET grants.sql AVANT LE CODE. ***
--   La route PATCH ecrit cette colonne des qu'elle est deployee. Sans la
--   colonne, elle renvoie une erreur de colonne inconnue ; avec la colonne
--   mais sans le GRANT, elle renvoie
--       permission denied for table commandes
--   au PREMIER CLIC, et on chercherait dans le code une erreur qui est
--   dans les droits. Les deux gestes vont ensemble, avant le deploiement.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en 'postgres'. Instantanee : ADD COLUMN nullable sans
--   defaut ne reecrit pas la table.
--
-- RETOUR ARRIERE
--   ALTER TABLE public.commandes DROP COLUMN suivi_ecarte_le;
--   Le GRANT disparait avec la colonne. Aucune vue ne la reference : la
--   suppression n'entraine rien. A ne faire qu'APRES avoir redeploye une
--   version du code qui ne l'ecrit plus.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.commandes
    ADD COLUMN IF NOT EXISTS suivi_ecarte_le timestamptz;

COMMENT ON COLUMN public.commandes.suivi_ecarte_le IS
    'AFFICHAGE SEULEMENT. Instant ou Jay a BARRE la ligne dans l''onglet '
    'Transporteur — un renvoi parti, un remboursement fait, un client eu au '
    'telephone. NULL = ligne active. La ligne reste visible, barree, et '
    'passe en bas de liste ; un clic la reactive. '
    'N''EST PAS DANS vue_colis, ET NE DOIT JAMAIS Y ENTRER : la vue est lue '
    'par le noeud n8n qui cree les taches d''appel a la livraison, et '
    'barrer NE DOIT PAS empecher une tache. Si le colis arrive et que le '
    'client est primo, la tache se cree, barre ou non. Le noeud ne peut pas '
    'voir ce qu''il ne recoit pas. '
    'PORTEE : la COMMANDE. Une commande a deux colis a deux lignes ; les '
    'barrer barre les deux. Pour barrer un colis sur deux il faudra une '
    'table de liaison, pas un second sens a ce timestamp. '
    'Ecrite par l''appli via un GRANT AU NIVEAU COLONNE — le seul du '
    'schema. crm_web ne peut rien ecrire d''autre sur commandes.';

COMMIT;


-- =====================================================================
-- CONTROLE. A jouer APRES le COMMIT.
-- Les controles 2 et 3 ne passeront qu'APRES le rejeu de db/grants.sql.
-- =====================================================================

-- 1) LA STRUCTURE. Attendu : TOUT a true.
SELECT
    EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'commandes'
               AND column_name = 'suivi_ecarte_le')          AS colonne_presente,
    (SELECT data_type FROM information_schema.columns
      WHERE table_name = 'commandes'
        AND column_name = 'suivi_ecarte_le')
        = 'timestamp with time zone'                         AS bon_type,
    -- La vue n'a PAS bouge : cette migration ne la touche pas, et c'est
    -- tout l'enjeu. 13 colonnes depuis la migration 010.
    (SELECT count(*) FROM information_schema.columns
      WHERE table_name = 'vue_colis') = 13                   AS vue_intacte,
    NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'vue_colis'
                   AND column_name = 'suivi_ecarte_le')      AS absente_de_la_vue;


-- 2) *** LE GRANT COLONNE — a jouer APRES db/grants.sql. ***
--    Attendu : ecrit_la_colonne = true, ET les quatre autres a FALSE.
--    Les false sont le controle qui compte : ils prouvent que l'appli ne
--    peut rien ecrire d'autre sur `commandes`. Un seul a true, et le grant
--    a ete pose au niveau de la table — a corriger immediatement :
--        REVOKE UPDATE ON TABLE public.commandes FROM crm_web;
--        GRANT UPDATE (suivi_ecarte_le) ON TABLE public.commandes TO crm_web;
SELECT
    has_column_privilege('crm_web','public.commandes','suivi_ecarte_le','UPDATE')
        AS ecrit_la_colonne,
    has_column_privilege('crm_web','public.commandes','statut','UPDATE')
        AS ecrit_statut_NE_DOIT_PAS,
    has_column_privilege('crm_web','public.commandes','primo','UPDATE')
        AS ecrit_primo_NE_DOIT_PAS,
    has_column_privilege('crm_web','public.commandes','client_id','UPDATE')
        AS ecrit_client_id_NE_DOIT_PAS,
    has_table_privilege('crm_web','public.commandes','UPDATE')
        AS update_de_table_NE_DOIT_PAS;


-- 3) LA LECTURE RESTE ENTIERE. Attendu : true.
SELECT has_table_privilege('crm_web','public.commandes','SELECT') AS lit_commandes;


-- 4) LA COLONNE EST VIDE, ET L'ECRAN NE CHANGE PAS ENCORE. Attendu : true.
SELECT NOT EXISTS (SELECT 1 FROM public.commandes
                    WHERE suivi_ecarte_le IS NOT NULL)       AS colonne_encore_vide;


-- 5) CE QUE LE FILTRE J+15 MASQUERA au premier chargement.
--    Sans attendu : c'est une lecture. `masquees` sont les lignes qui
--    n'apparaitront plus par defaut — la bascule « voir aussi les anciens »
--    les ramene. Mesure du 22/08/2026 avant deploiement : 4 colis de plus
--    de 7 jours, tous primo = false, aucun sans tache — la purge est
--    cosmetique, elle ne cache aucun appel en attente.
--    L'AGE SE CALCULE SUR COALESCE(expedie_le, date_commande) : expedie_le
--    est recalcule depuis evenements_woo, purge a 30 jours, donc NULL sur
--    les plus vieux. Comparer NULL rendrait « unknown », pas « false ».
SELECT count(*)                                              AS colis_non_livres,
       count(*) FILTER (WHERE COALESCE(v.expedie_le, cmd.date_commande)
                              <= now() - interval '15 days') AS masquees_par_defaut,
       count(*) FILTER (WHERE v.expedie_le IS NULL)          AS sans_date_expedition
  FROM public.vue_colis v
  JOIN public.commandes cmd ON cmd.id = v.commande_id
 WHERE v.etat <> 'livre';
