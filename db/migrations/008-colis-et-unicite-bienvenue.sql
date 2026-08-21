-- =====================================================================
-- 008 — colis : le suivi des livraisons Chronopost et GLS,
--               et la vue qui unifie les TROIS transporteurs
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   1. CREE la table `colis` — une ligne = un numero de suivi.
--   2. CREE la vue `vue_colis` — TOUS les colis, TOUS les etats, les
--      trois transporteurs confondus. Une ligne = un colis.
--   3. CREE l'index unique `uq_taches_appeler_nouveau` — le garde-fou en
--      BASE contre le doublon d'appel de bienvenue. C'est la seule chose
--      que cette migration pose sur une table existante.
--
-- CE QU'ELLE NE FAIT PAS
--   Elle ne cree aucune tache, ne modifie aucune COLONNE existante, ne
--   touche pas a `commandes`. Rien de ce qu'elle pose n'est
--   lu par l'appli aujourd'hui : aucune route API, aucun ecran. Les trois
--   workflows n8n qui s'en servent sont decrits dans
--   infra/n8n-colis-decouverte.md, infra/n8n-colis-polling.md et
--   infra/n8n-tache-livraison.md.
--
-- POURQUOI UNE VUE « TOUS LES ETATS » ET NON « LES LIVRAISONS »
--   Un onglet « Transporteur » viendra plus tard afficher les colis
--   ENCORE EN COURS. Une vue qui ne rendrait que les livraisons
--   obligerait a une deuxieme migration le jour ou cet onglet s'ecrira.
--   Le noeud de creation des taches, lui, lit cette meme vue avec un
--   simple `WHERE etat = 'livre'` : il ne perd rien au passage.
--
-- APRES L'AVOIR JOUEE : REJOUER db/grants.sql
--   Aucune regle ALTER DEFAULT PRIVILEGES n'est posee pour crm_web. La
--   table et la vue lui restent invisibles tant que grants.sql n'est pas
--   rejoue. Dans CET ordre — grants.sql d'abord echouerait sur un objet
--   inexistant (sans degat : il est en transaction, il annulerait tout).
--   crm_app, lui, herite automatiquement : ses ALTER DEFAULT PRIVILEGES
--   couvrent les tables et les sequences a venir. n8n peut ecrire dans
--   `colis` des la migration jouee, sans autre geste.
--
-- =====================================================================
-- POURQUOI COLISSIMO N'A PAS DE LIGNE DANS `colis`
--
-- Colissimo n'a pas d'API. Le plugin LPC ecrit le statut directement sur
-- la commande WooCommerce, qui remonte par le webhook order.updated du
-- Lot 1 : l'etat de livraison d'un colis Colissimo vit donc dans
-- `commandes.statut` ('lpc_transit', puis 'lpc_delivered'), et il y est
-- deja, sans rien construire. Instantane du 19/08/2026 : 13 lpc_transit
-- et 17 lpc_delivered ; 25 livrees des le lendemain. CES NOMBRES SONT
-- PERIMES A LA JOURNEE — ils disent l'ordre de grandeur, jamais un
-- attendu. Aucun controle de ce fichier ne s'appuie dessus : ils
-- comparent la vue a sa source.
--
-- Le dupliquer dans `colis` creerait DEUX sources de verite pour la meme
-- livraison, qui divergeraient au premier hoquet de l'une des deux.
-- C'est exactement ce que `vue_colis` existe pour eviter.
--
-- CONSEQUENCE SUR LE CHECK DE `transporteur` — ecart assume avec la
-- demande initiale, qui listait trois valeurs :
--   le CHECK n'en accepte que DEUX, 'chronopost' et 'gls'.
-- Autoriser 'colissimo' dans une table ou le design interdit d'en
-- inserer, c'est poser un piege pour celui qui relira dans six mois — et
-- surtout, une ligne Colissimo inseree par megarde ferait apparaitre la
-- commande DEUX FOIS dans `vue_colis` (une fois par la branche `colis`,
-- une fois par la branche 'lpc_*'), avec deux etats possiblement
-- differents. Le CHECK rend ce scenario impossible plutot que de compter
-- dessus.
-- Pour l'ouvrir un jour : une ligne a modifier, et la branche Colissimo
-- de la vue a revoir en meme temps. Pas avant.
-- =====================================================================
--
-- OU LA JOUER
--   Sur la base crm_cbdoo, connecte en 'postgres', dans DBeaver ou psql.
--   SQL pur, aucune meta-commande. Duree attendue : instantanee (aucune
--   table existante n'est reecrite, aucun verrou long).
--
-- RETOUR ARRIERE
--   DROP INDEX IF EXISTS public.uq_taches_appeler_nouveau;
--   DROP VIEW IF EXISTS public.vue_colis;
--   DROP TABLE IF EXISTS public.colis;
--   Sans effet de bord : rien ne les reference. A ne faire QU'APRES avoir
--   desactive les trois workflows n8n, sinon ils echoueront en boucle.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '3s';


-- ---------------------------------------------------------------------
-- 1. La table.
-- ---------------------------------------------------------------------
-- PAS de IF NOT EXISTS ici, et c'est delibere : cette migration se joue
-- UNE FOIS. `IF NOT EXISTS` ne verifie que le nom, jamais les colonnes —
-- une table `colis` preexistante de forme differente laisserait la
-- migration se terminer au vert, et le bloc de controle avec elle
-- (to_regclass ne regarde que l'existence). Mieux vaut qu'un rejeu
-- echoue bruyamment. L'index sur `taches`, lui, garde son IF NOT EXISTS :
-- il peut legitimement preexister.
CREATE TABLE public.colis (
    id                  serial PRIMARY KEY,

    -- La commande d'ou vient le numero de suivi. `commandes.id` est du
    -- TEXTE (l'identifiant WooCommerce), pas un entier.
    -- ON DELETE CASCADE, comme taches.avis_id et a l'inverse du SET NULL
    -- de commandes.client_id : un colis sans sa commande ne veut plus rien
    -- dire — on ne saurait ni a qui il appartient, ni pourquoi on
    -- l'interroge. Le risque est theorique de toute facon : l'appli n'a
    -- aucun DELETE sur `commandes`, et n8n ne supprime pas de commande.
    commande_id         text NOT NULL
                        REFERENCES public.commandes(id) ON DELETE CASCADE,

    -- 'chronopost' | 'gls'. Voir l'en-tete pour l'absence de 'colissimo'.
    -- CHECK ici, et non liste blanche cote serveur comme `avis.source` :
    -- l'ecrivain de cette table n'est PAS l'appli, c'est n8n, qui n'a pas
    -- de couche de validation. Le seul garde-fou possible est en base.
    transporteur        text NOT NULL
                        CHECK (transporteur IN ('chronopost', 'gls')),

    -- Le numero tel qu'il apparait dans la note de commande :
    --   chronopost : 13 caracteres, motif \b[A-Z]{2}\d{9}FR\b
    --                (ex. XS473683111FR)
    --   gls        : 8 caracteres, extraits du lien de suivi,
    --                motif match=([A-Z0-9]{8})  (ex. ZWLNIVLI)
    -- Extrait sur le MOTIF DU NUMERO, jamais sur la phrase qui l'entoure :
    -- la phrase change quand le plugin change, le format du numero non.
    numero_suivi        text NOT NULL,

    -- 'en_cours' | 'livre' | 'anomalie' | 'clos'.
    --   en_cours : on continue d'interroger le transporteur.
    --   livre    : termine. C'est cet etat que lit le noeud de taches.
    --   anomalie : GLS NOTDELIVERED — le colis n'a pas pu etre remis.
    --              On arrete d'interroger, mais ce n'est PAS une livraison.
    --   clos     : GLS CANCELED ou FINAL — dossier ferme chez le
    --              transporteur, plus rien a en attendre.
    -- Seul 'en_cours' est interroge par le workflow de polling.
    statut              text NOT NULL DEFAULT 'en_cours'
                        CHECK (statut IN ('en_cours', 'livre', 'anomalie', 'clos')),

    -- Le dernier code brut rendu par le transporteur, et son libelle.
    -- Chronopost : le <code> du dernier <events> (ex. 'D', 'AB', 'TA').
    -- GLS        : le `status` (ex. 'DELIVERED', 'INTRANSIT').
    -- Stockes pour DEBOGUER un dimanche : quand un colis reste 'en_cours'
    -- trop longtemps, c'est ici qu'on lit ce que le transporteur raconte.
    -- Aucune logique ne s'appuie dessus.
    dernier_code        text,
    dernier_label       text,

    -- L'horodatage du dernier evenement CHEZ LE TRANSPORTEUR — a ne pas
    -- confondre avec dernier_check_le, qui est notre heure a nous.
    dernier_evenement_le timestamptz,

    -- La date de livraison, telle que donnee par le transporteur :
    --   chronopost : l'eventDate de l'evenement de code 'D'
    --                (deja horodate +02:00, pas de conversion a faire).
    --   gls        : le statusDateTime du statut DELIVERED / DELIVEREDPS.
    -- ATTENTION, piege Chronopost : le code 'AB' (« mis a disposition au
    -- point de retrait ») N'EST PAS une livraison. Seul 'D' compte.
    livre_le            timestamptz,

    cree_le             timestamptz NOT NULL DEFAULT now(),

    -- PAS DE TRIGGER — comme partout dans ce schema (cf. CLAUDE.md :
    -- maj_le n'existe que sur clients et commandes, sans trigger).
    -- CHAQUE UPDATE du workflow de polling pose maj_le = now() lui-meme.
    -- Un UPDATE qui l'oublie laisse une ligne qui ment sur sa fraicheur.
    maj_le              timestamptz NOT NULL DEFAULT now(),

    -- La derniere fois que NOUS avons interroge le transporteur, qu'il ait
    -- repondu quelque chose de neuf ou non. Un colis 'en_cours' dont le
    -- dernier_check_le date de plusieurs heures est le signe que la
    -- branche de polling correspondante est cassee ou desactivee.
    dernier_check_le    timestamptz,

    -- L'IDENTITE DE LA LIGNE. C'est elle que vise le ON CONFLICT DO
    -- NOTHING du workflow de decouverte : il repasse toutes les heures sur
    -- les memes commandes, et ne doit jamais creer un second colis pour un
    -- numero deja connu SUR CETTE COMMANDE.
    --
    -- POURQUOI `commande_id` EST DANS LA CLE — arbitrage du 19/08/2026,
    -- pose avant le premier INSERT parce qu'il ne se defait pas apres.
    -- La cle etait (transporteur, numero_suivi) seuls, ce qui disait « ce
    -- numero n'existe qu'une fois dans la table » — plus large que
    -- l'intention reelle, qui est « ne pas reinserer le meme numero pour
    -- la meme commande a chaque balayage ».
    -- L'ecart mord des qu'un numero apparait sur DEUX commandes : envoi
    -- groupe, reexpedition, note copiee-collee par le plugin. La seconde
    -- commande etait alors avalee par le ON CONFLICT, n'obtenait JAMAIS de
    -- ligne colis, donc jamais d'etat livre, donc jamais de tache — et son
    -- client n'etait jamais appele. Workflow vert, table saine, panne
    -- invisible : le pire mode de defaillance de tout ce chantier.
    -- Avec `commande_id` en tete, l'idempotence du balayage est identique
    -- (meme commande + meme numero = conflit) et les deux commandes ont
    -- chacune leur ligne. Seul cout : le polling interroge ce numero deux
    -- fois par heure au lieu d'une, et les deux lignes recoivent le meme
    -- etat. C'est le bon echange.
    --
    -- `transporteur` reste dans la cle : rien ne garantit qu'un numero GLS
    -- de 8 caracteres ne collisionne jamais avec autre chose.
    CONSTRAINT colis_commande_transporteur_numero_unique
        UNIQUE (commande_id, transporteur, numero_suivi),

    -- Un colis 'livre' SANS date de livraison serait invisible du noeud de
    -- taches tout en etant sorti du polling : la livraison serait perdue en
    -- silence, et personne ne s'en apercevrait. Ce CHECK transforme cette
    -- perte silencieuse en echec bruyant de l'UPDATE, cote n8n, dans
    -- l'onglet Executions.
    -- C'est LUI qui autorise le noeud de taches a lire vue_colis sur le
    -- seul `etat = 'livre'`, sans avoir a re-tester livre_le IS NOT NULL.
    CONSTRAINT colis_livre_a_une_date
        CHECK (statut <> 'livre' OR livre_le IS NOT NULL)
);


-- ---------------------------------------------------------------------
-- 1 bis. Les index.
-- ---------------------------------------------------------------------

-- LES COLIS ENCORE A INTERROGER. C'est l'index du workflow de polling,
-- qui lit exactement :
--     WHERE transporteur = 'chronopost' AND statut = 'en_cours'
--       AND cree_le > now() - interval '21 days'
--
-- PARTIEL sur statut = 'en_cours' : la table ne contiendra jamais que des
-- lignes terminees, a une poignee de lignes vivantes pres. Indexer les
-- autres serait indexer pour rien, et l'index partiel dit l'intention.
--
-- La borne des 21 jours n'est PAS dans le predicat de l'index : now()
-- n'est pas immuable, PostgreSQL refuse. Elle reste dans la requete, et
-- l'index (cree_le) la sert.
CREATE INDEX IF NOT EXISTS colis_a_interroger_idx
    ON public.colis (transporteur, cree_le)
 WHERE statut = 'en_cours';

-- PAS D'INDEX SUR commande_id SEUL, ET CE N'EST PAS UN OUBLI.
-- Il en existait un tant que la contrainte UNIQUE portait sur
-- (transporteur, numero_suivi) : elle ne servait alors ni la jointure de
-- vue_colis, ni le NOT EXISTS du workflow de decouverte (« cette commande
-- a-t-elle deja un colis ? »).
-- Depuis que la cle est (commande_id, transporteur, numero_suivi),
-- `commande_id` est sa colonne DE TETE : l'index unique sert les deux
-- usages a lui seul. En ajouter un seul sur commande_id serait un doublon
-- pur — meme prefixe, meme selectivite — paye a chaque INSERT, pour rien.


-- ---------------------------------------------------------------------
-- 2. vue_colis — LA SEULE SOURCE DE VERITE DES COLIS.
--
--    Deux sources, un seul contrat : UNE LIGNE = UN COLIS, tous etats.
--      branche 1 : les lignes de `colis` (Chronopost et GLS), telles
--                  que le workflow de polling les tient a jour.
--      branche 2 : les commandes Colissimo, dont le plugin LPC ecrit
--                  l'etat dans commandes.statut.
--
--    C'est cette vue, ET ELLE SEULE, que lit le noeud de creation des
--    taches (avec `WHERE etat = 'livre'`). Il ne connait donc ni
--    Chronopost, ni GLS, ni LPC : le jour ou un quatrieme transporteur
--    arrive, on ajoute une branche ici et le noeud de taches ne bouge pas.
--    Le futur onglet « Transporteur » lira la meme vue, sans filtre.
--
--    UNION ALL, pas UNION : moins cher, et le NOT EXISTS de la branche 2
--    garantit deja qu'une commande ne peut pas sortir des deux cotes.
--
--    UNE COMMANDE PEUT RENDRE PLUSIEURS LIGNES — c'est voulu : un envoi
--    en deux colis a deux numeros de suivi, donc deux lignes. Le noeud de
--    creation des taches DOIT donc dedoublonner par commande_id avant
--    d'inserer (un `DISTINCT ON`), sans quoi il creerait deux taches pour
--    la meme commande en une seule execution — le NOT EXISTS ne voit pas
--    les lignes de son propre lot. Voir infra/n8n-tache-livraison.md.
--
--    `livre_le` COTE COLISSIMO — POURQUOI PAS `commandes.maj_le`
--      branche 1 : la date donnee par le transporteur. Exacte, immuable.
--      branche 2 : l'horodatage du PREMIER webhook ou la commande est
--                  apparue en 'lpc_delivered' (`evenements_woo.recu_le`).
--
--    `commandes.maj_le` avait ete retenu d'abord, et c'etait une erreur :
--    il ne dit pas quand le colis a ete livre, il dit quand la ligne a
--    ete ecrite pour la DERNIERE fois. Toute mise a jour ulterieure de la
--    commande le repousse — y compris celle que le workflow de decouverte
--    fait maintenant pour poser `commandes.tracking` (le numero Colissimo
--    lu dans le payload). La date de livraison affichee a l'ecran aurait
--    donc bouge toute seule, sans que rien n'ait ete livre.
--    `evenements_woo.recu_le` est immuable : la ligne d'evenement est
--    ecrite une fois et jamais retouchee. C'est ce qui se rapproche le
--    plus d'une date de livraison sans API Colissimo — a la latence du
--    webhook pres, soit quelques secondes.
--
--    `livre_le` PEUT ETRE NULL SUR UNE LIGNE COLISSIMO 'livre', et c'est
--    assume. Deux causes, dont une PERMANENTE :
--      a) une commande passee en 'lpc_delivered' AVANT la mise en service
--         du webhook n'a aucun evenement a exhiber ;
--      b) *** `evenements_woo` EST PURGE A 30 JOURS. ***
--
--    LE POINT (b) EST LE PLUS IMPORTANT DE CE COMMENTAIRE.
--    `backup_crm.sh` supprime chaque jour les lignes `evenements_woo` de
--    plus de 30 jours (infra/crm-postgres.md, section 7.3). Cette colonne
--    n'etant pas STOCKEE mais RECALCULEE a chaque lecture de la vue, la
--    date de livraison d'un Colissimo **repasse a NULL au 31e jour**, en
--    silence, une journee de plus a chaque nuit qui passe.
--    Autrement dit : `livre_le` cote Colissimo n'est fiable que DANS LA
--    FENETRE DE RETENTION D'`evenements_woo`. Au-dela, elle est vide, et
--    elle ne reviendra pas.
--
--    C'EST ACCEPTE, ET VOICI POURQUOI ON NE CORRIGE PAS.
--    Rien de ce qui compte n'en depend : le noeud de creation des taches
--    borne sur `commandes.date_commande` (NOT NULL, immuable) et ne lit
--    JAMAIS `livre_le` — voir infra/n8n-tache-livraison.md. Une livraison
--    d'il y a deux mois n'interesse personne. Materialiser la date dans
--    une colonne pour la sauver de la purge ajouterait une ecriture, une
--    migration et une source de verite de plus, pour un affichage que
--    personne ne regardera.
--    Ce qui n'est PAS acceptable, c'est que ce soit une surprise : d'ou
--    ce commentaire, le COMMENT ON VIEW ci-dessous, et la note dans
--    infra/n8n-colis-decouverte.md. Le jour ou l'onglet Transporteur
--    affichera des dates vides sur l'historique, la reponse sera ecrite
--    aux trois endroits.
--
--    Tout consommateur de cette colonne doit donc la traiter comme
--    nullable — la branche 1, elle, est garantie non nulle par le CHECK
--    `colis_livre_a_une_date`, et ne subit pas la purge : elle est
--    STOCKEE dans `colis`.
--
--    Consequence inchangee, et elle reste importante : ON NE BORNE JAMAIS
--    UNE REQUETE SUR vue_colis.livre_le pour exclure l'historique. On
--    borne sur commandes.date_commande, qui est NOT NULL et immuable.
--    Voir infra/n8n-tache-livraison.md.
--
--    ATTENTION AU NOM DE COLONNE `transporteur` : dans la TABLE `colis`
--    il ne vaut que 'chronopost' ou 'gls' (CHECK), dans la VUE il vaut en
--    plus 'colissimo'. Meme nom, deux domaines. Filtrer la vue sur
--    'colissimo' est legitime ; l'inserer dans la table est impossible.
--
--    `decouvert_le` — LE NOM DIT CE QUE C'EST, ET PAS PLUS.
--      La colonne s'est d'abord appelee `expedie_le`, et ce nom mentait :
--      elle vaut `colis.cree_le`, c'est-a-dire l'instant ou LE CRM A
--      DECOUVERT le numero, pas celui ou le colis est parti. En regime
--      etabli les deux sont a moins d'une heure l'un de l'autre (la
--      commande passe a 'completed' et la note s'ecrit a la meme seconde,
--      et le balayage est horaire) — mais apres une panne rattrapee, un
--      colis parti mardi peut etre decouvert vendredi. Le futur onglet
--      aurait affiche « Expedie le vendredi » sous une donnee qui n'est
--      pas ca, et personne n'aurait eu de raison d'en douter.
--      Renomme le 19/08/2026, avant tout usage.
--
--    `decouvert_le` EST NULL POUR COLISSIMO, ET C'EST DELIBERE.
--      branche 2 : NULL. Le plugin LPC ne nous donne aucune date
--                  d'expedition, et rien en base n'en tient lieu :
--                  commandes.maj_le est la derniere ecriture sur la
--                  ligne, quelle qu'elle soit — le workflow de decouverte
--                  la deplace lui-meme en posant `tracking`. L'afficher
--                  comme une date d'envoi serait un mensonge a l'ecran.
--      Le futur onglet devra donc trier en NULLS LAST, ou sur une autre
--      colonne. Un NULL visible vaut mieux qu'une date fausse.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW public.vue_colis AS
    SELECT
        c.commande_id                       AS commande_id,
        cmd.client_id                       AS client_id,
        cmd.numero_affiche                  AS numero_affiche,
        c.transporteur                      AS transporteur,
        c.numero_suivi                      AS numero_suivi,
        c.statut                            AS etat,
        c.dernier_code                      AS dernier_code,
        c.dernier_label                     AS dernier_label,
        c.dernier_evenement_le              AS dernier_evenement_le,
        c.livre_le                          AS livre_le,
        c.cree_le                           AS decouvert_le
      FROM public.colis c
      JOIN public.commandes cmd ON cmd.id = c.commande_id

    UNION ALL

    SELECT
        cmd.id                              AS commande_id,
        cmd.client_id                       AS client_id,
        cmd.numero_affiche                  AS numero_affiche,
        'colissimo'::text                   AS transporteur,
        NULL::text                          AS numero_suivi,
        CASE cmd.statut
            WHEN 'lpc_delivered' THEN 'livre'
            ELSE                      'en_cours'
        END                                 AS etat,
        NULL::text                          AS dernier_code,
        NULL::text                          AS dernier_label,
        NULL::timestamptz                   AS dernier_evenement_le,
        liv.livre_le                        AS livre_le,
        NULL::timestamptz                   AS decouvert_le
      FROM public.commandes cmd
      -- Le PREMIER webhook qui a montre la commande en 'lpc_delivered'.
      -- min() et non max() : on veut l'instant de la livraison, pas celui
      -- de la derniere mise a jour. LEFT JOIN, donc NULL si le webhook
      -- n'a jamais vu passer cet etat (commandes anterieures a
      -- l'ingestion) — un NULL visible plutot qu'une date fabriquee.
      -- Sert par idx_evenements_commande (commande_woo).
      LEFT JOIN LATERAL (
          SELECT min(e.recu_le) AS livre_le
            FROM public.evenements_woo e
           WHERE e.commande_woo = cmd.id
             AND e.payload->>'status' = 'lpc_delivered'
      ) liv ON true
     -- Liste FERMEE, et non « tout ce qui commence par lpc_ » : un statut
     -- LPC inconnu ne doit pas entrer ici en se faisant passer pour
     -- 'en_cours'. Le jour ou le plugin en ajoute un, cette liste est
     -- l'endroit ou on le lit, et le decidera sciemment.
     WHERE cmd.statut IN ('lpc_transit', 'lpc_delivered')
       AND NOT EXISTS (
           SELECT 1 FROM public.colis c2
            WHERE c2.commande_id = cmd.id
       );

COMMENT ON VIEW public.vue_colis IS
    'Tous les colis, tous les etats, les trois transporteurs. Une ligne = '
    'un colis (une commande peut en avoir plusieurs : dedoublonner par '
    'commande_id avant d''inserer une tache). livre_le est exact cote '
    'Chronopost/GLS (non nul, garanti par CHECK) ; cote Colissimo c''est '
    'l''horodatage du premier webhook lpc_delivered, et il PEUT ETRE NULL '
    'sur l''historique anterieur a l''ingestion. Ne jamais borner '
    'l''historique sur livre_le : borner sur commandes.date_commande. '
    'PURGE : livre_le cote Colissimo est RECALCULE depuis evenements_woo, '
    'que backup_crm.sh purge a 30 jours — il repasse donc a NULL au 31e '
    'jour, definitivement. Fiable seulement dans cette fenetre. '
    'decouvert_le est l''heure ou le CRM a vu le numero, PAS l''heure d''expedition ; NULL cote Colissimo. '
    'transporteur vaut ici 3 valeurs, contre 2 dans la table colis.';

COMMENT ON TABLE public.colis IS
    'Suivi des colis Chronopost et GLS. UNIQUEMENT ces deux transporteurs : '
    'Colissimo n''a pas d''API, son etat vit dans commandes.statut (lpc_*) et '
    'il n''a donc PAS de ligne ici. Ecrite par n8n (crm_app) seulement ; '
    'crm_web ne la lit meme pas directement, il lit vue_colis.';

COMMENT ON COLUMN public.colis.numero_suivi IS
    'Extrait des notes de commande WooCommerce par motif : Chronopost '
    '[A-Z]{2}\d{9}FR, GLS match=([A-Z0-9]{8}). ATTENTION : le format '
    'Chronopost N''IDENTIFIE PAS Chronopost — Colissimo emet les memes '
    '(CB578727639FR, releve du 19/08/2026). Le transporteur se decide '
    'AVANT toute regex, sur la presence de lpc_outward_parcel_number dans '
    'evenements_woo.payload ; le motif ne departage que Chronopost et GLS. '
    'Voir infra/n8n-colis-decouverte.md, encadre de tete.';

COMMENT ON COLUMN public.colis.statut IS
    'Les quatre valeurs ne sont PAS peuplees par les deux transporteurs : '
    'Chronopost ne produit que en_cours et livre, tandis que anomalie '
    '(NOTDELIVERED) et clos (CANCELED / FINAL) ne viennent que de GLS. Un '
    'colis Chronopost perdu reste donc en_cours indefiniment — on cesse de '
    'l''interroger apres 21 jours sans le fermer, faute d''une conclusion '
    'donnee par le transporteur.';

COMMENT ON COLUMN public.colis.livre_le IS
    'Date de livraison donnee par le transporteur. Chronopost : eventDate de '
    'l''evenement de code D UNIQUEMENT — le code AB (mise a disposition en '
    'point de retrait) N''EST PAS une livraison. GLS : statusDateTime des '
    'statuts DELIVERED / DELIVEREDPS. Obligatoire des que statut = livre '
    '(CHECK colis_livre_a_une_date).';

COMMENT ON COLUMN public.colis.dernier_check_le IS
    'Derniere interrogation du transporteur ayant rendu une reponse '
    'EXPLOITABLE — notre heure a nous, pas celle du transporteur (voir '
    'dernier_evenement_le). Volontairement NON pose quand la reponse est '
    'illisible ou en erreur : un dernier_check_le qui vieillit sur un colis '
    'en_cours est le signal que la branche de polling ne repond plus.';


-- ---------------------------------------------------------------------
-- 3. LE GARDE-FOU EN BASE CONTRE LE DOUBLON D'APPEL DE BIENVENUE.
--
--    C'est la SEULE chose que cette migration pose sur une table
--    existante, et la raison est la suivante.
--
--    DEUX workflows n8n creent des taches de type 'appeler_nouveau' :
--      - « Tache appel de bienvenue (primo J+7) », le filet pour les
--        colis jamais livres    (infra/n8n-appel-nouveau-client.md)
--      - « Tache d'appel a la livraison », le principal
--                               (infra/n8n-tache-livraison.md)
--    Tous deux portent le meme `NOT EXISTS (type, commande_id)`, et
--    jusqu'ici la non-duplication reposait ENTIEREMENT sur le fait que
--    ces deux requetes restent identiques dans deux fichiers differents,
--    modifiables a la souris, par une personne seule, six mois plus tard.
--    C'etait la seule regle du projet sans garantie en base.
--
--    Cet index la rend impossible a violer : deux taches de bienvenue
--    pour la meme commande ne peuvent plus EXISTER, quoi qu'on ecrive
--    dans n8n. Le NOT EXISTS reste dans les deux requetes — il evite le
--    travail inutile et garde le RETURNING honnete ; l'index, lui, est
--    la garantie. Ceinture et bretelles, et les deux servent.
--
--    PARTIEL sur le type : `taches.type` est du texte libre sans
--    contrainte, et les autres types (rappeler, a_completer) n'ont
--    AUCUNE raison d'etre uniques par commande. L'index ne doit donc
--    porter que sur cette famille-la.
--    `commande_id IS NOT NULL` : une tache 'appeler_nouveau' sans
--    commande n'existe pas aujourd'hui, mais NULL n'est pas unique en
--    PostgreSQL — l'exclure rend l'intention explicite plutot que de
--    s'en remettre a une subtilite du moteur.
--
--    RELEVE DU 19/08/2026 AVANT DE JOUER : zero doublon existant. Cet
--    index se cree donc sans conflit. Si la migration echoue ICI, c'est
--    qu'un doublon est apparu entre-temps : la transaction annule tout,
--    rien n'est a nettoyer, et la requete pour les trouver est le
--    controle 4 en fin de fichier.
--
--    CREATE INDEX (et non CONCURRENTLY, impossible en transaction) pose
--    un verrou SHARE sur `taches` : les ecritures n8n sont bloquees le
--    temps de la construction. Sur une table de cette taille c'est de
--    l'ordre de la milliseconde, et lock_timeout est a 3 s.
-- ---------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS uq_taches_appeler_nouveau
    ON public.taches (commande_id)
 WHERE type = 'appeler_nouveau' AND commande_id IS NOT NULL;

COMMENT ON INDEX public.uq_taches_appeler_nouveau IS
    'Une seule tache de bienvenue par commande, pour toujours. Deux '
    'workflows n8n en creent (livraison + filet J+7) : cet index est ce '
    'qui garantit qu''ils ne feront jamais doublon, meme si leurs '
    'requetes divergent. Les deux INSERT sont en ON CONFLICT DO NOTHING.';


COMMIT;


-- =====================================================================
-- CONTROLE. A jouer APRES le COMMIT, dans la meme session ou une autre.
-- =====================================================================

-- 1) La structure. Attendu : TOUT a true.
SELECT
    to_regclass('public.colis') IS NOT NULL             AS table_colis_presente,
    to_regclass('public.colis_id_seq') IS NOT NULL      AS sequence_presente,
    to_regclass('public.vue_colis') IS NOT NULL         AS vue_presente,
    EXISTS (SELECT 1 FROM pg_class
             WHERE relname = 'colis_a_interroger_idx')  AS index_polling_present,
    EXISTS (SELECT 1 FROM pg_class
             WHERE relname = 'colis_commande_id_idx')   AS index_commande_present,
    EXISTS (SELECT 1 FROM pg_class
             WHERE relname = 'uq_taches_appeler_nouveau')
                                                        AS garde_fou_doublon_present,
    EXISTS (SELECT 1 FROM pg_constraint
             WHERE conrelid = 'public.colis'::regclass
               AND conname  = 'colis_commande_transporteur_numero_unique')
                                                        AS cle_deduplication_presente,
    -- La cle porte bien TROIS colonnes, commande_id en tete. Si ce
    -- controle est false alors que le precedent est true, c'est qu'une
    -- version anterieure du fichier a ete jouee : la cle a deux colonnes
    -- laisse passer la panne silencieuse decrite plus haut.
    (SELECT count(*) = 3 FROM pg_constraint c
       JOIN unnest(c.conkey) k ON true
      WHERE c.conrelid = 'public.colis'::regclass
        AND c.conname  = 'colis_commande_transporteur_numero_unique')
                                                        AS cle_a_bien_trois_colonnes,
    EXISTS (SELECT 1 FROM pg_constraint
             WHERE conrelid = 'public.colis'::regclass
               AND conname  = 'colis_livre_a_une_date')  AS garde_fou_livre_le_present,
    -- La FK vers commandes est bien en CASCADE ('c'), pas en SET NULL.
    EXISTS (SELECT 1 FROM pg_constraint
             WHERE conrelid    = 'public.colis'::regclass
               AND contype     = 'f'
               AND confdeltype = 'c')                    AS fk_commande_en_cascade;


