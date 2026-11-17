-- =====================================================================
-- crm_web — role applicatif du CRM SAV CBDOO (Lot 3)
-- =====================================================================
--
-- OU LE JOUER
--   Sur la base crm_cbdoo, connecte en tant que 'postgres' (proprietaire de
--   tous les objets). Dans DBeaver, ou en psql. Le fichier est du SQL pur :
--   aucune meta-commande psql (\set, \password, \gexec), il passe tel quel
--   dans DBeaver.
--
-- QUAND LE REJOUER
--   A chaque migration qui cree une table, une vue ou une sequence.
--   Aucune regle ALTER DEFAULT PRIVILEGES n'est posee pour crm_web : c'est
--   delibere. Il ne recoit que ce qu'on lui accorde explicitement ici, donc
--   un objet nouveau lui reste invisible jusqu'au prochain rejeu.
--
-- REJOUABLE SANS EFFET DE BORD
--   Le script REVOQUE d'abord tout ce que crm_web detient, puis reaccorde la
--   liste exacte ci-dessous. Il converge donc vers l'etat voulu : un DELETE
--   accorde a la main un jour de depannage disparait au rejeu suivant.
--   Les REVOKE ne visent QUE crm_web. Ni crm_app, ni postgres, ni PUBLIC ne
--   sont touches.
--
-- LE MOT DE PASSE N'EST PAS ICI
--   Le role est cree LOGIN mais sans authentifiant : il est donc inutilisable
--   en l'etat. Le mot de passe se pose a la main, une seule fois, hors depot.
--   Procedure : infra/crm-web-role.md
--   Un rejeu de ce fichier ne touche jamais au mot de passe : aucune
--   instruction PASSWORD n'y figure, et le bloc DO ne recree pas un role
--   existant.
--
-- POURQUOI AUCUN DELETE — A DEUX EXCEPTIONS NOMMEES PRES : retours, renvois
--   Les cles etrangeres de ce schema sont heterogenes. interactions, taches
--   et retours sont en ON DELETE CASCADE ; commandes et renvois en
--   ON DELETE SET NULL. Une seule suppression de fiche client detruirait donc
--   silencieusement l'historique d'un cote, et orphelinerait les commandes de
--   l'autre — sans confirmation, sans trace, sans retour arriere.
--   L'appli est utilisee par une personne seule, sous pression, au telephone.
--   Retirer le droit vaut mieux que promettre de ne pas s'en servir.
--
--   LES EXCEPTIONS : DELETE sur retours (section 6 bis) et sur renvois
--   (section 6 ter), et sur elles seulement. Le danger decrit ci-dessus est
--   celui des CASCADES au depart de clients ; retours et renvois sont des
--   lignes FEUILLES — aucune table ne les reference, leur suppression
--   n'entraine rien (seule exception : renvois_etiquettes, migration 037,
--   en CASCADE : effacer un renvoi efface son etiquette transporteur, et
--   rien d'autre). Ce sont deux tableaux tenus a la main par Jay dans
--   l'appli, qui en est le seul ecrivain (l'import Sheet des renvois etait
--   un one-shot a declencheur manuel, termine — verifie le 17/08/2026) :
--   une erreur de frappe doit pouvoir etre effacee. L'ecran exige une
--   confirmation explicite avant chaque appel.
--   Ce n'est PAS un assouplissement general : toute nouvelle demande de
--   DELETE se justifie ligne a ligne, comme ces deux-la.
--
--   Il n'y a pas non plus de TRUNCATE : il ignore les triggers et les regles
--   de cle etrangere, et ne se recupere pas.
--
-- CE QUE CE FICHIER NE FAIT PAS, ET NE DOIT PAS FAIRE
--   1. Il ne touche pas a crm_app. C'est le role de n8n, en production.
--   2. Il ne touche pas aux deux fonctions existantes. Ni identifier_appelant
--      ni prochain_sms_a_envoyer n'est SECURITY DEFINER, et crm_app n'a AUCUN
--      GRANT EXECUTE explicite : il ne les appelle que grace au PUBLIC par
--      defaut de PostgreSQL. Un REVOKE ... FROM PUBLIC sur
--      prochain_sms_a_envoyer() couperait le canal SMS en production.
--      crm_web herite du meme PUBLIC, mais l'appel echoue de lui-meme faute
--      d'UPDATE sur sms_sortants : c'est suffisant, on ne durcit rien.
-- =====================================================================


