-- =====================================================================
-- Quelles migrations sont appliquees sur CETTE base ? — lecture seule
-- =====================================================================
-- OU LE JOUER
--   Sur crm_cbdoo, en 'postgres', dans DBeaver (ou psql). SQL pur, aucune
--   ecriture. Une ligne par migration, `appliquee` = t / f.
--
-- POURQUOI CE FICHIER
--   Le depot ne tient pas de table de migrations : chacune se joue a la
--   main, et l'historique de ce qui a ete joue n'existe que dans la base.
--   Le 23/09/2026, la production n'avait jamais recu le travail de Saad
--   (le clone du VPS tirait un ancien depot) : avant de deployer, il faut
--   savoir ou en est la base, pas le supposer.
--
-- COMMENT IL DECIDE
--   Chaque migration laisse une TRACE structurelle (colonne, table, droit).
--   C'est cette trace qui est testee, pas un compteur. La 015 n'a pas de
--   trace testable sans lire le texte du COMMENT : on compare le texte.
-- =====================================================================

SELECT m.numero, m.objet,
       m.appliquee,
       CASE WHEN m.appliquee THEN '' ELSE 'A JOUER : db/migrations/' || m.fichier END AS action
  FROM (VALUES
    ('008', 'table colis + vue_colis', '008-colis-et-unicite-bienvenue.sql',
        to_regclass('public.colis') IS NOT NULL),
    ('009', 'vue_colis.expedie_le', '009-vue-colis-expedie-le.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'vue_colis' AND column_name = 'expedie_le')),
    ('010', 'commandes.pays', '010-commandes-pays.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'commandes' AND column_name = 'pays')),
    ('011', 'commandes.livre_confirme_le', '011-colissimo-livraison-confirmee.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'commandes' AND column_name = 'livre_confirme_le')),
    ('012', 'commandes.livre_confirme_erreur', '012-colissimo-erreur-terminale.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'commandes' AND column_name = 'livre_confirme_erreur')),
    ('013', 'interactions.qualif_ressenti', '013-qualif-ressenti.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'interactions' AND column_name = 'qualif_ressenti')),
    ('014', 'commandes.suivi_ecarte_le + UPDATE colonne', '014-commandes-suivi-ecarte.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'commandes' AND column_name = 'suivi_ecarte_le')
        AND has_column_privilege('crm_web', 'public.commandes', 'suivi_ecarte_le', 'UPDATE')),
    ('015', 'COMMENT corrige sur livre_confirme_verifie_le', '015-verifie-le-comment.sql',
        col_description('public.commandes'::regclass,
            (SELECT attnum FROM pg_attribute WHERE attrelid = 'public.commandes'::regclass
              AND attname = 'livre_confirme_verifie_le')) ILIKE '%POSEE DES QUE L''API A REPONDU%'),
    ('016', 'crm_web ecrit lignes_commande (Saad, 21/09)', '016-modifier-commande-droits.sql',
        has_table_privilege('crm_web', 'public.lignes_commande', 'INSERT')
        AND has_table_privilege('crm_web', 'public.lignes_commande', 'DELETE')
        AND has_sequence_privilege('crm_web', 'public.lignes_commande_id_seq', 'USAGE')),
    ('017', 'table mouvements_sav (Stock SAV)', '017-mouvements-sav.sql',
        to_regclass('public.mouvements_sav') IS NOT NULL),
    ('018', 'commandes : UPDATE colonne, plus de table', '018-commandes-update-colonnes.sql',
        has_column_privilege('crm_web', 'public.commandes', 'total_cts', 'UPDATE')
        AND has_column_privilege('crm_web', 'public.commandes', 'maj_le', 'UPDATE')
        AND NOT has_table_privilege('crm_web', 'public.commandes', 'UPDATE')),
    ('019', 'tables commandes_crm + journal_actions (validation, historique)', '019-commandes-crm-journal.sql',
        to_regclass('public.commandes_crm') IS NOT NULL
        AND to_regclass('public.journal_actions') IS NOT NULL),
    ('020', 'table notes_commande (notes de commande, lot D)', '020-notes-commande.sql',
        to_regclass('public.notes_commande') IS NOT NULL),
    ('021', 'vue_colis prend lpc_anomaly (etat anomalie)', '021-vue-colis-anomalie.sql',
        pg_get_viewdef('public.vue_colis'::regclass) ILIKE '%lpc_anomaly%'),
    ('022', 'taches.statut accepte archivee + archivage des vieilles taches', '022-archivage-taches.sql',
        EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'taches_statut_check'
                   AND pg_get_constraintdef(oid) ILIKE '%archivee%')),
    ('023', 'rattrapages_statut + passages_rattrapage (trace du rattrapage des statuts Woo)', '023-rattrapages-statut.sql',
        to_regclass('public.rattrapages_statut') IS NOT NULL
        AND to_regclass('public.passages_rattrapage') IS NOT NULL),
    ('024', 'colis : dernier incident transporteur (incident_code, incident_label, incident_le)', '024-colis-dernier-incident.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'colis' AND column_name = 'incident_code')),
    ('025', 'commandes.primo_verifie_le / primo_motif + table exclusions_bienvenue', '025-primo-verifie-exclusions-bienvenue.sql',
        to_regclass('public.exclusions_bienvenue') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'commandes' AND column_name = 'primo_verifie_le')),
    ('026', 'notes_commande.statut_crm (regle stock / statut)', '026-notes-commande-statut-crm.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'notes_commande' AND column_name = 'statut_crm')),
    ('027', 'notes_commande.genre / avant (remplacement de la note client)', '027-notes-commande-remplacement.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'notes_commande' AND column_name = 'genre')),
    ('028', 'renvois.uuid / lignes, retours.lignes / recu_le, mouvements_sav.renvoi_id / retour_id', '028-renvois-retours-stock.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'mouvements_sav' AND column_name = 'renvoi_id')),
    ('029', 'colis : transporteur colissimo, expedie_le ; vue_colis (completed avec tracking)', '029-colis-colissimo.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'colis' AND column_name = 'expedie_le')),
    ('030', 'colis.retire_le / retire_par, taches.colis_id, vue_colis etat relais (point relais)', '030-colis-point-relais.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'colis' AND column_name = 'retire_le')),
    ('031', 'colis.relais_depuis (depot Colissimo lu dans la timeline), vue_colis : livre Colissimo = retire, meta relais LPC, 14 j', '031-colissimo-relais-retrait.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'colis' AND column_name = 'relais_depuis')
        AND pg_get_viewdef('public.vue_colis'::regclass) ILIKE '%lpc_forced_shipping_address_on_relay%'),
    ('032', 'vue_colis : GLS DELIVEREDPS = depot, livre_le seulement au clic « Retiré »', '032-gls-relais-retrait-au-clic.sql',
        obj_description('public.vue_colis'::regclass, 'pg_class') ILIKE '%GLS (032)%'),
    ('033', 'tables exports_poste + exports_poste_commandes (bac et numero d''export du poste)', '033-exports-poste.sql',
        to_regclass('public.exports_poste') IS NOT NULL),
    ('034', 'retours.lumecav_* + table retours_photos (retours photographies a LUMECAV)', '034-retours-lumecav.sql',
        to_regclass('public.retours_photos') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'retours' AND column_name = 'lumecav_retour')),
    ('035', 'mouvements_sav.lumecav_le / lumecav_erreur (lignes de stock envoyees au CRM LUMECAV)', '035-mouvements-sav-lumecav.sql',
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'mouvements_sav' AND column_name = 'lumecav_le')),
    ('037', 'table renvois_etiquettes (etiquette transporteur d''un renvoi, imprimee par le poste)', '037-renvois-etiquettes.sql',
        to_regclass('public.renvois_etiquettes') IS NOT NULL)
  ) AS m (numero, objet, fichier, appliquee)
 ORDER BY m.numero;

-- La base Stock existe-t-elle sur ce serveur ? (se joue depuis n'importe
-- quelle base : pg_database est global)
SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'stock_cbdoo') AS base_stock_creee,
       EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stock_app')     AS role_stock_app,
       EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stock_lecture') AS role_stock_lecture;