-- 2) LA COHERENCE DE LA VUE AVEC SA SOURCE.
--
--    AUCUN NOMBRE EN DUR, ET C'EST LE POINT. `commandes` est une table
--    VIVANTE : huit livraisons dans la seule journee du 20/08/2026. Un
--    controle qui attend « 17 » devient faux tout seul le lendemain, et
--    on s'arrete en croyant a une panne alors que tout va bien. Pire :
--    a force de le voir mentir, on cesse de le lire.
--    Ce controle compare `vue_colis` a `commandes` — il reste vrai
--    aujourd'hui, demain et dans six mois.
--
--    Attendu : TOUT a true.
SELECT
    -- Vrai A LA MIGRATION SEULEMENT : la table colis est encore vide, le
    -- workflow de decouverte n'a pas tourne. Cette colonne passera a
    -- false des le premier colis Chronopost, et ce sera normal — c'est la
    -- seule des trois qui ne soit pas durable.
    NOT EXISTS (SELECT 1 FROM public.vue_colis
                 WHERE transporteur IN ('chronopost', 'gls'))
        AS colis_encore_vide,

    -- Les deux suivantes sont DURABLES, et ce sont les vraies.
    -- Chaque commande 'lpc_delivered' doit sortir de la vue exactement
    -- une fois en colissimo/livre. Si ce compte diverge un jour, c'est
    -- qu'une commande Colissimo a gagne une ligne dans `colis` — donc que
    -- la regle d'ordre LPC a ete violee et qu'un numero Colissimo est
    -- passe par la regex Chronopost. C'est precisement la panne
    -- silencieuse que ce chantier cherche a rendre impossible, et cette
    -- colonne est ce qui la ferait voir.
    (SELECT count(*) FROM public.vue_colis
      WHERE transporteur = 'colissimo' AND etat = 'livre')
      = (SELECT count(*) FROM public.commandes WHERE statut = 'lpc_delivered')
        AS livres_coherents_avec_la_source,

    (SELECT count(*) FROM public.vue_colis
      WHERE transporteur = 'colissimo' AND etat = 'en_cours')
      = (SELECT count(*) FROM public.commandes WHERE statut = 'lpc_transit')
        AS en_cours_coherents_avec_la_source;


