-- =====================================================================
-- Verification des droits de crm_web — a rejouer apres chaque migration
-- =====================================================================
--
-- OU LE JOUER
--   Sur crm_cbdoo, en tant que 'postgres', dans DBeaver. SQL pur, aucune
--   meta-commande psql. Aucune ecriture : ce fichier ne fait que lire.
--
-- CE QU'IL PROUVE
--   Les requetes s'appuient sur has_table_privilege / has_sequence_privilege,
--   qui repondent a « crm_web peut-il REELLEMENT faire ceci ? » — droits
--   directs, droits herites de PUBLIC et droits obtenus par appartenance a un
--   autre role compris. C'est la bonne question. Lire les colonnes relacl a la
--   main ne montrerait que les droits accordes en direct, et laisserait passer
--   un droit herite de PUBLIC.
--
--   La requete 3 est le verdict : elle ne renvoie AUCUNE LIGNE quand tout est
--   conforme. Toute ligne est un ecart, dans un sens ou dans l'autre.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Matrice lisible — tables et vues
--    delete et truncate doivent etre false PARTOUT.
-- ---------------------------------------------------------------------
SELECT
    CASE c.relkind WHEN 'r' THEN 'table' WHEN 'v' THEN 'vue' END        AS type,
    c.relname                                                            AS objet,
    has_table_privilege('crm_web', c.oid, 'SELECT')                      AS "select",
    has_table_privilege('crm_web', c.oid, 'INSERT')                      AS "insert",
    has_table_privilege('crm_web', c.oid, 'UPDATE')                      AS "update",
    has_table_privilege('crm_web', c.oid, 'DELETE')                      AS "delete",
    has_table_privilege('crm_web', c.oid, 'TRUNCATE')                    AS "truncate",
    has_table_privilege('crm_web', c.oid, 'REFERENCES')                  AS "references",
    has_table_privilege('crm_web', c.oid, 'TRIGGER')                     AS "trigger"
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'v')
ORDER BY type, objet;


-- ---------------------------------------------------------------------
-- 2. Matrice lisible — sequences
--    usage attendu sur 9 sequences.
--    update doit etre false partout : il autoriserait setval(), donc la
--    reecriture du compteur.
-- ---------------------------------------------------------------------
SELECT
    c.relname                                              AS sequence,
    has_sequence_privilege('crm_web', c.oid, 'USAGE')      AS "usage",
    has_sequence_privilege('crm_web', c.oid, 'SELECT')     AS "select",
    has_sequence_privilege('crm_web', c.oid, 'UPDATE')     AS "update"
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'S'
ORDER BY c.relname;


