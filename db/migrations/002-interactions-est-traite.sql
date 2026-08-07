-- =====================================================================
-- 002 — interactions.est_traite : l'etat « traite » d'un fil mail
-- =====================================================================
--
-- DEJA APPLIQUEE EN PRODUCTION le 07/08/2026, avant d'etre versee ici.
-- Ce fichier est la TRACE de ce qui a ete joue, au gabarit de la 001.
-- Elle est REJOUABLE SANS EFFET : IF NOT EXISTS sur la colonne, et
-- l'initialisation ne touche que les lignes encore a NULL.
--
-- CE QU'ELLE FAIT
--   Ajoute `est_traite boolean` a interactions, NULLABLE, SANS DEFAUT.
--   Puis initialise a false les lignes mail existantes. Rien d'autre.
--
-- POURQUOI
--   L'onglet Mails distingue les fils « a traiter » des fils « traites ».
--   GMAIL EST LA SOURCE DE VERITE, via le libelle crm-traite : c'est n8n qui
--   ecrit cette colonne depuis les labelIds du message, jamais l'appli —
--   meme partage que les colonnes de normalisation telephone.
--
--   EST_TRAITE EST UNE PROPRIETE DU FIL, PAS DU MESSAGE : n8n l'ecrit sur
--   TOUTES les lignes du gmail_thread_id. Un fil traite le reste apres une
--   reponse de Jay ; seule une reponse du client le remet a false, cote n8n
--   (retrait du libelle). Le serveur lit l'etat en bool_or sur le fil.
--
-- POURQUOI NULLABLE ET SANS DEFAUT
--   NULL = « jamais evalue par n8n » — distinct de false = « evalue, non
--   traite ». Utile pour deboguer l'ingestion. Le serveur fait
--   COALESCE(est_traite, false) : un NULL se lit comme « a traiter ».
--   Les lignes non-mail (appels, SMS, notes) restent a NULL pour toujours,
--   la colonne ne les concerne pas.
--
-- POURQUOI C'EST SUR SUR UNE TABLE EN PRODUCTION
--   ADD COLUMN sans defaut est une modification DU CATALOGUE SEUL : pas de
--   reecriture de table, pas de balayage. L'UPDATE d'initialisation, lui,
--   touche les lignes mail — quelques dizaines aujourd'hui — dans une seule
--   transaction courte. n8n peut continuer d'ecrire pendant ce temps.
--
-- POURQUOI LE lock_timeout
--   Meme raison que la 001 : ALTER TABLE demande un ACCESS EXCLUSIVE, et
--   une demande en attente bloque toutes les requetes suivantes sur la
--   table. Avec lock_timeout, l'instruction echoue au bout de 3 secondes au
--   lieu de faire la queue ; on reessaie une minute plus tard.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en tant que 'postgres'. Dans DBeaver, ou en psql.
--   SQL pur, aucune meta-commande : elle passe telle quelle dans DBeaver.
--
-- APRES
--   1. Verifier avec la requete de controle en fin de fichier.
--   2. db/schema.sql est mis a jour dans le meme commit que ce fichier —
--      la reference du depot resterait fausse sinon.
--   3. db/grants.sql n'a PAS besoin d'etre rejoue : aucun objet n'est cree,
--      le SELECT de crm_web sur interactions couvre la nouvelle colonne, et
--      c'est n8n (crm_app) qui l'ecrit.
-- =====================================================================


-- Garde-fou : cette migration n'a de sens que sur crm_cbdoo.
DO $$
BEGIN
    IF current_database() <> 'crm_cbdoo' THEN
        RAISE EXCEPTION
            'A jouer sur la base crm_cbdoo, pas sur "%". Rien n''a ete modifie.',
            current_database();
    END IF;
END
$$;


BEGIN;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.interactions ADD COLUMN IF NOT EXISTS est_traite boolean;

-- Initialisation des lignes mail existantes : « evaluees, non traitees ».
-- Le WHERE ... IS NULL rend le rejeu sans effet, et ne touche jamais un
-- etat deja pose par n8n.
UPDATE public.interactions
   SET est_traite = false
 WHERE type IN ('mail_recu', 'mail_envoye')
   AND est_traite IS NULL;

COMMIT;


-- ---------------------------------------------------------------------
-- Controle. A jouer apres, dans la meme session ou une autre.
--
-- attendu :
--   colonne_presente     = true
--   mails_sans_etat      = 0
--   non_mails_avec_etat  = 0
-- ---------------------------------------------------------------------
SELECT
    EXISTS (SELECT 1
              FROM pg_attribute
             WHERE attrelid = 'public.interactions'::regclass
               AND attname  = 'est_traite'
               AND NOT attisdropped)                              AS colonne_presente,
    (SELECT count(*) FROM public.interactions
      WHERE type IN ('mail_recu', 'mail_envoye')
        AND est_traite IS NULL)                                   AS mails_sans_etat,
    (SELECT count(*) FROM public.interactions
      WHERE type NOT IN ('mail_recu', 'mail_envoye')
        AND est_traite IS NOT NULL)                               AS non_mails_avec_etat;