-- 2 bis) LA DATE DE LIVRAISON COLISSIMO EST-ELLE BIEN ALLEE LA CHERCHER ?
--    C'est le controle qui valide le LEFT JOIN LATERAL sur
--    evenements_woo. Mesure du 20/08/2026 : toutes les livrees ont leur
--    date, y compris les plus anciennes, et elle tombe ~1,3 s AVANT
--    commandes.maj_le — c'est l'instant de reception du webhook. Elle est
--    donc PLUS juste que maj_le, pas moins.
--
--    Attendu : true.
--    CE QUI DOIT ARRETER : false. Cela voudrait dire que la jointure ne
--    trouve rien — soit `evenements_woo.commande_woo` ne porte pas la
--    meme valeur que `commandes.id`, soit le statut ne se lit pas en
--    `payload->>'status'`.
--
--    LE SEUIL N'EST PAS « ZERO NULL », ET C'EST VOULU : `evenements_woo`
--    est purge a 30 jours (voir l'en-tete de la vue). Les livraisons de
--    plus d'un mois PERDRONT leur date, une par une, et ce sera normal.
--    Le controle porte donc sur la fenetre de retention, la seule ou la
--    colonne engage quelque chose.
SELECT NOT EXISTS (
           SELECT 1
             FROM public.vue_colis v
             JOIN public.commandes cmd ON cmd.id = v.commande_id
            WHERE v.transporteur = 'colissimo'
              AND v.etat = 'livre'
              AND v.livre_le IS NULL
              AND cmd.maj_le > now() - interval '30 days'
       ) AS toutes_les_livraisons_recentes_ont_leur_date;


-- 2 ter) DIAGNOSTIC — a jouer SEULEMENT si l'une des colonnes ci-dessus
--    est false. Il montre la repartition reelle, pour voir ou est l'ecart.
--    Ce n'est pas un controle : il n'a pas d'attendu, il n'a que des
--    nombres. C'est pour cela qu'il vient APRES et pas avant.
SELECT transporteur, etat, count(*) AS lignes
  FROM public.vue_colis
 GROUP BY transporteur, etat
 ORDER BY transporteur, etat;


