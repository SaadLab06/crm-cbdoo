-- =====================================================================
-- 034 : renvois_etiquettes (l'etiquette transporteur d'un renvoi, en PDF)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Une table, aucune table existante touchee.
--
--   renvois_etiquettes      une ligne par renvoi qui a son etiquette.
--     renvoi_id             le renvoi (PK, FK vers renvois, ON DELETE
--                           CASCADE : effacer le renvoi efface son PDF).
--     pdf                   le PDF du transporteur tel que Jay l'a depose
--                           (Colissimo, Chronopost, GLS). 2 Mo au plus.
--     nom                   le nom du fichier depose, pour information.
--     depose_le             quand il a ete depose (ou remplace).
--
-- POURQUOI ELLE EXISTE
--   Lukas, 17/11/2026 : Jay fait l'etiquette transporteur du renvoi, et
--   le poste d'expedition doit l'imprimer lui-meme sur l'imprimante
--   logistique (la Zebra EXPEDITION), au scan du bac, comme celle d'une
--   commande. Jusqu'ici elle passait par une conversation Signal et
--   s'imprimait a la main. Jay la depose dans l'onglet Renvois ; le poste
--   la lit par GET /api/expedition/renvois/:id/etiquette (secret
--   CRM_SECRET_EXPORT_POSTE, comme les deux autres routes du poste).
--
-- POURQUOI UNE TABLE A PART, ET PAS UNE COLONNE DE renvois
--   La liste des renvois (1 400 lignes et plus) ne doit jamais charger les
--   PDF. Une table a part ne se lit que quand on demande UNE etiquette.
--
-- LES DROITS (db/grants.sql, section 7 septies)
--   SELECT, INSERT, UPDATE pour crm_web. PAS DE DELETE : on remplace une
--   etiquette (UPSERT), on ne la retire pas. Le CASCADE d'un renvoi efface
--   tourne avec les droits du proprietaire de la table, il n'a pas besoin
--   du DELETE de crm_web.
--
-- APPLICATION, ET L'ORDRE COMPTE
--   1. CETTE migration, PUIS le rejeu de db/grants.sql.
--   2. SEULEMENT ENSUITE le nouveau code : git merge, docker compose build
--      crm, docker compose up -d crm.
--   Le nouveau server.js lit cette table dans GET /api/renvois (la colonne
--   « Etiquette ») : deploye avant, il casserait l'onglet Renvois. L'ancien
--   code l'ignore : la creer avant de deployer est sans effet sur lui.
--        git -C /root/crm-cbdoo fetch saad
--        git -C /root/crm-cbdoo show saad/main:db/migrations/034-renvois-etiquettes.sql \
--          | docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1
--        git -C /root/crm-cbdoo show saad/main:db/grants.sql \
--          | docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1
--
-- CONTROLE, apres la migration et les droits (en 'postgres') : il ne
-- laisse rien.
--   BEGIN;
--   SET LOCAL ROLE crm_web;
--   INSERT INTO renvois (produits, date_renvoi) VALUES ('essai 034', '2099-01-01') RETURNING id;  -- note l'id
--   INSERT INTO renvois_etiquettes (renvoi_id, pdf, nom)
--   VALUES (<id>, '\x255044462d'::bytea, 'essai.pdf')
--   ON CONFLICT (renvoi_id) DO UPDATE SET pdf = EXCLUDED.pdf, nom = EXCLUDED.nom, depose_le = now();
--   SELECT renvoi_id, octet_length(pdf), nom FROM renvois_etiquettes WHERE renvoi_id = <id>;
--   -- A VOIR : une ligne, 5 octets, essai.pdf
--   ROLLBACK;
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.renvois_etiquettes (
    renvoi_id integer     PRIMARY KEY REFERENCES public.renvois (id) ON DELETE CASCADE,
    pdf       bytea       NOT NULL CHECK (octet_length(pdf) BETWEEN 5 AND 2097152),
    nom       text,
    depose_le timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.renvois_etiquettes IS
    'L''etiquette transporteur (PDF) d''un renvoi, deposee par Jay dans l''onglet Renvois, imprimee par le poste d''expedition au scan du bac (GET /api/expedition/renvois/:id/etiquette). Pas de DELETE : remplacee par UPSERT, effacee avec son renvoi (CASCADE).';

COMMIT;

SELECT to_regclass('public.renvois_etiquettes') AS renvois_etiquettes;
