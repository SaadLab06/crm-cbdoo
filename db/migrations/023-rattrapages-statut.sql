-- =====================================================================
-- 023 — rattrapages_statut + passages_rattrapage : la trace durable du
--       rattrapage des statuts WooCommerce (workflow n8n
--       « CRM CBDOO - Rattrapage des statuts », infra/n8n-rattrapage-statuts.md)
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Deux tables, deux sequences, deux index. Aucune table existante n'est
--   touchee. Aucun GRANT pour crm_web : l'appli ne lit pas ces tables (le
--   jour ou un ecran s'ecrit, une ligne dans db/grants.sql suffira).
--   crm_app (n8n) herite automatiquement par ses ALTER DEFAULT PRIVILEGES,
--   comme pour `colis` (migration 008).
--
-- POURQUOI ELLE EXISTE
--   Diagnostic du 24/09/2026 : une partie des changements de statut
--   WooCommerce n'arrive jamais dans n8n (451853 : completed chez Woo
--   depuis le 21/08 12h23, pose par la generation d'etiquette ; aucun
--   webhook recu apres le processing de 10h14). Le workflow de rattrapage
--   relit les statuts chez WooCommerce et ecrit les ecarts dans
--   `commandes` + `evenements_woo` (topic 'rattrapage').
--
--   La ligne `evenements_woo` NE SUFFIT PAS comme trace : backup_crm.sh la
--   purge a 30 jours, et pour une commande rattrapee avec un mois de
--   retard son `recu_le` porte la VRAIE date (date_completed de Woo), donc
--   elle est purgee DES LA NUIT SUIVANTE. Ces deux tables gardent :
--     - ce que chaque passage a vu (mode a blanc compris), pour prouver la
--       cause cote WooCommerce et mesurer, jour apres jour, combien de
--       webhooks Woo ne livre pas ;
--     - ce qui a ete ecrit, avec quelle date et pourquoi, par commande.
--
-- LES TABLES
--   passages_rattrapage   UNE LIGNE PAR PASSAGE du workflow : parametres
--                         (mode, anneau, ids, limite), compteurs, et le
--                         controle sms_sortants avant/apres — la preuve
--                         qu'AUCUN SMS n'est parti a cause du passage.
--   rattrapages_statut    UNE LIGNE PAR ECART constate (verdict
--                         'transition' ou 'introuvable'), a blanc comme en
--                         ecriture. Les commandes « identique » ne sont
--                         pas tracees : elles sont la regle, pas
--                         l'exception, et elles se comptent dans le
--                         passage. `ecrit` dit si l'ecriture a eu lieu ;
--                         faux en mode a blanc, et faux en ecriture quand
--                         le verrou optimiste a refuse (un vrai webhook
--                         etait passe entre la lecture et l'ecriture).
--
-- LES COLONNES DE rattrapages_statut
--   statut_base       le statut lu dans `commandes` AU DEBUT du passage.
--   statut_woo        le statut que WooCommerce a repondu ; NULL quand la
--                     commande est introuvable (corbeille, supprimee).
--   verdict           'transition' | 'introuvable'. Une introuvable n'est
--                     JAMAIS ecrite automatiquement : elle se decide a la
--                     main, dans DBeaver, une par une.
--   recu_le_utilise   le `recu_le` pose sur la ligne evenements_woo :
--                     date_completed_gmt pour un completed, sinon
--                     date_modified_gmt, sinon now(). C'est cette date que
--                     vue_colis.expedie_le et statut_depuis lisent.
--   source_date       'date_completed_gmt' | 'date_modified_gmt' | 'now'.
--   evenement_id      la ligne evenements_woo ecrite (purgee ensuite : la
--                     colonne survit, la ligne visee non — pas de FK).
--   tombale_id        la tache appeler_nouveau posee en 'archivee' pour
--                     une commande primo de plus de 14 jours (seuil
--                     JOURS_ARCHIVAGE_TACHES.appeler_nouveau de
--                     config-metier.js) : elle occupe la place dans
--                     uq_taches_appeler_nouveau pour qu'aucun workflow ne
--                     cree un appel de bienvenue sur une commande
--                     ancienne. NULL si aucune n'etait due ou si une tache
--                     existait deja.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/023-rattrapages-statut.sql
--   Pas besoin de rejouer db/grants.sql (rien pour crm_web ; crm_app recoit
--   ses droits dans la migration elle-meme).
-- =====================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.passages_rattrapage (
    id              serial      PRIMARY KEY,
    passage_id      text        NOT NULL UNIQUE,
    lance_le        timestamptz NOT NULL DEFAULT now(),
    termine_le      timestamptz,
    mode            text        NOT NULL,
    anneau          text        NOT NULL,
    ids             text,
    limite          integer,
    selection_n     integer,
    identiques_n    integer,
    transitions_n   integer,
    introuvables_n  integer,
    ecrits_n        integer,
    tombales_n      integer,
    sms_avant_n     integer,
    sms_avant_max   integer,
    sms_apres_n     integer,
    sms_apres_max   integer,
    resume          jsonb,
    CONSTRAINT passages_rattrapage_mode_check
        CHECK (mode IN ('blanc', 'ecriture')),
    CONSTRAINT passages_rattrapage_anneau_check
        CHECK (anneau IN ('chaud', 'froid', 'ids'))
);

COMMENT ON TABLE public.passages_rattrapage IS
    'Un passage du workflow n8n de rattrapage des statuts WooCommerce (infra/n8n-rattrapage-statuts.md). Les compteurs sont poses en fin de passage ; sms_avant_*/sms_apres_* sont le controle « aucun SMS parti » (count et max(id) de sms_sortants avant et apres). resume = le rapport du dernier noeud (transitions par couple de statuts, exemples).';

CREATE TABLE IF NOT EXISTS public.rattrapages_statut (
    id              serial      PRIMARY KEY,
    passage_id      text        NOT NULL REFERENCES public.passages_rattrapage (passage_id),
    commande_id     text        NOT NULL,
    numero_affiche  text,
    statut_base     text        NOT NULL,
    statut_woo      text,
    verdict         text        NOT NULL,
    mode            text        NOT NULL,
    ecrit           boolean     NOT NULL DEFAULT false,
    recu_le_utilise timestamptz,
    source_date     text,
    evenement_id    bigint,
    tombale_id      integer,
    constate_le     timestamptz NOT NULL DEFAULT now(),
    ecrit_le        timestamptz,
    CONSTRAINT rattrapages_statut_verdict_check
        CHECK (verdict IN ('transition', 'introuvable')),
    CONSTRAINT rattrapages_statut_mode_check
        CHECK (mode IN ('blanc', 'ecriture')),
    CONSTRAINT rattrapages_statut_coherence_check
        CHECK ((verdict = 'introuvable' AND statut_woo IS NULL)
            OR (verdict = 'transition'  AND statut_woo IS NOT NULL))
);

COMMENT ON TABLE public.rattrapages_statut IS
    'Un ecart constate par le rattrapage des statuts WooCommerce : le statut en base au debut du passage, celui que Woo a repondu, et ce qui a ete ecrit (ecrit = true) ou seulement constate (mode a blanc, verrou optimiste, introuvable). Les « identique » ne sont pas traces. La ligne evenements_woo designee par evenement_id est purgee a 30 jours ; cette table, jamais.';

CREATE INDEX IF NOT EXISTS ix_rattrapages_statut_commande
    ON public.rattrapages_statut (commande_id, constate_le DESC);

CREATE INDEX IF NOT EXISTS ix_rattrapages_statut_passage
    ON public.rattrapages_statut (passage_id);

-- crm_app (n8n) herite normalement de ses ALTER DEFAULT PRIVILEGES (voir
-- 008 : `colis` s'est ecrite sans autre geste). Les GRANT explicites
-- ci-dessous sont une ceinture en plus des bretelles : sans effet si le
-- droit existe deja, et ils font que la migration se suffit a elle-meme
-- sur une base ou ces regles par defaut manquent (base de dev, volume
-- reconstruit — trou connu, infra/crm-postgres.md section 5).
GRANT SELECT, INSERT, UPDATE ON TABLE public.passages_rattrapage TO crm_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.rattrapages_statut  TO crm_app;
GRANT USAGE ON SEQUENCE public.passages_rattrapage_id_seq TO crm_app;
GRANT USAGE ON SEQUENCE public.rattrapages_statut_id_seq  TO crm_app;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : t, t, t (crm_app ecrit
-- dans les deux tables et tire la sequence) et f (crm_web ne voit rien).
-- ---------------------------------------------------------------------
SELECT has_table_privilege('crm_app', 'public.rattrapages_statut', 'INSERT')   AS app_insere,
       has_table_privilege('crm_app', 'public.passages_rattrapage', 'UPDATE')  AS app_modifie,
       has_sequence_privilege('crm_app', 'public.rattrapages_statut_id_seq', 'USAGE') AS app_sequence,
       has_table_privilege('crm_web', 'public.rattrapages_statut', 'SELECT')   AS web_lit_NE_DOIT_PAS;
