-- =====================================================================
-- 010 — commandes.pays : le pays de livraison, et son exposition
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   1. AJOUTE la colonne `commandes.pays` (ISO-2, nullable).
--   2. EXPOSE `pays` dans `vue_colis`, en treizieme position.
--   Aucune donnee n'est ecrite : la colonne nait vide et c'est le
--   workflow de decouverte qui la remplit (infra/n8n-colis-decouverte.md,
--   noeud « Pays de livraison »).
--
-- POURQUOI
--   CBDOO livre a l'etranger. Releve du 21/08/2026 sur les colis non
--   livres : de la Belgique (THUIN), du Portugal (Avintes), un numero
--   espagnol, un nom hongrois.
--   Sans le pays, l'onglet Transporteur ne veut rien dire : « 3 jours »
--   est normal pour Barcelone et merite un coup d'oeil pour Lille. C'est
--   exactement l'information qui manquait pour que l'age d'un colis soit
--   interpretable — et l'ecran ne code aucun seuil precisement parce que
--   c'est Jay qui fait cette lecture-la.
--
-- =====================================================================
-- POURQUOI UNE COLONNE ET NON UN LATERAL SUR evenements_woo
--
-- `expedie_le` (migration 009) est recalculee a chaque lecture depuis
-- `evenements_woo`. On ne fait PAS pareil ici, et la raison n'est pas
-- seulement la purge.
--
-- 1. `expedie_le` EST UN EVENEMENT, `pays` EST UN ATTRIBUT.
--    Une date d'expedition est un fait date : la relire dans le journal
--    des webhooks est cohérent avec ce qu'elle est. Le pays de livraison
--    est une propriete IMMUABLE de la commande, qui n'a aucune raison de
--    vivre dans un journal purge. La recalculer a chaque lecture, ce
--    serait fabriquer une fragilite pour un champ qui n'en a aucune.
--
-- 2. LA PURGE FRAPPE LA OU L'INFORMATION COMPTE LE PLUS.
--    `backup_crm.sh` supprime les lignes `evenements_woo` de plus de
--    30 jours. Un `expedie_le` manquant sur un vieux colis est tolerable
--    — il est manifestement bloque, la date exacte n'apprend rien. Un
--    PAYS manquant rend la ligne ENTIERE illisible : sans lui, ni
--    « 3 jours » ni « 40 jours » ne veulent dire quoi que ce soit.
--
-- 3. LE PRECEDENT EXISTE DEJA DANS CE CHANTIER.
--    `commandes.tracking` est copie une fois depuis le payload et survit
--    a la purge : c'est pour cela que le numero Colissimo s'affiche
--    encore aujourd'hui. Meme decision, meme raison, meme resultat.
--
-- CONTREPARTIE, DITE FRANCHEMENT : une commande dont les webhooks sont
-- DEJA purges au moment ou le noeud demarre n'aura JAMAIS de pays. Le
-- releve du 21/08/2026 dit que les dix colis non livres ont tous leur
-- payload en base — ils seront donc renseignes au premier passage. Les
-- suivants aussi, tant que le noeud tourne. Seul un trou de plus d'un
-- mois dans le workflow laisserait des NULL definitifs.
-- =====================================================================
--
-- =====================================================================
-- CE QUI N'EST PAS UNE SOURCE DE PAYS — deux pieges mesures
--
-- `clients.ville` N'EST PAS FIABLEMENT REMPLIE. Mesure du 21/08/2026 :
-- elle est NULL sur les commandes belges alors que le payload porte bien
-- « THUIN » en shipping.city. NE JAMAIS s'appuyer dessus, ni pour le
-- pays, ni pour deviner quoi que ce soit de geographique.
--
-- `clients.telephone` N'EST PAS LE PAYS DE LIVRAISON. Il est en E.164,
-- donc « +34… » dit « numero espagnol » — et c'est tentant. Mais un
-- expatrie garde son mobile francais et se fait livrer a Barcelone, et
-- l'inverse est tout aussi courant. S'en servir donnerait une
-- information FAUSSE avec l'apparence d'une mesure.
-- Idem pour `clients.telephone_motif` et son `pays_hors_perimetre:XX` :
-- il ne se remplit QUE quand la normalisation echoue, c'est-a-dire
-- precisement quand on n'a pas le numero.
-- =====================================================================
--
-- D'OU VIENT LA VALEUR
--   `evenements_woo.payload`, en
--       COALESCE(NULLIF(shipping.country,''), NULLIF(billing.country,''))
--   Les deux champs portent la meme valeur sur l'echantillon du
--   21/08/2026 (BE/BE, PT/PT), mais le repli est GARDE : WooCommerce
--   laisse `shipping` rempli de CHAINES VIDES — et non absent — quand la
--   commande n'a pas d'adresse de livraison distincte. Ce cas n'etait pas
--   dans l'echantillon ; il n'est pas exclu.
--   Le format est ISO-2 en majuscules : 'FR', 'BE', 'PT', 'ES', 'HU'.
--   Il est stocke BRUT. La traduction en francais est le travail de
--   l'affichage (src/format.js, libellePays), jamais de la base : une
--   table de 250 pays en dur ici serait a maintenir pour rien.
--
-- APRES L'AVOIR JOUEE : *** NE PAS REJOUER grants.sql. ***
--   Deux raisons, et les deux tiennent :
--   - `CREATE OR REPLACE VIEW` ne detruit pas l'objet, le GRANT SELECT
--     sur `vue_colis` lui reste attache (meme mecanique qu'en 009) ;
--   - le GRANT SELECT sur `commandes` est pose AU NIVEAU DE LA TABLE, pas
--     colonne par colonne : une colonne nouvelle y est couverte
--     automatiquement.
--   Le controle 2 verifie les deux.
--
-- OU LA JOUER
--   Sur crm_cbdoo, connecte en 'postgres', dans DBeaver ou psql.
--   Instantanee : ADD COLUMN d'une colonne NULLABLE SANS DEFAUT ne
--   reecrit pas la table (PostgreSQL 11+), il ne touche que le
--   catalogue. Le verrou ACCESS EXCLUSIVE est pris et rendu aussitot.
--
-- RETOUR ARRIERE
--   BEGIN;
--     -- La vue d'abord : elle reference la colonne.
--     <rejouer le bloc CREATE OR REPLACE VIEW de la migration 009>
--     ALTER TABLE public.commandes DROP COLUMN pays;
--   COMMIT;
--   Dans CET ordre. Un DROP COLUMN sur une colonne utilisee par la vue
--   echouerait (dependance), ce qui est une protection, pas une gene.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';


-- ---------------------------------------------------------------------
-- 1. La colonne.
-- ---------------------------------------------------------------------
ALTER TABLE public.commandes
    ADD COLUMN IF NOT EXISTS pays text;

COMMENT ON COLUMN public.commandes.pays IS
    'Pays de livraison, ISO-2 majuscules (FR, BE, PT...). Copie UNE FOIS '
    'depuis evenements_woo.payload par le workflow de decouverte, noeud '
    '« Pays de livraison » : COALESCE(shipping.country, billing.country) '
    'du webhook le PLUS RECENT qui en porte un. Immuable ensuite — le '
    'noeud ne reprend que les lignes a NULL. '
    'Ne PAS le deriver de clients.ville (non fiablement remplie, mesure '
    'du 21/08/2026) ni de clients.telephone (le pays du mobile n''est pas '
    'le pays de livraison). NULL = webhook purge avant le passage du '
    'noeud, ou commande anterieure a sa mise en service.';


-- ---------------------------------------------------------------------
-- 2. vue_colis — `pays` en TREIZIEME position.
--
--    Meme contrainte qu'en 009 : CREATE OR REPLACE VIEW n'autorise QUE
--    l'ajout de colonnes A LA FIN. Les douze existantes gardent leur nom,
--    leur type et leur rang. `pays` se lirait mieux pres de
--    numero_affiche, mais reordonner imposerait un DROP VIEW — donc la
--    perte du GRANT a crm_web — pour un benefice nul : aucune requete ne
--    lit une vue par position.
--
--    `pays` vient de `commandes` dans LES DEUX branches, et il n'y a rien
--    a arbitrer : les colis Chronopost/GLS joignent deja `commandes`, et
--    la branche Colissimo EST construite sur `commandes`.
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
        CASE cmd.statut
            WHEN 'lpc_delivered' THEN 'livre'
            ELSE                      'en_cours'
        END                                 AS etat,
        NULL::text                          AS dernier_code,
        NULL::text                          AS dernier_label,
        NULL::timestamptz                   AS dernier_evenement_le,
        liv.livre_le                        AS livre_le,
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

COMMENT ON VIEW public.vue_colis IS
    'Tous les colis, tous les etats, les trois transporteurs. Une ligne = '
    'un colis (une commande peut en avoir plusieurs : dedoublonner par '
    'commande_id avant d''inserer une tache). livre_le est exact cote '
    'Chronopost/GLS (non nul, garanti par CHECK) ; cote Colissimo c''est '
    'l''horodatage du premier webhook lpc_delivered. Ne jamais borner '
    'l''historique sur livre_le : borner sur commandes.date_commande. '
    'expedie_le (009) = premier webhook ou la commande prend son statut '
    'd''expedition : completed pour Chronopost/GLS, lpc_transit pour '
    'Colissimo. pays (010) = ISO-2, copie UNE FOIS dans commandes.pays, '
    'donc IMMUNISE contre la purge — contrairement a livre_le et '
    'expedie_le, RECALCULES depuis evenements_woo que backup_crm.sh purge '
    'a 30 jours et qui repassent a NULL au 31e jour. '
    'decouvert_le est l''heure ou le CRM a vu le numero, PAS l''heure '
    'd''expedition, et il N''EST PAS DESTINE A L''AFFICHAGE. '
    'transporteur vaut ici 3 valeurs, contre 2 dans la table colis.';

COMMIT;


-- =====================================================================
-- CONTROLE. A jouer APRES le COMMIT.
-- Aucun nombre en dur : `commandes` est vivante.
-- =====================================================================

-- 1) LA STRUCTURE. Attendu : TOUT a true.
SELECT
    EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'commandes' AND column_name = 'pays')
        AS colonne_sur_commandes,
    EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'vue_colis' AND column_name = 'pays')
        AS colonne_dans_la_vue,
    (SELECT count(*) FROM information_schema.columns
      WHERE table_name = 'vue_colis') = 13
        AS treize_colonnes,
    -- Les douze d'avant n'ont pas bouge : c'est ce que CREATE OR REPLACE
    -- exige, et ce que le lire confirme.
    (SELECT ordinal_position FROM information_schema.columns
      WHERE table_name = 'vue_colis' AND column_name = 'expedie_le') = 12
        AS expedie_le_toujours_douzieme,
    (SELECT ordinal_position FROM information_schema.columns
      WHERE table_name = 'vue_colis' AND column_name = 'pays') = 13
        AS pays_en_treizieme;