-- ---------------------------------------------------------------------
-- TOUT OU RIEN.
--   La section 2 revoque avant que les sections 3 a 8 ne reaccordent. Sans
--   transaction, une erreur au milieu — en autocommit, le mode par defaut de
--   DBeaver — laisserait crm_web sans droit de connexion, appli en vol.
--   La transaction rend le rejeu sur une base en production sans danger :
--   soit l'etat final complet, soit l'etat d'avant, jamais d'entre-deux.
--   CREATE ROLE est transactionnel en PostgreSQL, il peut donc etre dedans.
--   Si DBeaver est regle en commit manuel, il signalera une transaction deja
--   ouverte : c'est un avertissement, pas une erreur.
-- ---------------------------------------------------------------------
BEGIN;


-- ---------------------------------------------------------------------
-- 0. Garde-fou : ce script n'a de sens que sur crm_cbdoo.
--    Les GRANT sur table ne valent que dans la base courante ; joue sur
--    'postgres' par erreur, il echouerait objet par objet dans le desordre.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF current_database() <> 'crm_cbdoo' THEN
        RAISE EXCEPTION
            'A jouer sur la base crm_cbdoo, pas sur "%". Rien n''a ete modifie.',
            current_database();
    END IF;
END
$$;


-- ---------------------------------------------------------------------
-- 1. Le role, s'il n'existe pas deja.
--    CREATE ROLE n'est pas idempotent : d'ou le test sur pg_roles.
--    Un role deja present est laisse STRICTEMENT intact — c'est ce qui
--    protege le mot de passe pose a la main.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'crm_web') THEN
        CREATE ROLE crm_web
            LOGIN
            NOSUPERUSER
            NOCREATEDB
            NOCREATEROLE
            NOREPLICATION
            NOBYPASSRLS;
        RAISE NOTICE 'Role crm_web cree, SANS mot de passe. Il ne peut pas encore se connecter : voir infra/crm-web-role.md';
    ELSE
        RAISE NOTICE 'Role crm_web deja present : attributs et mot de passe laisses inchanges.';
    END IF;
END
$$;


-- ---------------------------------------------------------------------
-- 1 bis. Plafond de connexions — CONVERGENT, hors du bloc DO.
--
--   Volontairement PAS dans la branche CREATE ci-dessus : place la-haut, il
--   ne s'appliquerait qu'a un role neuf, et un crm_web deja cree resterait
--   sans plafond pour toujours. Ici, il est repose a chaque rejeu. Meme
--   logique que la revocation prealable de la section 2.
--   C'est aussi le SEUL endroit ou le nombre 10 est ecrit : un seul point a
--   modifier le jour ou il bouge.
--
--   POURQUOI UN PLAFOND
--   Si l'appli Node fuit ses connexions, elle peut consommer max_connections
--   a elle seule et empecher n8n de joindre la base. On perdrait des
--   commandes WooCommerce a cause d'un bug dans l'ecran de Jay. Le plafond
--   rend ce scenario impossible : au-dela, c'est l'appli qui est refusee, et
--   elle seule.
--
--   LES DEUX NOMBRES VONT PAR PAIRE
--     CONNECTION LIMIT 10  ici, cote base
--     pool max = 5         cote appli (livrable 2)
--   La marge de 5 laisse de la place a une session psql de debogage pendant
--   que l'appli tourne. Si l'un des deux bouge, l'autre doit bouger aussi :
--   voir infra/crm-web-role.md.
--
--   Cet ALTER ROLE ne modifie QUE rolconnlimit. ALTER ROLE n'applique que les
--   options qu'on lui nomme : le mot de passe (rolpassword) n'est touche que
--   par une clause PASSWORD explicite, absente ici. Le rejeu reste donc sans
--   effet sur le mot de passe pose a la main.
--   Preuve a l'execution : db/verif-crm-web.sql, requete 5, colonnes
--   limite_connexions et a_un_mot_de_passe.
-- ---------------------------------------------------------------------
ALTER ROLE crm_web CONNECTION LIMIT 10;


