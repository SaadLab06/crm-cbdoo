-- =====================================================================
-- 021 — vue_colis : les commandes Colissimo en `lpc_anomaly` y entrent
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   CREATE OR REPLACE VIEW vue_colis, avec UN changement dans la branche
--   Colissimo : le statut `lpc_anomaly` est desormais pris, avec
--   etat = 'anomalie' (la valeur que la table colis utilise deja pour
--   GLS NOTDELIVERED). Aucune colonne ne change, aucune table n'est
--   touchee. Les GRANT de la vue sont conserves par CREATE OR REPLACE.
--
-- POURQUOI ELLE EXISTE
--   Lot E du 24/09/2026 : l'onglet Transporteur doit montrer un colis
--   Colissimo en anomalie en « Incident ». Or vue_colis ne retenait que
--   lpc_transit et lpc_delivered (migration 008) : une commande passee
--   en lpc_anomaly DISPARAISSAIT de la vue, donc de l'ecran — le pire
--   moment pour ne plus la voir. Le slug est confirme par Karol le
--   24/09/2026 (brief, C1).
--
-- CE QUI NE CHANGE PAS POUR N8N
--   - n8n-tache-livraison lit `etat = 'livre'` : une anomalie n'est pas
--     une livraison, rien ne bouge.
--   - n8n-colissimo-rattrapage lit `etat = 'en_cours'` : une anomalie
--     n'est plus interrogee par l'API timelineCompany. C'est voulu : le
--     plugin LPC a deja dit ce qu'il savait. Si Colissimo finit par la
--     livrer, le webhook lpc_delivered la fera passer en 'livre' comme
--     avant.
--   - n8n-colis-decouverte n'utilise pas la vue.
--
-- La definition est celle de db/schema.sql (etat au 21/08/2026, apres
-- les migrations 008 a 011), recopiee INTEGRALEMENT : un CREATE OR
-- REPLACE VIEW doit rendre les memes colonnes dans le meme ordre.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/021-vue-colis-anomalie.sql
--   grants.sql n'a pas besoin d'etre rejoue (aucun objet nouveau), mais
--   le rejouer ne fait rien de mal.
-- =====================================================================

BEGIN;

CREATE OR REPLACE VIEW public.vue_colis AS
 SELECT c.commande_id,
    cmd.client_id,
    cmd.numero_affiche,
    c.transporteur,
    c.numero_suivi,
    c.statut AS etat,
    c.dernier_code,
    c.dernier_label,
    c.dernier_evenement_le,
    c.livre_le,
    c.cree_le AS decouvert_le,
    exp.expedie_le,
    cmd.pays
   FROM ((public.colis c
     JOIN public.commandes cmd ON ((cmd.id = c.commande_id)))
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS expedie_le
           FROM public.evenements_woo e
          WHERE ((e.commande_woo = cmd.id) AND ((e.payload ->> 'status'::text) = 'completed'::text))) exp ON (true))
UNION ALL
 SELECT cmd.id AS commande_id,
    cmd.client_id,
    cmd.numero_affiche,
    'colissimo'::text AS transporteur,
    NULL::text AS numero_suivi,
        CASE
            WHEN ((cmd.statut = 'lpc_delivered'::text) OR (cmd.livre_confirme_le IS NOT NULL)) THEN 'livre'::text
            -- 021 : l'anomalie signalee par le plugin LPC, meme valeur que
            -- colis.statut pour GLS NOTDELIVERED.
            WHEN (cmd.statut = 'lpc_anomaly'::text) THEN 'anomalie'::text
            ELSE 'en_cours'::text
        END AS etat,
    NULL::text AS dernier_code,
    NULL::text AS dernier_label,
    NULL::timestamp with time zone AS dernier_evenement_le,
    COALESCE(cmd.livre_confirme_le, liv.livre_le) AS livre_le,
    NULL::timestamp with time zone AS decouvert_le,
    exp.expedie_le,
    cmd.pays
   FROM ((public.commandes cmd
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS livre_le
           FROM public.evenements_woo e
          WHERE ((e.commande_woo = cmd.id) AND ((e.payload ->> 'status'::text) = 'lpc_delivered'::text))) liv ON (true))
     LEFT JOIN LATERAL ( SELECT min(e.recu_le) AS expedie_le
           FROM public.evenements_woo e
          WHERE ((e.commande_woo = cmd.id) AND ((e.payload ->> 'status'::text) = 'lpc_transit'::text))) exp ON (true))
  WHERE ((cmd.statut = ANY (ARRAY['lpc_transit'::text, 'lpc_delivered'::text, 'lpc_anomaly'::text])) AND (NOT (EXISTS ( SELECT 1
           FROM public.colis c2
          WHERE (c2.commande_id = cmd.id)))));

COMMENT ON VIEW public.vue_colis IS 'Tous les colis, tous les etats, les trois transporteurs. Une ligne = un colis (une commande peut en avoir plusieurs : dedoublonner par commande_id avant d''inserer une tache). livre_le est exact cote Chronopost/GLS (non nul, garanti par CHECK) ; cote Colissimo c''est l''horodatage du premier webhook lpc_delivered. Ne jamais borner l''historique sur livre_le : borner sur commandes.date_commande. expedie_le (009) = premier webhook ou la commande prend son statut d''expedition : completed pour Chronopost/GLS, lpc_transit pour Colissimo. pays (010) = ISO-2, copie UNE FOIS dans commandes.pays, donc IMMUNISE contre la purge — contrairement a livre_le et expedie_le, RECALCULES depuis evenements_woo que backup_crm.sh purge a 30 jours et qui repassent a NULL au 31e jour. decouvert_le est l''heure ou le CRM a vu le numero, PAS l''heure d''expedition, et il N''EST PAS DESTINE A L''AFFICHAGE. transporteur vaut ici 3 valeurs, contre 2 dans la table colis. 021 : une commande Colissimo en lpc_anomaly entre dans la vue avec etat = anomalie.';

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup. Attendu : t (la vue accepte
-- lpc_anomaly), et crm_web lit toujours la vue : t.
-- ---------------------------------------------------------------------
SELECT pg_get_viewdef('public.vue_colis'::regclass) ILIKE '%lpc_anomaly%' AS prend_anomalie,
       has_table_privilege('crm_web', 'public.vue_colis', 'SELECT') AS crm_web_lit;
