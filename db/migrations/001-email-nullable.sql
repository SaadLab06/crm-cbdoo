-- =====================================================================
-- 001 — clients.email devient NULLABLE
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   Retire la contrainte NOT NULL de clients.email. Rien d'autre.
--   L'index unique clients_email_key RESTE EN PLACE.
--
-- POURQUOI
--   Jay doit pouvoir creer une fiche depuis le telephone, en cours d'appel,
--   quand il apprend le nom de quelqu'un qui n'est pas en base. Il n'aura pas
--   son adresse a ce moment-la. Sans cette migration, il ne peut noter qu'un
--   numero brut et perd l'information des qu'il raccroche.
--
--   Le vrai gain sort de l'appli : identifier_appelant(text) cherche
--   `clients WHERE telephone = ...`. Une fiche creee ici fait apparaitre le
--   NOM DANS LA NOTIFICATION TASKER sur le telephone de Jay au prochain appel.
--
-- POURQUOI C'EST SUR SUR UNE TABLE EN PRODUCTION
--   ALTER TABLE ... DROP NOT NULL est une modification DU CATALOGUE SEUL :
--   pas de reecriture de table, pas de balayage, pas de reconstruction
--   d'index. La duree est de l'ordre de la milliseconde quel que soit le
--   nombre de lignes. n8n peut continuer d'ecrire pendant ce temps.
--	
--   PLUSIEURS NULL SONT AUTORISES DANS UN INDEX UNIQUE en PostgreSQL : deux
--   NULL ne sont pas egaux. clients_email_key tolere donc autant de fiches
--   sans adresse qu'on veut, et continue d'interdire deux fois la meme
--   adresse reelle.
--
-- POURQUOI LE lock_timeout
--   Le seul risque n'est pas la duree, c'est le VERROU. ALTER TABLE demande
--   un ACCESS EXCLUSIVE, et une demande de ce verrou BLOQUE TOUTES LES
--   REQUETES SUIVANTES sur la table pendant qu'elle attend. Si une
--   transaction longue est en cours, on obtient un embouteillage — cause par
--   l'attente, pas par la migration.
--   Avec lock_timeout, l'instruction ECHOUE au bout de 3 secondes au lieu de
--   faire la queue. On reessaie une minute plus tard, et rien n'a bloque.
--   SET LOCAL : le reglage meurt avec la transaction, la session n'est pas
--   modifiee au-dela.
--
-- ======================= NON REVERSIBLE ==============================
--   Le retour arriere est `ALTER TABLE clients ALTER COLUMN email SET NOT
--   NULL`, et il n'est possible QUE TANT QU'AUCUNE LIGNE N'EST A NULL.
--
--   DES LA PREMIERE FICHE CREEE SANS ADRESSE, revenir en arriere exige de
--   remplir ou de supprimer ces lignes — et l'appli n'a aucun droit DELETE.
--   Ce n'est donc pas un aller-retour libre : c'est une decision qu'on prend
--   une fois.
-- =====================================================================
--
-- OU LA JOUER
--   Sur crm_cbdoo, en tant que 'postgres'. Dans DBeaver, ou en psql.
--   SQL pur, aucune meta-commande : elle passe telle quelle dans DBeaver.
--
-- APRES
--   1. Verifier avec la requete de controle en fin de fichier.
--   2. Redumper db/schema.sql — la reference du depot devient fausse sinon.
--      La procedure est dans le message d'accompagnement.
--   3. db/grants.sql n'a PAS besoin d'etre rejoue : aucun objet n'est cree,
--      les droits de crm_web sur clients sont inchanges.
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

ALTER TABLE public.clients ALTER COLUMN email DROP NOT NULL;

COMMIT;


-- ---------------------------------------------------------------------
-- Controle. A jouer apres, dans la meme session ou une autre.
--
-- attendu :
--   email_nullable            = true
--   index_unique_toujours_la  = true
-- ---------------------------------------------------------------------
SELECT
    (SELECT NOT attnotnull
       FROM pg_attribute
      WHERE attrelid = 'public.clients'::regclass
        AND attname  = 'email')                       AS email_nullable,
    EXISTS (SELECT 1 FROM pg_indexes
             WHERE schemaname = 'public'
               AND tablename  = 'clients'
               AND indexname  = 'clients_email_key')  AS index_unique_toujours_la,
    (SELECT count(*)::int FROM clients WHERE email IS NULL)
                                                      AS fiches_sans_adresse;