-- ---------------------------------------------------------------------
-- 2. Remise a zero des droits de crm_web.
--    C'est ce qui rend le fichier convergent et non pas seulement rejouable.
--    Portee : le role crm_web uniquement.
--    Les fonctions ne sont volontairement pas citees (cf. en-tete).
-- ---------------------------------------------------------------------
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM crm_web;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM crm_web;
REVOKE ALL ON SCHEMA public FROM crm_web;
REVOKE ALL ON DATABASE crm_cbdoo FROM crm_web;


-- ---------------------------------------------------------------------
-- 3. Acces a la base et au schema.
--    PostgreSQL les accorde deja a PUBLIC par defaut, donc ces deux lignes
--    sont redondantes aujourd'hui. Elles sont la exprès : le jour ou
--    quelqu'un durcira PUBLIC — reflexe courant — crm_web continuera de
--    fonctionner. C'est l'origine du classique
--    « permission denied for schema public », qui ne dit jamais d'ou il vient.
-- ---------------------------------------------------------------------
GRANT CONNECT ON DATABASE crm_cbdoo TO crm_web;
GRANT USAGE   ON SCHEMA   public     TO crm_web;


-- ---------------------------------------------------------------------
-- 4. Lecture : les 13 tables.
--    Listees une par une, jamais ALL TABLES : la liste EST la specification.
--    Une table nouvelle doit etre ajoutee ici sciemment, pas heritee.
--    `avis` est la douzieme, ajoutee par la migration 007 (Lot Avis).
--    `colis` est la treizieme, ajoutee par la migration 008 (suivi des
--    livraisons). SELECT SEULEMENT, et c'est definitif : cette table est
--    ecrite par n8n (via crm_app), jamais par l'appli — ni aujourd'hui,
--    ni le jour ou l'onglet « Transporteur » s'ecrira, qui ne fera que
--    lire vue_colis. Pas d'INSERT, pas d'UPDATE, donc pas non plus de
--    USAGE sur colis_id_seq en section 8.
-- ---------------------------------------------------------------------
GRANT SELECT ON TABLE
    public.clients,
    public.commandes,
    public.lignes_commande,
    public.interactions,
    public.taches,
    public.renvois,
    public.retours,
    public.demandes_chronopost,
    public.evenements_woo,
    public.evenements_tasker,
    public.sms_sortants,
    public.avis,
    public.colis,
    -- mouvements_sav (migration 017) : le carnet des saisies Stock du
    -- SAV et leur etat d'envoi. Quatorzieme table. Ecrite par l'appli
    -- seule (section 7 ter), jamais par n8n.
    public.mouvements_sav,
    -- commandes_crm et journal_actions (migration 019, lot C du
    -- 24/09/2026) : la validation des commandes par Jay et le journal de
    -- ses actions. Ecrites par l'appli seule (section 7 quater).
    public.commandes_crm,
    public.journal_actions,
    -- notes_commande (migration 020, lot D) : les notes de commande
    -- ecrites depuis le CRM, avec l'etat de leur reflet WooCommerce.
    public.notes_commande,
    -- exports_poste et exports_poste_commandes (migration 033) : les
    -- exports du poste d'expedition et le bac de chaque commande. Ecrites
    -- par l'appli seule (section 7 sexies).
    public.exports_poste,
    public.exports_poste_commandes,
    -- retours_photos (migration 034) : les photos des colis retour venus
    -- de LUMECAV, copiees par l'appli seule (section 7 septies).
    public.retours_photos,
    -- renvois_etiquettes (migration 037) : l'etiquette transporteur (PDF)
    -- d'un renvoi, deposee par Jay, lue par le poste (section 7 octies).
    public.renvois_etiquettes
TO crm_web;


