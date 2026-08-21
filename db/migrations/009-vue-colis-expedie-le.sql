-- =====================================================================
-- 009 — vue_colis : une VRAIE date d'expedition
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Ajoute UNE colonne a `vue_colis` : `expedie_le`.
--   Rien d'autre. Aucune table n'est creee, aucune n'est modifiee,
--   aucune donnee n'est ecrite.
--
-- POURQUOI
--   L'onglet « Transporteur » doit montrer a Jay les colis NON LIVRES,
--   avec leur date d'expedition, pour qu'il juge lui-meme si le delai
--   est anormal — un point relais et une livraison a domicile n'ont pas
--   le meme rythme, et AUCUN SEUIL N'EST CODE EN DUR nulle part.
--   Or aucune colonne de la vue ne portait cette date :
--     `decouvert_le`         = l'instant ou le CRM a DECOUVERT le numero.
--                              A moins d'une heure de l'expedition en
--                              regime normal, mais apres une panne
--                              rattrapee un colis parti mardi est
--                              decouvert vendredi. Et il est NULL pour
--                              Colissimo, le premier transporteur du parc
--                              (64 commandes) : l'ecran aurait ete
--                              majoritairement sans date.
--                              *** IL NE SERA PAS AFFICHE. *** Il reste
--                              en base comme outil de diagnostic — « quand
--                              l'a-t-on su » — pas comme information pour
--                              Jay.
--     `dernier_evenement_le` = le dernier scan transporteur. Ce n'est pas
--                              un depart, et surtout il BOUGE a chaque
--                              scan : la colonne changerait sous les yeux
--                              de Jay.
--
-- D'OU VIENT LA NOUVELLE DATE
--   De `evenements_woo`, exactement comme `livre_le` cote Colissimo
--   (migration 008) : le PREMIER webhook ou la commande prend son statut
--   d'expedition. `recu_le` est immuable — la ligne d'evenement est
--   ecrite une fois et jamais retouchee — et precise a la seconde.
--
--     Chronopost et GLS -> 'completed'
--         Mesure du 19/08/2026 sur une vraie commande : le statut bascule
--         a la SECONDE ou le numero de suivi s'ecrit dans les notes.
--     Colissimo         -> 'lpc_transit'
--         C'est le plugin LPC qui le pose au depart du colis.
--         PAS 'completed' de ce cote : une commande Colissimo peut passer
--         par 'completed' AVANT, et ce 'completed'-la ne dit rien de
--         l'expedition.
--
--   min() et non max() : on veut le depart, pas la derniere retouche.
--
-- APRES L'AVOIR JOUEE : *** NE PAS REJOUER grants.sql. ***
--   C'est la difference avec les migrations 007 et 008, et elle merite
--   d'etre comprise plutot que retenue.
--   `CREATE OR REPLACE VIEW` NE DETRUIT PAS l'objet : il en remplace la
--   definition. Les droits deja accordes lui restent attaches, et le
--   GRANT SELECT ... TO crm_web pose par grants.sql survit.
--   Un `DROP VIEW` suivi d'un `CREATE VIEW`, lui, EMPORTERAIT CE DROIT
--   avec l'objet — l'appli lirait « permission denied for view vue_colis »
--   au premier chargement de l'onglet, et on chercherait longtemps une
--   erreur de code qui n'existerait pas.
--   Le controle 2 en fin de fichier verifie que le droit est bien la.
--
-- =====================================================================
-- LA CONTRAINTE QUI EXPLIQUE L'ORDRE DES COLONNES
--
-- `expedie_le` arrive EN DERNIERE POSITION, apres `decouvert_le`, alors
-- qu'elle se lirait mieux juste avant `livre_le`. Ce n'est pas une
-- negligence.
--
-- `CREATE OR REPLACE VIEW` n'autorise QUE l'ajout de colonnes A LA FIN.
-- Les colonnes existantes doivent garder leur nom, leur type ET leur
-- rang. Reordonner imposerait un DROP VIEW — donc la perte du GRANT
-- decrite ci-dessus, pour un benefice nul : personne ne lit une vue par
-- position, toutes les requetes nomment leurs colonnes.
--
-- Si un jour un reordonnancement devient vraiment necessaire :
--   DROP VIEW public.vue_colis;
--   CREATE VIEW public.vue_colis AS ...;
--   GRANT SELECT ON TABLE public.vue_colis TO crm_web;   <- NE PAS OUBLIER
-- Les trois lignes vont ensemble, dans cet ordre, dans la meme
-- transaction.
-- =====================================================================
--
-- =====================================================================
-- CE QUE LA PURGE ERODE, ET POURQUOI ON L'ACCEPTE
--
-- `expedie_le` est RECALCULEE a chaque lecture, elle n'est pas stockee.
-- `backup_crm.sh` purge `evenements_woo` au-dela de 30 jours
-- (infra/crm-postgres.md, section 7.3). La date d'expedition d'un colis
-- **repasse donc a NULL au 31e jour**, en silence, exactement comme
-- `livre_le` cote Colissimo.
--
-- CE QUE CA TOUCHE, CONCRETEMENT : l'onglet ne montre que des colis NON
-- LIVRES. Un colis non livre de plus de 30 jours perdrait sa date
-- d'expedition — et c'est justement celui qui a l'air le plus suspect.
--
-- ON L'ACCEPTE, ET VOICI L'ARGUMENT : pour un colis parti il y a plus
-- d'un mois, la date exacte n'apprend rien. Il est deja manifestement
-- bloque, quel que soit le jour precis du depart. La date compte dans la
-- fenetre de 2 a 10 jours — celle ou Jay hesite — et dans cette
-- fenetre-la le webhook est toujours en base.
-- La case sera vide, ce qui est honnete. Elle ne montrera pas une date
-- approchee en la faisant passer pour exacte.
--
-- SI CA DEVENAIT GENANT, le correctif durable n'est PAS d'elargir la
-- retention : c'est de STOCKER la date dans `colis` au moment de la
-- decouverte (une colonne, une ligne de plus dans l'INSERT du workflow
-- de decouverte). A ne faire que si le manque se fait sentir a l'usage.
-- =====================================================================
--
-- OU LA JOUER
--   Sur crm_cbdoo, connecte en 'postgres', dans DBeaver ou psql.
--   SQL pur, aucune meta-commande. Instantanee : une vue se redefinit
--   sans toucher une seule ligne de donnees.
--
-- RETOUR ARRIERE
--   Rejouer le bloc `CREATE OR REPLACE VIEW` de
--   db/migrations/008-colis-et-unicite-bienvenue.sql, qui rend la vue a
--   onze colonnes. Sans effet de bord : aucune route de l'appli ne lit
--   encore `vue_colis` au moment ou cette migration est jouee, et le
--   GRANT survit dans les deux sens.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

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
        -- NOUVELLE COLONNE (009). Chronopost et GLS : le premier webhook
        -- qui a montre la commande en 'completed'.
        exp.expedie_le                      AS expedie_le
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
        CASE cmd.statut
            WHEN 'lpc_delivered' THEN 'livre'
            ELSE                      'en_cours'
        END                                 AS etat,
        NULL::text                          AS dernier_code,
        NULL::text                          AS dernier_label,
        NULL::timestamptz                   AS dernier_evenement_le,
        liv.livre_le                        AS livre_le,
        NULL::timestamptz                   AS decouvert_le,
        -- NOUVELLE COLONNE (009). Colissimo : 'lpc_transit', pose par le
        -- plugin LPC au depart du colis — et NON 'completed', par lequel
        -- la commande a pu passer avant sans que rien ne soit parti.
        -- NULL si la commande n'est jamais passee par 'lpc_transit'
        -- (livraison vue directement en 'lpc_delivered'), ou si le
        -- webhook est purge. On ne fabrique pas de date.
        exp.expedie_le                      AS expedie_le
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