-- ---------------------------------------------------------------------
-- 3. LE VERDICT — zero ligne = conforme
--    Compare l'etat reel a la specification de la section 4 de CLAUDE.md.
--    'MANQUANT'  : un droit attendu que crm_web n'a pas -> l'appli cassera.
--    'EN TROP'   : un droit que crm_web ne devrait pas avoir -> a revoquer,
--                  un rejeu de db/grants.sql suffit.
-- ---------------------------------------------------------------------
WITH attendu (objet, priv) AS (
    VALUES
    -- SELECT : les 13 tables
        ('clients','SELECT'), ('commandes','SELECT'), ('lignes_commande','SELECT'),
        ('interactions','SELECT'), ('taches','SELECT'), ('renvois','SELECT'),
        ('retours','SELECT'), ('demandes_chronopost','SELECT'),
        ('evenements_woo','SELECT'), ('evenements_tasker','SELECT'),
        ('sms_sortants','SELECT'), ('avis','SELECT'),
    -- colis (migration 008) : SELECT seulement. Ecrite par n8n via
    -- crm_app, jamais par l'appli. Un INSERT ou un UPDATE qui
    -- apparaitrait ici serait un « EN TROP » a revoquer.
        ('colis','SELECT'),
    -- SELECT : les 4 vues
        ('vue_appels_tasker','SELECT'), ('vue_appels_rattaches','SELECT'),
        ('vue_crm','SELECT'), ('vue_colis','SELECT'),
    -- Ecriture
        ('clients','INSERT'), ('clients','UPDATE'),
        ('taches','INSERT'), ('taches','UPDATE'),
        ('interactions','INSERT'), ('interactions','UPDATE'),
        ('sms_sortants','INSERT'),
    -- Ecriture : avis — collecte (INSERT ... ON CONFLICT DO UPDATE) et
    -- rattachement manuel (UPDATE de client_id). Aucun DELETE : un avis
    -- existe chez la source independamment du CRM.
        ('avis','INSERT'), ('avis','UPDATE'),
    -- Les DEUX exceptions DELETE, nommees et justifiees ligne a ligne dans
    -- db/grants.sql, sections 6 bis et 6 ter. Elles etaient absentes de
    -- cette liste, qui les signalait donc en « EN TROP » a chaque controle.
        ('retours','INSERT'), ('retours','UPDATE'), ('retours','DELETE'),
        ('renvois','INSERT'), ('renvois','UPDATE'), ('renvois','DELETE'),
    -- Migration 016 (« Modifier la commande ») : la TROISIEME exception
    -- DELETE, sur lignes_commande, et UPDATE sur commandes. Elles
    -- manquaient ici depuis le 21/09/2026 : le verdict les signalait
    -- « EN TROP ».
        ('lignes_commande','INSERT'), ('lignes_commande','UPDATE'),
        ('lignes_commande','DELETE'),
    -- commandes : PAS de ('commandes','UPDATE') ici. Depuis la migration
    -- 018, l'UPDATE est au niveau colonne (total_cts, maj_le,
    -- suivi_ecarte_le) et has_table_privilege doit rendre false — c'est
    -- la requete 3 bis qui le verifie colonne par colonne.
    -- Migration 017 (Stock SAV) : le carnet des saisies. INSERT et
    -- UPDATE (l'etat d'envoi), jamais DELETE — une erreur se contre-passe.
        ('mouvements_sav','SELECT'), ('mouvements_sav','INSERT'),
        ('mouvements_sav','UPDATE'),
    -- Migration 033 (poste d'expedition) : INSERT pour un export recu,
    -- UPDATE pour son second envoi (upsert) et son annulation (annule_le).
    -- Jamais DELETE.
        ('exports_poste','SELECT'), ('exports_poste','INSERT'), ('exports_poste','UPDATE'),
        ('exports_poste_commandes','SELECT'), ('exports_poste_commandes','INSERT'),
        ('exports_poste_commandes','UPDATE'),
    -- Migration 034 (retours LUMECAV) : les photos copiees par le releve.
    -- INSERT pour la ligne, UPDATE pour y poser la copie. Jamais DELETE.
        ('retours_photos','SELECT'), ('retours_photos','INSERT'), ('retours_photos','UPDATE'),
    -- Migration 037 : l'etiquette transporteur d'un renvoi. INSERT pour un
    -- depot, UPDATE pour un remplacement. Jamais DELETE (CASCADE seulement).
        ('renvois_etiquettes','SELECT'), ('renvois_etiquettes','INSERT'),
        ('renvois_etiquettes','UPDATE')
),
reel (objet, priv) AS (
    SELECT c.relname::text, p.priv
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),
                       ('TRUNCATE'),('REFERENCES'),('TRIGGER')) AS p(priv)
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'v')
      AND has_table_privilege('crm_web', c.oid, p.priv)
)
SELECT
    COALESCE(a.objet, r.objet)                     AS objet,
    COALESCE(a.priv,  r.priv)                      AS privilege,
    CASE WHEN r.objet IS NULL THEN 'MANQUANT'
         ELSE 'EN TROP' END                        AS ecart
FROM attendu a
FULL OUTER JOIN reel r ON r.objet = a.objet AND r.priv = a.priv
WHERE a.objet IS NULL OR r.objet IS NULL
ORDER BY ecart, objet, privilege;


-- ---------------------------------------------------------------------
-- 3 bis. LE GRANT AU NIVEAU COLONNE — invisible du verdict ci-dessus.
--
--    has_table_privilege() ne voit QUE les droits de table : un GRANT
--    colonne ne l'y fait pas apparaitre, ni en MANQUANT ni en EN TROP. Le
--    verdict de la section 3 est donc muet sur `commandes.suivi_ecarte_le`,
--    et c'est pour cela que ce controle existe a part.
--
--    ATTENDU : la premiere colonne a true, LES QUATRE AUTRES A FALSE.
--    Ce sont les false qui comptent — ils prouvent que l'appli ne peut
--    ecrire QUE cette colonne sur une table dont elle n'est pas
--    proprietaire. Un seul a true veut dire qu'un GRANT UPDATE de table a
--    ete pose quelque part, et il faut le reprendre :
--        REVOKE UPDATE ON TABLE public.commandes FROM crm_web;
--        GRANT UPDATE (suivi_ecarte_le) ON TABLE public.commandes TO crm_web;
-- ---------------------------------------------------------------------
SELECT
    has_column_privilege('crm_web','public.commandes','suivi_ecarte_le','UPDATE')
        AS ecrit_suivi_ecarte_le,
    -- Migration 018 : les deux colonnes que « Modifier la commande » ecrit.
    has_column_privilege('crm_web','public.commandes','total_cts','UPDATE')
        AS ecrit_total_cts,
    has_column_privilege('crm_web','public.commandes','maj_le','UPDATE')
        AS ecrit_maj_le,
    has_column_privilege('crm_web','public.commandes','statut','UPDATE')
        AS ecrit_statut_NE_DOIT_PAS,
    has_column_privilege('crm_web','public.commandes','primo','UPDATE')
        AS ecrit_primo_NE_DOIT_PAS,
    has_column_privilege('crm_web','public.commandes','tracking','UPDATE')
        AS ecrit_tracking_NE_DOIT_PAS,
    has_table_privilege('crm_web','public.commandes','UPDATE')
        AS update_de_table_NE_DOIT_PAS;


