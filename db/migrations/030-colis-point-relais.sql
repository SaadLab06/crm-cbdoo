-- =====================================================================
-- 030 — « Au point relais depuis X jours » (lot Transporteur du
--       05/10/2026, partie B)
-- =====================================================================
--
-- CE QUE LES TRANSPORTEURS DISENT
--   Chronopost : AB = mis a disposition au point de retrait (avec la
--                date), puis RI = retire par le destinataire.
--   GLS        : DELIVEREDPS = depose au point relais. Rien ensuite.
--   Colissimo  : sur une commande « Point relais », livre = depose au
--                relais. Rien ensuite.
--                *** FAUX, CORRIGE PAR LA 031 : chez Colissimo, livre /
--                lpc_delivered EST LE RETRAIT ; le depot est l'evenement
--                « vous attend dans votre point de retrait » de la
--                timeline (colis.relais_depuis). Delai : 14 j, pas 15. ***
--   Jusqu'ici DELIVEREDPS valait « livre » et Colissimo livre valait
--   « Terminee » : la commande sortait de Transporteur et l'appel de
--   bienvenue partait alors que le client n'avait rien recu.
--
-- CE QUE FAIT CETTE MIGRATION
--   1. colis.retire_le / retire_par : le retrait CONNU — 'sav' quand Jay
--      clique « Retiré » (GLS, Colissimo) ; Chronopost n'en a pas besoin,
--      RI suffit (lu dans dernier_code). crm_web recoit UPDATE sur ces
--      deux colonnes et maj_le, rien d'autre : la table reste a n8n.
--   2. taches.colis_id : la tache « Colis non retiré » (type
--      colis_non_retire, creee par le serveur apres JOURS_RELAIS_ALERTE
--      jours de AB Chronopost) est UNIQUE PAR COLIS, archivee par le
--      serveur au retrait.
--   3. vue_colis : trois colonnes de plus a la fin (mode_relais,
--      relais_depuis, retire_le), et l'etat sait dire 'relais' :
--        - depose au relais et pas retire, moins de 15 jours  -> 'relais'
--        - retire (retire_le, ou RI Chronopost)                -> 'livre',
--          livre_le = la date du retrait
--        - depose depuis plus de 15 jours sans retrait connu   -> 'livre'
--          (tenu pour retire ; le CRM met le badge « non confirmé »)
--      La tache de livraison n8n lit `etat = 'livre'` : pour une commande
--      Point relais, l'appel de bienvenue part donc AU RETRAIT, plus au
--      depot. Domicile : rien ne change.
--      LA MEME REGLE VIT EN JAVASCRIPT (statut-commande.js, situerColis)
--      pour le statut CRM, qui lit la table colis et non la vue : les deux
--      doivent rester alignees — c'est ecrit des deux cotes.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/030-colis-point-relais.sql
--   Apres la 029. Pas besoin de rejouer db/grants.sql (le GRANT colonne
--   est ici ; CREATE OR REPLACE VIEW garde les GRANT de la vue).
-- =====================================================================

BEGIN;

-- 1. Le retrait connu.
ALTER TABLE public.colis
    ADD COLUMN IF NOT EXISTS retire_le  timestamptz,
    ADD COLUMN IF NOT EXISTS retire_par text;
COMMENT ON COLUMN public.colis.retire_le IS
    'Retrait du colis au point relais, quand il est connu autrement que par le transporteur : le clic « Retiré » de Jay (GLS, Colissimo). Chronopost : le code RI dans dernier_code suffit.';
COMMENT ON COLUMN public.colis.retire_par IS
    'sav = clic de Jay dans l''onglet Transporteur.';
GRANT UPDATE (retire_le, retire_par, maj_le) ON TABLE public.colis TO crm_web;

-- 2. La tache « Colis non retiré », une par colis.
ALTER TABLE public.taches ADD COLUMN IF NOT EXISTS colis_id integer;
COMMENT ON COLUMN public.taches.colis_id IS
    'Le colis (colis.id) d''une tache colis_non_retire. Sans FK : une ligne colis ne se supprime pas, et la tache garde son histoire.';
CREATE UNIQUE INDEX IF NOT EXISTS uq_taches_colis_non_retire
    ON public.taches (colis_id) WHERE type = 'colis_non_retire' AND colis_id IS NOT NULL;

