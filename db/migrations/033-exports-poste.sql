-- =====================================================================
-- 033 : exports_poste + exports_poste_commandes (le bac et le numero
--       d'export de chaque commande, envoyes par le poste d'expedition)
-- =====================================================================
--
-- NUMERO 033 : 029 a 032 sont les migrations point relais de Karol
-- (Colissimo / GLS, fusionnees le 25/10/2026). Elles doivent etre jouees
-- AVANT celle-ci ; elles sont deja en production.
--
-- CE QU'ELLE FAIT
--   Deux tables, un index, aucune sequence (les cles sont du texte donne
--   par le poste). Aucune table existante n'est touchee.
--
--   exports_poste           une ligne par clic "Exporter" au poste.
--     id                    l'identifiant que le poste donne : l'heure du
--                           clic, heure de Paris, a la seconde
--                           ('2026-10-20 09:31:07'), a la minute pour les
--                           plus anciens ('2026-09-30 10:55'). C'est la cle
--                           d'idempotence : le poste renvoie tant qu'il n'a
--                           pas recu un 200, un second envoi retrouve la
--                           ligne au lieu d'en creer une autre.
--     quand                 l'heure du clic, avec son decalage. C'est elle
--                           qui range l'export dans sa journee de Paris.
--     fichier               le nom du fichier exporte, pour information.
--     verification_site     le resultat de la verification du poste, pour
--                           information. Aucune logique ne s'appuie dessus.
--     annule_le             NULL = export vivant. Pose par l'annulation
--                           envoyee par le poste, jamais remis a NULL.
--     recu_le               quand le CRM l'a recu.
--
--   exports_poste_commandes une ligne par commande de l'export.
--     export_id             l'export (FK vers exports_poste).
--     commande              le numero de commande TEL QUE LE POSTE L'A LU,
--                           SANS cle etrangere : la commande peut ne pas
--                           etre dans la table locale (le Lot 1 n'a pas
--                           tout ingere). Le CRM la retrouve a la lecture,
--                           sur commandes.id OU commandes.numero_affiche.
--     bac                   le bac ("C41"), NULL si le poste n'en a pas.
--
-- POURQUOI ELLE EXISTE
--   Karol et Jay veulent voir, dans l'onglet Commandes, le bac ou chaque
--   commande a ete mise et le numero d'export du jour (1, 2 ou 3). Ces
--   donnees ne vivaient que dans un CSV du portable du poste. Le poste
--   (appli Python separee) POSTe chaque export sur
--   /api/expedition/exports, par une file qui reessaie jusqu'au 200.
--
-- LE CRM EST LE SEUL ECRIVAIN, ET IL N'EFFACE RIEN
--   Un second envoi du meme id est un UPSERT (ON CONFLICT DO UPDATE), jamais
--   un doublon. Une annulation est un UPDATE de annule_le, seulement s'il
--   est encore NULL. Aucun DELETE, nulle part : db/grants.sql n'en accorde
--   pas sur ces deux tables.
--   Le numero d'export N'EST PAS STOCKE : il se calcule a la lecture (rang
--   parmi les exports NON annules de la meme journee de Paris), sinon une
--   annulation laisserait des numeros faux sur les exports suivants.
--
-- APPLICATION, ET L'ORDRE COMPTE
--   1. CETTE migration, PUIS le rejeu de db/grants.sql (crm_web ne voit pas
--      une table nouvelle avant le rejeu : aucun ALTER DEFAULT PRIVILEGES
--      pour lui).
--   2. SEULEMENT ENSUITE le nouveau code : git merge, docker compose build
--      crm, docker compose up -d crm.
--   POURQUOI. Le nouveau server.js lit ces tables dans la liste des
--   commandes ET dans lireCommandesEnrichies, que rendent une quinzaine de
--   routes (dont certaines APRES leur COMMIT : le geste de Jay serait ecrit
--   et l'ecran recevrait un 503). Deploye avant la migration et les droits,
--   il casserait tout l'onglet Commandes. L'ancien code, lui, ignore ces
--   tables : les creer avant de deployer est sans effet sur lui.
--   Le clone du VPS n'a pas encore ces fichiers avant le merge : on les lit
--   dans saad/main apres un simple fetch, sans toucher a la copie de travail.
--        git -C /root/crm-cbdoo fetch saad
--        git -C /root/crm-cbdoo show saad/main:db/migrations/033-exports-poste.sql \
--          | docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1
--        git -C /root/crm-cbdoo show saad/main:db/grants.sql \
--          | docker exec -i crm-postgres psql -U postgres -d crm_cbdoo -v ON_ERROR_STOP=1
--
-- CONTROLE AUTONOME, apres la migration et le rejeu des droits (en
-- 'postgres', dans DBeaver ou psql). Il ecrit des lignes d'essai datees de
-- 2099 et finit par ROLLBACK : il ne laisse rien. Les requetes marquees
-- ROUTE sont celles de server.js A LA LETTRE, les $1, $2... remplaces par
-- des valeurs ; la LECTURE finale recopie SQL_COLONNES_EXPORT_POSTE et
-- SQL_JOINTURE_EXPORT_POSTE tels quels. Si server.js change, ce controle
-- change avec.
--
--   BEGIN;
--   -- Decor, en INSERT simples : la journee de Paris du 01/01/2099 (hiver,
--   -- +01). 23:50 du 31/12 est une autre journee ; 00:30 du 01/01 est encore
--   -- le 31/12 en UTC, mais compte pour le 01/01 a Paris.
--   INSERT INTO exports_poste (id, quand) VALUES
--       ('2098-12-31 23:50', '2098-12-31T23:50:00+01:00'),
--       ('2099-01-01 00:30', '2099-01-01T00:30:00+01:00'),
--       ('2099-01-01 09:00', '2099-01-01T09:00:00+01:00');
--   INSERT INTO exports_poste_commandes (export_id, commande, bac) VALUES
--       ('2098-12-31 23:50', '990000004', 'A01'),
--       ('2099-01-01 00:30', '990000003', 'B02'),
--       ('2099-01-01 00:30', '990000001', 'B07'),
--       ('2099-01-01 09:00', '990000002', 'C09');
--
--   -- ROUTE, upsert de l'export de 11:00, premier envoi.
--   INSERT INTO exports_poste (id, quand, fichier, verification_site)
--   VALUES ('2099-01-01 11:00', '2099-01-01T11:00:00+01:00', 'orders-2099.xlsx', 'OK')
--   ON CONFLICT (id) DO UPDATE
--      SET quand = EXCLUDED.quand,
--          fichier = COALESCE(EXCLUDED.fichier, exports_poste.fichier),
--          verification_site = COALESCE(EXCLUDED.verification_site, exports_poste.verification_site)
--   RETURNING (xmax = 0) AS nouveau, annule_le;
--   -- A VOIR : nouveau = t, annule_le = NULL
--
--   -- ROUTE, le meme export renvoye, sans fichier ni verification.
--   INSERT INTO exports_poste (id, quand, fichier, verification_site)
--   VALUES ('2099-01-01 11:00', '2099-01-01T11:00:00+01:00', NULL, NULL)
--   ON CONFLICT (id) DO UPDATE
--      SET quand = EXCLUDED.quand,
--          fichier = COALESCE(EXCLUDED.fichier, exports_poste.fichier),
--          verification_site = COALESCE(EXCLUDED.verification_site, exports_poste.verification_site)
--   RETURNING (xmax = 0) AS nouveau, annule_le;
--   -- A VOIR : nouveau = f, annule_le = NULL
--
--   -- ROUTE, les lignes, envoyees DEUX fois (le second envoi du poste).
--   INSERT INTO exports_poste_commandes (export_id, commande, bac)
--   SELECT '2099-01-01 11:00', l.commande, l.bac
--     FROM unnest(ARRAY['990000001']::text[], ARRAY['C41']::text[]) AS l (commande, bac)
--   ON CONFLICT (export_id, commande) DO UPDATE SET bac = EXCLUDED.bac;
--   INSERT INTO exports_poste_commandes (export_id, commande, bac)
--   SELECT '2099-01-01 11:00', l.commande, l.bac
--     FROM unnest(ARRAY['990000001']::text[], ARRAY['C41']::text[]) AS l (commande, bac)
--   ON CONFLICT (export_id, commande) DO UPDATE SET bac = EXCLUDED.bac;
--   -- A VOIR : INSERT 0 1, deux fois
--
--   -- ROUTE, l'annulation de 09:00, puis la meme renvoyee, puis un id
--   -- jamais recu (la route repond alors inconnu: true).
--   WITH maj AS (
--        UPDATE exports_poste SET annule_le = now()
--         WHERE id = '2099-01-01 09:00' AND annule_le IS NULL
--     RETURNING id)
--   SELECT EXISTS (SELECT 1 FROM maj) AS annule,
--          EXISTS (SELECT 1 FROM exports_poste WHERE id = '2099-01-01 09:00') AS connu;
--   -- A VOIR : annule = t, connu = t
--   WITH maj AS (
--        UPDATE exports_poste SET annule_le = now()
--         WHERE id = '2099-01-01 09:00' AND annule_le IS NULL
--     RETURNING id)
--   SELECT EXISTS (SELECT 1 FROM maj) AS annule,
--          EXISTS (SELECT 1 FROM exports_poste WHERE id = '2099-01-01 09:00') AS connu;
--   -- A VOIR : annule = f, connu = t   (la route rend deja_annule: true)
--   WITH maj AS (
--        UPDATE exports_poste SET annule_le = now()
--         WHERE id = '2099-01-01 08:00:00' AND annule_le IS NULL
--     RETURNING id)
--   SELECT EXISTS (SELECT 1 FROM maj) AS annule,
--          EXISTS (SELECT 1 FROM exports_poste WHERE id = '2099-01-01 08:00:00') AS connu;
--   -- A VOIR : annule = f, connu = f   (la route rend inconnu: true)
--
--   -- Pas de doublon apres les seconds envois, et le fichier garde.
--   SELECT (SELECT count(*) FROM exports_poste WHERE id LIKE '209%') AS exports,
--          (SELECT count(*) FROM exports_poste_commandes WHERE export_id = '2099-01-01 11:00') AS lignes_11h,
--          (SELECT fichier FROM exports_poste WHERE id = '2099-01-01 11:00') AS fichier_11h;
--   -- A VOIR : exports = 4, lignes_11h = 1, fichier_11h = orders-2099.xlsx
--
--   -- LECTURE, par la vraie jointure (o tient la place de commandes).
--   SELECT o.id,
--                       CASE WHEN xp.quand IS NULL THEN NULL
--                            ELSE json_build_object('bac', xp.bac, 'numero', xp.numero, 'quand', xp.quand)
--                       END AS export_poste
--     FROM (VALUES ('990000001', '990000001'), ('990000002', '990000002'),
--                  ('990000003', '990000003'), ('990000004', '990000004')) o (id, numero_affiche)
--                  LEFT JOIN LATERAL (
--                       SELECT epc.bac, ep.quand,
--                              (SELECT count(*)::int
--                                 FROM exports_poste ep2
--                                WHERE ep2.annule_le IS NULL
--                                  AND ep2.quand >= date_trunc('day', ep.quand AT TIME ZONE 'Europe/Paris')
--                                                   AT TIME ZONE 'Europe/Paris'
--                                  AND (ep2.quand, ep2.id) <= (ep.quand, ep.id)) AS numero
--                         FROM exports_poste_commandes epc
--                         JOIN exports_poste ep ON ep.id = epc.export_id AND ep.annule_le IS NULL
--                        WHERE epc.commande IN (o.id, o.numero_affiche)
--                        ORDER BY ep.quand DESC, ep.id DESC
--                        LIMIT 1
--                  ) xp ON true
--    ORDER BY o.id;
--   -- A VOIR (quand s'affiche dans le fuseau de la session, ici UTC) :
--   --   990000001 | {"bac" : "C41", "numero" : 2, "quand" : "2099-01-01T10:00:00+00:00"}
--   --       le DERNIER export vivant (11:00, pas B07 de 00:30), et le
--   --       DEUXIEME du jour : 09:00 est annule, 23:50 est la veille.
--   --   990000002 | NULL   (son seul export, 09:00, est annule)
--   --   990000003 | {"bac" : "B02", "numero" : 1, "quand" : "2098-12-31T23:30:00+00:00"}
--   --       00:30 de Paris est le PREMIER du 01/01, bien que la veille en UTC.
--   --   990000004 | {"bac" : "A01", "numero" : 1, "quand" : "2098-12-31T22:50:00+00:00"}
--   ROLLBACK;
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.exports_poste (
    id                text        PRIMARY KEY,
    quand             timestamptz NOT NULL,
    fichier           text,
    verification_site text,
    annule_le         timestamptz,
    recu_le           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.exports_poste_commandes (
    export_id text NOT NULL REFERENCES public.exports_poste (id),
    commande  text NOT NULL,
    bac       text,
    PRIMARY KEY (export_id, commande)
);

-- La lecture part de la commande (onglet Commandes) : sans cet index, chaque
-- ligne de la liste parcourrait toute la table.
CREATE INDEX IF NOT EXISTS ix_exports_poste_commandes_commande
    ON public.exports_poste_commandes (commande);
-- Le rang du jour compte les exports d'une meme journee, par tranche de quand.
CREATE INDEX IF NOT EXISTS ix_exports_poste_quand
    ON public.exports_poste (quand);

COMMENT ON TABLE public.exports_poste IS
    'Un export du poste d''expedition (un clic). Ecrit par le CRM seul, via POST /api/expedition/exports. Aucun DELETE : une annulation pose annule_le.';
COMMENT ON COLUMN public.exports_poste.id IS
    'Identifiant donne par le poste : heure du clic, Paris, a la seconde (a la minute pour les anciens). Cle d''idempotence.';
COMMENT ON COLUMN public.exports_poste.annule_le IS
    'NULL = export vivant. Pose une fois par l''annulation du poste, jamais remis a NULL. Un export annule ne compte pas dans le numero du jour.';
COMMENT ON TABLE public.exports_poste_commandes IS
    'Les commandes d''un export et leur bac. commande = numero lu par le poste, SANS FK : retrouve sur commandes.id ou numero_affiche.';

COMMIT;

-- Verification
SELECT to_regclass('public.exports_poste')           AS exports_poste,
       to_regclass('public.exports_poste_commandes') AS exports_poste_commandes;
