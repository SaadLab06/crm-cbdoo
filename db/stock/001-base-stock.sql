-- =====================================================================
-- Base STOCK — 001 : le journal des mouvements
-- =====================================================================
--
-- OU LE JOUER
--   Sur la base `stock_cbdoo`, en tant que `postgres`. La base se cree
--   AVANT, a la main, hors transaction (CREATE DATABASE ne s'y execute
--   pas) :
--       psql "postgres://postgres@127.0.0.1:5432/postgres" \
--            -c "CREATE DATABASE stock_cbdoo ENCODING 'UTF8'"
--   puis :
--       psql "postgres://postgres@127.0.0.1:5432/stock_cbdoo" \
--            -f db/stock/001-base-stock.sql
--   puis db/stock/grants.sql. Procedure complete : infra/stock.md.
--
-- LE PRINCIPE (demande du boss, brief-stock.md)
--   La base Stock NE CALCULE RIEN : elle additionne des lignes de
--   mouvements. Une ligne entree ne se modifie ni ne s'efface jamais ;
--   une erreur se corrige par une CONTRE-PASSATION, c'est-a-dire une
--   nouvelle ligne de sens oppose qui designe la ligne fautive.
--
-- POURQUOI UNE BASE SEPAREE, DANS LE MEME SERVEUR
--   Decision de Karol : le stock est la base de Lukasz, pas celle du SAV.
--   Le SAV y ENVOIE des lignes (par n8n) et ne la lit que pour un ecran
--   de controle. Une deuxieme base dans `crm-postgres` isole les droits
--   sans ajouter un conteneur, un volume ni une sauvegarde de plus a
--   tenir. Rien ici ne reference `crm_cbdoo` : les deux bases ne se
--   connaissent pas, et c'est voulu.
--
-- CE QUE LA BASE REFUSE D'ELLE-MEME (sans compter sur n8n)
--   - un type qui n'est pas dans `types_mouvement` (cle etrangere) ;
--   - un uuid deja recu (index unique) — n8n peut rejouer un webhook ;
--   - des grammes a zero ou negatifs (contrainte) : LES GRAMMES SONT
--     TOUJOURS POSITIFS, le sens vient du type ;
--   - une contre-passation sans `annule_uuid`, ou un `annule_uuid` sur
--     un autre type (contrainte) ;
--   - une contre-passation d'une ligne inconnue, d'une contre-passation,
--     ou d'une ligne deja contre-passee (trigger + index unique partiel).
--
-- CE QUE LA BASE NE SAIT PAS ENCORE, ET QUI REND LE TOTAL FAUX
--   Les SORTIES PAR VENTE (les commandes exportees) ne sont pas ecrites
--   ici. `source` les attend ('export'), rien ne les envoie. Tant que ce
--   n'est pas fait, `vue_stock` n'est PAS un etat du rayon : c'est la
--   somme des gestes du SAV, et rien d'autre. DECISIONS-stock.md, D1.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Les types de mouvement : LA liste de ce qui peut entrer.
--    Le sens y est ecrit UNE fois. Un emetteur n'envoie jamais de sens,
--    le trigger le lit ici. `contre_passation` est le seul type sans
--    sens propre : il prend l'oppose de la ligne qu'il annule.
-- ---------------------------------------------------------------------
CREATE TABLE types_mouvement (
    code     text     PRIMARY KEY,
    libelle  text     NOT NULL,
    sens     smallint CHECK (sens IN (-1, 1)),
    source   text     NOT NULL CHECK (source IN ('sav', 'export', 'technique')),
    actif    boolean  NOT NULL DEFAULT true,
    -- Le seul type sans sens est la contre-passation, et reciproquement.
    CONSTRAINT types_mouvement_sens_selon_type
        CHECK ((code = 'contre_passation') = (sens IS NULL))
);

COMMENT ON TABLE types_mouvement IS
    'Les types de mouvement acceptes. Le SENS est ecrit ici et nulle part ailleurs : un emetteur envoie un type, jamais un signe. contre_passation est technique : sens NULL, il prend l''oppose de la ligne annulee.';