-- ---------------------------------------------------------------------
-- 5. Lecture : les 4 vues.
--    Une vue s'execute avec les droits de son proprietaire (postgres), donc
--    aucun droit n'est requis sur les tables sous-jacentes — mais elles sont
--    de toute facon toutes accordees en SELECT ci-dessus.
-- ---------------------------------------------------------------------
GRANT SELECT ON TABLE
    public.vue_appels_tasker,
    public.vue_appels_rattaches,
    public.vue_crm,
    -- vue_colis (migration 008) : tous les colis, tous les etats, les
    -- trois transporteurs. Accordee des maintenant bien qu'AUCUNE route
    -- de l'appli ne la lise encore — c'est le futur onglet
    -- « Transporteur » qui la lira. Un GRANT de lecture sur une vue que
    -- personne n'interroge ne coute rien ; l'oublier le jour ou l'ecran
    -- s'ecrira coutera une heure a chercher un « permission denied ».
    public.vue_colis
TO crm_web;


-- ---------------------------------------------------------------------
-- 6. Ecriture : quatre tables seulement.
--    clients      : note_sav, aime, evite, creation de fiche (etapes 1 et 2)
--    taches       : file du jour, passage a 'fait' (etape 3)
--    interactions : note apres appel, type 'note_vocale' (etape 2)
--    avis         : collecte et rattachement manuel (Lot Avis)
--    Rappel : maj_le n'existe que sur clients et commandes, et n'a aucun
--    trigger. Toute ecriture sur clients pose maj_le = now() elle-meme.
--    `avis` porte SA PROPRE colonne maj_le, posee par l'appli a chaque
--    upsert de collecte — meme regle, autre table.
--
--    POURQUOI avis A BESOIN D'UPDATE, ET DE QUOI IL S'AGIT.
--    Deux ecritures, deux natures :
--      - la COLLECTE, en INSERT ... ON CONFLICT (source, source_avis_id)
--        DO UPDATE : les trois sources repassent sur les memes avis, et un
--        avis modifie chez la source (Trustpilot le fait) doit se mettre a
--        jour, pas se dupliquer. Cet UPDATE ne touche JAMAIS client_id :
--        le rattachement est le geste de Jay, une collecte ne l'efface pas.
--      - le RATTACHEMENT, un UPDATE sur client_id et rien d'autre.
--    AUCUN DELETE : un avis existe chez Google, Trustpilot ou Avis
--    Garantis independamment du CRM. L'effacer ici ne l'effacerait nulle
--    part et le ferait revenir a la collecte suivante. Ce n'est pas une
--    ligne feuille tenue a la main comme retours et renvois — les deux
--    seules exceptions nommees, qui ne s'etendent pas.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE ON TABLE
    public.clients,
    public.taches,
    public.interactions,
    public.avis
TO crm_web;


-- ---------------------------------------------------------------------
-- 6 bis. retours : la SEULE table avec DELETE.
--    Onglet Retours — tableau saisi entierement a la main par Jay, aucun
--    autre ecrivain. INSERT pour noter un retour, UPDATE pour faire evoluer
--    le statut (liste blanche cote serveur), DELETE pour effacer une erreur
--    de frappe, derriere une confirmation explicite a l'ecran.
--    Ligne FEUILLE : aucune table ne reference retours, la suppression d'une
--    ligne n'entraine aucune cascade. C'est ce qui rend l'exception sure —
--    le raisonnement complet est dans l'en-tete de ce fichier.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE, DELETE ON TABLE public.retours TO crm_web;


-- ---------------------------------------------------------------------
-- 6 quater. commandes : LE SEUL GRANT AU NIVEAU COLONNE DU SCHEMA.
--
--    `commandes` appartient au webhook du Lot 1. Jusqu'a la migration 014,
--    crm_web n'y avait que SELECT : l'appli n'avait JAMAIS ecrit sur cette
--    table. `suivi_ecarte_le` est la premiere — et la seule — colonne
--    qu'elle y touche.
--
--    POURQUOI PAS UN GRANT UPDATE DE TABLE. Il donnerait a l'appli le droit
--    d'ecraser `statut`, `primo`, `client_id`, `tracking`, `pays` — c'est-a-
--    dire tout ce que n8n ecrit, et precisement ce que la frontiere entre
--    les deux existe pour empecher. Un bug de route pourrait alors defaire
--    en silence le travail d'un workflow.
--    Le grant colonne dit exactement la verite, et c'est PostgreSQL qui la
--    fait respecter — pas notre discipline. Meme methode que partout dans
--    ce chantier : rendre impossible plutot que surveiller.
--
--    CE QUE CETTE COLONNE EST : un etat d'AFFICHAGE. Jay barre une ligne de
--    l'onglet Transporteur qui n'appelle plus d'action — renvoi parti,
--    remboursement fait, client eu au telephone. Elle reste visible, barree,
--    en bas de liste, et se reactive d'un clic.
--    Elle n'est PAS dans vue_colis, et ne doit jamais y entrer : barrer ne
--    doit pas empecher la tache d'appel a la livraison.
--
--    CONSEQUENCE VOULUE : la route PATCH ne peut pas poser maj_le = now(),
--    le grant le lui interdit. Barrer ne modifie aucune donnee metier, et
--    maj_le doit continuer de dire quand la COMMANDE a change.
--
--    Ce GRANT exige la migration 014. Rejouer ce fichier avant elle
--    echouerait sur une colonne inexistante — sans degat, tout est en
--    transaction, mais autant le savoir.
-- ---------------------------------------------------------------------
GRANT UPDATE (suivi_ecarte_le) ON TABLE public.commandes TO crm_web;