-- 3. La vue.
CREATE OR REPLACE VIEW public.vue_colis AS
 WITH base AS (
     SELECT c.*,
            cmd.client_id, cmd.numero_affiche, cmd.pays,
            cmd.statut AS statut_woo, cmd.livre_confirme_le, cmd.mode_livraison,
            lower(COALESCE(cmd.mode_livraison, ''::text)) LIKE '%relais%' AS mode_relais,
            exp.expedie_le AS expedie_webhook,
            liv.livre_le   AS livre_webhook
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
 ), situe AS (
     SELECT b.*,
            -- Le depot au point relais, par transporteur.
            CASE
                WHEN b.transporteur = 'chronopost'::text AND upper(b.dernier_code) = 'AB'::text
                    THEN COALESCE(b.dernier_evenement_le, b.maj_le)
                WHEN b.transporteur = 'gls'::text AND upper(b.dernier_code) = 'DELIVEREDPS'::text
                    THEN COALESCE(b.livre_le, b.dernier_evenement_le, b.maj_le)
                -- Colissimo : la ligne dit livre (rattrapage), ou le plugin le
                -- dit sur une ligne encore en_cours. Jamais une ligne close
                -- (numero inconnu) ni en anomalie.
                WHEN b.transporteur = 'colissimo'::text AND b.mode_relais
                     AND (b.statut = 'livre'::text
                          OR (b.statut = 'en_cours'::text
                              AND (b.statut_woo = 'lpc_delivered'::text OR b.livre_confirme_le IS NOT NULL)))
                    THEN COALESCE(b.livre_le, b.livre_confirme_le, b.livre_webhook, b.maj_le)
            END AS relais_depuis,
            -- Colissimo dit livre par le plugin avant le rattrapage (029).
            CASE
                WHEN b.transporteur = 'colissimo'::text AND b.statut = 'en_cours'::text
                     AND (b.statut_woo = 'lpc_delivered'::text OR b.livre_confirme_le IS NOT NULL)
                THEN 'livre'::text ELSE b.statut
            END AS statut_plugin,
            CASE
                WHEN b.transporteur = 'colissimo'::text AND b.statut = 'en_cours'::text
                THEN COALESCE(b.livre_le, b.livre_confirme_le, b.livre_webhook)
                ELSE b.livre_le
            END AS livre_le_plugin
       FROM base b
 )
 SELECT s.commande_id,
        s.client_id,
        s.numero_affiche,
        s.transporteur,
        s.numero_suivi,
        CASE
            -- Retire : par Jay, ou par Chronopost (RI). Livre.
            WHEN s.retire_le IS NOT NULL THEN 'livre'::text
            WHEN s.transporteur = 'chronopost'::text AND upper(s.dernier_code) = 'RI'::text THEN 'livre'::text
            -- Au relais : moins de 15 jours -> relais ; au-dela, tenu pour
            -- retire (le CRM dit « non confirmé »).
            WHEN s.relais_depuis IS NOT NULL AND s.relais_depuis > now() - interval '15 days' THEN 'relais'::text
            WHEN s.relais_depuis IS NOT NULL THEN 'livre'::text
            ELSE s.statut_plugin
        END AS etat,
        s.dernier_code,
        s.dernier_label,
        s.dernier_evenement_le,
        CASE
            WHEN s.retire_le IS NOT NULL THEN s.retire_le
            WHEN s.transporteur = 'chronopost'::text AND upper(s.dernier_code) = 'RI'::text
                THEN COALESCE(s.livre_le, s.dernier_evenement_le, s.maj_le)
            WHEN s.relais_depuis IS NOT NULL AND s.relais_depuis <= now() - interval '15 days' THEN s.relais_depuis
            -- Au relais : pas de date de livraison tant que le client n'a
            -- pas retire (la tache de livraison n'a rien a lire).
            WHEN s.relais_depuis IS NOT NULL THEN NULL
            ELSE s.livre_le_plugin
        END AS livre_le,
        s.cree_le AS decouvert_le,
        COALESCE(s.expedie_le, s.expedie_webhook) AS expedie_le,
        s.pays,
        s.mode_relais,
        s.relais_depuis,
        s.retire_le
   FROM situe s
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
    cmd.pays,
    lower(COALESCE(cmd.mode_livraison, ''::text)) LIKE '%relais%' AS mode_relais,
    NULL::timestamp with time zone AS relais_depuis,
    NULL::timestamp with time zone AS retire_le
   FROM commandes cmd
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS livre_le
           FROM evenements_woo e
          WHERE e.commande_woo = cmd.id AND (e.payload ->> 'status'::text) = 'lpc_delivered'::text) liv ON true
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS expedie_le
           FROM evenements_woo e
          WHERE e.commande_woo = cmd.id AND (e.payload ->> 'status'::text) IN ('lpc_transit', 'completed')) exp ON true
  WHERE (cmd.statut = ANY (ARRAY['lpc_transit'::text, 'lpc_delivered'::text, 'lpc_anomaly'::text])
         OR (cmd.statut = 'completed'::text AND cmd.tracking IS NOT NULL))
    AND NOT (EXISTS ( SELECT 1
           FROM colis c2
          WHERE c2.commande_id = cmd.id));

COMMENT ON VIEW public.vue_colis IS
    'Tous les colis, tous transporteurs. etat : en_cours | relais (depose au point relais, pas retire, < 15 j) | livre (livre, ou retire du relais, ou depose depuis > 15 j) | anomalie | clos. Pour une commande Point relais, livre = retire : la tache de livraison (appel de bienvenue) part au retrait. Meme regle en JS : statut-commande.js, situerColis.';

COMMIT;

-- Verification
SELECT column_name FROM information_schema.columns
 WHERE table_name = 'vue_colis' AND column_name IN ('mode_relais', 'relais_depuis', 'retire_le');
SELECT has_column_privilege('crm_web', 'public.colis', 'retire_le', 'UPDATE') AS crm_web_retire;
