-- =====================================================================
-- Base STOCK — les roles et leurs droits
-- =====================================================================
--
-- OU LE JOUER
--   Sur `stock_cbdoo`, en tant que `postgres`, APRES 001-base-stock.sql.
--   Rejouable sans effet de bord, et CONVERGENT : il remet a zero les
--   droits des deux roles avant de les reposer. A rejouer apres chaque
--   migration de la base Stock (aucun ALTER DEFAULT PRIVILEGES n'est pose,
--   c'est delibere : ce qui n'est pas accorde ici n'est pas accorde).
--
-- DEUX ROLES, DEUX DIRECTIONS
--   stock_app      — n8n. ECRIT le journal : INSERT sur mouvements, et
--                    rien d'autre. Ni UPDATE ni DELETE : un journal ne se
--                    reecrit pas (le trigger le refuse aussi).
--   stock_lecture  — l'appli CRM. LIT seulement, pour l'ecran Mouvements.
--                    C'est la seule exception a « le SAV ne lit jamais le
--                    stock » : un ecran de controle, pas une logique metier.
--
--   Ni l'un ni l'autre n'est `crm_app` ou `crm_web` : les deux bases ne se
--   connaissent pas, et un role de l'une n'a rien a faire dans l'autre.
--
-- AUCUN MOT DE PASSE ICI. Les deux roles sont crees LOGIN sans
--   authentifiant, inutilisables tant que Karol n'a pas pose le sien :
--       ALTER ROLE stock_app     PASSWORD '...';
--       ALTER ROLE stock_lecture PASSWORD '...';
--   32 caracteres alphanumeriques stricts, meme regle que crm_web (un @,
--   un / ou un : dans une URL de connexion sont des separateurs).
--   Un rejeu de ce fichier ne touche pas au mot de passe.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Garde-fou : ce script n'a de sens que sur stock_cbdoo.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF current_database() <> 'stock_cbdoo' THEN
        RAISE EXCEPTION 'Ce script se joue sur stock_cbdoo, pas sur %', current_database();
    END IF;
END $$;

-- ---------------------------------------------------------------------
-- 1. Les roles, s'ils n'existent pas deja. CREATE ROLE n'est pas
--    idempotent : d'ou le test sur pg_roles.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'stock_app') THEN
        CREATE ROLE stock_app LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOSUPERUSER;
        RAISE NOTICE 'Role stock_app cree, SANS mot de passe : ALTER ROLE stock_app PASSWORD ''...''';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'stock_lecture') THEN
        CREATE ROLE stock_lecture LOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOSUPERUSER;
        RAISE NOTICE 'Role stock_lecture cree, SANS mot de passe : ALTER ROLE stock_lecture PASSWORD ''...''';
    END IF;
END $$;

-- Plafonds de connexions, convergents. n8n ouvre peu de connexions ; le
-- pool de l'appli est a max: 2 pour le stock (server.js), le plafond
-- laisse la marge d'un DBeaver.
ALTER ROLE stock_app     CONNECTION LIMIT 10;
ALTER ROLE stock_lecture CONNECTION LIMIT 5;

-- ---------------------------------------------------------------------
-- 2. Remise a zero.
-- ---------------------------------------------------------------------
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM stock_app, stock_lecture;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM stock_app, stock_lecture;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM stock_app, stock_lecture;
REVOKE ALL ON SCHEMA public FROM stock_app, stock_lecture;
REVOKE ALL ON DATABASE stock_cbdoo FROM stock_app, stock_lecture;

-- ---------------------------------------------------------------------
-- 3. Acces a la base et au schema.
-- ---------------------------------------------------------------------
GRANT CONNECT ON DATABASE stock_cbdoo TO stock_app, stock_lecture;
GRANT USAGE   ON SCHEMA   public      TO stock_app, stock_lecture;

-- ---------------------------------------------------------------------
-- 4. stock_app (n8n) : lit les types, ajoute au journal. C'est tout.
--    SELECT sur mouvements : le trigger de contre-passation lit la ligne
--    annulee dans le contexte de l'inserant, et n8n rend l'id insere.
-- ---------------------------------------------------------------------
GRANT SELECT         ON TABLE public.types_mouvement TO stock_app;
GRANT SELECT, INSERT ON TABLE public.mouvements      TO stock_app;
GRANT USAGE ON SEQUENCE public.mouvements_id_seq    TO stock_app;

-- ---------------------------------------------------------------------
-- 5. stock_lecture (l'appli CRM) : lecture seule, tables et vues.
-- ---------------------------------------------------------------------
GRANT SELECT ON TABLE
    public.types_mouvement,
    public.mouvements,
    public.vue_mouvements,
    public.vue_stock
TO stock_lecture;

-- ---------------------------------------------------------------------
-- 6. Les fonctions.
--    inserer_mouvement(jsonb) est la porte d'entree de n8n : EXECUTE a
--    stock_app, explicitement (la section 2 l'a retire). Elle n'est PAS
--    SECURITY DEFINER : elle insere avec les droits de stock_app, qui a
--    INSERT — rien de plus que ce que le role peut deja faire a la main.
--    Les fonctions des triggers n'ont besoin de rien : un trigger
--    s'execute avec les droits du proprietaire de la table.
-- ---------------------------------------------------------------------
-- PostgreSQL accorde EXECUTE a PUBLIC par defaut : on le retire, pour que
-- la porte n'ait qu'un seul utilisateur nomme. (Sans SECURITY DEFINER, un
-- appel par stock_lecture echouerait de toute facon sur l'INSERT.)
REVOKE EXECUTE ON FUNCTION public.inserer_mouvement(jsonb) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.inserer_mouvement(jsonb) TO stock_app;

-- ---------------------------------------------------------------------
-- 7. Rappel final.
-- ---------------------------------------------------------------------
DO $$
DECLARE r text;
BEGIN
    FOR r IN SELECT rolname FROM pg_catalog.pg_authid
              WHERE rolname IN ('stock_app', 'stock_lecture') AND rolpassword IS NULL
    LOOP
        RAISE NOTICE 'Droits poses. % n''a TOUJOURS PAS de mot de passe : ALTER ROLE % PASSWORD ''...''', r, r;
    END LOOP;
END $$;