-- ---------------------------------------------------------------------
-- 6 ter. renvois : la DEUXIEME exception DELETE, justifiee ligne a ligne.
--    Onglet Renvois — le CRM ecrit, il ne lit jamais le Sheet : Jay saisit,
--    modifie, coche « traite » et supprime dans l'appli ; n8n repercutera
--    vers le Google Sheet (etape 2, webhooks a venir). Le Sheet ne remonte
--    jamais — l'import des 1 432 lignes historiques etait un one-shot a
--    declencheur manuel, il ne tournera plus : l'appli est desormais le
--    SEUL ecrivain de cette table.
--    Ligne FEUILLE : aucune table ne reference renvois (verifie au schema —
--    sa seule cle etrangere SORT vers clients, en SET NULL). La suppression
--    d'une ligne n'entraine aucune cascade, et l'ecran exige une
--    confirmation explicite en deux temps avant l'appel.
--    UNE SEULE EXCEPTION depuis la migration 037 (17/11/2026) :
--    renvois_etiquettes reference renvois en ON DELETE CASCADE. Effacer un
--    renvoi efface son etiquette transporteur, et rien d'autre.
--    UPDATE couvre l'edition d'une ligne et la bascule de `traite` —
--    l'equivalent de la case a cocher du Sheet.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE, DELETE ON TABLE public.renvois TO crm_web;


-- ---------------------------------------------------------------------
-- 7. sms_sortants : INSERT seul, jamais UPDATE.
--    L'appli depose un SMS dans la file, et c'est tout. Les colonnes pris_le,
--    envoye_le, tentatives et erreur appartiennent au couple
--    prochain_sms_a_envoyer() / Tasker. Sans UPDATE, l'appli ne peut pas
--    entrer en course avec eux, ni marquer par erreur comme envoye un SMS qui
--    ne l'est pas.
--    Effet de bord voulu : crm_web herite du droit d'appeler
--    prochain_sms_a_envoyer() via PUBLIC, mais l'appel echouera faute
--    d'UPDATE. Le canal reste hors de portee de l'appli.
-- ---------------------------------------------------------------------
GRANT INSERT ON TABLE public.sms_sortants TO crm_web;


