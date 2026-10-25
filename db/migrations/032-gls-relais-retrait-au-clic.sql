-- =====================================================================
-- 032 — GLS en point relais : DELIVEREDPS = depot, le retrait n'est connu
--       que par le clic « Retiré » (25/10/2026)
-- =====================================================================
--
-- LA REGLE (Karol, 25/10/2026)
--   On ne sait pas si le statut GLS DELIVEREDPS (« delivered to
--   ParcelShop ») est le depot au relais ou le retrait par le client. On
--   tranche : DELIVEREDPS = DEPOT (vue_colis.relais_depuis). Le retrait
--   GLS n'est connu que par le clic « Retiré » de Jay (colis.retire_le).
--   L'appel de bienvenue d'une commande GLS relais part au clic, JAMAIS a
--   DELIVEREDPS. Chronopost inchange (AB = depot, RI = retrait), Colissimo
--   inchange (031).
--
-- CE QUI EST DEJA VRAI AVANT CETTE MIGRATION (030 / 031)
--   Au relais (moins de 14 j), la vue dit 'relais' avec livre_le NULL, et
--   au clic 'livre' avec livre_le = la date du clic : la tache de livraison
--   part au clic.
--
-- LE TROU QUE CETTE MIGRATION BOUCHE
--   A 14 jours sans clic, la vue disait 'livre' (« tenu pour retire »,
--   badge « non confirmé ») avec livre_le = LA DATE DU DELIVEREDPS. La
--   tache de livraison ne la prenait pas, mais SEULEMENT parce que son
--   garde-fou de fraicheur (livre_le > now() - 7 days) l'ecartait : un
--   reglage de fraicheur change un jour, et l'appel partait sur la date du
--   depot. Desormais, pour GLS, livre_le reste NULL tant que Jay n'a pas
--   clique — y compris apres 14 jours. L'etat ne change pas ('relais'
--   avant 14 j, 'livre' « non confirmé » apres) : seul livre_le change.
--   Un colis GLS jamais clique reste couvert par le filet J+7 de l'appel
--   de bienvenue (infra/n8n-appel-nouveau-client.md).
--
--   MEME REGLE EN JAVASCRIPT : statut-commande.js, situerColis.
--
-- CE QUE CETTE MIGRATION NE FAIT PAS
--   Elle ne touche ni la table colis, ni le polling GLS (n8n), qui continue
--   de poser statut 'livre' + livre_le a DELIVEREDPS et d'arreter d'interroger
--   le colis : la vue lit ce DELIVEREDPS comme le depot (dernier_code).
--   Aucune colonne ajoutee ou retiree : CREATE OR REPLACE VIEW, meme liste
--   de colonnes que la 031, aucun GRANT a rejouer.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/032-gls-relais-retrait-au-clic.sql
--   APRES la 031 (elle reprend sa vue). Rejouable.
-- =====================================================================

BEGIN;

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
            -- GLS (032, 25/10/2026) : DELIVEREDPS est le DEPOT au relais ; le
            -- retrait GLS n'est connu QUE par le clic « Retiré » de Jay
            -- (retrait_le, premiere branche). Sans clic, jamais de date de
            -- livraison — pas meme « tenu pour retire » a 14 j. La tache de
            -- livraison (appel de bienvenue) ne part que sur livre_le : pour
            -- GLS, elle part donc au clic et jamais a DELIVEREDPS.
            WHEN s.transporteur = 'gls'::text AND s.depose_le IS NOT NULL THEN NULL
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
    'Tous les colis, tous transporteurs. etat : en_cours | relais (depose au point relais, pas retire, < 14 j) | livre (livre, ou retire du relais, ou depose depuis 14 j+) | anomalie | clos. Point relais : livre = retire, la tache de livraison (appel de bienvenue) part au retrait. Colissimo (031) : livre / lpc_delivered EST le retrait ; le depot vient de colis.relais_depuis (timeline). GLS (032) : DELIVEREDPS = depot ; le retrait n''est connu que par le clic Retire (retire_le), livre_le reste NULL sans clic, meme apres 14 j. Meme regle en JS : statut-commande.js, situerColis.';

COMMIT;

-- Verification : rend true.
SELECT obj_description('public.vue_colis'::regclass, 'pg_class') ILIKE '%GLS (032)%' AS vue_032;

-- Controle : aucun colis GLS sans clic ne porte de date de livraison
-- dans la vue (rend 0).
SELECT count(*) AS gls_depot_avec_livre_le
  FROM vue_colis
 WHERE transporteur = 'gls' AND relais_depuis IS NOT NULL
   AND retire_le IS NULL AND livre_le IS NOT NULL;
