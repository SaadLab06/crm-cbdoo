-- =====================================================================
-- 031 — Colissimo en point de retrait : livre = RETIRE, le depot est un
--       evenement a part (correctif du 05/10/2026 au soir, partie B)
-- =====================================================================
--
-- CE QUE LA 030 SUPPOSAIT, ET QUI EST FAUX
--   « Colissimo : sur une commande Point relais, livre = depose au
--   relais. » Verifie par Karol sur trois colis relais reels (laposte.fr,
--   05/10/2026) : chez Colissimo, « Votre colis est livre » (titre « Votre
--   Colissimo a ete retire ») est le RETRAIT par le client. Le depot est
--   un evenement distinct, plus tot : « Votre Colissimo vous attend dans
--   votre point de retrait » (CG037244638FR : au relais 10:41, retire
--   13:27, webhook lpc_delivered 14:33). Le webhook lpc_delivered arrive
--   donc APRES le retrait, jamais au depot.
--
-- CE QUE FAIT CETTE MIGRATION
--   1. colis.relais_depuis : la date du depot au point de retrait, LUE
--      DANS LA TIMELINE Colissimo par le rattrapage n8n (evenement « vous
--      attend dans votre point de retrait »). Chronopost et GLS n'en ont
--      pas besoin : la vue le lit dans dernier_code (AB, DELIVEREDPS).
--   2. vue_colis, Colissimo :
--        - la ligne dit livre, ou le plugin dit lpc_delivered, ou la
--          commande est confirmee          -> 'livre', retire_le = cette
--          date (timeline si le rattrapage l'a lue, sinon le webhook)
--        - relais_depuis pose et pas livre -> 'relais' (moins de 14 j)
--        - relais_depuis depuis 14 j+      -> 'livre', tenu pour retire
--      Plus jamais 'relais' sur un lpc_delivered.
--   3. vue_colis.mode_relais, Colissimo : la meta LPC
--      `lpc_forced_shipping_address_on_relay` (posee par le plugin quand
--      le client a choisi un point de retrait — 27 677 occurrences dans
--      evenements_woo le 05/10) OU le libelle « relais » du mode de
--      livraison. La meta ne depend pas du nom de la methode d'expedition
--      dans Woo ; le libelle reste pour les commandes dont les webhooks
--      sont purges (35 j). Chronopost / GLS : le libelle, comme avant.
--   4. Le delai « tenu pour retire » passe de 15 a 14 jours (delai reel de
--      garde en relais commercant Colissimo ; 5 j en consigne Pickup —
--      indistinguable dans nos donnees). Meme valeur dans
--      config-metier.js (JOURS_RELAIS_NON_CONFIRME).
--   5. vue_colis.retire_le dit desormais TOUT retrait connu : le clic de
--      Jay, RI Chronopost, livre Colissimo sur une commande relais.
--      LA MEME REGLE VIT EN JAVASCRIPT (statut-commande.js, situerColis).
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/031-colissimo-relais-retrait.sql
--   Apres la 030. crm_app (n8n) ecrit relais_depuis : il a UPDATE sur la
--   table entiere, rien a accorder. crm_web ne touche pas a la colonne.
-- =====================================================================

BEGIN;

-- 1. Le depot au point de retrait, lu dans la timeline Colissimo.
ALTER TABLE public.colis ADD COLUMN IF NOT EXISTS relais_depuis timestamptz;
COMMENT ON COLUMN public.colis.relais_depuis IS
    'Colissimo : date de l''evenement « Votre Colissimo vous attend dans votre point de retrait » de la timeline (rattrapage n8n). Posee une fois, jamais reecrite. Chronopost / GLS : NULL, la vue lit dernier_code (AB, DELIVEREDPS).';

-- 2. La vue.
CREATE OR REPLACE VIEW public.vue_colis AS
 WITH base AS (
     SELECT c.*,
            cmd.client_id, cmd.numero_affiche, cmd.pays,
            cmd.statut AS statut_woo, cmd.livre_confirme_le, cmd.mode_livraison,
            -- Point relais : le libelle du mode de livraison, ou — Colissimo —
            -- la meta LPC posee par le plugin quand le client a choisi un
            -- point de retrait (031).
            (lower(COALESCE(cmd.mode_livraison, ''::text)) LIKE '%relais%'
             OR (c.transporteur = 'colissimo'::text AND rel.relais)) AS mode_relais,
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
       LEFT JOIN LATERAL ( SELECT EXISTS (
                SELECT 1 FROM evenements_woo e
                 WHERE c.transporteur = 'colissimo'::text
                   AND e.commande_woo = cmd.id
                   AND COALESCE(lower(trim(jsonb_path_query_first(e.payload,
                           '$.meta_data[*] ? (@.key == "lpc_forced_shipping_address_on_relay").value') #>> '{}')), '')
                       NOT IN ('', '0', 'false', 'no', 'null')) AS relais) rel ON true
 ), situe AS (
     SELECT b.*,
            -- Le depot au point relais, par transporteur.
            CASE
                WHEN b.transporteur = 'chronopost'::text AND upper(b.dernier_code) = 'AB'::text
                    THEN COALESCE(b.dernier_evenement_le, b.maj_le)
                WHEN b.transporteur = 'gls'::text AND upper(b.dernier_code) = 'DELIVEREDPS'::text
                    THEN COALESCE(b.livre_le, b.dernier_evenement_le, b.maj_le)
                -- Colissimo (031) : la date lue dans la timeline, et rien
                -- d'autre — jamais la date de livraison, qui est le retrait.
                WHEN b.transporteur = 'colissimo'::text THEN b.relais_depuis
            END AS depose_le,
            -- Colissimo dit livre : la ligne (rattrapage), le plugin
            -- (lpc_delivered) ou la confirmation. Jamais une ligne close ni
            -- en anomalie.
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
 ), connu AS (
     SELECT s.*,
            -- Le retrait CONNU, toutes sources : le clic de Jay, RI
            -- Chronopost, livre Colissimo sur une commande relais (031 : chez
            -- Colissimo, livre EST le retrait).
            CASE
                WHEN s.retire_le IS NOT NULL THEN s.retire_le
                WHEN s.transporteur = 'chronopost'::text AND upper(s.dernier_code) = 'RI'::text
                    THEN COALESCE(s.livre_le, s.dernier_evenement_le, s.maj_le)
                WHEN s.transporteur = 'colissimo'::text AND s.statut_plugin = 'livre'::text
                     AND (s.mode_relais OR s.depose_le IS NOT NULL)
                    THEN COALESCE(s.livre_le_plugin, s.maj_le)
            END AS retrait_le
       FROM situe s
 )
 SELECT s.commande_id,
        s.client_id,
        s.numero_affiche,
        s.transporteur,
        s.numero_suivi,
        CASE
            -- Retire (toutes sources) : livre.
            WHEN s.retrait_le IS NOT NULL THEN 'livre'::text
            -- Colissimo livre (domicile, ou relais sans date de depot) :
            -- livre, avant tout test relais.
            WHEN s.transporteur = 'colissimo'::text AND s.statut_plugin = 'livre'::text THEN 'livre'::text
            -- Au relais : moins de 14 jours -> relais ; au-dela, tenu pour
            -- retire (le CRM dit « non confirmé »).
            WHEN s.depose_le IS NOT NULL AND s.depose_le > now() - interval '14 days' THEN 'relais'::text
            WHEN s.depose_le IS NOT NULL THEN 'livre'::text
            ELSE s.statut_plugin
        END AS etat,
        s.dernier_code,
        s.dernier_label,
        s.dernier_evenement_le,
        CASE
            WHEN s.retrait_le IS NOT NULL THEN s.retrait_le
            WHEN s.transporteur = 'colissimo'::text AND s.statut_plugin = 'livre'::text THEN s.livre_le_plugin
            WHEN s.depose_le IS NOT NULL AND s.depose_le <= now() - interval '14 days' THEN s.depose_le
            -- Au relais : pas de date de livraison tant que le client n'a
            -- pas retire (la tache de livraison n'a rien a lire).
            WHEN s.depose_le IS NOT NULL THEN NULL
            ELSE s.livre_le_plugin
        END AS livre_le,
        s.cree_le AS decouvert_le,
        COALESCE(s.expedie_le, s.expedie_webhook) AS expedie_le,
        s.pays,
        s.mode_relais,
        s.depose_le AS relais_depuis,
        s.retrait_le AS retire_le
   FROM connu s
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
    (lower(COALESCE(cmd.mode_livraison, ''::text)) LIKE '%relais%' OR rel.relais) AS mode_relais,
    NULL::timestamp with time zone AS relais_depuis,
    -- Sans ligne colis, le retrait connu d'une commande relais est la
    -- livraison dite par le plugin (= le retrait chez Colissimo).
    CASE WHEN (lower(COALESCE(cmd.mode_livraison, ''::text)) LIKE '%relais%' OR rel.relais)
         THEN COALESCE(cmd.livre_confirme_le, liv.livre_le) END AS retire_le
   FROM commandes cmd
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS livre_le
           FROM evenements_woo e
          WHERE e.commande_woo = cmd.id AND (e.payload ->> 'status'::text) = 'lpc_delivered'::text) liv ON true
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS expedie_le
           FROM evenements_woo e
          WHERE e.commande_woo = cmd.id AND (e.payload ->> 'status'::text) IN ('lpc_transit', 'completed')) exp ON true
     LEFT JOIN LATERAL ( SELECT EXISTS (
            SELECT 1 FROM evenements_woo e
             WHERE e.commande_woo = cmd.id
               AND COALESCE(lower(trim(jsonb_path_query_first(e.payload,
                       '$.meta_data[*] ? (@.key == "lpc_forced_shipping_address_on_relay").value') #>> '{}')), '')
                   NOT IN ('', '0', 'false', 'no', 'null')) AS relais) rel ON true
  WHERE (cmd.statut = ANY (ARRAY['lpc_transit'::text, 'lpc_delivered'::text, 'lpc_anomaly'::text])
         OR (cmd.statut = 'completed'::text AND cmd.tracking IS NOT NULL))
    AND NOT (EXISTS ( SELECT 1
           FROM colis c2
          WHERE c2.commande_id = cmd.id));

COMMENT ON VIEW public.vue_colis IS
    'Tous les colis, tous transporteurs. etat : en_cours | relais (depose au point relais, pas retire, < 14 j) | livre (livre, ou retire du relais, ou depose depuis 14 j+) | anomalie | clos. Point relais : livre = retire, la tache de livraison (appel de bienvenue) part au retrait. Colissimo (031) : livre / lpc_delivered EST le retrait ; le depot vient de colis.relais_depuis (timeline). Meme regle en JS : statut-commande.js, situerColis.';

COMMIT;

-- Verification
SELECT column_name FROM information_schema.columns
 WHERE table_name = 'colis' AND column_name = 'relais_depuis';
SELECT pg_get_viewdef('public.vue_colis'::regclass) ILIKE '%lpc_forced_shipping_address_on_relay%' AS vue_031;
