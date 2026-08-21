-- =====================================================================
-- 007 — avis : la table des avis clients, et la tache de rappel
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   1. CREE la table `avis` — une ligne = un avis, trois sources.
--   2. AJOUTE `taches.avis_id` et ELARGIT la contrainte `taches_check`.
--   3. Pose l'index d'idempotence des taches d'avis.
--
-- =====================================================================
-- POURQUOI LE POINT 2 EXISTE — a lire avant de toucher a la contrainte.
--
-- `taches_check` valait, depuis l'origine :
--
--     CHECK (client_id IS NOT NULL OR numero_inconnu IS NOT NULL)
--
-- Elle dit : une tache vise quelqu'un, une fiche ou un numero de telephone.
-- C'etait vrai tant que toutes les taches naissaient d'un APPEL.
--
-- Un avis n'a NI l'un NI l'autre. AUCUNE des trois sources ne donne l'e-mail
-- ni le numero de commande — c'est explicite dans la documentation d'Avis
-- Garantis, et les mails Google et Trustpilot n'en portent pas davantage.
-- Ce qu'elles donnent, c'est un NOM D'AFFICHAGE, et il ne suffit pas :
--   avis_garantis : prenom + initiale, casse et ponctuation sales
--                   (« Jean.louis M. ») ;
--   google        : le nom du compte Google, souvent complet
--                   (« Alessandro Apolide ») mais choisi par le client ;
--   trustpilot    : le pseudo du compte — « Tioneb », « LBRiley » aussi
--                   souvent qu'un vrai nom.
-- Un nom d'affichage n'est pas une identite : deux clients peuvent le
-- partager, et un pseudo n'en designe aucun. Rapprocher la-dessus
-- accrocherait un jour un 1 etoile au dossier du mauvais client, sans que
-- personne ne s'en apercoive. Le rattachement a une fiche est un GESTE DE
-- JAY, jamais une deduction.
--
-- Une tache sur un avis non rattache aurait donc `client_id IS NULL` et
-- `numero_inconnu IS NULL` : elle est REFUSEE par la contrainte d'origine.
-- Et elle est refusee au moment exact ou elle a le plus de valeur — un
-- 1 etoile dont on ne sait pas encore qui l'a ecrit.
--
-- LA MAUVAISE SOLUTION, ecartee : ranger un faux numero du genre
-- « avis:google:ChZ... » dans `numero_inconnu`. La colonne est lue comme un
-- telephone partout — file du jour, onglet Telephone, formatage E.164 — et
-- cette chaine y apparaitrait comme un numero a rappeler. On ne detourne
-- pas une colonne de son sens pour contourner une contrainte.
--
-- LA SOLUTION RETENUE : une troisieme branche. `avis_id` designe l'avis
-- comme `client_id` designe la fiche. La contrainte garde son sens — une
-- tache vise toujours quelque chose — et le front sait vers quoi renvoyer.
--
-- La nouvelle contrainte est PLUS PERMISSIVE que l'ancienne : toute ligne
-- qui passait passe encore. La validation des 100 % de lignes existantes est
-- donc acquise d'avance, et aucune ne peut la faire echouer.
-- =====================================================================
--
-- POURQUOI PAS DE CHECK SUR `source` NI SUR `statut`-comme-vocabulaire
--   Meme regle que la qualification des appels (migration 005) et que
--   `retours.statut` : les vocabulaires metier sont des LISTES BLANCHES
--   COTE SERVEUR, pas des contraintes en base. La raison tient en une
--   ligne : le serveur est le SEUL ecrivain de cette table — n8n ne parle
--   pas a PostgreSQL pour les avis, il POSTe sur /api/avis/ingerer — donc
--   la liste blanche du serveur est deja le seul passage. Une quatrieme
--   source un jour ne doit pas exiger une migration.
--   `note` fait exception et porte bien un CHECK : ce n'est pas un
--   vocabulaire metier mais un DOMAINE NUMERIQUE. Une note a 7 ou a 0
--   casserait l'affichage en etoiles et le tri des taches.
--
-- POURQUOI `note` EST NULLABLE
--   Elle est TOUJOURS connue aujourd'hui, y compris dans un mail Google
--   groupant plusieurs avis : verifie le 18/08/2026 sur de vrais mails, la
--   note de chaque carte est le chiffre du nom de fichier de son image
--   d'etoiles (gmb-4-star-filled-transparent-...). La version TEXTE du mail,
--   elle, ne porte que l'agregat (« 2 avis avec 5 etoiles ») — c'est
--   pourquoi le workflow n8n lit le HTML.
--   Nullable quand meme, parce que ce chemin est FRAGILE : il tient au nom
--   d'un fichier image chez Google. Le jour ou ce gabarit change, l'avis
--   doit pouvoir entrer sans sa note plutot que d'etre refuse — et la regle
--   de tache degrade DU BON COTE : note inconnue != 5, donc tache creee.
--   Une tache de trop coute moins qu'un 1 etoile manque, et des etoiles
--   manquantes a l'ecran rendent la panne visible.
--
-- POURQUOI `brut` EN JSONB
--   L'API d'Avis Garantis rend trois champs que sa documentation ne decrit
--   pas : `s`, `tags` et `m` (tableau). On les garde tels quels, sans leur
--   inventer un sens et sans construire la moindre logique dessus. Le jour
--   ou l'un d'eux se revele utile, la donnee historique sera la.
--
-- POURQUOI `lang` NE SERT A RIEN
--   Il est stocke et il n'est LU NULLE PART, volontairement : le releve du
--   18/08/2026 contient des avis en italien etiquetes « fr ». Un filtre ou
--   un affichage fonde dessus mentirait. On garde la valeur brute, comme
--   `telephone_brut` garde ce que WooCommerce a envoye.
--
-- POURQUOI `date_commande` (l'`odate` d'Avis Garantis)
--   C'est la date de la commande a l'origine de l'avis, presente sur 100 %
--   des 1 588 avis releves. Elle ne rattache RIEN toute seule — elle sert a
--   PROPOSER : quand Jay ouvre la liste deroulante d'un avis non rattache,
--   les clients ayant commande ce jour-la remontent en tete. Le choix reste
--   le sien, et la recherche libre reste disponible en dessous.
--
-- POURQUOI C'EST SUR SUR UNE BASE EN PRODUCTION
--   CREATE TABLE : objet neuf, personne ne le lit encore.
--   ALTER TABLE ... ADD COLUMN a defaut NULL : catalogue seul, pas de
--   reecriture de table (PostgreSQL 11+).
--   DROP puis ADD CONSTRAINT sur taches : prend un ACCESS EXCLUSIVE le
--   temps de la validation, sur une table de quelques centaines de lignes.
--   lock_timeout a 3 s par la meme prudence que les migrations 001 a 006 :
--   plutot echouer vite que bloquer les ecritures de n8n.
--
-- REJOUABLE SANS EFFET : IF NOT EXISTS partout, et la contrainte est
-- reconstruite a l'identique.
--
-- OU LA JOUER
--   Sur crm_cbdoo, en tant que 'postgres' (proprietaire de tous les
--   objets), dans DBeaver. SQL pur, aucune meta-commande psql.
--
-- APRES
--   1. db/grants.sql DOIT etre rejoue : sans lui, crm_web ne voit meme pas
--      la table `avis` (aucun ALTER DEFAULT PRIVILEGES n'est pose pour ce
--      role, c'est delibere). Sections 4, 6 et 8.
--   2. db/schema.sql est mis a jour dans le meme commit que ce fichier.
--   3. CRM_AVIS_TACHES_DEPUIS doit etre posee dans /root/.env AVANT le
--      premier demarrage : l'appli refuse de demarrer sans elle. Sans cette
--      date, la premiere collecte creerait une tache pour chacun des 196
--      avis historiques non-5 (distribution relevee le 18/08/2026 :
--      1->32, 2->21, 3->25, 4->118, 5->1779).
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';

-- ---------------------------------------------------------------------
-- 1. La table.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.avis (
    id              serial PRIMARY KEY,

    -- 'google' | 'trustpilot' | 'avis_garantis'. Liste blanche cote
    -- serveur (SOURCES_AVIS dans server.js), pas de CHECK ici : voir
    -- l'en-tete.
    source          text NOT NULL,

    -- L'identifiant de l'avis CHEZ LA SOURCE. Sa forme change d'une source
    -- a l'autre, d'ou le type text :
    --   avis_garantis : le champ `id` de l'API, un entier (ex. 17192745).
    --   trustpilot    : les 24 hexa de l'URL du mail
    --                   (fr.trustpilot.com/reviews/6a7afd6b...).
    --   google        : l'identifiant de l'URL « Lire l'avis »
    --                   (business.google.com/n/<compte>/reviews/ChZ...EAE).
    -- Les trois sont STABLES : un avis modifie garde le sien, et la
    -- deduplication en fait une mise a jour. Verifie sur un vrai mail
    -- Trustpilot le 18/08/2026 — le meme avis passe de 3 a 5 etoiles une
    -- heure plus tard, meme identifiant dans les deux mails.
    source_avis_id  text NOT NULL,

    -- NULL = note inconnue, cas de repli si le gabarit des mails Google
    -- change. Voir l'en-tete.
    note            smallint,

    texte           text,

    -- false = le texte affiche est TRONQUE ou TRADUIT par la source.
    -- Les mails Google le sont toujours : ils coupent a une soixantaine de
    -- caracteres et affichent la traduction Google avant l'original. On
    -- affiche ce qu'on a, avec le lien vers l'avis. On ne reconstitue rien,
    -- on ne complete rien, on ne retraduit rien.
    texte_complet   boolean NOT NULL DEFAULT true,

    -- Prenom + initiale, casse et ponctuation sales (« Jean.louis M. »).
    -- Sert a AFFICHER et a ORDONNER des suggestions. JAMAIS a rapprocher
    -- automatiquement d'une fiche.
    auteur_nom      text,

    date_avis       timestamptz NOT NULL,

    -- La date de la commande associee, telle que donnee par la source
    -- (`odate` chez Avis Garantis). Pre-filtre les suggestions de fiches.
    date_commande   date,

    -- Rattachement MANUEL. ON DELETE SET NULL : supprimer une fiche ne doit
    -- pas effacer un avis, qui existe chez la source independamment du CRM.
    client_id       integer REFERENCES public.clients(id) ON DELETE SET NULL,

    url_avis        text,

    -- 'site' aujourd'hui. Chez Avis Garantis, le scope peut aussi valoir un
    -- identifiant produit : la colonne est prete, rien ne l'attend.
    scope           text,

    -- Stocke, lu nulle part. Voir l'en-tete.
    lang            text,

    -- La reponse deja publiee par le vendeur chez la source. Sur Avis
    -- Garantis, 342 des 1 588 avis releves en portent une, gabarit signe
    -- CBDOO, datee du lendemain : quelqu'un ou quelque chose repond deja.
    -- L'appli l'AFFICHE et ne l'ecrit jamais.
    reponse_vendeur text,
    reponse_le      date,

    -- Le payload d'origine, entier. `s`, `tags`, `m` et tout le reste.
    brut            jsonb,

    cree_le         timestamptz NOT NULL DEFAULT now(),
    maj_le          timestamptz NOT NULL DEFAULT now(),

    -- LA CLE DE DEDUPLICATION, obligatoire : les trois collectes repassent
    -- sur les memes avis. La collecte Avis Garantis rebalaie tout
    -- l'historique a chaque tour, et un mail Trustpilot « avis modifie »
    -- redonne un avis deja recu.
    CONSTRAINT avis_source_unique UNIQUE (source, source_avis_id),

    -- Domaine numerique, pas un vocabulaire metier. Voir l'en-tete.
    CONSTRAINT avis_note_check CHECK (note IS NULL OR (note BETWEEN 1 AND 5))
);

-- Le tri de l'ecran, et le filtre de creation des taches.
CREATE INDEX IF NOT EXISTS avis_date_avis_idx
    ON public.avis (date_avis DESC);

-- La liste des avis d'une fiche, pour la timeline.
CREATE INDEX IF NOT EXISTS avis_client_id_idx
    ON public.avis (client_id)
 WHERE client_id IS NOT NULL;

-- Le pre-filtre des suggestions de rattachement.
CREATE INDEX IF NOT EXISTS avis_date_commande_idx
    ON public.avis (date_commande)
 WHERE date_commande IS NOT NULL;


-- ---------------------------------------------------------------------
-- 2. taches.avis_id, et l'elargissement de taches_check.
--    Le raisonnement complet est dans l'en-tete de ce fichier.
--
--    ON DELETE CASCADE, a l'inverse du SET NULL de client_id : une tache
--    d'avis n'a plus aucun sens sans son avis — son libelle entier renvoie
--    a lui. L'appli n'a de toute facon aucun DELETE sur `avis`.
-- ---------------------------------------------------------------------
ALTER TABLE public.taches
    ADD COLUMN IF NOT EXISTS avis_id integer
    REFERENCES public.avis(id) ON DELETE CASCADE;

ALTER TABLE public.taches DROP CONSTRAINT IF EXISTS taches_check;
ALTER TABLE public.taches ADD CONSTRAINT taches_check
    CHECK (client_id IS NOT NULL
        OR numero_inconnu IS NOT NULL
        OR avis_id IS NOT NULL);


-- ---------------------------------------------------------------------
-- 3. L'IDEMPOTENCE DES TACHES D'AVIS.
--
--    UNE tache par avis, jamais deux. La collecte Avis Garantis repasse sur
--    les memes 1 588 avis toutes les 30 minutes : sans cet index, chaque
--    tour rajouterait une tache par avis non-5 recent, et la file de Jay
--    serait inutilisable en une journee.
--
--    PARTIEL — « WHERE avis_id IS NOT NULL » — et c'est indispensable : un
--    index UNIQUE ordinaire accepterait plusieurs NULL en PostgreSQL, mais
--    l'index partiel dit en plus l'intention, et n'indexe pas pour rien les
--    centaines de taches d'appel qui n'ont pas d'avis.
--
--    C'est cet index que vise le ON CONFLICT DO NOTHING de la creation des
--    taches, cote serveur.
-- ---------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_taches_avis
    ON public.taches (avis_id)
 WHERE avis_id IS NOT NULL;

COMMIT;


-- ---------------------------------------------------------------------
-- Controle. A jouer apres, dans la meme session ou une autre.
--
-- attendu : tout a true, et contrainte_elargie a true
-- ---------------------------------------------------------------------
SELECT
    to_regclass('public.avis') IS NOT NULL          AS table_avis_presente,
    to_regclass('public.avis_id_seq') IS NOT NULL   AS sequence_presente,
    EXISTS (SELECT 1 FROM pg_attribute
             WHERE attrelid = 'public.taches'::regclass
               AND attname  = 'avis_id'
               AND NOT attisdropped)                AS taches_avis_id_presente,
    EXISTS (SELECT 1 FROM pg_class
             WHERE relname = 'uq_taches_avis')      AS index_idempotence_present,
    EXISTS (SELECT 1 FROM pg_constraint
             WHERE conrelid = 'public.taches'::regclass
               AND conname  = 'taches_check'
               AND pg_get_constraintdef(oid) ILIKE '%avis_id%')
                                                    AS contrainte_elargie,
    EXISTS (SELECT 1 FROM pg_constraint
             WHERE conrelid = 'public.avis'::regclass
               AND conname  = 'avis_source_unique')  AS cle_deduplication_presente;
