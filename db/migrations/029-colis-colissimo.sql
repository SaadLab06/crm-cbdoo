-- =====================================================================
-- 029 — Colissimo entre dans `colis` : un colis par numero, et la date
--       d'expedition reelle (lot Transporteur du 05/10/2026, partie A)
-- =====================================================================
--
-- LE BUG (prod, 457890, Colissimo Domicile, et 12 commandes du 30/09)
--   Le plugin LPC cree parfois une SECONDE etiquette (reimpression) et
--   ne suit plus que celle-la : la commande reste `completed`, jamais
--   lpc_transit / lpc_delivered, alors que la premiere etiquette a ete
--   livree. Le CRM ne lisait Colissimo que par ces statuts : il affichait
--   « Retard expedition » sur une commande livree. Le rattrapage
--   Colissimo ne la voyait pas non plus (il ne prenait que lpc_transit,
--   et un seul numero : commandes.tracking).
--
-- CE QUE FAIT CETTE MIGRATION
--   1. `colis.transporteur` accepte 'colissimo'. La migration 008 l'avait
--      ferme (« deux sources de verite ») ; la source Woo n'est plus
--      fiable a elle seule, c'est le transporteur qui tranche, comme pour
--      Chronopost et GLS. La branche Colissimo de vue_colis reste le
--      REPLI pour les commandes sans ligne colis (historique, ou avant le
--      premier passage du rattrapage) : son garde NOT EXISTS (colis)
--      interdit toujours le doublon.
--   2. `colis.expedie_le` : la date du PREMIER SCAN chez le transporteur
--      (Colissimo : premier evenement de la timeline), posee par le
--      rattrapage. NULL = pas encore scanne, ou transporteur qui ne la
--      donne pas (Chronopost / GLS : pas encore ecrite, la vue retombe
--      sur le webhook completed).
--   3. vue_colis : la branche `colis` rend COALESCE(c.expedie_le, webhook
--      completed OU lpc_transit) ; la branche Colissimo synthetique prend
--      aussi les commandes `completed` qui ont un numero (tracking), en
--      etat en_cours — elles etaient invisibles, donc « sans colis »,
--      donc en retard d'expedition.
--   Aucune ligne existante modifiee. Les lignes Colissimo sont inserees
--   par le rattrapage (infra/n8n-colissimo-rattrapage.md, correctif du
--   05/10/2026), un numero par ligne, tous les numeros vus.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/029-colis-colissimo.sql
--   Pas besoin de rejouer db/grants.sql : CREATE OR REPLACE VIEW garde les
--   GRANT, et la colonne suit la table (crm_app ecrit colis, crm_web lit).
-- =====================================================================

BEGIN;

-- 1. Le transporteur : trois valeurs.
ALTER TABLE public.colis DROP CONSTRAINT IF EXISTS colis_transporteur_check;
ALTER TABLE public.colis
    ADD CONSTRAINT colis_transporteur_check
    CHECK (transporteur IN ('chronopost', 'gls', 'colissimo'));

-- 2. La date d'expedition reelle.
ALTER TABLE public.colis ADD COLUMN IF NOT EXISTS expedie_le timestamptz;
COMMENT ON COLUMN public.colis.expedie_le IS
    'Premier scan chez le transporteur (Colissimo : premier evenement de la timeline, pose par le rattrapage). NULL = pas encore scanne ou non renseigne ; vue_colis retombe sur le webhook completed / lpc_transit.';
COMMENT ON COLUMN public.colis.transporteur IS
    'chronopost | gls | colissimo (depuis la 029 : un colis Colissimo par numero LPC vu, insere par le rattrapage Colissimo).';

