-- =====================================================================
-- 017 — mouvements_sav : la copie locale de chaque saisie Stock
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Une table, une sequence, des GRANT. Aucune table existante n'est
--   touchee.
--
-- POURQUOI ELLE EXISTE
--   Le SAV envoie ses mouvements de stock a la base `stock_cbdoo` par un
--   webhook n8n (brief-stock.md). Il ne lit jamais le stock et ne
--   l'ecrit jamais en direct. Il doit pourtant savoir, pour chaque
--   saisie de Jay, si elle est ARRIVEE — et pouvoir la renvoyer si
--   l'envoi a echoue (n8n eteint, reseau coupe, delai depasse).
--
--   D'ou cette table : chaque saisie est ecrite ICI, en transaction,
--   AVANT d'etre envoyee. La base d'abord, le webhook ensuite, jamais de
--   rollback — meme regle que les renvois vers le Sheet. Une saisie dont
--   l'envoi echoue reste visible en `echec` avec un bouton « Renvoyer » ;
--   une saisie perdue serait invisible, et c'est la seule chose qu'on
--   ne veut pas.
--
-- CE QU'ELLE N'EST PAS
--   Ce n'est PAS le stock. Le stock est dans `stock_cbdoo`, et c'est lui
--   qui fait foi. Cette table est le carnet de Jay : ce qu'il a saisi,
--   et l'accuse de reception. L'ecran Mouvements lit les deux et les
--   rapproche par `uuid`.
--
-- L'UUID
--   Pose ici par defaut (gen_random_uuid(), natif depuis PostgreSQL 13),
--   il part dans le webhook et devient la cle unique cote stock. Un
--   renvoi porte le MEME uuid : si la premiere tentative etait passee
--   sans que l'accuse revienne, le stock refuse le doublon (409) et le
--   CRM en deduit que la ligne est bien arrivee. Rien ne peut etre
--   compte deux fois.
--
-- LE TYPE, SANS CHECK
--   Liste blanche cote serveur (mouvements-stock.js), comme la
--   qualification des appels et les statuts de retours. Ce serveur est
--   le seul ecrivain. C'est la base STOCK qui refuse un type inconnu —
--   c'est son role, pas celui-ci.
--
-- LE STATUT D'ENVOI, SANS CHECK NON PLUS
--   en_attente : ecrite, pas encore envoyee (l'instant entre le COMMIT
--                et le premier appel, ou un serveur tombe entre les deux)
--   envoye     : accuse recu (200, ou 409 doublon : deja la-bas)
--   echec      : refus ou silence ; `envoi_erreur` dit quoi, « Renvoyer »
--                existe
--
-- AUCUN DELETE
--   Une saisie fausse se CONTRE-PASSE (une nouvelle ligne, type
--   contre_passation, annule_uuid = l'uuid de la fautive), elle ne
--   s'efface pas : elle est peut-etre deja dans le stock. La regle de
--   grants.sql ne recoit donc aucune exception ici.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/017-mouvements-sav.sql
--   puis rejouer db/grants.sql (les memes GRANT y sont ajoutes, pour
--   qu'un rejeu a froid donne le meme etat).
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.mouvements_sav (
    id               serial      PRIMARY KEY,
    uuid             uuid        NOT NULL DEFAULT gen_random_uuid(),
    type             text        NOT NULL,
    variete          text        NOT NULL,
    produit          text        NOT NULL,
    product_id       integer,
    variation_id     integer,
    grammage         integer,
    quantite         integer     NOT NULL DEFAULT 1,
    grammes          integer     NOT NULL,
    reference        text        NOT NULL,
    -- ON DELETE SET NULL, comme retours.commande_id : la saisie survit a
    -- la commande, la reference textuelle reste.
    commande_id      text        REFERENCES public.commandes (id) ON DELETE SET NULL,
    saisi_par        text        NOT NULL,
    cree_le          timestamptz NOT NULL DEFAULT now(),
    annule_uuid      uuid        REFERENCES public.mouvements_sav (uuid),
    commentaire      text,
    envoi_statut     text        NOT NULL DEFAULT 'en_attente',
    envoi_tentatives integer     NOT NULL DEFAULT 0,
    envoye_le        timestamptz,
    envoi_erreur     text,
    CONSTRAINT mouvements_sav_uuid_unique UNIQUE (uuid),
    CONSTRAINT mouvements_sav_grammes_check CHECK (grammes > 0),
    CONSTRAINT mouvements_sav_quantite_check CHECK (quantite > 0)
);

-- Une saisie ne se contre-passe qu'une fois, ici aussi : le stock le
-- refuserait, autant ne pas envoyer une ligne vouee au refus.
CREATE UNIQUE INDEX IF NOT EXISTS uq_mouvements_sav_annule_uuid
    ON public.mouvements_sav (annule_uuid) WHERE annule_uuid IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_mouvements_sav_cree_le
    ON public.mouvements_sav (cree_le DESC);

CREATE INDEX IF NOT EXISTS ix_mouvements_sav_commande
    ON public.mouvements_sav (commande_id);

COMMENT ON TABLE public.mouvements_sav IS
    'Copie locale de chaque mouvement de stock saisi par le SAV, avec son etat d''envoi vers stock_cbdoo (webhook n8n). Ce n''est PAS le stock : le stock fait foi, ceci est le carnet et l''accuse de reception. Aucun DELETE : une erreur se contre-passe.';
COMMENT ON COLUMN public.mouvements_sav.envoi_statut IS
    'en_attente | envoye | echec — liste blanche cote serveur, sans CHECK. envoye couvre aussi le 409 doublon : la ligne est deja dans le stock.';
COMMENT ON COLUMN public.mouvements_sav.reference IS
    'N° de commande, ou ticket SAV-<id> genere par le serveur pour un echantillon sans commande.';

-- Les droits : lecture, creation, et l'etat d'envoi. Pas de DELETE.
GRANT SELECT, INSERT, UPDATE ON TABLE public.mouvements_sav TO crm_web;
GRANT USAGE ON SEQUENCE public.mouvements_sav_id_seq TO crm_web;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : t, t, f.
-- ---------------------------------------------------------------------
SELECT has_table_privilege('crm_web', 'public.mouvements_sav', 'INSERT') AS insere,
       has_table_privilege('crm_web', 'public.mouvements_sav', 'UPDATE') AS modifie,
       has_table_privilege('crm_web', 'public.mouvements_sav', 'DELETE') AS supprime;
