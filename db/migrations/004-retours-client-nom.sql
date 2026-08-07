-- =====================================================================
-- 004 — retours.client_nom : le nom en texte libre, sans fiche
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Ajoute une colonne a retours, NULLABLE, SANS DEFAUT :
--     client_nom  text  — le nom du client TEL QUE JAY LE TAPE, quand
--                         aucune fiche n'est rattachee. Rien d'autre.
--
-- POURQUOI
--   Constate a l'usage : la plupart des retours viennent de gens SANS
--   fiche (mesure sur les mails : ~6 % de rattachement seulement). Sans ce
--   champ, la colonne Client du tableau reste vide et Jay ne sait pas de
--   qui vient le colis.
--
-- EXCLUSIF AVEC client_id, PAR LE SERVEUR
--   Une fiche rattachee → client_id porte la verite, client_nom est NULL.
--   Pas de fiche → client_nom porte ce que Jay a tape, client_id est NULL.
--   Les DEUX peuvent etre NULL : un retour sans client ni nom reste legal.
--   Cette exclusivite est NORMALISEE par le serveur (la fiche gagne), pas
--   contrainte en base : l'appli est le seul ecrivain de cette table, meme
--   raisonnement que l'absence de CHECK sur statut (migration 003).
--
-- POURQUOI C'EST SUR SUR UNE TABLE EN PRODUCTION
--   ADD COLUMN sans defaut est une modification DU CATALOGUE SEUL : pas de
--   reecriture de table, pas de balayage, duree de l'ordre de la
--   milliseconde.
--
-- POURQUOI LE lock_timeout
--   Meme raison que les migrations 001 a 003 : ALTER TABLE demande un
--   ACCESS EXCLUSIVE, et une demande en attente bloque toutes les requetes
--   suivantes sur la table. Avec lock_timeout, l'instruction echoue au bout
--   de 3 secondes au lieu de faire la queue ; on reessaie une minute plus
--   tard.
--
-- REJOUABLE SANS EFFET : IF NOT EXISTS.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en tant que 'postgres'. Dans DBeaver, ou en psql.
--   SQL pur, aucune meta-commande : elle passe telle quelle dans DBeaver.
--
-- APRES
--   1. Verifier avec la requete de controle en fin de fichier.
--   2. db/schema.sql est mis a jour dans le meme commit que ce fichier.
--   3. db/grants.sql n'a PAS besoin d'etre rejoue : aucun objet n'est cree,
--      les droits de crm_web sur retours portent sur la table entiere.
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

ALTER TABLE public.retours ADD COLUMN IF NOT EXISTS client_nom text;

COMMIT;


-- ---------------------------------------------------------------------
-- Controle. A jouer apres, dans la meme session ou une autre.
--
-- attendu :
--   client_nom_presente = true
-- ---------------------------------------------------------------------
SELECT
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.retours'::regclass
               AND attname  = 'client_nom'
               AND NOT attisdropped)     AS client_nom_presente;