-- ---------------------------------------------------------------------
-- 7 bis. lignes_commande : INSERT, UPDATE, DELETE. commandes : UPDATE de colonnes.
--    Ouvert par la migration 016 pour « Modifier la commande » (onglet
--    Commandes). Ces deux tables etaient en lecture seule pour l'appli.
--
--    WooCommerce reste la source de verite : l'appli n'ecrit ici
--    qu'APRES que WooCommerce a accepte la modification. Une
--    resynchronisation n8n reecrit donc la meme chose, et les deux
--    ecrivains ne divergent pas. L'ordre est tenu dans server.js.
--
--    Le DELETE est la TROISIEME exception nommee, et se justifie comme
--    les deux autres : lignes_commande est une table FEUILLE (sa seule
--    cle etrangere SORT vers commandes, aucune table ne la reference),
--    enlever un produit EST la fonctionnalite, WooCommerce supprime lui
--    aussi la ligne au lieu de la desactiver, et la suppression est
--    toujours bornee a une commande, dans la transaction qui reecrit ses
--    lignes. Raisonnement complet dans la migration 016.
--
--    commandes n'a ni INSERT ni DELETE : une commande nait chez
--    WooCommerce, et l'effacer orphelinerait ses retours et ses renvois
--    (ON DELETE SET NULL) sans que personne le voie. UPDATE couvre
--    total_cts et maj_le, qui doivent suivre les lignes — et RIEN
--    d'autre : la 016 accordait l'UPDATE de toute la table, la 018 le
--    ramene aux colonnes, comme la 014 le demandait.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE, DELETE ON TABLE public.lignes_commande TO crm_web;
--    commandes : UPDATE AU NIVEAU COLONNE, pas de table (migration 018,
--    23/09/2026, en coherence avec la section 6 quater). Le panneau n'ecrit
--    que total_cts et maj_le ; suivi_ecarte_le est celle de la 014. Tout le
--    reste — statut, primo, client_id, tracking, pays — reste a n8n, et
--    c'est PostgreSQL qui le garantit.
GRANT UPDATE (total_cts, maj_le, suivi_ecarte_le) ON TABLE public.commandes TO crm_web;


-- ---------------------------------------------------------------------
-- 7 ter. mouvements_sav : INSERT, UPDATE. Pas de DELETE.
--    Ouvert par la migration 017 (chantier Stock SAV). Chaque mouvement
--    de stock saisi par Jay est ecrit ici AVANT d'etre envoye a la base
--    stock_cbdoo par le webhook n8n ; UPDATE ne sert qu'a l'etat d'envoi
--    (envoye / echec, tentatives, erreur). Une saisie fausse se
--    CONTRE-PASSE — une nouvelle ligne — parce qu'elle est peut-etre deja
--    dans le stock : un DELETE ici ne l'en retirerait pas et cacherait
--    l'ecart. La regle « aucun DELETE » ne recoit donc aucune exception.
-- ---------------------------------------------------------------------
--    Migration 035 (16/11/2026) : lumecav_le et lumecav_erreur, poses par
--    le releve LUMECAV, suivent la table. Aucun droit a ajouter.
GRANT INSERT, UPDATE ON TABLE public.mouvements_sav TO crm_web;


-- ---------------------------------------------------------------------
-- 7 quater. commandes_crm : INSERT, UPDATE. journal_actions : INSERT seul.
--    Ouvertes par la migration 019 (lot C, 24/09/2026). commandes_crm
--    porte la validation de Jay et le probleme ouvert sur une commande :
--    l'UPDATE sert a valider, remettre a valider, signaler, lever. Le
--    statut CRM lui-meme n'est pas stocke, il se calcule a la lecture.
--    journal_actions est l'historique des gestes de Jay : il s'allonge,
--    il ne se corrige pas, donc INSERT et rien d'autre. Aucun DELETE sur
--    les deux, la regle ne recoit aucune exception.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE ON TABLE public.commandes_crm   TO crm_web;
GRANT INSERT         ON TABLE public.journal_actions TO crm_web;


-- ---------------------------------------------------------------------
-- 7 quinquies. notes_commande : INSERT, UPDATE. Pas de DELETE.
--    Migration 020 (lot D). Une note s'ecrit ici AVANT de partir vers
--    customer_note WooCommerce ; UPDATE ne sert qu'a l'etat du reflet
--    (woo_ok, woo_erreur). Une note ne s'efface pas : elle est peut-etre
--    deja chez WooCommerce, et un journal s'allonge.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE ON TABLE public.notes_commande TO crm_web;