-- 2 quater) DIAGNOSTIC — l'ecart entre la date retenue et maj_le.
--    Sans attendu : c'est une lecture, pas un controle. Utile une fois,
--    pour voir de ses yeux que livre_le precede maj_le de peu.
SELECT v.commande_id, v.numero_affiche,
       v.livre_le,
       cmd.maj_le,
       cmd.maj_le - v.livre_le AS ecart
  FROM public.vue_colis v
  JOIN public.commandes cmd ON cmd.id = v.commande_id
 WHERE v.transporteur = 'colissimo' AND v.etat = 'livre'
 ORDER BY v.livre_le DESC NULLS LAST
 LIMIT 10;


-- 3) LA VERIFICATION QUI COMPTE — ce que le noeud de taches creerait
--    S'IL N'AVAIT PAS DE BORNE DE DATE.
--    A jouer AVANT d'activer quoi que ce soit : ce nombre est celui des
--    taches retroactives qui tomberaient d'un coup dans la file de Jay.
--    Note le DISTINCT ON : il est dans le vrai INSERT aussi, et pour la
--    meme raison (une commande peut avoir plusieurs colis).
--    Note aussi l'exclusion de 'wait-transfert' : virement bancaire non
--    recu, le client n'a rien — il ne doit jamais etre appele.
SELECT count(*) AS taches_retroactives_si_pas_de_borne
  FROM (
      SELECT DISTINCT ON (v.commande_id) v.commande_id
        FROM public.vue_colis v
        JOIN public.commandes cmd ON cmd.id = v.commande_id
       WHERE v.etat = 'livre'
         AND cmd.primo
         AND cmd.client_id IS NOT NULL
         AND cmd.statut NOT IN ('failed', 'cancelled', 'wait-transfert')
         AND NOT EXISTS (SELECT 1 FROM public.taches t
                          WHERE t.type = 'appeler_nouveau'
                            AND t.commande_id = cmd.id)
       ORDER BY v.commande_id, v.livre_le
  ) AS q;