-- 3. La vue.
CREATE OR REPLACE VIEW public.vue_colis AS
 SELECT c.commande_id,
    cmd.client_id,
    cmd.numero_affiche,
    c.transporteur,
    c.numero_suivi,
        -- Colissimo : le plugin peut dire « livre » (lpc_delivered, ou la
        -- confirmation deja posee) avant que le rattrapage ait repasse sur
        -- la ligne. La vue le dit tout de suite ; la ligne colis suit au
        -- passage suivant. Chronopost / GLS : la ligne colis seule.
        CASE
            WHEN c.transporteur = 'colissimo'::text AND c.statut = 'en_cours'::text
                 AND (cmd.statut = 'lpc_delivered'::text OR cmd.livre_confirme_le IS NOT NULL)
            THEN 'livre'::text
            ELSE c.statut
        END AS etat,
    c.dernier_code,
    c.dernier_label,
    c.dernier_evenement_le,
        CASE
            WHEN c.transporteur = 'colissimo'::text AND c.statut = 'en_cours'::text
            THEN COALESCE(c.livre_le, cmd.livre_confirme_le, liv.livre_le)
            ELSE c.livre_le
        END AS livre_le,
    c.cree_le AS decouvert_le,
    COALESCE(c.expedie_le, exp.expedie_le) AS expedie_le,
    cmd.pays
   FROM colis c
     JOIN commandes cmd ON cmd.id = c.commande_id
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS expedie_le
           FROM evenements_woo e
          WHERE e.commande_woo = cmd.id
            AND (e.payload ->> 'status'::text) IN ('completed', 'lpc_transit')) exp ON true
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS livre_le
           FROM evenements_woo e
          WHERE c.transporteur = 'colissimo'::text
            AND e.commande_woo = cmd.id AND (e.payload ->> 'status'::text) = 'lpc_delivered'::text) liv ON true
UNION ALL
 SELECT cmd.id AS commande_id,
    cmd.client_id,
    cmd.numero_affiche,
    'colissimo'::text AS transporteur,
    cmd.tracking AS numero_suivi,
        CASE
            WHEN cmd.statut = 'lpc_delivered'::text OR cmd.livre_confirme_le IS NOT NULL THEN 'livre'::text
            WHEN cmd.statut = 'lpc_anomaly'::text THEN 'anomalie'::text
            ELSE 'en_cours'::text
        END AS etat,
    NULL::text AS dernier_code,
    NULL::text AS dernier_label,
    NULL::timestamp with time zone AS dernier_evenement_le,
    COALESCE(cmd.livre_confirme_le, liv.livre_le) AS livre_le,
    NULL::timestamp with time zone AS decouvert_le,
    exp.expedie_le,
    cmd.pays
   FROM commandes cmd
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS livre_le
           FROM evenements_woo e
          WHERE e.commande_woo = cmd.id AND (e.payload ->> 'status'::text) = 'lpc_delivered'::text) liv ON true
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS expedie_le
           FROM evenements_woo e
          WHERE e.commande_woo = cmd.id AND (e.payload ->> 'status'::text) IN ('lpc_transit', 'completed')) exp ON true
  WHERE (cmd.statut = ANY (ARRAY['lpc_transit'::text, 'lpc_delivered'::text, 'lpc_anomaly'::text])
         -- Completed avec un numero Colissimo : le plugin n'a pas (ou pas
         -- encore) bascule le statut. En cours, avec son numero, jusqu'a
         -- ce que le rattrapage ait sa ligne colis.
         OR (cmd.statut = 'completed'::text AND cmd.tracking IS NOT NULL))
    AND NOT (EXISTS ( SELECT 1
           FROM colis c2
          WHERE c2.commande_id = cmd.id));

COMMENT ON VIEW public.vue_colis IS
    'Tous les colis, tous transporteurs : lignes `colis` (Chronopost, GLS, et Colissimo depuis la 029), plus un repli synthetique Colissimo depuis commandes.statut / tracking pour les commandes sans ligne colis. expedie_le = premier scan transporteur si connu, sinon premier webhook completed / lpc_transit.';

COMMIT;

-- Verification
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'colis_transporteur_check';
SELECT column_name FROM information_schema.columns WHERE table_name = 'colis' AND column_name = 'expedie_le';
SELECT count(*) AS lignes_vue FROM public.vue_colis;