COMMENT ON VIEW public.vue_colis IS
    'Tous les colis, tous les etats, les trois transporteurs. Une ligne = '
    'un colis (une commande peut en avoir plusieurs : dedoublonner par '
    'commande_id avant d''inserer une tache). livre_le est exact cote '
    'Chronopost/GLS (non nul, garanti par CHECK) ; cote Colissimo c''est '
    'l''horodatage du premier webhook lpc_delivered, et il PEUT ETRE NULL '
    'sur l''historique anterieur a l''ingestion. Ne jamais borner '
    'l''historique sur livre_le : borner sur commandes.date_commande. '
    'expedie_le (009) = premier webhook ou la commande prend son statut '
    'd''expedition : completed pour Chronopost/GLS, lpc_transit pour '
    'Colissimo. decouvert_le est l''heure ou le CRM a vu le numero, PAS '
    'l''heure d''expedition, et il N''EST PAS DESTINE A L''AFFICHAGE ; '
    'NULL cote Colissimo. '
    'PURGE : livre_le ET expedie_le sont RECALCULES depuis evenements_woo, '
    'que backup_crm.sh purge a 30 jours — ils repassent donc a NULL au 31e '
    'jour, definitivement. Fiables seulement dans cette fenetre. '
    'transporteur vaut ici 3 valeurs, contre 2 dans la table colis.';

COMMIT;


-- =====================================================================
-- CONTROLE. A jouer APRES le COMMIT.
-- Aucun nombre en dur : `commandes` est une table vivante, un controle
-- qui attend « 25 » devient faux tout seul le lendemain.
-- =====================================================================