-- ---------------------------------------------------------------------
-- 7 sexies. exports_poste, exports_poste_commandes : INSERT, UPDATE. Pas de DELETE.
--    Migration 033 (20/10/2026). Le poste d'expedition POSTe chaque export
--    sur /api/expedition/exports ; l'appli est le SEUL ecrivain, n8n n'y
--    touche pas.
--    INSERT pour un export recu et ses commandes. UPDATE pour deux gestes
--    seulement : le second envoi du meme export (la file du poste
--    reessaie jusqu'au 200), qui est un ON CONFLICT DO UPDATE et jamais un
--    doublon, et l'annulation, qui pose annule_le.
--    AUCUN DELETE : une annulation se garde (annule_le), elle ne s'efface
--    pas, et le numero d'export du jour se calcule en sautant les exports
--    annules. Effacer une ligne ferait mentir ce calcul sans laisser de
--    trace. La regle ne recoit aucune exception.
--    Aucune sequence : les deux cles sont du texte donne par le poste.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE ON TABLE
    public.exports_poste,
    public.exports_poste_commandes
TO crm_web;


-- ---------------------------------------------------------------------
-- 7 septies. retours_photos : INSERT, UPDATE. Pas de DELETE.
--    Migration 034 (14/11/2026). Le releve periodique du serveur copie
--    les photos des colis retour photographies a LUMECAV ; l'appli est le
--    SEUL ecrivain, n8n n'y touche pas.
--    INSERT pour la ligne (le chemin de la photo), UPDATE pour y poser la
--    copie (octets) ou la raison d'une copie ratee.
--    AUCUN DELETE : un retour venu de LUMECAV ne se supprime pas (la route
--    DELETE /api/retours/:id le refuse), ses photos non plus.
--    Les colonnes retours.lumecav_* suivent la table retours (section
--    6 bis) : aucun droit a ajouter pour elles.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE ON TABLE public.retours_photos TO crm_web;


-- ---------------------------------------------------------------------
-- 7 octies. renvois_etiquettes : INSERT, UPDATE. Pas de DELETE.
--    Migration 037 (17/11/2026). Jay depose le PDF de l'etiquette
--    transporteur d'un renvoi dans l'onglet Renvois ; le poste
--    d'expedition le lit (GET /api/expedition/renvois/:id/etiquette) et
--    l'imprime au scan du bac.
--    INSERT pour un premier depot, UPDATE pour un remplacement (un
--    ON CONFLICT DO UPDATE : une etiquette par renvoi, jamais deux).
--    AUCUN DELETE : une etiquette se remplace, elle ne se retire pas. Elle
--    part avec son renvoi (ON DELETE CASCADE), et cette cascade tourne
--    avec les droits du proprietaire de la table, pas ceux de crm_web.
--    Aucune sequence : la cle est l'id du renvoi.
-- ---------------------------------------------------------------------
GRANT INSERT, UPDATE ON TABLE public.renvois_etiquettes TO crm_web;


-- ---------------------------------------------------------------------
-- 8. Sequences : USAGE sur les neuf tables ou l'appli insere.
--    Sans USAGE, un INSERT sur une colonne id en DEFAULT nextval(...) echoue
--    avec « permission denied for sequence », alors meme que l'INSERT sur la
--    table est accorde. Piege classique, message peu parlant.
--    USAGE seul : suffit pour nextval(). Pas de SELECT (lire last_value n'a
--    aucun usage ici), pas d'UPDATE (setval reecrirait le compteur).
--    commandes ne figure pas ici : l'appli n'y insere pas, une commande
--    nait chez WooCommerce. lignes_commande y figure depuis la migration
--    016, l'appli insere un produit ajoute a une commande existante.
-- ---------------------------------------------------------------------
GRANT USAGE ON SEQUENCE
    public.clients_id_seq,
    public.taches_id_seq,
    public.interactions_id_seq,
    public.sms_sortants_id_seq,
    public.retours_id_seq,
    public.renvois_id_seq,
    public.avis_id_seq,
    public.lignes_commande_id_seq,
    public.mouvements_sav_id_seq,
    public.journal_actions_id_seq,
    public.notes_commande_id_seq,
    public.retours_photos_id_seq
TO crm_web;


-- ---------------------------------------------------------------------
-- 9. Rappel final.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_authid
        WHERE rolname = 'crm_web' AND rolpassword IS NOT NULL
    ) THEN
        RAISE NOTICE 'Droits poses. crm_web n''a TOUJOURS PAS de mot de passe : il ne peut pas se connecter. Voir infra/crm-web-role.md';
    ELSE
        RAISE NOTICE 'Droits poses. crm_web a deja un mot de passe, laisse intact.';
    END IF;
END
$$;


COMMIT;

-- Verification, droit par droit : db/verif-crm-web.sql
