-- =====================================================================
-- Verification de la base STOCK — a rejouer apres chaque migration
-- =====================================================================
-- OU LE JOUER
--   Sur stock_cbdoo, en tant que postgres, dans DBeaver. Aucune ecriture.
-- CE QU'IL PROUVE
--   1. la matrice des droits reels (has_table_privilege), PUBLIC compris ;
--   2. le verdict : AUCUNE LIGNE = conforme. Toute ligne est un ecart ;
--   3. la liste des types, avec leur sens ;
--   4. les deux roles : plafond, mot de passe pose ou non.
-- =====================================================================

-- 1. Matrice lisible. delete et update doivent etre false PARTOUT pour
--    les deux roles ; insert true seulement pour stock_app / mouvements.
SELECT r.rolname,
       CASE c.relkind WHEN 'r' THEN 'table' WHEN 'v' THEN 'vue' END AS type,
       c.relname AS objet,
       has_table_privilege(r.rolname, c.oid, 'SELECT') AS "select",
       has_table_privilege(r.rolname, c.oid, 'INSERT') AS "insert",
       has_table_privilege(r.rolname, c.oid, 'UPDATE') AS "update",
       has_table_privilege(r.rolname, c.oid, 'DELETE') AS "delete"
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN (VALUES ('stock_app'), ('stock_lecture')) AS r(rolname)
 WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v')
 ORDER BY r.rolname, c.relkind DESC, c.relname;

-- 2. Le verdict. Attendu : aucune ligne.
WITH attendu (rolname, relname, priv) AS (
    VALUES ('stock_app', 'types_mouvement', 'SELECT'),
           ('stock_app', 'mouvements',      'SELECT'),
           ('stock_app', 'mouvements',      'INSERT'),
           ('stock_lecture', 'types_mouvement', 'SELECT'),
           ('stock_lecture', 'mouvements',      'SELECT'),
           ('stock_lecture', 'vue_mouvements',  'SELECT'),
           ('stock_lecture', 'vue_stock',       'SELECT')
), reel AS (
    SELECT r.rolname, c.relname, p.priv
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN (VALUES ('stock_app'), ('stock_lecture')) AS r(rolname)
      CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) AS p(priv)
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v')
       AND has_table_privilege(r.rolname, c.oid, p.priv)
)
SELECT 'EN TROP' AS ecart, * FROM (SELECT * FROM reel EXCEPT SELECT * FROM attendu) x
UNION ALL
SELECT 'MANQUE'  AS ecart, * FROM (SELECT * FROM attendu EXCEPT SELECT * FROM reel) y
ORDER BY 1, 2, 3, 4;

-- 3. Les types. Six metier + un technique sans sens.
SELECT code, libelle, sens, source, actif
  FROM types_mouvement
 ORDER BY source, sens NULLS LAST, code;

-- 4. Les roles.
SELECT rolname, rolconnlimit AS limite_connexions,
       rolpassword IS NOT NULL AS a_un_mot_de_passe,
       rolcanlogin, rolsuper, rolcreaterole, rolcreatedb
  FROM pg_catalog.pg_authid
 WHERE rolname IN ('stock_app', 'stock_lecture')
 ORDER BY rolname;

-- 5. Les triggers du journal : les deux doivent etre presents et actifs (O).
SELECT tgname, tgenabled
  FROM pg_trigger
 WHERE tgrelid = 'public.mouvements'::regclass AND NOT tgisinternal
 ORDER BY tgname;

-- 6. La porte d'entree de n8n : stock_app doit pouvoir l'appeler,
--    stock_lecture non.
SELECT has_function_privilege('stock_app',     'public.inserer_mouvement(jsonb)', 'EXECUTE') AS stock_app_insere,
       has_function_privilege('stock_lecture', 'public.inserer_mouvement(jsonb)', 'EXECUTE') AS stock_lecture_ne_doit_pas;