INSERT INTO types_mouvement (code, libelle, sens, source) VALUES
    ('annulation_export',  'Annulation d''une commande déjà exportée',        1, 'sav'),
    ('echantillon',        'Échantillon envoyé à un client',                 -1, 'sav'),
    ('cadeau_ajout',       'Cadeau ou ajout dans une commande',              -1, 'sav'),
    ('echange_envoi',      'Échange (produit envoyé en remplacement)',        -1, 'sav'),
    ('renvoi_colis_perdu', 'Renvoi d''un colis perdu',                        -1, 'sav'),
    ('retour_revendable',  'Retour d''un colis revendable',                    1, 'sav'),
    ('contre_passation',   'Contre-passation (annule une saisie)',          NULL, 'technique');


-- ---------------------------------------------------------------------
-- 2. Le journal. Une ligne = un produit x une quantite, dans un sens.
-- ---------------------------------------------------------------------
CREATE TABLE mouvements (
    id            bigserial   PRIMARY KEY,
    -- L'identite de la saisie, posee par l'emetteur. C'est elle qui rend
    -- le webhook rejouable sans double comptage.
    uuid          uuid        NOT NULL,
    -- 'sav' aujourd'hui. 'export' le jour ou les ventes entreront.
    source        text        NOT NULL CHECK (source IN ('sav', 'export')),
    type          text        NOT NULL REFERENCES types_mouvement (code),
    -- Pose par le trigger, JAMAIS par l'emetteur. -1 sortie, +1 entree.
    sens          smallint    NOT NULL CHECK (sens IN (-1, 1)),
    -- La variete (ce dont on tient le stock) et la reference telle
    -- qu'ecrite sur le site (« WHITE WIDOW V3 - 10 grammes »).
    variete       text        NOT NULL,
    produit       text        NOT NULL,
    -- Les identifiants PUBLICS de la boutique (Store API). Nullables :
    -- une ligne relue depuis une commande peut ne pas les connaitre.
    product_id    integer,
    variation_id  integer,
    -- grammes = grammage x quantite. grammage nul quand la ligne ne vient
    -- pas d'une variation (jamais le cas aujourd'hui, mais un stock ne
    -- doit pas refuser une ligne parce qu'un palier a disparu du site).
    grammage      integer     CHECK (grammage > 0),
    quantite      integer     NOT NULL DEFAULT 1 CHECK (quantite > 0),
    grammes       integer     NOT NULL CHECK (grammes > 0),
    -- N° de commande, ou ticket SAV (« SAV-123 ») pour un echantillon
    -- hors commande.
    reference     text        NOT NULL,
    commande_id   text,
    saisi_par     text        NOT NULL,
    -- La date de la saisie chez l'emetteur, et celle de la reception ici.
    -- Deux dates : un renvoi apres echec arrive plus tard qu'il a ete saisi.
    saisi_le      timestamptz NOT NULL,
    recu_le       timestamptz NOT NULL DEFAULT now(),
    -- La ligne annulee, pour une contre-passation. Et pour elle seule.
    annule_uuid   uuid        REFERENCES mouvements (uuid),
    commentaire   text,
    CONSTRAINT mouvements_uuid_unique UNIQUE (uuid),
    CONSTRAINT mouvements_contre_passation_check
        CHECK ((type = 'contre_passation') = (annule_uuid IS NOT NULL))
);

-- Une ligne ne se contre-passe qu'UNE fois.
CREATE UNIQUE INDEX uq_mouvements_annule_uuid
    ON mouvements (annule_uuid) WHERE annule_uuid IS NOT NULL;

CREATE INDEX ix_mouvements_recu_le   ON mouvements (recu_le DESC);
CREATE INDEX ix_mouvements_variete   ON mouvements (variete);
CREATE INDEX ix_mouvements_reference ON mouvements (reference);

COMMENT ON TABLE mouvements IS
    'Journal des mouvements de stock. Ajout seul : ni UPDATE ni DELETE, une erreur se contre-passe. Les grammes sont toujours positifs, le sens vient du type.';
COMMENT ON COLUMN mouvements.sens IS
    'Pose par le trigger depuis types_mouvement (ou l''oppose de la ligne annulee). Un emetteur qui l''envoie est ignore.';
COMMENT ON COLUMN mouvements.source IS
    'sav : gestes du SAV. export : sorties par commande exportee — PAS ENCORE ALIMENTE, le total est faux tant que ce n''est pas fait.';


-- ---------------------------------------------------------------------
-- 3. Le trigger : le sens, et la contre-passation.
--    BEFORE INSERT, donc AVANT les contraintes NOT NULL sur `sens` : la
--    ligne arrive sans sens, elle repart avec.
-- ---------------------------------------------------------------------
CREATE FUNCTION avant_insertion_mouvement() RETURNS trigger
    LANGUAGE plpgsql AS $$