-- 1) LA STRUCTURE. Attendu : TOUT a true.
SELECT
    EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'vue_colis' AND column_name = 'expedie_le')
        AS colonne_presente,
    (SELECT data_type FROM information_schema.columns
      WHERE table_name = 'vue_colis' AND column_name = 'expedie_le')
        = 'timestamp with time zone'
        AS bon_type,
    -- Les onze colonnes d'origine sont intactes et dans le meme ordre :
    -- c'est ce que CREATE OR REPLACE exige, et ce que le lire confirme.
    (SELECT count(*) FROM information_schema.columns
      WHERE table_name = 'vue_colis') = 12
        AS douze_colonnes,
    (SELECT ordinal_position FROM information_schema.columns
      WHERE table_name = 'vue_colis' AND column_name = 'decouvert_le') = 11
        AS decouvert_le_toujours_onzieme;


-- 2) *** LE DROIT A-T-IL SURVECU ? *** Le controle qui justifie d'avoir
--    ecrit CREATE OR REPLACE plutot que DROP + CREATE.
--    Attendu : true. false voudrait dire que la vue a ete recreee au lieu
--    d'etre remplacee — dans ce cas, et dans ce cas seulement :
--        GRANT SELECT ON TABLE public.vue_colis TO crm_web;
SELECT has_table_privilege('crm_web', 'public.vue_colis', 'SELECT')
    AS crm_web_lit_toujours_la_vue;


-- 3) LES INVARIANTS DE DATE. Attendu : TOUT a true.
--    Ce sont des impossibilites physiques : elles doivent tenir sans
--    qu'on ait besoin de savoir combien il y a de lignes.
SELECT
    -- Un colis ne peut pas etre livre avant d'etre parti.
    NOT EXISTS (SELECT 1 FROM public.vue_colis
                 WHERE expedie_le IS NOT NULL AND livre_le IS NOT NULL
                   AND expedie_le > livre_le)
        AS jamais_livre_avant_d_etre_parti,
    -- On ne peut pas decouvrir un numero de suivi avant que la commande
    -- ne soit passee a 'completed' : c'est ce statut qui declenche
    -- l'ecriture de la note ou on va le lire.
    -- NOTE HONNETE : cet invariant est DEDUIT de la chaine des
    -- evenements, pas mesure. S'il est false, ce n'est pas forcement une
    -- panne — mais je veux le savoir.
    NOT EXISTS (SELECT 1 FROM public.vue_colis
                 WHERE expedie_le IS NOT NULL AND decouvert_le IS NOT NULL
                   AND expedie_le > decouvert_le)
        AS jamais_decouvert_avant_d_etre_parti;


-- 4) LA COUVERTURE REELLE, par transporteur et par etat.
--    Sans attendu : c'est une LECTURE, pas un controle. Elle repond a
--    « sur combien de lignes l'ecran aura-t-il une date a montrer ».
--    `sans_date_expedition` non nul sur des colis EN COURS et RECENTS
--    serait le signal a me remonter : dans la fenetre de 30 jours, le
--    webhook devrait toujours etre la.
SELECT transporteur,
       etat,
       count(*)                                          AS lignes,
       count(expedie_le)                                 AS avec_date_expedition,
       count(*) FILTER (WHERE expedie_le IS NULL)        AS sans_date_expedition,
       count(*) FILTER (WHERE expedie_le IS NULL
                          AND etat = 'en_cours'
                          AND cree_le_commande > now() - interval '30 days')
                                                         AS sans_date_mais_recents
  FROM (SELECT v.*, cmd.date_commande AS cree_le_commande
          FROM public.vue_colis v
          JOIN public.commandes cmd ON cmd.id = v.commande_id) q
 GROUP BY transporteur, etat
 ORDER BY transporteur, etat;


-- 5) CE QUE L'ONGLET MONTRERA — la requete de l'ecran, en avant-premiere.
--    Aucun seuil : `age` est calcule pour etre LU, jamais compare a une
--    constante. C'est Jay qui juge si le delai est anormal, parce qu'un
--    point relais et une livraison a domicile n'ont pas le meme rythme.
SELECT v.transporteur,
       v.numero_suivi,
       cl.nom                                AS client,
       v.numero_affiche                      AS commande,
       v.expedie_le,
       now() - v.expedie_le                  AS age,
       v.dernier_evenement_le,
       COALESCE(v.dernier_label, v.dernier_code) AS dernier_evenement
  FROM public.vue_colis v
  LEFT JOIN public.clients cl ON cl.id = v.client_id
 WHERE v.etat <> 'livre'
 ORDER BY v.expedie_le ASC NULLS LAST;