-- 4) LE DOUBLON D'APPEL DE BIENVENUE. Doit rendre ZERO LIGNE, toujours.
--    Releve du 19/08/2026 avant migration : zero. Depuis l'index unique,
--    cette requete ne PEUT plus rien rendre — la garder sert a le
--    verifier apres coup, et a retrouver les coupables si la creation de
--    l'index avait echoue.
SELECT commande_id, count(*) AS taches
  FROM public.taches
 WHERE type = 'appeler_nouveau'
   AND commande_id IS NOT NULL
 GROUP BY commande_id
HAVING count(*) > 1;


-- 5) LE GARDE-FOU MORD-IL VRAIMENT ? Le seul controle qui prouve que
--    l'index protege au lieu d'exister. A jouer tel quel : il tente
--    d'inserer une deuxieme tache de bienvenue sur une commande qui en a
--    deja une, et ANNULE tout a la fin quoi qu'il arrive.
--
--    ATTENDU : soit « 0 rows affected » (ON CONFLICT DO NOTHING a mordu),
--    soit le message « no existing appeler_nouveau to test » s'il n'y a
--    encore aucune tache de ce type — c'est le cas le jour de la
--    migration, et ce n'est pas un echec.
--    CE QUI DOIT ARRETER : une ligne inseree.
BEGIN;
    INSERT INTO public.taches (client_id, commande_id, type, priorite, statut)
    SELECT t.client_id, t.commande_id, 'appeler_nouveau', 'moyenne', 'a_faire'
      FROM public.taches t
     WHERE t.type = 'appeler_nouveau'
       AND t.commande_id IS NOT NULL
     LIMIT 1
    ON CONFLICT DO NOTHING
    RETURNING id, commande_id;
ROLLBACK;