DECLARE
    v_type   types_mouvement%ROWTYPE;
    v_orig   mouvements%ROWTYPE;
BEGIN
    SELECT * INTO v_type FROM types_mouvement WHERE code = NEW.type;
    -- La FK refuserait de toute facon ; ce message est plus lisible
    -- qu'une violation de cle etrangere.
    IF NOT FOUND THEN
        RAISE EXCEPTION 'type de mouvement inconnu : %', NEW.type
            USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NOT v_type.actif THEN
        RAISE EXCEPTION 'type de mouvement desactive : %', NEW.type
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.type = 'contre_passation' THEN
        SELECT * INTO v_orig FROM mouvements WHERE uuid = NEW.annule_uuid;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'contre-passation : mouvement % inconnu', NEW.annule_uuid
                USING ERRCODE = 'foreign_key_violation';
        END IF;
        IF v_orig.type = 'contre_passation' THEN
            RAISE EXCEPTION 'contre-passation : le mouvement % est deja une contre-passation', NEW.annule_uuid
                USING ERRCODE = 'check_violation';
        END IF;
        -- La contre-passation RECOPIE la ligne annulee : meme produit,
        -- memes grammes, meme reference, sens oppose. Ce que l'emetteur
        -- a envoye pour ces colonnes est ecrase, deliberement : une
        -- contre-passation qui annulerait « un peu moins » n'en est
        -- pas une.
        NEW.sens         := -v_orig.sens;
        NEW.source       := v_orig.source;
        NEW.variete      := v_orig.variete;
        NEW.produit      := v_orig.produit;
        NEW.product_id   := v_orig.product_id;
        NEW.variation_id := v_orig.variation_id;
        NEW.grammage     := v_orig.grammage;
        NEW.quantite     := v_orig.quantite;
        NEW.grammes      := v_orig.grammes;
        NEW.reference    := v_orig.reference;
        NEW.commande_id  := v_orig.commande_id;
    ELSE
        NEW.sens := v_type.sens;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_avant_insertion_mouvement
    BEFORE INSERT ON mouvements
    FOR EACH ROW EXECUTE FUNCTION avant_insertion_mouvement();


-- ---------------------------------------------------------------------
-- 4. Le journal ne se reecrit pas. Les GRANT (grants.sql) ne donnent ni
--    UPDATE ni DELETE a personne d'autre que `postgres` ; ce trigger
--    protege aussi contre `postgres` lui-meme, un dimanche, dans DBeaver.
--    Pour corriger : une contre-passation. Pour tout le reste : desactiver
--    ce trigger sciemment, par ALTER TABLE ... DISABLE TRIGGER.
-- ---------------------------------------------------------------------
CREATE FUNCTION refuser_reecriture_mouvement() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'mouvements est un journal : ni UPDATE ni DELETE (corriger par contre-passation)'
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER trg_refuser_reecriture_mouvement
    BEFORE UPDATE OR DELETE ON mouvements
    FOR EACH ROW EXECUTE FUNCTION refuser_reecriture_mouvement();


-- ---------------------------------------------------------------------
-- 5. Les vues de lecture.
-- ---------------------------------------------------------------------

-- Une ligne par mouvement, avec le libelle et les grammes signes. C'est
-- ce que lit l'ecran Mouvements du CRM (filtre source = 'sav').
CREATE VIEW vue_mouvements AS
    SELECT m.id, m.uuid, m.source, m.type, t.libelle AS type_libelle,
           m.sens, m.grammes * m.sens AS grammes_signes,
           m.variete, m.produit, m.product_id, m.variation_id,
           m.grammage, m.quantite, m.grammes,
           m.reference, m.commande_id, m.saisi_par, m.saisi_le, m.recu_le,
           m.annule_uuid,
           -- La contre-passation qui annule CETTE ligne, s'il y en a une.
           cp.uuid AS annule_par_uuid,
           m.commentaire
      FROM mouvements m
      JOIN types_mouvement t ON t.code = m.type
      LEFT JOIN mouvements cp ON cp.annule_uuid = m.uuid;

COMMENT ON VIEW vue_mouvements IS
    'Le journal, lisible : libelle du type, grammes signes, et la contre-passation qui annule la ligne (annule_par_uuid) quand il y en a une.';

