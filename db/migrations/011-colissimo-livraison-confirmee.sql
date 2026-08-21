-- =====================================================================
-- 011 — la livraison Colissimo confirmee par l'API, quand le plugin se tait
-- =====================================================================
--
-- LE PROBLEME, CONSTATE EN PRODUCTION LE 21/08/2026
--   Le plugin LPC ne bascule pas toujours la commande en 'lpc_delivered'.
--   Mesure : le colis 6C21166344180 (commande 451238) est LIVRE depuis le
--   18/08 a 15h03 selon Colissimo, et WooCommerce le laisse en
--   'lpc_transit' quatre jours plus tard.
--   Consequence dans notre chaine : `vue_colis` le calcule 'en_cours'
--   pour toujours, il ne quitte jamais l'onglet Transporteur, et le noeud
--   de creation des taches ne le voit jamais.
--
-- CE QUE LA MIGRATION FAIT
--   1. AJOUTE trois colonnes a `commandes`, ecrites UNIQUEMENT par le
--      workflow de rattrapage Colissimo.
--   2. MODIFIE `vue_colis` : la branche Colissimo accepte desormais une
--      seconde source de livraison.
--   Aucune donnee n'est ecrite. La migration est INERTE au moment ou on
--   la joue : les trois colonnes naissent vides, donc la vue rend
--   exactement ce qu'elle rendait avant. Le controle 3 le verifie.
--
-- =====================================================================
-- POURQUOI TROIS COLONNES SUR `commandes`, ET PAS AUTRE CHOSE
--
-- Trois emplacements etaient possibles. Deux sont des pieges.
--
-- ECRIRE 'lpc_delivered' DANS commandes.statut — REFUSE.
--   Cette colonne appartient au webhook du Lot 1, qui la reecrit a chaque
--   order.updated depuis ce que WooCommerce declare. Woo dirait toujours
--   'lpc_transit' : notre valeur serait ecrasee au prochain evenement.
--   Guerre d'ecriture, et surtout corruption du SENS de la colonne, qui
--   dit « ce que WooCommerce declare » et non « ce qu'on a deduit ».
--
-- DONNER UNE LIGNE `colis` A COLISSIMO — REFUSE, et pas pour la raison
--   ecrite dans la 008. Cette migration-la justifiait l'interdiction par
--   un risque de doublon dans `vue_colis` : c'est FAUX, la branche 2
--   porte un NOT EXISTS sur `colis` qui l'empeche. Le commentaire de la
--   008 se trompe sur ce point.
--   La vraie raison est plus sournoise : des qu'une commande Colissimo a
--   une ligne dans `colis`, c'est LA BRANCHE 1 qui la calcule — et la
--   branche 1 derive `expedie_le` de `status = 'completed'`, un statut
--   par lequel les commandes Colissimo ne passent pas. La date
--   d'expedition disparaitrait en silence au moment meme ou l'on croit
--   ameliorer le suivi.
--
-- TROIS COLONNES DEDIEES SUR `commandes` — RETENU.
--   `commandes.statut` reste la propriete du webhook. Aucun CHECK a
--   rouvrir. Aucun basculement de branche. Et la date est STOCKEE, donc
--   immunisee contre la purge d'`evenements_woo` a 30 jours —
--   contrairement a `livre_le` cote webhook, qui s'efface.
--   C'est le meme choix que `commandes.tracking` (chantier decouverte) et
--   `commandes.pays` (migration 010), pour la meme raison : un ATTRIBUT
--   se stocke, un EVENEMENT se relit.
-- =====================================================================
--
-- =====================================================================
-- LE CRITERE DE LIVRAISON — ce qui decide, et ce qui ne decide pas
--
-- Mesure du 21/08/2026 sur la reponse reelle de timelineCompany :
--
--   step 5  : STEP_STATUS_ACTIVE, date "2026-08-18T15:03:09.994"
--   event   : code LIVRDT, labelLong « La livraison de votre Colissimo a
--             ete confirmee »
--   steps 0 a 4 : TOUTES en STEP_STATUS_ACTIVE — dont 0, 2, 3 et 4 SANS
--             date.
--
-- LE CRITERE EST LE STEP 5, ACTIF, AVEC UNE DATE. Les trois conditions
-- sont necessaires : le numero 5 precisement (« le dernier step actif »
-- ne veut rien dire ici, ils le sont tous), le statut, ET la date.
--
-- `event.code = 'LIVRDT'` N'EST PAS LE CRITERE, et c'est deliberé.
-- Il vient d'UN SEUL colis. Deux pannes silencieuses de cette exacte
-- famille ont ete corrigees le 21/08/2026 — le suffixe `FR` de Chronopost
-- ecrit sur un seul numero, le `{8}` de GLS ecrit sur un seul Track ID.
-- Colissimo a forcement plusieurs codes de remise (domicile, boite aux
-- lettres, gardien, point relais) : batir la logique sur le seul observe
-- reproduirait le motif une troisieme fois.
-- Le step, lui, est un squelette a six positions DOCUMENTE par le cahier
-- des charges v2.6. Structure fermee contre vocabulaire ouvert.
--
-- Et l'argument qui tranche seul : LE CRITERE ET LA DONNEE SONT LE MEME
-- CHAMP. Ce qu'on cherche c'est la date ; sans date sur le step 5, il n'y
-- a rien a enregistrer. Decider sur LIVRDT puis chercher la date ailleurs
-- serait deux facons d'echouer au lieu d'une.
--
-- `LIVRDT` est stocke quand meme, dans `livre_confirme_code` : pour
-- deboguer un dimanche, jamais pour decider. Meme role que
-- `colis.dernier_code`.
-- =====================================================================
--
-- =====================================================================
-- *** LE PIEGE DU FUSEAU — A LIRE AVANT D'ECRIRE LE MOINDRE INSERT ***
--
-- La date rendue par Colissimo N'A PAS DE FUSEAU :
--     "2026-08-18T15:03:09.994"
-- Contrairement a Chronopost (eventDate deja en +02:00) et a GLS
-- (statusDateTime idem). C'est une heure de PARIS, ecrite comme si le
-- fuseau allait de soi.
--
-- Castee en `timestamptz` telle quelle, PostgreSQL l'interprete dans le
-- fuseau de la session — UTC dans un conteneur — et on enregistre une
-- livraison DEUX HEURES trop tard en ete.
--
-- CE QUE CA COUTE REELLEMENT (rectifie le 21/08/2026 — une premiere
-- version de ce commentaire pretendait que l'ecart faisait basculer un
-- colis de l'autre cote de la limite de 17h du noeud de taches. C'est
-- FAUX : cette limite est celle du CRON, elle ne se compare jamais a
-- livre_le. Mieux vaut trois consequences vraies qu'une quatrieme
-- impressionnante et inventee) :
--   - Jay lit « livre a 17h03 » pour une remise de 15h03 ;
--   - pour toute livraison entre 22h et minuit, C'EST LA DATE QUI CHANGE
--     DE JOUR ;
--   - l'invariant « jamais livre avant d'etre parti » (controle 3 de la
--     009) peut se declencher a tort sur une livraison le jour meme ;
--   - la frontiere du garde-fou de fraicheur du noeud de taches
--     (livre_le > now() - 7 jours) se decale de deux heures.
--
-- LA SEULE ECRITURE CORRECTE, dans le noeud de rattrapage :
--     $2::timestamp AT TIME ZONE 'Europe/Paris'
-- `::timestamp` d'abord (valeur nue, sans fuseau), PUIS
-- `AT TIME ZONE 'Europe/Paris'` qui la DECLARE parisienne et rend un
-- timestamptz juste.
--
-- NE JAMAIS ECRIRE `$2::timestamptz`. Le controle 5 en fin de fichier
-- montre les deux resultats cote a cote : l'ecart se voit a l'oeil.
-- =====================================================================
--
-- APRES L'AVOIR JOUEE : NE PAS REJOUER grants.sql.
--   CREATE OR REPLACE VIEW conserve l'ACL de la vue, et le GRANT SELECT
--   sur `commandes` est pose au niveau de la TABLE : il couvre les
--   colonnes nouvelles. Meme mecanique qu'en 009 et 010, verifiee par le
--   controle 2.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en 'postgres'. Instantanee : trois ADD COLUMN
--   nullables sans defaut ne reecrivent pas la table.
--
-- RETOUR ARRIERE
--   BEGIN;
--     <rejouer le bloc CREATE OR REPLACE VIEW de la migration 010>
--     ALTER TABLE public.commandes
--         DROP COLUMN livre_confirme_le,
--         DROP COLUMN livre_confirme_code,
--         DROP COLUMN livre_confirme_verifie_le;
--   COMMIT;
--   La vue d'abord : elle reference les colonnes.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';


