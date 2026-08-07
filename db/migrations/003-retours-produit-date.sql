-- =====================================================================
-- 003 — retours.produit et retours.date_retour : l'onglet Retours
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Ajoute deux colonnes a retours, NULLABLES, SANS DEFAUT :
--     produit      text  — description libre du contenu du retour. Jay y
--                          ecrit aussi les poids (« 4g Greekush + 2g SRH »).
--     date_retour  date  — la date de retour SAISIE PAR JAY. cree_le reste
--                          l'horodatage technique de creation de la ligne ;
--                          les deux ne se confondent pas, et c'est
--                          date_retour qui trie le tableau.
--   Rien d'autre.
--
-- POURQUOI
--   L'onglet Retours est un tableau saisi entierement a la main par Jay :
--   aucune API transporteur, aucun workflow n8n. La table existait depuis le
--   debut du schema mais sans ces deux colonnes, et rien ne l'a jamais
--   remplie automatiquement.
--
-- POURQUOI NULLABLES EN BASE ET EXIGEES PAR LE SERVEUR
--   Un NOT NULL echouerait s'il existe des lignes anterieures ; l'etat reel
--   de la table ne se verifie pas depuis le depot. C'est donc le serveur qui
--   exige produit et date_retour A LA CREATION, et l'affichage tolere un
--   NULL sur les lignes anterieures (tri en NULLS LAST).
--
-- STATUTS — PAS DE CHECK, ET C'EST DELIBERE
--   La liste fermee (« Retour programmé », « En transit retour »,
--   « Reçu à l'entrepôt », « Jamais reçu ») est tenue en liste blanche par
--   le serveur, seul ecrivain de cette table. Un CHECK poserait le risque
--   d'echouer sur des statuts existants invisibles depuis le depot, pour un
--   gain nul tant qu'aucun autre ecrivain n'existe.
--
-- POURQUOI C'EST SUR SUR UNE TABLE EN PRODUCTION
--   ADD COLUMN sans defaut est une modification DU CATALOGUE SEUL : pas de
--   reecriture de table, pas de balayage, duree de l'ordre de la
--   milliseconde. Rien n'ecrit dans cette table aujourd'hui.
--
-- POURQUOI LE lock_timeout
--   Meme raison que les migrations 001 et 002 : ALTER TABLE demande un
--   ACCESS EXCLUSIVE, et une demande en attente bloque toutes les requetes
--   suivantes sur la table. Avec lock_timeout, l'instruction echoue au bout
--   de 3 secondes au lieu de faire la queue ; on reessaie une minute plus
--   tard.
--
-- REJOUABLE SANS EFFET : IF NOT EXISTS sur les deux colonnes.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en tant que 'postgres'. Dans DBeaver, ou en psql.
--   SQL pur, aucune meta-commande : elle passe telle quelle dans DBeaver.
--
-- APRES
--   1. Verifier avec la requete de controle en fin de fichier.
--   2. db/schema.sql est mis a jour dans le meme commit que ce fichier.
--   3. REJOUER db/grants.sql : ce lot y ajoute les droits de crm_web sur
--      retours (INSERT, UPDATE, DELETE) et sa sequence. Sans rejeu, l'ecran
--      Retours lira mais ne pourra rien ecrire.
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

ALTER TABLE public.retours ADD COLUMN IF NOT EXISTS produit text;
ALTER TABLE public.retours ADD COLUMN IF NOT EXISTS date_retour date;

COMMIT;


-- ---------------------------------------------------------------------
-- Controle. A jouer apres, dans la meme session ou une autre.
--
-- attendu :
--   produit_presente      = true
--   date_retour_presente  = true
-- ---------------------------------------------------------------------
SELECT
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.retours'::regclass
               AND attname  = 'produit'
               AND NOT attisdropped)     AS produit_presente,
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.retours'::regclass
               AND attname  = 'date_retour'
               AND NOT attisdropped)     AS date_retour_presente;
