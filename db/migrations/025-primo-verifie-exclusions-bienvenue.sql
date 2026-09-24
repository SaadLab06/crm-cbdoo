-- =====================================================================
-- 025 — primo verifie + exclusions de bienvenue
--       (workflow n8n « CRM CBDOO - Bienvenue - Verification primo et
--        archivage », infra/n8n-bienvenue-primo.md)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Deux colonnes nullable sur `commandes`, une table `exclusions_bienvenue`
--   avec ses quatre premieres lignes. Aucune vue, aucune table existante
--   modifiee autrement. Pas de GRANT pour crm_web (l'appli ne lit rien de
--   nouveau) ; GRANT explicites a crm_app, ceinture en plus des
--   bretelles, comme dans la 023.
--
-- POURQUOI ELLE EXISTE
--   Diagnostic du 24/09/2026 (partie 4). Le Lot 1 calcule `primo` a la
--   creation de la commande par une recherche WooCommerce SUR L'E-MAIL
--   SEUL. Une faute de frappe (gmail.con, hotmail.frr, aol.com9...) fait
--   une fiche differente, donc un « nouveau client » qui ne l'est pas, et
--   Jay appelle pour souhaiter la bienvenue a quelqu'un qui commande
--   depuis des mois. Le telephone, lui, est le meme. Et rien ne fermait
--   une tache de bienvenue quand le client recommandait avant d'etre
--   appele.
--
--   Le Lot 1 n'est PAS modifie (c'est le workflow qui recoit les
--   webhooks, le plus sensible). Son `primo` devient PROVISOIRE : le
--   workflow de verification, planifie, le confirme ou le corrige apres
--   coup sur trois cles — e-mail, telephone normalise, customer_id Woo —
--   contre le CRM puis contre WooCommerce, et archive les taches de
--   bienvenue qui n'ont plus lieu d'etre.
--
-- LES COLONNES DE commandes
--   primo_verifie_le  quand le workflow a rendu son verdict. NULL = pas
--                     encore verifie (le `primo` du Lot 1 fait foi en
--                     attendant, au plus 15 minutes).
--   primo_motif       'confirme' | 'anterieure_crm' | 'anterieure_woo_client'
--                     | 'anterieure_woo_telephone' | 'interne_email'
--                     | 'interne_telephone'. Un motif « anterieure_* » ou
--                     « interne_* » va avec primo = false.
--
-- LA TABLE exclusions_bienvenue
--   Les commandes qui ne recoivent JAMAIS d'appel de bienvenue : les
--   commandes internes (tests, equipe). UNE SEULE SOURCE, lue par le
--   workflow n8n et par les SQL de nettoyage — pas dans config-metier.js,
--   que n8n ne peut pas lire. Se complete dans DBeaver :
--     INSERT INTO exclusions_bienvenue (type, valeur, motif)
--     VALUES ('telephone', '+33600000000', 'qui / pourquoi');
--   type 'telephone'      : numero E.164, compare a clients.telephone.
--   type 'domaine_email'  : le domaine, sans @, compare a la partie apres
--                           @ de clients.email, sans distinction de casse.
--   Une fiche interne ne sert jamais de pont telephonique entre deux
--   clients (le workflow l'ecarte du rapprochement par telephone).
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/025-primo-verifie-exclusions-bienvenue.sql
--   Pas besoin de rejouer db/grants.sql.
-- =====================================================================

BEGIN;

ALTER TABLE public.commandes
    ADD COLUMN IF NOT EXISTS primo_verifie_le timestamptz,
    ADD COLUMN IF NOT EXISTS primo_motif      text;

COMMENT ON COLUMN public.commandes.primo_verifie_le IS
    'Quand le workflow n8n « Bienvenue - Verification primo » a confirme ou corrige primo (migration 025). NULL = pas encore verifie : le primo pose par le Lot 1 (recherche Woo par e-mail seul) fait foi en attendant.';
COMMENT ON COLUMN public.commandes.primo_motif IS
    'Le verdict du workflow de verification : confirme | anterieure_crm | anterieure_woo_client | anterieure_woo_telephone | interne_email | interne_telephone.';

CREATE TABLE IF NOT EXISTS public.exclusions_bienvenue (
    id       serial      PRIMARY KEY,
    type     text        NOT NULL,
    valeur   text        NOT NULL,
    motif    text,
    cree_le  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT exclusions_bienvenue_type_check
        CHECK (type IN ('telephone', 'domaine_email')),
    CONSTRAINT exclusions_bienvenue_valeur_check
        CHECK (length(btrim(valeur)) > 0),
    CONSTRAINT exclusions_bienvenue_unique UNIQUE (type, valeur)
);

COMMENT ON TABLE public.exclusions_bienvenue IS
    'Les commandes qui ne recoivent jamais d''appel de bienvenue : telephones internes (E.164) et domaines d''e-mail internes (sans @). Une seule source, lue par le workflow n8n de verification primo et par les SQL de nettoyage. Se complete dans DBeaver.';

INSERT INTO public.exclusions_bienvenue (type, valeur, motif) VALUES
    ('domaine_email', 'cbdoo.fr',       'e-mails internes CBDOO'),
    ('domaine_email', 'cbdoo.shop',     'e-mails internes CBDOO'),
    ('telephone',     '+33640124133',   'numero interne (contact@cbdoo.fr, michal@cbdoo.shop...)'),
    ('telephone',     '+33767034635',   'numero interne (jaykay14@outlook.fr...)')
ON CONFLICT (type, valeur) DO NOTHING;

-- Les index qui portent la verification : les commandes non verifiees
-- recentes, et le rapprochement par telephone / customer_id.
CREATE INDEX IF NOT EXISTS ix_commandes_primo_a_verifier
    ON public.commandes (date_commande DESC)
    WHERE primo_verifie_le IS NULL;
CREATE INDEX IF NOT EXISTS ix_clients_telephone
    ON public.clients (telephone)
    WHERE telephone IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_clients_woo_customer_id
    ON public.clients (woo_customer_id)
    WHERE woo_customer_id IS NOT NULL AND woo_customer_id > 0;

-- crm_app (n8n) herite normalement de ses ALTER DEFAULT PRIVILEGES ;
-- explicite ici pour qu'une base sans ces regles reste jouable (023).
GRANT SELECT, INSERT, UPDATE ON TABLE public.exclusions_bienvenue TO crm_app;
GRANT USAGE ON SEQUENCE public.exclusions_bienvenue_id_seq TO crm_app;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : 2 colonnes, 4 exclusions,
-- t (crm_app lit la table), f (crm_web ne la voit pas).
-- ---------------------------------------------------------------------
SELECT (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'commandes'
           AND column_name IN ('primo_verifie_le', 'primo_motif'))   AS colonnes,
       (SELECT count(*) FROM public.exclusions_bienvenue)             AS exclusions,
       has_table_privilege('crm_app', 'public.exclusions_bienvenue', 'SELECT') AS app_lit,
       has_table_privilege('crm_web', 'public.exclusions_bienvenue', 'SELECT') AS web_lit_NE_DOIT_PAS;