-- ---------------------------------------------------------------------
-- 1. Les trois colonnes.
-- ---------------------------------------------------------------------
ALTER TABLE public.commandes
    ADD COLUMN IF NOT EXISTS livre_confirme_le         timestamptz,
    ADD COLUMN IF NOT EXISTS livre_confirme_code       text,
    ADD COLUMN IF NOT EXISTS livre_confirme_verifie_le timestamptz;

COMMENT ON COLUMN public.commandes.livre_confirme_le IS
    'Date de livraison confirmee par l''API Colissimo timelineCompany, '
    'quand le plugin LPC n''a pas bascule la commande en lpc_delivered. '
    'Critere : step 5, STEP_STATUS_ACTIVE, AVEC une date — les steps 0 a 4 '
    'sont actifs aussi, et sans date. '
    'PIEGE : la date rendue par Colissimo N''A PAS DE FUSEAU, contrairement '
    'a Chronopost et GLS. L''ecrire en $x::timestamp AT TIME ZONE '
    '''Europe/Paris'', JAMAIS en ::timestamptz — sinon deux heures d''ecart. '
    'STOCKEE, donc immunisee contre la purge d''evenements_woo a 30 jours.';

COMMENT ON COLUMN public.commandes.livre_confirme_code IS
    'Le code d''evenement rendu par Colissimo au moment de la confirmation '
    '(LIVRDT observe le 21/08/2026). POUR DEBOGUER, JAMAIS POUR DECIDER : '
    'il vient d''un seul colis et Colissimo a forcement plusieurs codes de '
    'remise. C''est le STEP 5 qui decide. Meme role que colis.dernier_code.';

COMMENT ON COLUMN public.commandes.livre_confirme_verifie_le IS
    'Derniere interrogation de l''API Colissimo pour cette commande, '
    'qu''elle ait rendu une livraison ou non. C''est le signal « le '
    'rattrapage tourne-t-il encore ? » : un lpc_transit ancien dont ce '
    'champ vieillit dit que le workflow est casse ou desactive. '
    'Meme role que colis.dernier_check_le, et pose selon la meme regle : '
    'seulement quand l''API a rendu une reponse EXPLOITABLE.';


-- ---------------------------------------------------------------------
-- 2. vue_colis — la branche Colissimo accepte une seconde source.
--
--    AUCUNE COLONNE AJOUTEE : les treize restent les memes, dans le meme
--    ordre. Ce sont deux EXPRESSIONS qui changent, `etat` et `livre_le`,
--    ce que CREATE OR REPLACE autorise sans reserve.
--    La branche 1 (Chronopost / GLS) n'est pas touchee : ces deux-la ont
--    leur propre polling, ils n'ont pas besoin de rattrapage.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW public.vue_colis AS
    SELECT
        c.commande_id                       AS commande_id,
        cmd.client_id                       AS client_id,
        cmd.numero_affiche                  AS numero_affiche,
        c.transporteur                      AS transporteur,
        c.numero_suivi                      AS numero_suivi,
        c.statut                            AS etat,
        c.dernier_code                      AS dernier_code,
        c.dernier_label                     AS dernier_label,
        c.dernier_evenement_le              AS dernier_evenement_le,
        c.livre_le                          AS livre_le,
        c.cree_le                           AS decouvert_le,
        exp.expedie_le                      AS expedie_le,
        cmd.pays                            AS pays
      FROM public.colis c
      JOIN public.commandes cmd ON cmd.id = c.commande_id
      LEFT JOIN LATERAL (
          SELECT min(e.recu_le) AS expedie_le
            FROM public.evenements_woo e
           WHERE e.commande_woo = cmd.id
             AND e.payload->>'status' = 'completed'
      ) exp ON true

    UNION ALL

    SELECT
        cmd.id                              AS commande_id,
        cmd.client_id                       AS client_id,
        cmd.numero_affiche                  AS numero_affiche,
        'colissimo'::text                   AS transporteur,
        NULL::text                          AS numero_suivi,
        -- DEUX SOURCES DE LIVRAISON, et le OU est tout le propos de cette
        -- migration : le plugin quand il parle, l'API quand il se tait.
        CASE WHEN cmd.statut = 'lpc_delivered'
               OR cmd.livre_confirme_le IS NOT NULL
             THEN 'livre'
             ELSE 'en_cours'
        END                                 AS etat,
        NULL::text                          AS dernier_code,
        NULL::text                          AS dernier_label,
        NULL::timestamptz                   AS dernier_evenement_le,
        -- L'ORDRE DU COALESCE N'EST PAS ANODIN : la date de l'API PASSE
        -- DEVANT celle du webhook, et ce n'est pas une contradiction avec
        -- « le webhook est le principal ».
        --   Le webhook est principal pour la DETECTION : il est gratuit,
        --   instantane, et suffit la plupart du temps.
        --   L'API fait autorite sur la DATE : elle rend l'instant reel de
        --   la remise (18/08 15h03), la ou evenements_woo.recu_le ne dit
        --   que le moment ou LE CRM A APPRIS la chose.
        -- Second effet, qui va dans le meme sens : livre_confirme_le est
        -- STOCKEE, donc elle survit a la purge a 30 jours qui efface
        -- l'autre. Preferer l'API, c'est aussi preferer la valeur durable.
        COALESCE(cmd.livre_confirme_le, liv.livre_le)
                                            AS livre_le,
        NULL::timestamptz                   AS decouvert_le,
        exp.expedie_le                      AS expedie_le,
        cmd.pays                            AS pays
      FROM public.commandes cmd
      LEFT JOIN LATERAL (
          SELECT min(e.recu_le) AS livre_le
            FROM public.evenements_woo e
           WHERE e.commande_woo = cmd.id
             AND e.payload->>'status' = 'lpc_delivered'
      ) liv ON true
      LEFT JOIN LATERAL (
          SELECT min(e.recu_le) AS expedie_le
            FROM public.evenements_woo e
           WHERE e.commande_woo = cmd.id
             AND e.payload->>'status' = 'lpc_transit'
      ) exp ON true
     WHERE cmd.statut IN ('lpc_transit', 'lpc_delivered')
       AND NOT EXISTS (
           SELECT 1 FROM public.colis c2
            WHERE c2.commande_id = cmd.id
       );

COMMIT;


-- =====================================================================
-- CONTROLE. A jouer APRES le COMMIT. Aucun nombre en dur.
-- =====================================================================

-- 1) LA STRUCTURE. Attendu : TOUT a true.
SELECT
    (SELECT count(*) FROM information_schema.columns
      WHERE table_name = 'commandes'
        AND column_name LIKE 'livre_confirme%') = 3
        AS trois_colonnes_ajoutees,
    -- La vue n'a PAS gagne de colonne : seules deux expressions ont
    -- change. Si ce nombre bouge, la migration n'est pas celle qu'on croit.
    (SELECT count(*) FROM information_schema.columns
      WHERE table_name = 'vue_colis') = 13
        AS toujours_treize_colonnes,
    (SELECT ordinal_position FROM information_schema.columns
      WHERE table_name = 'vue_colis' AND column_name = 'etat') = 6
        AS etat_toujours_sixieme,
    (SELECT ordinal_position FROM information_schema.columns
      WHERE table_name = 'vue_colis' AND column_name = 'livre_le') = 10
        AS livre_le_toujours_dixieme;


-- 2) LES DROITS ONT SURVECU. Attendu : les deux a true.
SELECT has_table_privilege('crm_web', 'public.vue_colis', 'SELECT')
        AS crm_web_lit_la_vue,
       has_column_privilege('crm_web', 'public.commandes',
                            'livre_confirme_le', 'SELECT')
        AS crm_web_lit_la_colonne;


-- 3) *** LA MIGRATION EST INERTE. *** Attendu : TOUT a true.
--    Les trois colonnes naissent vides, donc la vue doit rendre
--    exactement ce qu'elle rendait avant : le compte des 'livre' cote
--    Colissimo est encore egal au compte des lpc_delivered.
--    C'est ce controle qui garantit qu'on n'a rien casse en changeant
--    deux expressions au milieu d'une vue en production.
SELECT
    NOT EXISTS (SELECT 1 FROM public.commandes
                 WHERE livre_confirme_le IS NOT NULL)
        AS aucune_confirmation_encore,
    (SELECT count(*) FROM public.vue_colis
      WHERE transporteur = 'colissimo' AND etat = 'livre')
      = (SELECT count(*) FROM public.commandes WHERE statut = 'lpc_delivered')
        AS livres_inchanges,
    (SELECT count(*) FROM public.vue_colis
      WHERE transporteur = 'colissimo' AND etat = 'en_cours')
      = (SELECT count(*) FROM public.commandes WHERE statut = 'lpc_transit')
        AS en_cours_inchanges;


-- 4) LES CANDIDATS AU RATTRAPAGE — ce que le futur noeud interrogera.
--    Sans attendu : c'est une lecture. `tracking` NULL = le colis est
--    invisible pour l'API, qui exige un parcelNumber. C'est le trou que
--    la borne du noeud « Tracking Colissimo » doit combler AVANT.
SELECT cmd.id, cmd.numero_affiche, cmd.tracking, cmd.pays,
       v.expedie_le,
       now() - COALESCE(v.expedie_le, cmd.date_commande) AS age,
       cmd.livre_confirme_verifie_le
  FROM public.vue_colis v
  JOIN public.commandes cmd ON cmd.id = v.commande_id
 WHERE v.transporteur = 'colissimo'
   AND v.etat = 'en_cours'
 ORDER BY cmd.tracking NULLS FIRST,
          COALESCE(v.expedie_le, cmd.date_commande);


-- 5) *** LE PIEGE DU FUSEAU, MONTRE PLUTOT QU'EXPLIQUE. ***
--
--    PREMIERE VERSION DE CE CONTROLE : ELLE ETAIT FAUSSE, et la facon
--    dont elle l'etait merite d'etre gardee. Elle comparait simplement
--    ::timestamptz a ::timestamp AT TIME ZONE 'Europe/Paris' et attendait
--    deux heures d'ecart. Joue le 21/08/2026 depuis une session DBeaver
--    dont le TimeZone valait deja 'Europe/Paris', elle a rendu 00:00:00 —
--    et laissait donc conclure QUE LE PIEGE N'EXISTAIT PAS.
--    Un controle qui mesure un piege avec l'instrument qui en est la
--    cause ne prouve rien, et rassure a tort. C'est le pire genre.
--
--    LE MECANISME : `'...'::timestamptz` sur un litteral SANS decalage
--    est, par definition, equivalent a
--        `'...'::timestamp AT TIME ZONE <TimeZone de la session>`.
--    PostgreSQL complete l'information manquante avec le fuseau de la
--    session. Quand celui-ci vaut deja 'Europe/Paris', les deux formes
--    coincident et l'ecart disparait — le piege est la, simplement
--    invisible depuis cette session-la.
--
--    CETTE VERSION SIMULE TROIS SESSIONS EN UNE REQUETE, sans rien
--    modifier et sans dependre du fuseau de qui la joue.
--    ATTENDU : 00:00:00 sur la ligne Europe/Paris — la mesure du
--    21/08/2026, reproduite, qui valide la requete — et 02:00:00 sur
--    UTC, qui est le fuseau probable du conteneur ou tourne n8n.
--    C'est la SECONDE ligne qui demontre.
SELECT z
           AS fuseau_de_session_simule,
       '2026-08-18T15:03:09.994'::timestamp AT TIME ZONE 'Europe/Paris'
           AS correct,
       '2026-08-18T15:03:09.994'::timestamp AT TIME ZONE z
           AS ce_que_donnerait_un_cast_timestamptz,
       '2026-08-18T15:03:09.994'::timestamp AT TIME ZONE z
         - '2026-08-18T15:03:09.994'::timestamp AT TIME ZONE 'Europe/Paris'
           AS ecart
  FROM unnest(ARRAY['Europe/Paris', 'UTC', 'America/New_York']) AS z;


-- 5 bis) LE FUSEAU DE LA SESSION QUI JOUE CE FICHIER.
--    Sans attendu : c'est ce qui explique la ligne a 00:00:00 ci-dessus.
--    ET CE N'EST PAS CELUI DE n8n : sa session Postgres herite du defaut
--    du serveur, de PGTZ, ou d'un ALTER ROLE — pas de DBeaver. C'est
--    precisement pour cela que le noeud de rattrapage doit porter
--    `AT TIME ZONE 'Europe/Paris'` EXPLICITEMENT, meme si cette session
--    rend l'ecart invisible.
SELECT current_setting('TimeZone') AS fuseau_de_ma_session, now();