-- La somme par variete. FAUSSE TANT QUE LES VENTES N'Y SONT PAS : voir
-- l'en-tete. Elle existe pour que Lukasz ait un point de depart, pas
-- pour etre affichee au SAV.
CREATE VIEW vue_stock AS
    SELECT variete,
           sum(grammes * sens)::bigint            AS grammes,
           count(*)                               AS nb_mouvements,
           max(recu_le)                           AS dernier_mouvement
      FROM mouvements
     GROUP BY variete;

COMMENT ON VIEW vue_stock IS
    'Somme des grammes signes par variete. ATTENTION : seuls les mouvements du SAV sont ecrits aujourd''hui (source = sav). Sans les sorties par vente (source = export), ce n''est PAS l''etat du rayon.';

-- ---------------------------------------------------------------------
-- 6. La porte d'entree de n8n : inserer_mouvement(jsonb).
--    Le webhook (infra/n8n-stock-mouvement.md) ne fait qu'un
--        SELECT * FROM inserer_mouvement('{...}'::jsonb)
--    et rend ce que la fonction repond. Elle REND TOUJOURS UNE LIGNE :
--        ok = true,  code = 'ok'       -> inseree, id et uuid
--        ok = false, code = 'doublon'  -> uuid deja recu, RIEN n'est ecrit
--        ok = false, code = 'refus'    -> la base a refuse (type inconnu,
--                                          contre-passation impossible,
--                                          grammes <= 0, champ manquant)
--    Une erreur levee dans n8n serait un 500 muet pour le CRM ; une ligne
--    de reponse, il sait la lire (envoye / doublon = deja la-bas / echec
--    avec le motif). Tout autre incident (base injoignable, JSON illisible)
--    se propage : c'est bien un 500.
--
--    Le `sens` n'est PAS lu du JSON, deliberement : le trigger le pose.
-- ---------------------------------------------------------------------
CREATE FUNCTION inserer_mouvement(p jsonb)
    RETURNS TABLE (ok boolean, code text, erreur text, id bigint, uuid uuid)
    LANGUAGE plpgsql AS $$
DECLARE
    v_id   bigint;
    v_uuid uuid;
BEGIN
    BEGIN
        INSERT INTO mouvements
               (uuid, source, type, variete, produit, product_id, variation_id,
                grammage, quantite, grammes, reference, commande_id,
                saisi_par, saisi_le, annule_uuid, commentaire)
        VALUES ((p->>'uuid')::uuid,
                coalesce(nullif(p->>'source', ''), 'sav'),
                p->>'type',
                p->>'variete',
                p->>'produit',
                (p->>'product_id')::integer,
                (p->>'variation_id')::integer,
                (p->>'grammage')::integer,
                coalesce((p->>'quantite')::integer, 1),
                (p->>'grammes')::integer,
                p->>'reference',
                p->>'commande_id',
                p->>'saisi_par',
                coalesce((p->>'saisi_le')::timestamptz, now()),
                (p->>'annule_uuid')::uuid,
                nullif(p->>'commentaire', ''))
        RETURNING mouvements.id, mouvements.uuid INTO v_id, v_uuid;
        RETURN QUERY SELECT true, 'ok'::text, NULL::text, v_id, v_uuid;
    EXCEPTION
        WHEN unique_violation THEN
            IF SQLERRM LIKE '%mouvements_uuid_unique%' THEN
                RETURN QUERY SELECT false, 'doublon'::text,
                                    'uuid déjà reçu'::text, NULL::bigint, (p->>'uuid')::uuid;
            ELSE
                RETURN QUERY SELECT false, 'refus'::text,
                                    'cette ligne est déjà contre-passée'::text, NULL::bigint, NULL::uuid;
            END IF;
        WHEN foreign_key_violation OR check_violation OR not_null_violation
             OR invalid_text_representation OR invalid_datetime_format THEN
            RETURN QUERY SELECT false, 'refus'::text, SQLERRM, NULL::bigint, NULL::uuid;
    END;
END;
$$;

COMMENT ON FUNCTION inserer_mouvement(jsonb) IS
    'La porte d''entree de n8n. Rend toujours une ligne : ok/code/erreur/id/uuid. doublon = uuid deja recu, rien n''est ecrit. refus = la base a dit non, et pourquoi.';

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup (db/stock/verif-stock.sql fait plus).
-- ---------------------------------------------------------------------
-- SELECT code, libelle, sens, source FROM types_mouvement ORDER BY sens NULLS LAST, code;