-- ---------------------------------------------------------------------
-- 4. Verdict — sequences. Zero ligne = conforme.
-- ---------------------------------------------------------------------
WITH attendu (seq, priv) AS (
    VALUES ('clients_id_seq','USAGE'), ('taches_id_seq','USAGE'),
           ('interactions_id_seq','USAGE'), ('sms_sortants_id_seq','USAGE'),
           ('retours_id_seq','USAGE'), ('renvois_id_seq','USAGE'),
           ('avis_id_seq','USAGE'), ('lignes_commande_id_seq','USAGE'),
           ('mouvements_sav_id_seq','USAGE'),
           ('retours_photos_id_seq','USAGE')
),
reel (seq, priv) AS (
    SELECT c.relname::text, p.priv
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN (VALUES ('USAGE'),('SELECT'),('UPDATE')) AS p(priv)
    WHERE n.nspname = 'public'
      AND c.relkind = 'S'
      AND has_sequence_privilege('crm_web', c.oid, p.priv)
)
SELECT
    COALESCE(a.seq, r.seq)                         AS sequence,
    COALESCE(a.priv, r.priv)                       AS privilege,
    CASE WHEN r.seq IS NULL THEN 'MANQUANT'
         ELSE 'EN TROP' END                        AS ecart
FROM attendu a
FULL OUTER JOIN reel r ON r.seq = a.seq AND r.priv = a.priv
WHERE a.seq IS NULL OR r.seq IS NULL
ORDER BY ecart, sequence, privilege;


-- ---------------------------------------------------------------------
-- 5. Base, schema, plafond de connexions et attributs du role
--    connexion et usage doivent etre true.
--    limite_connexions doit valoir 10, jamais -1 (-1 = illimite).
--    peut_se_connecter = true mais a_un_mot_de_passe = false : le role est
--    pose mais pas encore utilisable -> infra/crm-web-role.md
--
--    C'est aussi ici que se lit la preuve qu'un rejeu de db/grants.sql laisse
--    le mot de passe intact : apres l'avoir pose, rejoue grants.sql puis cette
--    requete. limite_connexions reste a 10 et a_un_mot_de_passe reste true.
-- ---------------------------------------------------------------------
SELECT
    has_database_privilege('crm_web', 'crm_cbdoo', 'CONNECT')  AS connexion_base,
    has_schema_privilege  ('crm_web', 'public',    'USAGE')    AS usage_schema,
    has_schema_privilege  ('crm_web', 'public',    'CREATE')   AS creation_schema_doit_etre_false,
    r.rolcanlogin                                              AS peut_se_connecter,
    r.rolsuper                                                 AS superutilisateur_doit_etre_false,
    r.rolconnlimit                                             AS limite_connexions,
    (a.rolpassword IS NOT NULL)                                AS a_un_mot_de_passe
FROM pg_roles r
JOIN pg_authid a ON a.oid = r.oid
WHERE r.rolname = 'crm_web';


-- ---------------------------------------------------------------------
-- 5 bis. Connexions ouvertes en crm_web, en temps reel.
--    A comparer au plafond de 10 et au pool max de 5 cote appli.
--    Si ce compte depasse durablement 5, l'appli fuit ses connexions.
-- ---------------------------------------------------------------------
SELECT count(*) AS connexions_crm_web_en_cours
FROM pg_stat_activity
WHERE usename = 'crm_web';


-- ---------------------------------------------------------------------
-- 6. Controle de non-regression : crm_app n'a pas ete touche.
--    Doit renvoyer true partout. Si une seule colonne passe a false, un
--    REVOKE a deborde sur le role de n8n : le canal SMS et les imports
--    WooCommerce sont en danger.
-- ---------------------------------------------------------------------
SELECT
    has_table_privilege   ('crm_app', 'public.sms_sortants', 'UPDATE')          AS crm_app_maj_sms,
    has_table_privilege   ('crm_app', 'public.clients',      'INSERT')          AS crm_app_insert_clients,
    has_function_privilege('crm_app', 'public.prochain_sms_a_envoyer()', 'EXECUTE') AS crm_app_execute_sms,
    has_function_privilege('crm_app', 'public.identifier_appelant(text)', 'EXECUTE') AS crm_app_execute_appelant;