-- 2) LES DROITS ONT-ILS SURVECU ? Attendu : les deux a true.
--    Le premier verifie que la vue a ete REMPLACEE et non recreee.
--    Le second, que le SELECT sur `commandes` couvre bien la colonne
--    nouvelle — il est pose au niveau de la table, il devrait.
--    Si le premier est false, et seulement dans ce cas :
--        GRANT SELECT ON TABLE public.vue_colis TO crm_web;
SELECT has_table_privilege('crm_web', 'public.vue_colis', 'SELECT')
        AS crm_web_lit_la_vue,
       has_column_privilege('crm_web', 'public.commandes', 'pays', 'SELECT')
        AS crm_web_lit_la_colonne;


-- 3) LA COLONNE EST VIDE, ET C'EST NORMAL A CE STADE.
--    Elle sera remplie par le workflow de decouverte, pas par cette
--    migration. Attendu : true — aucune valeur ne doit etre apparue toute
--    seule, et si elle l'est, elle doit au moins etre bien formee.
SELECT NOT EXISTS (
           SELECT 1 FROM public.commandes
            WHERE pays IS NOT NULL AND pays !~ '^[A-Z]{2}$'
       ) AS aucun_pays_mal_forme;


-- 4) CE QUE LE NOEUD REMPLIRA AU PREMIER PASSAGE.
--    C'est le SELECT du noeud « Pays de livraison », sans l'UPDATE : la
--    liste rendue est exactement ce qui sera ecrit. A jouer AVANT de
--    construire le noeud.
--    Attendu : une ligne par commande recente dont le webhook est encore
--    en base, avec un code a deux lettres. Le releve du 21/08/2026 dit
--    que les dix colis non livres en font partie.
SELECT cmd.id, cmd.numero_affiche, cmd.date_commande, p.pays
  FROM public.commandes cmd
  CROSS JOIN LATERAL (
      SELECT q.pays
        FROM (SELECT upper(COALESCE(
                         NULLIF(trim(e.payload->'shipping'->>'country'), ''),
                         NULLIF(trim(e.payload->'billing'->>'country'), '')
                     )) AS pays,
                     e.recu_le
                FROM public.evenements_woo e
               WHERE e.commande_woo = cmd.id) q
       WHERE q.pays IS NOT NULL
       ORDER BY q.recu_le DESC
       LIMIT 1
  ) p
 WHERE cmd.pays IS NULL
   AND cmd.date_commande > now() - interval '35 days'
 ORDER BY cmd.date_commande DESC;


-- 5) CE QUE L'ONGLET MONTRERA, pays compris.
SELECT v.transporteur, v.pays, v.numero_suivi,
       cl.nom AS client, v.numero_affiche AS commande,
       v.expedie_le, now() - v.expedie_le AS age,
       COALESCE(v.dernier_label, v.dernier_code) AS dernier_evenement
  FROM public.vue_colis v
  LEFT JOIN public.clients cl ON cl.id = v.client_id
 WHERE v.etat <> 'livre'
 ORDER BY v.expedie_le ASC NULLS LAST;
