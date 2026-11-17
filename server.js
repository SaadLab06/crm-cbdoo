// =====================================================================
// CRM SAV CBDOO — serveur unique : API JSON + appli React compilee
// =====================================================================
//
// Livrable 6, etape 0. Trois routes : login, logout, sante. Rien d'autre.
// La recherche, la fiche client et la timeline sont l'etape 1.
//
// Une seule origine, donc pas de CORS, une seule route Traefik, un seul
// certificat, une seule chose a redemarrer.
//
// NOTE POUR LA RELECTURE — ce fichier est en modules ES ("type": "module"
// dans package.json). On ecrit donc `import` et non `require`. C'est le
// meme systeme de modules que le code React du dossier src/, ce qui evite
// d'avoir deux conventions dans un depot tenu par une seule personne.
// =====================================================================

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieSession from 'cookie-session';
import { verify as verifierArgon2 } from '@node-rs/argon2';
// Comparaison en temps constant des secrets des deux routes sans session
// (ingestion des avis, exports du poste d'expedition). Une egalite
// ordinaire s'arrete au premier caractere different : la duree de la reponse
// renseigne alors sur le prefixe juste, et une route sans session de
// l'appli se devine caractere par caractere.
import { createHash, timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { analyser } from './sms-segments.js';
// Partage avec src/Commandes.jsx : l'apercu montre a Jay exactement ce que
// le serveur va construire, parce que c'est le meme code.
import {
    decouperProduit, nommerProduit, redigerNoteModification, normaliserNoteClient, cleNom,
    retirerAjoutDeLaNote, ligneARetirer,
} from './composition-commande.js';
import { catalogueBoutique, normaliserNom } from './catalogue-boutique.js';
// Partage avec src/Stock.jsx : les six types de mouvement de stock, leurs
// libelles et ce que chacun exige. Une seule liste des deux cotes.
import {
    TYPES_MOUVEMENT, TYPE_CONTRE_PASSATION, typeMouvement, libelleType,
    grammesLigne, referenceTicket, sansMarqueCadeau,
} from './mouvements-stock.js';
// Partage avec src/Commandes.jsx : les libelles courts des paiements et des
// livraisons, et le transporteur qu'on en deduit. Un seul dictionnaire.
import {
    libellePaiement, libelleLivraison, transporteurDeCommande, MODES_LIVRAISON, MODE_AUTRE,
} from './libelles-commande.js';
// Partage avec l'appli : le statut CRM (calcule a la lecture, jamais fige),
// le retard d'expedition, le statut d'un colis, et les listes blanches des
// motifs de probleme et des actions du journal. Lot C, 24/09/2026.
import { estAvantMiseEnService, JOURS_ARCHIVAGE_TACHES, JOURS_RELAIS_ALERTE } from './config-metier.js';
import {
    STATUTS_CRM, MOTIFS_PROBLEME, ACTIONS_JOURNAL, SLUGS_WOO,
    enrichirCommande, calculerStatutColis, libelleMotifProbleme,
    statutColisParCode as statutColisParCodeServeur,
    STATUTS_CRM_SANS_STOCK, stockAutorise, messageNoteSeule,
    meilleurColis, rangColis, situerColis,
} from './statut-commande.js';

const RACINE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(RACINE, 'dist');

// Pose par le Dockerfile (ENV NODE_ENV=production). Absent en developpement
// sur le Mac. Ne sert qu'a un seul endroit : le drapeau Secure du cookie.
const EN_PRODUCTION = process.env.NODE_ENV === 'production';


// ---------------------------------------------------------------------
// 1. Configuration — on refuse de demarrer mal configure.
//
//    Compose passe les variables une par une (bloc du livrable 5). Si l'une
//    manque de /root/.env, Compose substitue une CHAINE VIDE et se contente
//    d'un avertissement dans sa sortie. Sans les controles ci-dessous, l'appli
//    demarrerait et la panne n'apparaitrait qu'a la premiere connexion de Jay.
//
//    Le prefixe CRM_ n'est pas decoratif : /root/.env est partage avec n8n.
// ---------------------------------------------------------------------
const URL_BASE = process.env.CRM_DATABASE_URL;
const SECRET_SESSION = process.env.CRM_SESSION_SECRET;
const EMPREINTE = process.env.CRM_PASSWORD_HASH;
const PORT = Number(process.env.CRM_PORT ?? 3000);
// L'envoi de mails et le marquage « traite » passent par deux webhooks n8n
// authentifies par le MEME en-tete x-crm-secret.
// LE SECRET NE DOIT JAMAIS APPARAITRE dans un journal, un message d'erreur
// ou une reponse au front — il n'est ecrit QUE dans l'en-tete des appels.
const URL_WEBHOOK_MAIL = process.env.CRM_WEBHOOK_MAIL_ENVOI;
const URL_WEBHOOK_MAIL_TRAITE = process.env.CRM_WEBHOOK_MAIL_TRAITE;
const SECRET_WEBHOOK_MAIL = process.env.CRM_SECRET_WEBHOOK_MAIL;
// Les trois webhooks n8n qui repercutent les RENVOIS vers le Google Sheet
// (etape 2 de l'onglet Renvois) — memes regles que les mails : POST,
// authentifies par le MEME secret dans x-crm-secret, reponse { ok: true }.
const URL_WEBHOOK_RENVOI_CREER = process.env.CRM_WEBHOOK_RENVOI_CREER;
const URL_WEBHOOK_RENVOI_MODIFIER = process.env.CRM_WEBHOOK_RENVOI_MODIFIER;
const URL_WEBHOOK_RENVOI_SUPPRIMER = process.env.CRM_WEBHOOK_RENVOI_SUPPRIMER;
// Le webhook n8n qui ajoute une note a customer_note dans WooCommerce
// (onglet Commandes, panneau « Modifier ») — LA SEULE ecriture Woo du CRM,
// jamais les lignes ni le total (27/09/2026). Memes regles que les mails
// et les renvois : POST, authentifie par x-crm-secret, meme secret.
//
// POURQUOI PAR n8n ET NON EN DIRECT. L'appli n'a PAS les identifiants
// WooCommerce et ne doit pas les avoir : .env.example le dit explicitement,
// le bloc environment: du compose ne lui transmet ni WOO_CK ni WOO_CS. n8n
// les a deja pour le CRM-SAV. Un appel direct demanderait de faire entrer
// deux secrets de plus dans le conteneur pour dupliquer un canal qui existe.
const URL_WEBHOOK_COMMANDE = process.env.CRM_WEBHOOK_COMMANDE_MODIFIER;
// La boutique, pour LIRE le catalogue (Store API publique, sans aucun
// identifiant). Voir catalogue-boutique.js : c'est ce qui donne les
// `variation_id`, sans lesquels WooCommerce ne sait pas ajouter une ligne.
const URL_BOUTIQUE = process.env.CRM_BOUTIQUE_URL;
// Plafond de « Modifier » (lignes par saisie), cote serveur. Le front
// l'applique aussi, mais c'est ICI qu'il fait foi : un front est une
// suggestion.
const LIMITE_LIGNES_MODIFICATION = 40; // garde-fou contre une saisie aberrante
const DELAI_WEBHOOK_COMMANDE_MS = 20000;
// --- STOCK SAV ------------------------------------------------------
// La base STOCK (stock_cbdoo, dans le meme crm-postgres), en LECTURE
// SEULE, role stock_lecture. C'est la seule exception a « le SAV ne lit
// jamais le stock » : l'ecran Mouvements est un ecran de controle, pas
// une logique metier. Aucune route n'ecrit dans cette base : tout ce qui
// y entre passe par le webhook n8n ci-dessous. DECISIONS-stock.md, D2.
const URL_STOCK = process.env.CRM_STOCK_DATABASE_URL;
// Le webhook n8n qui INSERE un mouvement dans stock_cbdoo. Memes regles
// que les mails, les renvois et la commande : POST, x-crm-secret, meme
// secret. Le CRM recoit un accuse (200 / 409 doublon / 4xx refus), il ne
// lit rien d'autre par ce canal.
const URL_WEBHOOK_STOCK = process.env.CRM_WEBHOOK_STOCK_MOUVEMENT;
// Le webhook n8n qui LIT une commande chez WooCommerce (statut + meta),
// pour savoir si elle est EXPORTEE. Meme raison que pour la modification
// de commande : l'appli n'a pas WOO_CK/WOO_CS et ne doit pas les avoir.
const URL_WEBHOOK_COMMANDE_LIRE = process.env.CRM_WEBHOOK_COMMANDE_LIRE;
// Le nom de la meta « Export Status », RELEVE EN PRODUCTION par Karol le
// 23/09/2026 (evenements_woo, commande 457166 exportee) : `woe_order_exported`
// = '1', posee par « Advanced Order Export for WooCommerce » (prefixe woe_).
// Une commande non exportee ne porte PAS la meta. La variable reste la pour
// le jour ou le plugin change ; plusieurs noms, separes par des virgules,
// s'essaient dans l'ordre.
const CLES_META_EXPORT = String(process.env.CRM_EXPORT_META_CLES ?? 'woe_order_exported')
    .split(',').map((s) => s.trim()).filter((s) => s.length > 0);
// Ce que veut dire l'ABSENCE de la meta sur une commande :
//   'non_exportee' (defaut) — le plugin ne pose la meta qu'a l'export :
//                  absente veut dire pas encore exportee (releve du 23/09).
//   'inconnue'     — on ne sait pas, et on le dit : une annulation est
//                  refusee, le panneau de Saad avertit sans bloquer.
//
// LA LECTURE EST TOUJOURS EN DIRECT chez WooCommerce, par le webhook n8n
// crm-commande-lire — JAMAIS depuis evenements_woo : la meta n'y apparait
// que si un webhook est arrive apres l'export, et une commande exportee
// restee en Processing peut ne pas l'avoir dans son dernier webhook.
const META_EXPORT_ABSENTE = process.env.CRM_EXPORT_META_ABSENTE ?? 'non_exportee';
// « Saisi par » : l'appli n'a qu'un utilisateur et la session ne porte
// aucun nom. DECISIONS-stock.md, D8.
const UTILISATEUR_SAV = String(process.env.CRM_UTILISATEUR_SAV ?? 'Jay').trim() || 'Jay';
// Plafonds et delais du chantier Stock, cote serveur.
const LIMITE_LIGNES_MOUVEMENT = 40;       // meme garde-fou que la modification
const LIMITE_MOUVEMENTS_AFFICHES = 300;   // l'ecran Mouvements, sans pagination
const LONGUEUR_COMMENTAIRE_MAX = 500;
const DELAI_WEBHOOK_STOCK_MS = 15000;
const DELAI_WEBHOOK_LECTURE_MS = 10000;
const ETATS_ENVOI_STOCK = new Set(['en_attente', 'envoye', 'echec']);
// --- ONGLET AVIS -----------------------------------------------------
// La cle publique d'Avis Garantis. Elle N'EST PAS SECRETE : l'API publique
// n'a aucune authentification et sa documentation invite a l'appeler en ajax
// depuis le site. Elle est quand meme ici, et pas en dur dans le JSX, pour
// une raison de chemin : le jour ou l'on passera a l'API PRIVEE, la cle sera
// sensible et il n'y aura rien a deplacer.
// L'APPEL SE FAIT COTE SERVEUR, jamais depuis le navigateur de Jay.
const CLE_AVIS_GARANTIS = process.env.CRM_AVIS_GARANTIS_CLE;
// 'site' aujourd'hui, et rien d'autre : les scopes produits sont abandonnes
// pour l'instant. La variable existe pour qu'on puisse en ajouter un plus
// tard sans retoucher le code — mais RIEN ICI NE LES ATTEND.
const SCOPE_AVIS_GARANTIS = process.env.CRM_AVIS_GARANTIS_SCOPE || 'site';
// Le secret que n8n presente en en-tete x-crm-secret sur /api/avis/ingerer.
// DISTINCT de CRM_SECRET_WEBHOOK_MAIL, et c'est deliberé : celui-la protege
// des appels SORTANTS du CRM vers n8n, celui-ci une porte ENTRANTE, une des
// deux routes de l'appli qui ne demandent pas de session. Deux directions, deux
// secrets — une fuite de l'un ne doit pas ouvrir l'autre.
const SECRET_INGESTION_AVIS = process.env.CRM_SECRET_INGESTION_AVIS;
// --- POSTE D'EXPEDITION ----------------------------------------------
// Le secret que le poste d'expedition (l'appli Python du portable, hors de
// ce depot) presente en en-tete x-crm-secret sur POST /api/expedition/exports,
// la deuxieme route sans session. DISTINCT de tous les autres secrets : de
// CRM_SECRET_WEBHOOK_MAIL (appels sortants vers n8n), de
// CRM_SECRET_INGESTION_AVIS (la porte entrante de n8n) et de ceux que le
// poste detient pour ses propres services. Une porte, un ecrivain, un
// secret : une fuite du portable n'ouvre que cette route, et cette route
// n'ecrit que dans exports_poste et exports_poste_commandes.
const SECRET_EXPORT_POSTE = process.env.CRM_SECRET_EXPORT_POSTE;
// --- RETOURS LUMECAV (migration 034, 14/11/2026) ----------------------
// Le pont « retours LUMECAV » : un colis retour photographie a LUMECAV
// arrive seul dans l'onglet Retours, la decision de Jay repart. C'EST CE
// SERVEUR QUI APPELLE le CRM LUMECAV (releve periodique), jamais l'inverse.
// Contrat et marche de mise en ligne : infra/retours-lumecav.md.
//
// TROIS VARIABLES, FACULTATIVES ENSEMBLE : l'adresse du CRM LUMECAV
// (racine seule, https://), et les deux lignes de la cle du role
// lumecav_sav (apikey de la passerelle, puis jeton). ABSENTES, LE PONT EST
// ETEINT et l'appli demarre comme avant : contrairement aux autres
// variables, celles-ci ne font JAMAIS refuser le demarrage. Une panne de
// l'onglet Retours ne vaut pas une appli hors service.
// LE JETON NE DOIT JAMAIS APPARAITRE dans un journal, une erreur ou une
// reponse : il n'est ecrit que dans l'en-tete Authorization des appels.
const URL_LUMECAV = String(process.env.CRM_LUMECAV_URL ?? '').trim().replace(/\/+$/, '');
const APIKEY_LUMECAV = String(process.env.CRM_LUMECAV_APIKEY ?? '').trim();
const JETON_LUMECAV = String(process.env.CRM_LUMECAV_JETON ?? '').trim();
const LUMECAV_ACTIF = URL_LUMECAV.startsWith('https://')
    && APIKEY_LUMECAV.length > 0 && JETON_LUMECAV.length > 0;
// Le releve : toutes les 2 minutes, le premier 45 s apres le demarrage.
const INTERVALLE_RELEVE_LUMECAV = 2 * 60 * 1000;
const DELAI_PREMIER_RELEVE_LUMECAV = 45 * 1000;
const DELAI_APPEL_LUMECAV_MS = 15_000;
const DELAI_PHOTO_LUMECAV_MS = 30_000;
// Une photo de tablette pese 1 a 4 Mo. Au-dela de 15 Mo ce n'est pas une
// photo de colis : elle est ecartee, avec sa raison.
const TAILLE_PHOTO_LUMECAV_MAX = 15 * 1024 * 1024;
const ESSAIS_PHOTO_LUMECAV_MAX = 20;       // ~40 minutes, puis on n'insiste plus
const PHOTOS_PAR_RELEVE_LUMECAV = 10;
const PHOTOS_PAR_RETOUR_LUMECAV = 12;
const ETATS_PAR_RELEVE_LUMECAV = 200;
// « SAV 12 » : la forme du numero que LUMECAV ecrit au feutre sur le colis.
const FORME_RETOUR_LUMECAV = /^SAV \d{1,9}$/;
// La cle de LUMECAV ne lit que colis/... : on ne demande rien d'autre.
const FORME_CHEMIN_PHOTO_LUMECAV = /^colis\/[A-Za-z0-9._\/-]{1,300}$/;
const TYPES_PHOTO_LUMECAV = new Set(['image/jpeg', 'image/png', 'image/webp']);
// Le motif affiche a Jay, par type de retour. Un type inconnu ne casse rien.
const MOTIFS_RETOUR_LUMECAV = {
    retour_client: 'Le client renvoie le produit',
    non_livre: 'Colis non livré',
};
const MOTIF_RETOUR_LUMECAV_INCONNU = 'Retour reçu à LUMECAV';
const PRODUIT_RETOUR_LUMECAV = 'Colis fermé';
const DECISIONS_LUMECAV = new Set(['remise_en_stock', 'renvoi']);
const STATUT_LUMECAV_RECU = 'reçu';
const STATUT_LUMECAV_PRIS = 'envoyé au SAV';
const STATUT_LUMECAV_DECIDE = 'décidé';
const STATUT_LUMECAV_TRAITE = 'traité';
// LES LIGNES DE STOCK DE JAY, envoyees au CRM LUMECAV par le meme pont
// (migration 035, 16/11/2026). La DATE DE MISE EN SERVICE, en ISO
// (2026-11-20 ou 2026-11-20T08:00:00+01:00) : seules les lignes de
// mouvements_sav creees DEPUIS cette date partent. ABSENTE, RIEN NE PART :
// pas d'historique, jamais. Illisible, rien ne part non plus, et le journal
// le dit. Comme les trois autres, elle ne fait jamais refuser le demarrage.
const MOUVEMENTS_LUMECAV_DEPUIS_BRUT = String(process.env.CRM_LUMECAV_MOUVEMENTS_DEPUIS ?? '').trim();
const MOUVEMENTS_LUMECAV_DEPUIS = MOUVEMENTS_LUMECAV_DEPUIS_BRUT.length > 0
    && /^\d{4}-\d{2}-\d{2}/.test(MOUVEMENTS_LUMECAV_DEPUIS_BRUT)
    && !Number.isNaN(Date.parse(MOUVEMENTS_LUMECAV_DEPUIS_BRUT))
    ? new Date(MOUVEMENTS_LUMECAV_DEPUIS_BRUT).toISOString() : null;
const MOUVEMENTS_PAR_RELEVE_LUMECAV = 50;
// La DATE DE MISE EN SERVICE des taches d'avis, AAAA-MM-JJ. Obligatoire.
// Voir le commentaire de creerTachesAvis() : sans elle, la premiere collecte
// creerait une tache pour chacun des 196 avis historiques non-5.
const AVIS_TACHES_DEPUIS = process.env.CRM_AVIS_TACHES_DEPUIS;

const LONGUEUR_SECRET_MINIMALE = 32;

function refuser(message) {
    console.error(`[config] ${message}`);
    process.exit(1);
}

if (!URL_BASE) {
    refuser(
        "CRM_DATABASE_URL est absente ou vide.\n" +
        "         Verifier la variable dans /root/.env sur le VPS, puis le bloc\n" +
        "         environment: du service dans /root/docker-compose.yml.\n" +
        "         Procedure : infra/crm-web-role.md"
    );
}

if (!SECRET_SESSION || SECRET_SESSION.length < LONGUEUR_SECRET_MINIMALE) {
    refuser(
        `CRM_SESSION_SECRET est absente, vide, ou plus courte que ${LONGUEUR_SECRET_MINIMALE} caracteres.\n` +
        "         C'est la cle qui signe les cookies de session : elle doit etre un\n" +
        "         secret ALEATOIRE, jamais une chaine choisie a la main.\n" +
        "         La produire avec : openssl rand -hex 32\n" +
        "         Procedure : infra/crm-session.md"
    );
}

// L'empreinte argon2id commence toujours par $argon2id$. Ce controle attrape
// les deux erreurs reelles : avoir colle le mot de passe en clair au lieu de
// l'empreinte, et avoir laisse Docker Compose manger les $ de l'empreinte lors
// de la substitution de variables du fichier .env.
if (!EMPREINTE || !EMPREINTE.startsWith('$argon2id$')) {
    refuser(
        "CRM_PASSWORD_HASH est absente, ou ne ressemble pas a une empreinte argon2id.\n" +
        "         Une empreinte valide commence par $argon2id$ — ce n'est pas le cas ici.\n" +
        "         Deux causes probables :\n" +
        "           1. le mot de passe en clair a ete colle a la place de l'empreinte ;\n" +
        "           2. les $ de l'empreinte ont ete manges par la substitution de\n" +
        "              variables de Docker Compose : la valeur doit etre entre\n" +
        "              APOSTROPHES SIMPLES dans /root/.env.\n" +
        "         Regenerer avec : node outils/generer-hash-argon2.js\n" +
        "         Procedure : infra/crm-session.md"
    );
}


if (!URL_WEBHOOK_MAIL || !URL_WEBHOOK_MAIL.startsWith('https://')) {
    refuser(
        "CRM_WEBHOOK_MAIL_ENVOI est absente, vide, ou ne commence pas par https://.\n" +
        "         C'est l'URL du webhook n8n qui envoie les reponses mail.\n" +
        "         Ajouter la variable dans /root/.env sur le VPS, puis la ligne\n" +
        "         correspondante au bloc environment: du service crm dans\n" +
        "         /root/docker-compose.yml — Compose passe les variables une par une."
    );
}

if (!URL_WEBHOOK_MAIL_TRAITE || !URL_WEBHOOK_MAIL_TRAITE.startsWith('https://')) {
    refuser(
        "CRM_WEBHOOK_MAIL_TRAITE est absente, vide, ou ne commence pas par https://.\n" +
        "         C'est l'URL du webhook n8n qui pose le libelle « traite » sur un fil\n" +
        "         Gmail. Ajouter la variable dans /root/.env sur le VPS, puis la ligne\n" +
        "         correspondante au bloc environment: du service crm dans\n" +
        "         /root/docker-compose.yml — Compose passe les variables une par une."
    );
}

if (!SECRET_WEBHOOK_MAIL) {
    refuser(
        "CRM_SECRET_WEBHOOK_MAIL est absente ou vide.\n" +
        "         C'est le secret d'authentification du webhook n8n d'envoi de mails\n" +
        "         (en-tete x-crm-secret). Ajouter la variable dans /root/.env sur le\n" +
        "         VPS, puis la ligne correspondante au bloc environment: du service\n" +
        "         crm dans /root/docker-compose.yml. Sa valeur ne doit etre affichee\n" +
        "         nulle part."
    );
}

// Les trois webhooks renvois, meme politique : l'appli refuse de demarrer
// mal configuree plutot que d'echouer en silence a la premiere ecriture.
for (const [nom, url] of [
    ['CRM_WEBHOOK_RENVOI_CREER', URL_WEBHOOK_RENVOI_CREER],
    ['CRM_WEBHOOK_RENVOI_MODIFIER', URL_WEBHOOK_RENVOI_MODIFIER],
    ['CRM_WEBHOOK_RENVOI_SUPPRIMER', URL_WEBHOOK_RENVOI_SUPPRIMER],
]) {
    if (!url || !url.startsWith('https://')) {
        refuser(
            `${nom} est absente, vide, ou ne commence pas par https://.\n` +
            "         C'est une des trois URLs de webhook n8n qui repercutent les\n" +
            "         renvois vers le Google Sheet (onglet Renvois, etape 2). Ajouter\n" +
            "         la variable dans /root/.env sur le VPS, puis la ligne\n" +
            "         correspondante au bloc environment: du service crm dans\n" +
            "         /root/docker-compose.yml — Compose passe les variables une par une.\n" +
            "         Le secret, lui, est le meme que les mails : CRM_SECRET_WEBHOOK_MAIL."
        );
    }
}

// Le pont « retours LUMECAV » : trois variables, ensemble ou pas du tout.
// UNE CONFIGURATION PARTIELLE N'ARRETE PAS L'APPLI : elle eteint le pont et
// le dit ici, en clair, sans jamais afficher une valeur.
if (!LUMECAV_ACTIF && (URL_LUMECAV || APIKEY_LUMECAV || JETON_LUMECAV)) {
    console.warn(
        '[config] retours LUMECAV : configuration INCOMPLETE, le pont reste ETEINT.\n' +
        `         CRM_LUMECAV_URL ${URL_LUMECAV ? (URL_LUMECAV.startsWith('https://') ? 'presente' : 'ne commence pas par https://') : 'ABSENTE'}, ` +
        `CRM_LUMECAV_APIKEY ${APIKEY_LUMECAV ? 'presente' : 'ABSENTE'}, ` +
        `CRM_LUMECAV_JETON ${JETON_LUMECAV ? 'presente' : 'ABSENTE'}.\n` +
        '         Procedure : infra/retours-lumecav.md'
    );
}

if (MOUVEMENTS_LUMECAV_DEPUIS_BRUT.length > 0 && MOUVEMENTS_LUMECAV_DEPUIS === null) {
    console.warn(
        '[config] CRM_LUMECAV_MOUVEMENTS_DEPUIS n\'est pas une date lisible (attendu : 2026-11-20 ou\n' +
        '         2026-11-20T08:00:00+01:00). AUCUNE ligne de stock ne part vers LUMECAV.\n' +
        '         Procedure : infra/retours-lumecav.md'
    );
}

// L'adresse de la boutique. Elle n'est PAS un secret : la Store API est
// publique, c'est celle que sert le site a ses visiteurs. Mais sans elle,
// le panneau « Modifier » et l'onglet Stock SAV ne savent pas quels
// grammages existent ni quel variation_id porter sur un mouvement.
if (!URL_BOUTIQUE || !URL_BOUTIQUE.startsWith('https://')) {
    refuser(
        "CRM_BOUTIQUE_URL est absente, vide, ou ne commence pas par https://.\n" +
        "         C'est l'adresse de la boutique WooCommerce, par exemple\n" +
        "         https://cbdoo.fr — RACINE SEULE, sans /wp-json ni chemin.\n" +
        "         Elle sert a lire le catalogue par la Store API PUBLIQUE :\n" +
        "         aucun identifiant n'est necessaire, et aucun ne doit etre\n" +
        "         ajoute ici."
    );
}

// Le webhook de modification de commande, meme politique. Sans lui, « Modifier
// la commande » ecrirait en base une commande que WooCommerce ignore, donc un
// colis prepare avec les mauvais produits. Mieux vaut ne pas demarrer.
if (!URL_WEBHOOK_COMMANDE || !URL_WEBHOOK_COMMANDE.startsWith('https://')) {
    refuser(
        "CRM_WEBHOOK_COMMANDE_MODIFIER est absente, vide, ou ne commence pas par https://.\n" +
        "         C'est l'URL du webhook n8n qui applique une modification de commande\n" +
        "         dans WooCommerce (onglet Commandes). L'appli n'a pas les identifiants\n" +
        "         WooCommerce et ne doit pas les avoir : n8n les porte deja.\n" +
        "         Ajouter la variable dans /root/.env sur le VPS, puis la ligne\n" +
        "         correspondante au bloc environment: du service crm dans\n" +
        "         /root/docker-compose.yml. Le secret est le meme que les mails."
    );
}

// Le chantier Stock SAV, meme politique : un conteneur qui refuse de
// demarrer plutot qu'une saisie qui part nulle part.
if (!URL_STOCK) {
    refuser(
        "CRM_STOCK_DATABASE_URL est absente ou vide.\n" +
        "         C'est l'URL de la base STOCK (stock_cbdoo, role stock_lecture, lecture\n" +
        "         seule), pour l'ecran Mouvements. Meme conteneur crm-postgres que la\n" +
        "         base du CRM, autre base, autre role. Procedure : infra/stock.md"
    );
}

for (const [nom, url, role] of [
    ['CRM_WEBHOOK_STOCK_MOUVEMENT', URL_WEBHOOK_STOCK,
        'insere un mouvement de stock dans stock_cbdoo'],
    ['CRM_WEBHOOK_COMMANDE_LIRE', URL_WEBHOOK_COMMANDE_LIRE,
        "lit une commande chez WooCommerce pour connaitre son etat d'export"],
]) {
    if (!url || !url.startsWith('https://')) {
        refuser(
            `${nom} est absente, vide, ou ne commence pas par https://.\n` +
            `         C'est l'URL du webhook n8n qui ${role}.\n` +
            "         Ajouter la variable dans /root/.env sur le VPS, puis la ligne\n" +
            "         correspondante au bloc environment: du service crm dans\n" +
            "         /root/docker-compose.yml. Le secret est le meme que les mails.\n" +
            "         Procedure : infra/stock.md"
        );
    }
}

if (CLES_META_EXPORT.length === 0) {
    refuser(
        "CRM_EXPORT_META_CLES est vide.\n" +
        "         C'est la liste (separee par des virgules) des noms de meta WooCommerce\n" +
        "         qui portent l'etat d'export d'une commande. Laisser la variable\n" +
        "         absente pour prendre le defaut, ou y mettre le nom releve : infra/stock.md"
    );
}

if (!['inconnue', 'non_exportee'].includes(META_EXPORT_ABSENTE)) {
    refuser(
        "CRM_EXPORT_META_ABSENTE doit valoir 'inconnue' ou 'non_exportee'.\n" +
        "         Elle dit ce que signifie l'ABSENCE de la meta d'export sur une\n" +
        "         commande. Laisser la variable absente pour prendre 'inconnue'."
    );
}

// L'onglet Avis, meme politique que tout le reste de cette section : plutot
// un conteneur qui refuse de demarrer, visible dans le journal, qu'une
// collecte qui ne part jamais ou une file qui se remplit d'un coup.
if (!CLE_AVIS_GARANTIS) {
    refuser(
        "CRM_AVIS_GARANTIS_CLE est absente ou vide.\n" +
        "         C'est la cle publique du compte Avis Garantis, celle qui figure\n" +
        "         dans l'URL de l'API publique. Ajouter la variable dans /root/.env\n" +
        "         sur le VPS, puis la ligne correspondante au bloc environment: du\n" +
        "         service crm dans /root/docker-compose.yml."
    );
}

if (!SECRET_INGESTION_AVIS || SECRET_INGESTION_AVIS.length < LONGUEUR_SECRET_MINIMALE) {
    refuser(
        `CRM_SECRET_INGESTION_AVIS est absente, vide, ou fait moins de ${LONGUEUR_SECRET_MINIMALE} caracteres.\n` +
        "         C'est le secret que n8n presente en en-tete x-crm-secret pour\n" +
        "         deposer les avis Google et Trustpilot sur POST /api/avis/ingerer.\n" +
        "         C'est une des deux routes de l'appli qui ne demandent pas de session :\n" +
        "         son secret doit etre aleatoire, jamais choisi a la main.\n" +
        "             openssl rand -hex 32\n" +
        "         Sa valeur ne doit etre affichee nulle part."
    );
}

if (!SECRET_EXPORT_POSTE || SECRET_EXPORT_POSTE.length < LONGUEUR_SECRET_MINIMALE) {
    refuser(
        `CRM_SECRET_EXPORT_POSTE est absente, vide, ou fait moins de ${LONGUEUR_SECRET_MINIMALE} caracteres.\n` +
        "         C'est le secret que le poste d'expedition presente en en-tete\n" +
        "         x-crm-secret pour deposer ses exports (bac et numero d'export)\n" +
        "         sur POST /api/expedition/exports. C'est une des deux routes de\n" +
        "         l'appli qui ne demandent pas de session : son secret doit etre\n" +
        "         aleatoire, jamais choisi a la main.\n" +
        "             openssl rand -hex 32\n" +
        "         Sa valeur ne doit etre affichee nulle part."
    );
}

// Le meme secret sur deux portes reviendrait a n'en avoir qu'une : une fuite
// de l'un ouvrirait l'autre. On le refuse ici plutot que de le promettre.
if ([SECRET_INGESTION_AVIS, SECRET_WEBHOOK_MAIL, SECRET_SESSION].includes(SECRET_EXPORT_POSTE)) {
    refuser(
        "CRM_SECRET_EXPORT_POSTE a la meme valeur qu'un autre secret de l'appli\n" +
        "         (CRM_SECRET_INGESTION_AVIS, CRM_SECRET_WEBHOOK_MAIL ou CRM_SESSION_SECRET).\n" +
        "         Il doit etre DISTINCT. En produire un nouveau :\n" +
        "             openssl rand -hex 32\n" +
        "         et poser la meme valeur dans la configuration du poste d'expedition."
    );
}

// AAAA-MM-JJ, et une vraie date : '2026-13-45' passerait un test de forme
// naif et ferait ensuite echouer chaque collecte, en silence.
if (!/^\d{4}-\d{2}-\d{2}$/.test(AVIS_TACHES_DEPUIS ?? '')
    || Number.isNaN(Date.parse(`${AVIS_TACHES_DEPUIS}T00:00:00Z`))) {
    refuser(
        "CRM_AVIS_TACHES_DEPUIS est absente, vide, ou n'est pas une date AAAA-MM-JJ.\n" +
        "         C'est la DATE DE MISE EN SERVICE des taches d'avis : seuls les avis\n" +
        "         posterieurs a cette date creent une tache de rappel. Tous les avis\n" +
        "         sont importes pour l'affichage, ce reglage ne concerne QUE les taches.\n" +
        "         Sans elle, la premiere collecte creerait une tache pour chacun des\n" +
        "         196 avis historiques notes autrement que 5 (releve du 18/08/2026),\n" +
        "         et la file du jour serait inutilisable.\n" +
        "         Mettre la date du jour de la mise en service, ex. 2026-08-18."
    );
}

// ---------------------------------------------------------------------
// 2. Le pool PostgreSQL — LE SEUL ENDROIT OU max EST ECRIT.
//
//    max: 5 va par paire avec CONNECTION LIMIT 10 pose sur le role crm_web
//    dans db/grants.sql. Si l'un des deux bouge, l'autre doit bouger aussi.
//    Le raisonnement complet, et les trois facons de se tromper en ne
//    changeant qu'un seul des deux nombres :
//        infra/crm-web-role.md, section 2 bis
//
//    Pas de ssl : la connexion ne quitte jamais le reseau Docker
//    root_default, de conteneur a conteneur. Le port 5432 n'est publie que
//    sur 127.0.0.1 et ne doit jamais etre reouvert.
// ---------------------------------------------------------------------
const { Pool } = pg;

const pool = new Pool({
    connectionString: URL_BASE,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});

// Un client du pool qui tombe (base redemarree, reseau coupe) emet 'error'.
// Sans cet ecouteur, Node considere l'evenement comme non gere et TUE le
// processus. C'est le piege classique de `pg` : l'appli s'arrete non pas a
// cause d'une requete, mais d'une connexion inactive coupee pendant la nuit.
pool.on('error', (err) => {
    console.error('[base] client inactif perdu :', err.message);
});

// Le second pool : la base STOCK, lecture seule (stock_lecture). Deux
// connexions suffisent a un ecran de controle ; le plafond du role est a
// 5 (db/stock/grants.sql), la marge est pour DBeaver. Meme reseau Docker,
// meme absence de ssl. Une panne de CETTE base ne doit jamais toucher le
// reste de l'appli : aucune route hors /api/stock ne l'interroge.
const poolStock = new Pool({
    connectionString: URL_STOCK,
    max: 2,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
});

poolStock.on('error', (err) => {
    console.error('[stock] client inactif perdu :', err.message);
});

// ---------------------------------------------------------------------
// REGLE DE CODE NON NEGOCIABLE : toutes les requetes SQL sont parametrees —
// pool.query('... WHERE id = $1', [id]). JAMAIS de concatenation de chaines,
// JAMAIS de template literal contenant une valeur. Les workflows n8n
// concatenent avec une fonction d'echappement maison ; c'est audite et sain
// la-bas, mais n8n ne recoit pas de saisie de formulaire. Cette appli, si.
// ---------------------------------------------------------------------


// ---------------------------------------------------------------------
// 3. L'application HTTP.
// ---------------------------------------------------------------------
const app = express();

// INDISPENSABLE AU COOKIE SECURE, et pas seulement confortable.
//
// Traefik termine le TLS et parle a ce conteneur en HTTP clair. Le paquet
// `cookies`, utilise par cookie-session, decide s'il accepte de poser un
// cookie Secure ainsi :
//     var secure = this.secure === undefined
//         ? req.protocol === 'https' || isRequestEncrypted(req)
//         : Boolean(this.secure)
// `isRequestEncrypted` lit la socket brute, qui n'est PAS chiffree ici. Reste
// donc `req.protocol`, le getter d'Express, qui ne vaut 'https' que si
// trust proxy est pose — il lit alors l'en-tete X-Forwarded-Proto envoye par
// Traefik. Sans cette ligne, poser le cookie leverait
// « Cannot send secure cookie over unencrypted connection ».
//
// La valeur 1 signifie « un seul intermediaire de confiance » : Traefik, qui
// est le seul a joindre ce conteneur — aucun port n'est publie sur l'hote.
app.set('trust proxy', 1);

// On n'annonce pas le moteur applicatif dans les en-tetes.
app.disable('x-powered-by');

// --- Session ---------------------------------------------------------
//
// Sans etat cote serveur : tout tient dans un cookie signe. Jay reste donc
// connecte a travers les redeploiements, ce qui compte pour les etapes 1 a 4
// ou l'on redeploiera souvent.
//
// CONTREPARTIE, documentee dans infra/crm-session.md : la seule facon de
// revoquer une session est de CHANGER CRM_SESSION_SECRET. Il n'y a pas de
// table a vider, pas de session a tuer.
//
// `keys` est un tableau pour permettre la rotation : la premiere cle signe,
// les suivantes restent acceptees en verification. On n'en utilise qu'une.
app.use(cookieSession({
    name: 'crm_session',
    keys: [SECRET_SESSION],
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 jours
    httpOnly: true,                    // inaccessible au JavaScript de la page
    sameSite: 'lax',                   // pas envoye depuis un autre site
    secure: EN_PRODUCTION,             // exige HTTPS — voir ci-dessous
    path: '/',
}));

// Pourquoi `secure` est conditionnel, alors que tout le reste est fixe : en
// developpement sur le Mac, on sert en http://localhost. Un cookie Secure y
// serait non seulement refuse par le navigateur, mais le paquet `cookies`
// LEVERAIT une exception avant meme de l'envoyer. C'est le seul point du
// fichier ou le comportement differe entre les deux environnements, et le
// Dockerfile garantit NODE_ENV=production en production.

// Renouvellement glissant. cookie-session ne renvoie le cookie que si la
// session a change ; sans cette ligne, les 30 jours seraient fermes et non
// glissants. On ne touche la session qu'une fois par jour au plus, pour
// eviter un en-tete Set-Cookie sur chaque reponse.
const UN_JOUR = 24 * 60 * 60 * 1000;
app.use((req, _res, next) => {
    if (req.session?.ouvert && Date.now() - (req.session.vu ?? 0) > UN_JOUR) {
        req.session.vu = Date.now();
    }
    next();
});

/** Barriere d'authentification. Repond en JSON, jamais en HTML. */
function exigerSession(req, res, next) {
    if (req.session?.ouvert === true) return next();
    res.status(401).json({ erreur: 'session requise' });
}

// --- Fichiers statiques ----------------------------------------------
//
// Place AVANT les routes /api : ce sont deux espaces d'URL disjoints, et les
// fichiers du build ne doivent pas traverser la barriere de session.
// immutable : les noms produits par Vite portent une empreinte, ils ne
// changent jamais a contenu egal.
app.use(express.static(DIST, {
    index: false,
    maxAge: '1y',
    immutable: true,
}));


// ---------------------------------------------------------------------
// 4. Les trois routes.
// ---------------------------------------------------------------------

/**
 * POST /api/login — { "motDePasse": "..." }
 *
 * Un seul utilisateur, pas d'identifiant, pas de table. On compare le mot de
 * passe recu a l'empreinte argon2id lue dans l'environnement.
 *
 * CETTE ROUTE NE TOUCHE PAS A LA BASE. C'est deliberé et ca a une consequence
 * utile : on peut se connecter — et donc consulter /api/sante — meme quand
 * PostgreSQL est injoignable. C'est exactement le moment ou l'on en a besoin.
 */
app.post('/api/login', express.json({ limit: '1kb' }), async (req, res) => {
    const motDePasse = req.body?.motDePasse;

    if (typeof motDePasse !== 'string' || motDePasse.length === 0) {
        return res.status(400).json({ erreur: 'mot de passe manquant' });
    }

    let valide = false;
    try {
        valide = await verifierArgon2(EMPREINTE, motDePasse);
    } catch (err) {
        // Une empreinte illisible arrive ici. Le controle de demarrage aurait
        // du l'attraper ; si on y est quand meme, c'est une panne de
        // configuration, pas un mauvais mot de passe. On le distingue dans le
        // journal, mais pas dans la reponse.
        console.error('[login] verification impossible :', err.message);
        valide = false;
    }

    if (!valide) {
        console.warn('[login] tentative refusee');
        return res.status(401).json({ erreur: 'mot de passe incorrect' });
    }

    req.session.ouvert = true;
    req.session.vu = Date.now();
    console.log('[login] session ouverte');
    res.json({ ok: true });
});

/**
 * GET /api/session — la session est-elle ouverte ?
 *
 * Repond TOUJOURS 200, jamais 401 : c'est une question, pas une ressource
 * protegee. Le front s'amorce dessus pour choisir entre l'ecran de connexion
 * et la page d'accueil.
 *
 * NE TOUCHE PAS A LA BASE, comme /api/login. C'est ce qui permet de distinguer
 * « session expiree » de « base injoignable ». Si le front s'amorcait sur
 * /api/sante, une base a terre renverrait un ecran de connexion : Jay
 * entrerait son mot de passe, reussirait, et se retrouverait au meme endroit.
 */
app.get('/api/session', (req, res) => {
    res.json({ ouvert: req.session?.ouvert === true });
});

/**
 * POST /api/logout — ferme la session du navigateur courant.
 *
 * Mettre req.session a null demande a cookie-session d'effacer le cookie.
 * Le cookie deja emis n'est pas invalide pour autant : quiconque en aurait
 * une copie pourrait encore s'en servir jusqu'a son expiration. La seule
 * revocation reelle reste la rotation de CRM_SESSION_SECRET.
 */
app.post('/api/logout', (req, res) => {
    req.session = null;
    res.json({ ok: true });
});

/**
 * GET /api/sante — l'ecran le moins spectaculaire et le plus utile.
 *
 * DERRIERE LA SESSION, decide au livrable 6 : /api/login ne touchant pas a la
 * base, l'authentification reste disponible meme base a terre. Exiger la
 * session ne coute donc rien dans le seul cas ou l'on pourrait vouloir un
 * acces anonyme, et evite d'exposer publiquement l'activite telephonique de
 * Jay et le volume de commandes.
 *
 * Une seule requete, sans le moindre parametre : aucune saisie utilisateur
 * n'entre ici. La regle des requetes parametrees n'a rien a mordre, et c'est
 * volontaire — cette route ne prend aucune entree.
 */
// ---------------------------------------------------------------------
// ONGLET TRANSPORTEUR — les colis NON LIVRES, tous transporteurs.
//
// Lecture seule, une seule route. Aucune ecriture n'est possible depuis cet
// ecran : les statuts viennent des transporteurs par les workflows n8n
// (infra/n8n-colis-polling.md), jamais de Jay. Un bouton « marquer livre »
// serait une fausse promesse — il mentirait a la prochaine interrogation.
//
// LA REQUETE EST ECRITE ICI, DANS LE GESTIONNAIRE, et pas dans un fragment
// SQL de niveau module. C'est deliberé : un `const SQL_... = \`... ${X} ...\``
// est evalue AU CHARGEMENT du fichier, et si X est declare plus bas, le
// module leve ReferenceError, le conteneur reste en Restarting et l'appli est
// HORS SERVICE — pas degradee. C'est arrive le 07/08/2026 au deploiement de
// l'onglet Telephone. Voir CLAUDE.md, « Regle d'ordre de declaration ».
// Ici il n'y a aucun fragment de module, donc aucune facon de tomber dedans.
// ---------------------------------------------------------------------
// LE VOLUME (25/10/2026). Plus de LIMIT : jusqu'ici la requete prenait les
// 200 lignes les PLUS ANCIENNES de la fenetre, LIVREES COMPRISES, puis le
// code ecartait les livrees — il restait une vingtaine de colis a l'ecran,
// et les plus recents n'y etaient jamais (la 457890 ne pouvait pas sortir).
// Desormais les commandes dont aucun colis de la fenetre n'est en cours sont
// ecartees EN SQL, avant le tri, et tout le reste est rendu. L'ecran affiche
// par tranches (« Afficher plus ») : rien n'est cache sans moyen d'y aller.
//
// LA RECHERCHE (q, 25/10/2026) : numero de commande (avec ou sans espaces),
// nom du client, numero de suivi. Elle porte sur TOUS les colis — toutes
// dates, livres compris, lignes barrees comprises — et ignore la bascule
// « > 15 jours » et les pastilles. Une commande trouvee SANS AUCUN colis
// sort aussi (« Aucun colis », ou « Retard expedition ») : chercher un
// numero et ne rien voir ne doit jamais vouloir dire « pas de commande ».
const LONGUEUR_RECHERCHE_COLIS_MIN = 2;
// Un statut d'AFFICHAGE, pour la recherche seulement : une commande trouvee
// qui n'a aucun colis connu (ni ligne colis, ni numero Colissimo). Il n'entre
// ni dans les pastilles ni dans les compteurs.
const STATUT_SANS_COLIS = { code: 'sans_colis', texte: 'Aucun colis', ton: 'gris', ordre: 5 };

app.get('/api/colis', exigerSession, async (req, res) => {
    const maintenant = new Date();
    try {
        // La bascule « voir aussi les anciens ». Liste blanche implicite :
        // tout ce qui n'est pas exactement '1' laisse le filtre actif.
        const avecAnciens = req.query.anciens === '1';
        // « 45 78 90 » -> « 457890 » (une saisie faite seulement de chiffres
        // et d'espaces). Trop courte : pas de recherche, la liste normale.
        const saisie = numeroSansEspaces(String(req.query.q ?? '').trim()).slice(0, 100);
        const recherche = saisie.length >= LONGUEUR_RECHERCHE_COLIS_MIN ? saisie : null;
        // Le numero de suivi se compare sans espaces et en majuscules.
        const motifNom = recherche ? echapperLike(recherche) : null;
        const motifSuivi = recherche ? echapperLike(recherche.replace(/\s+/g, '').toUpperCase()) : null;

        // Les commandes trouvees par la recherche : numero (id WooCommerce ou
        // numero affiche), nom du client, numero de suivi (ligne colis, ou
        // commandes.tracking pour Colissimo). NULL hors recherche.
        let trouvees = null;
        if (recherche) {
            const { rows } = await pool.query(
                `SELECT cmd.id
                   FROM commandes cmd
                   LEFT JOIN clients cl ON cl.id = cmd.client_id
                  WHERE cmd.id ILIKE '%' || $1 || '%'
                     OR cmd.numero_affiche ILIKE '%' || $1 || '%'
                     OR cl.nom ILIKE '%' || $1 || '%'
                     OR upper(replace(cmd.tracking, ' ', '')) LIKE '%' || $2 || '%'
                     OR EXISTS (SELECT 1 FROM colis c
                                 WHERE c.commande_id = cmd.id
                                   AND upper(replace(c.numero_suivi, ' ', '')) LIKE '%' || $2 || '%')`,
                [motifNom, motifSuivi]
            );
            trouvees = rows.map((r) => r.id);
        }

        const { rows } = await pool.query(
            // vue_colis porte TOUT ce qui concerne le colis ; les jointures
            // ramenent le nom du client, le numero de suivi Colissimo, et —
            // lot E — ce qu'il faut pour CALCULER le statut du colis
            // (statut-commande.js, calculerStatutColis) : statut Woo, dates
            // de paiement et de commande, mode de livraison, confirmation
            // Colissimo.
            //
            // COALESCE(v.numero_suivi, cmd.tracking) : la vue rend NULL en
            // numero_suivi cote Colissimo (le plugin LPC n'a pas de ligne
            // dans `colis`), mais le numero EXISTE — le workflow de
            // decouverte le copie dans commandes.tracking depuis le payload
            // du webhook.
            //
            // MATERIALIZED : vue_colis est evaluee UNE fois, puis relue par
            // le EXISTS qui ecarte les commandes entierement livrees.
            `WITH lignes AS MATERIALIZED (
                SELECT v.commande_id, v.client_id, cl.nom AS client_nom,
                       v.numero_affiche, v.transporteur, v.etat, v.pays,
                       COALESCE(v.numero_suivi, cmd.tracking) AS numero_suivi,
                       v.expedie_le, v.dernier_evenement_le,
                       v.dernier_code, v.dernier_label, v.livre_le, v.decouvert_le,
                       -- Le point relais (migration 030) : depose quand, retire quand.
                       v.mode_relais, v.relais_depuis, v.retire_le,
                       -- Le dernier incident vu (migration 024), au survol.
                       ci.incident_code, ci.incident_label, ci.incident_le,
                       cmd.suivi_ecarte_le,
                       cmd.statut, cmd.date_paiement, cmd.date_commande,
                       cmd.mode_livraison, cmd.transporteur AS livraison_transporteur,
                       cmd.livre_confirme_le,
                       (SELECT count(*)::int FROM commandes o
                         WHERE o.client_id = v.client_id)        AS nb_commandes,
                       (SELECT bool_or(o.primo) FROM commandes o
                         WHERE o.client_id = v.client_id)        AS historique_complet
                  FROM vue_colis v
                  JOIN commandes cmd ON cmd.id = v.commande_id
                  LEFT JOIN clients cl ON cl.id = v.client_id
                  -- La ligne colis derriere la vue (Chronopost / GLS) ; la
                  -- branche Colissimo de la vue n'a pas de numero, donc pas
                  -- de ligne : LEFT JOIN, colonnes a NULL.
                  LEFT JOIN colis ci ON ci.commande_id = v.commande_id
                                    AND ci.numero_suivi = v.numero_suivi
                 WHERE CASE
                         -- RECHERCHE : les commandes trouvees, toutes dates.
                         WHEN $1::text[] IS NOT NULL THEN v.commande_id = ANY($1::text[])
                         -- LE FILTRE J+15. L'AGE SE CALCULE SUR
                         -- COALESCE(expedie_le, date_commande), jamais sur
                         -- expedie_le seul : il est RECALCULE depuis
                         -- evenements_woo, purge a 30 jours, donc NULL sur les
                         -- plus vieux colis, et « NULL > x » vaut UNKNOWN.
                         -- date_commande est NOT NULL et immuable.
                         ELSE ($2::boolean
                               OR COALESCE(v.expedie_le, cmd.date_commande) > now() - interval '15 days')
                       END
             )
             SELECT l.*
               FROM lignes l
              -- TOUS les etats, livre compris, pour chaque commande gardee :
              -- c'est APRES, une fois les colis d'une meme commande regroupes
              -- (partie 5), qu'on ecarte celles dont le meilleur colis est
              -- livre — sinon un numero jamais scanne a cote d'un colis livre
              -- (etiquette reimprimee, 457103) ferait une fausse alerte. Mais
              -- une commande dont AUCUN colis n'est en cours ne peut pas
              -- sortir : elle est ecartee ici (hors recherche).
              WHERE $1::text[] IS NOT NULL
                 OR EXISTS (SELECT 1 FROM lignes l2
                             WHERE l2.commande_id = l.commande_id AND l2.etat <> 'livre')
              ORDER BY COALESCE(l.expedie_le, l.date_commande) ASC, l.commande_id`,
            [trouvees, avecAnciens]
        );

        // UN SEUL COLIS PAR COMMANDE : LE MEILLEUR (partie 5, 29/09/2026).
        // Une etiquette reimprimee fait deux lignes colis ; l'onglet montre
        // celle qui bouge, et liste les autres numeros a cote.
        const parCommande = new Map();
        for (const k of rows) {
            const groupe = parCommande.get(k.commande_id) ?? [];
            groupe.push(k);
            parCommande.set(k.commande_id, groupe);
        }
        const meilleurs = [];
        for (const groupe of parCommande.values()) {
            const k = meilleurColis(groupe.map((x) => ({ ...x, statut: x.etat })));
            const choisi = groupe.find((x) => x === k || (x.numero_suivi === k.numero_suivi && x.transporteur === k.transporteur)) ?? groupe[0];
            meilleurs.push({
                ...choisi,
                numeros_suivi: groupe.map((x) => x.numero_suivi).filter(Boolean),
            });
        }

        // LE STATUT DE CHAQUE COLIS (lot E1/E2), calcule ici et non a
        // l'ecran : la meme regle sert au tri et aux compteurs.
        const colis = meilleurs.map((k) => {
            const st = calculerStatutColis({
                ...k,
                mode_livraison: k.mode_livraison,
                transporteur: k.transporteur,
            }, maintenant);
            const { statut, date_paiement, date_commande, mode_livraison, livraison_transporteur,
                    livre_confirme_le, ...visible } = k;
            return {
                ...visible,
                date_commande,
                livraison_court: libelleLivraison(mode_livraison, livraison_transporteur).court,
                statut_woo: statut,
                statut_colis: st,
                // « Retiré » : le clic de Jay, pour GLS et Colissimo au relais
                // (Chronopost dit le retrait lui-meme : RI). Il faut une
                // ligne colis pour l'ecrire — pas sur le repli Colissimo.
                retirable: st.code === 'relais' && k.transporteur !== 'chronopost' && k.decouvert_le !== null,
                source: 'colis',
            };
        })
            // Livre — ligne colis 'livre', ou le CODE du transporteur (RI, D)
            // alors que la ligne est encore en_cours : l'onglet ne montre
            // que les colis en cours, il n'attend pas que n8n rattrape.
            // LA RECHERCHE GARDE LES LIVRES : chercher un colis livre doit
            // le montrer « Livré », pas faire croire qu'il n'existe pas.
            .filter((k) => recherche !== null || (k.etat !== 'livre' && k.statut_colis.code !== 'livre'));

        // LES COMMANDES SANS COLIS. Hors recherche : les EXPEDITIONS EN
        // RETARD (E1, « Retard expedition ») — une commande payee qui aurait
        // du partir et que le transporteur n'a pas encore vue : processing,
        // ou completed sans ligne colis (les notes Woo n'ont pas encore ete
        // lues). Elles n'ont ni numero de suivi ni evenement ; elles ont un
        // jour prevu depasse, et c'est ce que Jay doit voir ici aussi.
        // En recherche : TOUTE commande trouvee sans colis, en retard ou non.
        const sansColis = await pool.query(
            `SELECT o.id, o.numero_affiche, o.date_commande, o.date_paiement, o.statut,
                    o.paiement, o.transporteur, o.mode_livraison, o.tracking, o.total_cts, o.pays,
                    o.client_id, c.nom AS client_nom, o.suivi_ecarte_le,
                    '[]'::json AS lignes,
                    ${SQL_COLONNES_STATUT_CRM}
               FROM commandes o
               LEFT JOIN clients c ON c.id = o.client_id
               ${SQL_JOINTURES_STATUT_CRM}
              WHERE CASE WHEN $1::text[] IS NOT NULL THEN o.id = ANY($1::text[])
                         ELSE o.statut IN ('processing', 'completed') END
                AND NOT EXISTS (SELECT 1 FROM vue_colis v WHERE v.commande_id = o.id)
              ORDER BY o.date_commande ASC`,
            [trouvees]
        );
        for (const o of sansColis.rows) {
            const crm = enrichirCommande(o, maintenant);
            if (!crm.retard_expedition && recherche === null) continue;
            colis.push({
                commande_id: o.id, client_id: o.client_id, client_nom: o.client_nom,
                numero_affiche: o.numero_affiche, transporteur: crm.transporteur, etat: null,
                pays: o.pays, numero_suivi: o.tracking, expedie_le: null,
                date_commande: o.date_commande,
                dernier_evenement_le: null, dernier_code: null, dernier_label: null, livre_le: null,
                suivi_ecarte_le: o.suivi_ecarte_le, nb_commandes: null, historique_complet: null,
                livraison_court: libelleLivraison(o.mode_livraison, o.transporteur).court,
                statut_woo: o.statut,
                statut_colis: crm.retard_expedition
                    ? { ...statutColisParCodeServeur('retard_expedition'),
                        code_brut: null, detail: { prevu: crm.retard_expedition.prevu } }
                    : { ...STATUT_SANS_COLIS, code_brut: null, detail: null },
                source: 'commande',
                crm_code: crm.code,
            });
        }

        // LE TRI (E3) : retard d'expedition, retard de livraison, incident,
        // puis le reste du depart le plus ancien au plus recent. Les lignes
        // BARREES en bas, dans le meme ordre — le haut de l'ecran garde ce
        // qui demande une action.
        const ageDe = (k) => new Date(k.expedie_le ?? k.date_commande ?? 0).getTime();
        colis.sort((a, b) =>
            (a.suivi_ecarte_le ? 1 : 0) - (b.suivi_ecarte_le ? 1 : 0)
            || a.statut_colis.ordre - b.statut_colis.ordre
            || ageDe(a) - ageDe(b)
            || String(a.commande_id).localeCompare(String(b.commande_id)));

        // Les compteurs des pastilles, sur les lignes actives (non barrees).
        const compteurs = {};
        for (const k of colis) {
            if (k.suivi_ecarte_le) continue;
            compteurs[k.statut_colis.code] = (compteurs[k.statut_colis.code] ?? 0) + 1;
            // Au relais depuis trop longtemps (partie B) : la pastille rougit.
            if (k.statut_colis.code === 'relais' && k.statut_colis.detail?.alerte) {
                compteurs.relais_alerte = (compteurs.relais_alerte ?? 0) + 1;
            }
        }

        // Ce que la bascule ramenerait. Calcule meme quand elle est active
        // — le libelle du bouton dit alors combien on affiche en plus.
        const anciens = await pool.query(
            `SELECT count(*)::int AS n
               FROM vue_colis v
               JOIN commandes cmd ON cmd.id = v.commande_id
              WHERE v.etat <> 'livre'
                AND COALESCE(v.expedie_le, cmd.date_commande)
                    <= now() - interval '15 days'`
        );

        res.json({
            colis,
            compteurs,
            anciens_masques: anciens.rows[0].n,
            avec_anciens: avecAnciens,
            recherche,
        });
    } catch (err) {
        console.error('[colis] liste impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * PATCH /api/colis/:commandeId — barrer une ligne de l'onglet Transporteur,
 * ou la reactiver.
 *
 * VALEUR EXPLICITE, JAMAIS UNE BASCULE. Le corps porte { ecarte: true } ou
 * { ecarte: false } — pas « inverse l'etat actuel ». La route est donc
 * idempotente, et deux onglets ouverts sur la meme liste ne peuvent pas
 * s'inverser mutuellement.
 *
 * AUCUNE CONFIRMATION, ET C'EST CONFORME A LA REGLE. « Ce qui peut
 * detruire demande un geste explicite » : barrer ne detruit rien. La ligne
 * reste visible, la donnee reste intacte, un clic revient en arriere.
 * C'est un ajout d'information, pas un ecrasement — comme la case
 * « traite » des Renvois.
 *
 * CETTE ROUTE EST LA PREMIERE ECRITURE DE L'APPLI SUR `commandes`. Elle ne
 * tient qu'a un GRANT AU NIVEAU COLONNE (db/grants.sql, section 6 quater) :
 * crm_web ne peut ecrire QUE `suivi_ecarte_le`. C'est aussi pourquoi on ne
 * pose pas `maj_le = now()` ici — le grant l'interdit, et barrer ne modifie
 * aucune donnee metier.
 */
app.patch('/api/colis/:commandeId', exigerSession, express.json({ limit: '1kb' }), async (req, res) => {
    // commandes.id est du TEXTE (l'identifiant WooCommerce), pas un entier :
    // pas de identifiant() ici.
    const commandeId = String(req.params.commandeId ?? '').trim();
    if (commandeId.length === 0 || commandeId.length > 64) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }

    const { ecarte } = req.body ?? {};
    if (typeof ecarte !== 'boolean') {
        return res.status(400).json({ erreur: 'ecarte doit valoir true ou false' });
    }

    try {
        const { rows } = await pool.query(
            `UPDATE commandes
                SET suivi_ecarte_le = CASE WHEN $2::boolean THEN now() ELSE NULL END
              WHERE id = $1
          RETURNING id, suivi_ecarte_le`,
            [commandeId, ecarte]
        );
        if (rows.length === 0) {
            return res.status(404).json({ erreur: 'commande introuvable' });
        }
        res.json({ commande: rows[0] });
    } catch (err) {
        console.error('[colis] ecarter impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    }
});


/**
 * POST /api/colis/:commandeId/retire { numero_suivi } — « Retiré » (partie
 * B, 05/10/2026) : Jay a verifie que le client a retire son colis au
 * point relais (GLS, Colissimo — Chronopost le dit lui-meme, code RI).
 * Ecrit colis.retire_le / retire_par = 'sav' (le seul UPDATE de crm_web
 * sur colis, migration 030), journalise, et archive la tache « Colis non
 * retiré » s'il y en avait une. Une ligne deja retiree : 409.
 */
app.post('/api/colis/:commandeId/retire', exigerSession, express.json({ limit: '1kb' }), async (req, res) => {
    const commandeId = String(req.params.commandeId ?? '').trim();
    const numero = String(req.body?.numero_suivi ?? '').trim();
    if (commandeId.length === 0 || commandeId.length > 64 || numero.length === 0 || numero.length > 64) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query(
            `UPDATE colis SET retire_le = now(), retire_par = 'sav', maj_le = now()
              WHERE commande_id = $1 AND numero_suivi = $2 AND retire_le IS NULL
          RETURNING id, transporteur, numero_suivi, retire_le`,
            [commandeId, numero]
        );
        if (rows.length === 0) {
            await client.query('ROLLBACK');
            const { rows: deja } = await pool.query(
                `SELECT retire_le FROM colis WHERE commande_id = $1 AND numero_suivi = $2`, [commandeId, numero]);
            return deja.length === 0
                ? res.status(404).json({ erreur: 'colis introuvable' })
                : res.status(409).json({ erreur: 'Déjà retiré.' });
        }
        const k = rows[0];
        const { rows: cmd } = await client.query(`SELECT numero_affiche FROM commandes WHERE id = $1`, [commandeId]);
        await journaliser(client, {
            commandeId, commandeNumero: cmd[0]?.numero_affiche, action: 'colis_retire', motif: k.transporteur,
            detail: `Colis ${k.numero_suivi} retiré au point relais (${k.transporteur})`,
        });
        await archiverTachesColisRetire(client, k.id, commandeId, cmd[0]?.numero_affiche);
        await client.query('COMMIT');
        res.json({ ok: true, colis: k });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[colis] retrait impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    } finally {
        client.release();
    }
});

/** Archive la tache « Colis non retiré » d'un colis, avec sa ligne de journal. */
async function archiverTachesColisRetire(client, colisId, commandeId, commandeNumero) {
    const { rows } = await client.query(
        `UPDATE taches SET statut = 'archivee'
          WHERE type = 'colis_non_retire' AND colis_id = $1 AND statut = 'a_faire'
      RETURNING id`,
        [colisId]
    );
    for (const t of rows) {
        await journaliser(client, {
            commandeId, commandeNumero, action: 'archivage_auto', motif: 'colis_retire',
            detail: `Tâche #${t.id} (colis non retiré) archivée : colis retiré`,
        });
    }
    return rows.length;
}

// ---------------------------------------------------------------------
// LA TACHE « COLIS NON RETIRÉ » (partie B, 05/10/2026). Chronopost
// seulement : c'est le seul transporteur qui dit le retrait (RI), donc le
// seul pour lequel « pas retire » est un fait et non une absence
// d'information. Un colis AB depuis plus de JOURS_RELAIS_ALERTE jours,
// sans RI ni retrait, fait UNE tache (unique par colis, migration 030)
// dans la File du jour ; elle s'archive toute seule au retrait (RI vu par
// le polling, ou clic « Retiré »). GLS et Colissimo : Jay verifie a la
// main, pas de tache automatique.
// ---------------------------------------------------------------------
const INTERVALLE_COLIS_RELAIS = 60 * 60 * 1000;
const DELAI_PREMIER_COLIS_RELAIS = 120 * 1000;

async function signalerColisNonRetires() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // 1. Les nouvelles taches.
        const { rows: creees } = await client.query(
            `INSERT INTO taches (client_id, commande_id, colis_id, type, detail, priorite, statut)
             SELECT cmd.client_id, cmd.id, c.id, 'colis_non_retire',
                    'Colis non retiré — au point relais depuis le '
                        || to_char(COALESCE(c.dernier_evenement_le, c.maj_le) AT TIME ZONE 'Europe/Paris', 'DD/MM')
                        || ' (Chronopost ' || c.numero_suivi || ') — commande ' || COALESCE(cmd.numero_affiche, cmd.id),
                    'moyenne', 'a_faire'
               FROM colis c
               JOIN commandes cmd ON cmd.id = c.commande_id
              WHERE c.transporteur = 'chronopost'
                AND upper(c.dernier_code) = 'AB'
                AND c.retire_le IS NULL
                AND c.statut = 'en_cours'
                AND cmd.client_id IS NOT NULL
                AND cmd.suivi_ecarte_le IS NULL
                AND COALESCE(c.dernier_evenement_le, c.maj_le) < now() - make_interval(days => $1)
             ON CONFLICT (colis_id) WHERE type = 'colis_non_retire' AND colis_id IS NOT NULL DO NOTHING
             RETURNING id, commande_id, colis_id`,
            [JOURS_RELAIS_ALERTE]
        );
        for (const t of creees) {
            const { rows: cmd } = await client.query(`SELECT numero_affiche FROM commandes WHERE id = $1`, [t.commande_id]);
            await journaliser(client, {
                commandeId: t.commande_id, commandeNumero: cmd[0]?.numero_affiche,
                action: 'signalement', motif: null,
                detail: `Tâche #${t.id} : colis non retiré au point relais depuis plus de ${JOURS_RELAIS_ALERTE} j`,
            });
        }
        // 2. Les taches dont le colis est retire (RI, D, livre, ou le clic).
        const { rows: aArchiver } = await client.query(
            `SELECT t.id, t.commande_id, c.numero_suivi, cmd.numero_affiche
               FROM taches t
               JOIN colis c ON c.id = t.colis_id
               LEFT JOIN commandes cmd ON cmd.id = t.commande_id
              WHERE t.type = 'colis_non_retire' AND t.statut = 'a_faire'
                AND (c.retire_le IS NOT NULL OR c.statut = 'livre'
                     OR upper(c.dernier_code) IN ('RI', 'D'))`
        );
        for (const t of aArchiver) {
            await client.query(`UPDATE taches SET statut = 'archivee' WHERE id = $1 AND statut = 'a_faire'`, [t.id]);
            await journaliser(client, {
                commandeId: t.commande_id, commandeNumero: t.numero_affiche,
                action: 'archivage_auto', motif: 'colis_retire',
                detail: `Tâche #${t.id} (colis non retiré) archivée : colis ${t.numero_suivi} retiré`,
            });
        }
        await client.query('COMMIT');
        if (creees.length > 0 || aArchiver.length > 0) {
            console.log(`[colis] relais : ${creees.length} tâche(s) créée(s), ${aArchiver.length} archivée(s)`);
        }
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[colis] taches de relais impossibles :', err.message);
    } finally {
        client.release();
    }
}

app.get('/api/sante', exigerSession, async (req, res) => {
    const reponse = {
        horodatage: new Date().toISOString(),
        base_joignable: true,
    };

    try {
        const { rows } = await pool.query(`
            SELECT
                (SELECT max(recu_le) FROM evenements_tasker)
                    AS tasker_dernier_evenement,

                -- « En attente » au sens de prochain_sms_a_envoyer() :
                -- non envoye et moins de 3 tentatives.
                (SELECT count(*)::int FROM sms_sortants
                  WHERE envoye_le IS NULL AND tentatives < 3)
                    AS sms_en_attente,

                -- Morts au bout de 3 essais. La fonction ne renseigne jamais
                -- erreur : sans cet ecran, ils sont invisibles.
                (SELECT count(*)::int FROM sms_sortants
                  WHERE envoye_le IS NULL AND tentatives >= 3)
                    AS sms_bloques,

                -- Le tuyau : c'est celui-ci qui alerte quand le webhook meurt.
                -- Les lignes topic 'rattrapage' sont ecrites par le workflow
                -- n8n de rattrapage des statuts (migration 023), pas par
                -- WooCommerce : comptees ici, elles masqueraient un webhook
                -- mort. IS DISTINCT FROM : les vieilles lignes sans topic
                -- restent comptees.
                (SELECT max(recu_le) FROM evenements_woo
                  WHERE topic IS DISTINCT FROM 'rattrapage')
                    AS woo_dernier_evenement,

                -- Le metier.
                (SELECT max(date_commande) FROM commandes)
                    AS woo_derniere_commande,

                -- clients.telephone est nullable et non unique : sans le
                -- filtre, la premiere fiche sans telephone creerait un faux
                -- doublon. Calcule sur clients, jamais sur
                -- vue_appels_rattaches, dont le compteur vaut 1 et non 0 pour
                -- un appel sans fiche.
                (SELECT count(*)::int FROM (
                    SELECT 1 FROM clients
                     WHERE telephone IS NOT NULL AND btrim(telephone) <> ''
                     GROUP BY telephone
                    HAVING count(*) > 1
                 ) AS doublons)
                    AS numeros_partages,

                -- prochain_sms_a_envoyer() ne sert rien hors 8h-20h59, heure
                -- de Paris. Sans ce drapeau, « 12 SMS en attente » est
                -- alarmant a 22h et parfaitement normal.
                (EXTRACT(HOUR FROM now() AT TIME ZONE 'Europe/Paris') BETWEEN 8 AND 20)
                    AS fenetre_sms_ouverte
        `);

        const l = rows[0];
        reponse.tasker = { dernier_evenement: l.tasker_dernier_evenement };
        reponse.sms = {
            en_attente: l.sms_en_attente,
            bloques: l.sms_bloques,
            fenetre_ouverte: l.fenetre_sms_ouverte,
        };
        reponse.woo = {
            dernier_evenement: l.woo_dernier_evenement,
            derniere_commande: l.woo_derniere_commande,
        };
        reponse.doublons = { numeros_partages: l.numeros_partages };
    } catch (err) {
        // On repond 200 avec base_joignable a false plutot qu'un 503.
        // L'ecran de sante doit AFFICHER la panne, pas echouer avec elle :
        // un 503 obligerait le front a traiter ce cas comme une erreur reseau,
        // alors que c'est justement l'information demandee.
        // Si une surveillance externe est ajoutee un jour, elle doit se fier a
        // ce drapeau, pas au code HTTP.
        console.error('[sante] base injoignable :', err.message);
        reponse.base_joignable = false;
        reponse.erreur_base = err.message;
    }

    res.json(reponse);
});

/**
 * GET /api/pouls — « est-ce qu'il y a du neuf ? », et rien d'autre.
 *
 * =====================================================================
 * AUCUNE DONNEE METIER NE SORT D'ICI. Que des compteurs et des dates.
 *
 * C'est la condition qui rend le sondage acceptable : la route peut etre
 * appelee toutes les 60 secondes sans transporter un nom, un texte de SMS ni
 * un numero. Si un jour quelqu'un a besoin d'un contenu, il appelle la route
 * de l'ecran concerne — il n'elargit pas celle-ci.
 * =====================================================================
 *
 * A QUOI CA SERT. Les ecrans NE SE RAFRAICHISSENT PAS TOUT SEULS. Ils
 * comparent ce pouls a celui qu'ils avaient au moment de leur dernier
 * chargement, et affichent un bandeau « du neuf · Actualiser » quand ca
 * differe. La liste ne bouge que sur un clic de Jay.
 *
 * CONTRAT POUR CELUI QUI CONSOMMERA CETTE ROUTE — a lire avant l'etape 2.
 * La reference de comparaison se REETALONNE a chaque ecriture faite par Jay,
 * pas seulement au clic sur « Actualiser ». Sans ca, cocher une tache fait
 * changer `file.taches`, et le bandeau annonce a Jay son propre geste.
 *
 *     UN BANDEAU QUI SIGNALE DU BRUIT APPREND A ETRE IGNORE.
 *
 * C'est la seule facon de rater un vrai appel manque : avoir appris a ne plus
 * regarder. Le bandeau ne vaut que par la confiance qu'on lui accorde.
 *
 * REGROUPE PAR ECRAN, PAS PAR TABLE. Chaque ecran ne compare que son groupe.
 * Un regroupement par table obligerait chacun a savoir de quelles tables il
 * depend — c'est exactement le genre de couplage qui se perime en silence.
 *
 * POURQUOI UN COMPTEUR *ET* UNE DATE PARTOUT, et pas l'un des deux.
 * Ils attrapent des choses differentes, et le cas mixte n'est pas rare :
 *   - une creation change la date maximale ET le compteur ;
 *   - une cloture change le compteur, pas la date maximale ;
 *   - une creation ET une cloture entre deux sondages laissent le compteur
 *     inchange — seule la date bouge.
 * Avec une seule des deux mesures, ce dernier cas passe inapercu : Jay croit
 * sa file a jour alors qu'une tache a ete remplacee par une autre.
 *
 * DEUX SOURCES POUR LES APPELS, ET C'EST VOULU. L'onglet Telephone assemble
 * `interactions` et `vue_appels_rattaches`, cette derniere venant de
 * `evenements_tasker`. n8n ne cree l'interaction que jusqu'a 2 minutes apres
 * l'evenement : ne surveiller que `interactions` ferait apparaitre l'appel
 * dans la liste AVANT que le bandeau l'annonce. Un bandeau en retard sur ce
 * qu'il decrit est pire qu'aucun bandeau.
 *
 * DIFFERENCE ASSUMEE AVEC /api/sante, QUI LUI RESSEMBLE : cette route repond
 * 503 quand la base ne repond pas, la ou /api/sante repond 200 avec
 * base_joignable a false. Ce n'est pas une incoherence. Pour /api/sante la
 * panne EST l'information demandee ; ici elle ne l'est pas — le front doit
 * simplement ne pas mettre a jour sa reference, et le bandeau de degradation
 * de Accueil.jsx dit deja que la base est injoignable.
 *
 * COUT MESURE SUR LE SCHEMA, pour que personne n'ait a le supposer :
 *   - `max(recu_le)` sur evenements_tasker suit idx_evt_tasker_recu ;
 *   - `count(*) WHERE statut = 'a_faire'` suit idx_taches_statut ;
 *   - les autres agregats sont des parcours complets. interactions et
 *     sms_sortants sont petites (une centaine de lignes le 07/08/2026) et
 *     grandissent de quelques dizaines par jour : c'est sans effet.
 *     Le jour ou `interactions` depassera la centaine de milliers de lignes,
 *     l'index qui manque est (type, date_interaction). Pas avant : un index
 *     pose « au cas ou » coute a chaque INSERT de n8n, et il y en a beaucoup
 *     plus que de sondages.
 *
 * Aucun parametre : rien a parametrer, aucune saisie utilisateur n'entre ici.
 * La fiche client, qui aura besoin d'un signal PAR CLIENT, n'est pas traitee :
 * c'est l'etape 3, et un `?client_id=` facultatif s'ajoutera sans rien casser.
 */
app.get('/api/pouls', exigerSession, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT
                -- FILE DU JOUR. Toutes les taches a faire, y compris celles
                -- sans fiche : c'est le perimetre exact de /api/file-du-jour.
                (SELECT count(*)::int FROM taches WHERE statut = 'a_faire')
                    AS file_taches,
                (SELECT max(cree_le) FROM taches WHERE statut = 'a_faire')
                    AS file_derniere,

                -- HISTORIQUE D'APPELS, ses deux sources.
                (SELECT count(*)::int FROM interactions
                  WHERE type IN ('appel_entrant', 'appel_sortant', 'appel_manque'))
                    AS appels_total,
                (SELECT max(date_interaction) FROM interactions
                  WHERE type IN ('appel_entrant', 'appel_sortant', 'appel_manque'))
                    AS appels_dernier,
                (SELECT max(recu_le) FROM evenements_tasker)
                    AS appels_dernier_tasker,

                -- CONVERSATIONS SMS, ses deux sources : les recus sont des
                -- interactions, les sortants sont dans sms_sortants. Voir le
                -- commentaire de SQL_MESSAGES.
                (SELECT count(*)::int FROM interactions WHERE type = 'sms_recu')
                    AS sms_recus,
                (SELECT max(date_interaction) FROM interactions WHERE type = 'sms_recu')
                    AS sms_dernier_recu,
                (SELECT count(*)::int FROM sms_sortants)
                    AS sms_envoyes,
                (SELECT max(cree_le) FROM sms_sortants)
                    AS sms_dernier_envoye,

                -- Un sortant qui PART ne cree aucune ligne et ne change aucune
                -- date : seul ce compteur baisse. Sans lui, le passage de
                -- « en attente d'envoi » a « parti » resterait invisible.
                (SELECT count(*)::int FROM sms_sortants
                  WHERE envoye_le IS NULL AND tentatives < 3)
                    AS sms_en_attente
        `);

        const l = rows[0];
        res.json({
            horodatage: new Date().toISOString(),
            file: {
                taches: l.file_taches,
                derniere: l.file_derniere,
            },
            appels: {
                total: l.appels_total,
                dernier: l.appels_dernier,
                dernier_tasker: l.appels_dernier_tasker,
            },
            sms: {
                recus: l.sms_recus,
                dernier_recu: l.sms_dernier_recu,
                envoyes: l.sms_envoyes,
                dernier_envoye: l.sms_dernier_envoye,
                en_attente: l.sms_en_attente,
            },
        });
    } catch (err) {
        console.error('[pouls] lecture impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});


// ---------------------------------------------------------------------
// 4 bis. Lecture seule — recherche et fiche client. ETAPE 1.
//
// AUCUNE ECRITURE ici, et ce n'est pas seulement une convention : crm_web n'a
// d'INSERT et d'UPDATE que sur clients, taches et interactions, et l'etape 1
// ne s'en sert pas. La note apres appel et les taches sont l'etape 2.
// ---------------------------------------------------------------------

const LIMITE_RECHERCHE = 50;           // clients par page (partie 2.6)
const CHAMPS_RECHERCHE_CLIENTS = new Set(['nom', 'telephone', 'email', 'commande']);
const LIMITE_TIMELINE = 200;
const LIMITE_FILE = 200;
const LIMITE_COMMANDES = 200;
const MINIMUM_TELEPHONE = 3;

// Au-dela de ce silence, pendant les heures ouvrees, le telephone est
// presume deconnecte. Voir GET /api/file-du-jour.
const SILENCE_TASKER_ALERTE = '2 hours';

/**
 * Etat d'un SMS, deduit des seules colonnes que crm_web peut LIRE.
 *
 * crm_web n'a qu'INSERT sur sms_sortants : pris_le, envoye_le, tentatives et
 * erreur appartiennent au couple prochain_sms_a_envoyer() / Tasker. On ne les
 * ecrit jamais, on les interprete.
 *
 * L'ORDRE DES BRANCHES COMPTE. Un SMS parti apres trois tentatives est
 * « envoye », pas « en echec » : envoye_le tranche avant tentatives.
 *
 * =====================================================================
 * CE FRAGMENT EST DECLARE ICI, TOUT EN HAUT, ET IL DOIT Y RESTER.
 *
 * Il est interpole dans SQL_MESSAGES, qui est lui-meme une constante de
 * module : sa valeur est donc lue AU CHARGEMENT DU FICHIER, pas a l'appel
 * d'une route. Declare plus bas, il est dans sa zone morte temporelle et
 * Node refuse de demarrer sur
 *     ReferenceError: Cannot access 'SQL_ETAT_SMS' before initialization
 * L'appli est restee hors service pour cette raison le 07/08/2026.
 *
 * Ne le duplique jamais pour resoudre un ordre : l'etat d'un SMS s'ecrit a
 * UN SEUL endroit. Si un nouvel usage tombe plus haut que cette ligne,
 * c'est CETTE declaration qui remonte encore.
 * =====================================================================
 */
const SQL_ETAT_SMS = `
    CASE
        WHEN envoye_le IS NOT NULL THEN 'envoye'
        WHEN tentatives >= 3       THEN 'echec'
        WHEN pris_le   IS NOT NULL THEN 'en_cours'
        ELSE                            'en_file'
    END`;

/**
 * La fenetre d'envoi de prochain_sms_a_envoyer(), a l'identique.
 *
 * Remontee ici avec SQL_ETAT_SMS le 07/08/2026, et pour la meme raison.
 * Elle ne cassait pas encore : ses usages sont tous dans des gestionnaires de
 * route, donc lus a la requete et non au chargement. Mais elle etait utilisee
 * 377 lignes AVANT sa declaration, et ne tenait que par cet accident. Le jour
 * ou un fragment SQL de module l'aurait interpolee, on remettait l'appli par
 * terre exactement de la meme facon.
 *
 * REGLE : tout fragment SQL partage se declare dans ce bloc, en tete, avant
 * la premiere route.
 */
const SQL_FENETRE_SMS =
    "(EXTRACT(HOUR FROM now() AT TIME ZONE 'Europe/Paris') BETWEEN 8 AND 20)";

/**
 * Neutralise les jokers de LIKE dans une saisie utilisateur.
 * Sans ca, un `%` tape par Jay renvoie tout le fichier client, et un `_`
 * remplace silencieusement un caractere quelconque.
 * L'antislash passe en premier, sinon il echapperait les echappements poses
 * juste apres.
 */
function echapperLike(saisie) {
    return saisie.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * Un numero de commande tape AVEC les espaces de l'affichage — « 45 73 08 »
 * — redevient « 457308 » pour la recherche.
 *
 * L'appli affiche les numeros groupes par deux chiffres (lot A, 24/09/2026,
 * numeroCommandeLisible dans src/format.js) ; Jay les recopie tels quels.
 * ON NORMALISE LA SAISIE, JAMAIS LA COLONNE : commandes.id et numero_affiche
 * restent tels que WooCommerce les a donnes. Seule une saisie faite
 * UNIQUEMENT de chiffres et d'espaces est touchee — un nom, un e-mail ou un
 * numero de telephone avec un « + » passent intacts.
 */
function numeroSansEspaces(saisie) {
    return /^[\d\s]+$/.test(saisie) ? saisie.replace(/\s+/g, '') : saisie;
}

/**
 * Reduit une saisie de telephone au suffixe significatif.
 *
 * ON NORMALISE LA SAISIE, JAMAIS LA COLONNE. clients.telephone est en E.164
 * sans separateur — +33642187703 — donc une comparaison par suffixe suffit et
 * aucune fonction n'est appliquee a la colonne.
 *
 *   06 42 18 77 03  ->  0642187703  ->  642187703
 *   +33 6 42 18 77 03 -> 33642187703 -> 33642187703
 *   42 18 77 03     ->  42187703    ->  42187703
 *
 * Le prefixe 33 n'est deliberement PAS retire : ca casserait les numeros
 * etrangers, dont l'existence est attestee par le motif pays_hors_perimetre:XX
 * de clients.telephone_motif.
 *
 * Rend null en dessous de MINIMUM_TELEPHONE chiffres : sinon `LIKE '%0'`
 * ramenerait presque tout le fichier.
 */
function suffixeTelephone(saisie) {
    let chiffres = saisie.replace(/\D/g, '');
    if (chiffres.startsWith('0')) chiffres = chiffres.slice(1);
    return chiffres.length >= MINIMUM_TELEPHONE ? chiffres : null;
}

/**
 * GET /api/clients?q=&page=&champ=&fidelite=
 *
 * Depuis le 29/09/2026 (partie 2.6) : UNE requete pour les fiches, comptee
 * (count(*) OVER ()) et paginee (50 par page, `total` reel), qui cherche
 * sur le nom, l'e-mail, le telephone ET le numero d'une commande du client
 * (EXISTS) — `champ` restreint a l'un des quatre, `fidelite` garde les
 * « Premier achat » ou les « Deja client ». Une seconde requete, seulement
 * sur un numero et en page 1, ramene les commandes SANS fiche qui le
 * portent (le cas orphelin reste lisible a part).
 *
 * Les concatenations '%' || $1 || '%' ont lieu DANS PostgreSQL, sur des
 * parametres lies. Ce n'est pas de la concatenation de chaine cote JS : la
 * regle des requetes parametrees est respectee, meme si ca y ressemble.
 */
app.get('/api/clients', exigerSession, async (req, res) => {
    // « 45 73 08 » cherche la commande 457308 : les espaces de l'affichage
    // ne comptent pas. Sans effet sur un nom ou un telephone.
    const saisie = numeroSansEspaces(String(req.query.q ?? '').trim());
    // PAGINATION SERVEUR (partie 2.6, 29/09/2026) : 50 par page, total reel.
    const pageDemandee = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    // Le champ cherche : tout (defaut), nom, telephone, email, commande.
    const champ = CHAMPS_RECHERCHE_CLIENTS.has(String(req.query.champ ?? '')) ? String(req.query.champ) : '';
    // La fidelite : '' (tous), 'premier' (Premier achat), 'deja' (Deja client).
    const fidelite = ['premier', 'deja'].includes(String(req.query.fidelite ?? '')) ? String(req.query.fidelite) : '';

    // SAISIE VIDE = TOUS LES CLIENTS, et non plus une liste vide.
    // L'onglet Clients est un TABLEAU de tout le fichier, que le champ de
    // recherche filtre. Une page qui s'ouvre sur du vide n'apprend rien.
    const toutLister = saisie.length === 0;
    const motif = echapperLike(saisie);
    const suffixe = suffixeTelephone(saisie);
    const cherche = (nom) => champ === '' || champ === nom;
    const chercheNumero = Boolean(!toutLister && cherche('commande') && (suffixe || saisie.length >= MINIMUM_TELEPHONE));

    try {
        // --- 1. Les clients, UNE requete, comptee et paginee -------------
        //
        // telephone_brut n'est pas du zele : clients.telephone est NULL quand
        // la normalisation a echoue, et c'est exactement le cas ou Jay ne
        // retrouve pas la fiche. Le regexp_replace impose un balayage
        // complet : sans importance a cette taille de fichier.
        // Un client trouve par le numero d'une de ses commandes porte
        // `trouve_par_commande`, pour expliquer pourquoi il apparait.
        const clients = await pool.query(
            `WITH cible AS (
                SELECT c.id, c.nom, c.email, c.telephone, c.telephone_motif, c.ville,
                       c.aime, c.evite,
                       (SELECT count(*)::int FROM commandes o WHERE o.client_id = c.id)
                           AS nb_commandes,
                       (SELECT max(o.date_commande) FROM commandes o WHERE o.client_id = c.id)
                           AS derniere_commande,
                       -- LE CRM TIENT-IL LA PREMIERE COMMANDE DE CE CLIENT ?
                       -- primo est calcule par le Lot 1 depuis l'historique
                       -- WOOCOMMERCE, pas depuis la presence en base : une
                       -- seule commande primo suffit a dire que nb_commandes
                       -- est EXACT. Aucune, et c'est un PLANCHER (voir
                       -- infra/points-ouverts.md). NULL sans commande.
                       (SELECT bool_or(o.primo) FROM commandes o WHERE o.client_id = c.id)
                           AS historique_complet,
                       (SELECT o.statut FROM commandes o
                         WHERE o.client_id = c.id
                         ORDER BY o.date_commande DESC LIMIT 1)
                           AS derniere_commande_statut,
                       CASE WHEN $8::boolean THEN
                           (SELECT coalesce(o.numero_affiche, o.id) FROM commandes o
                             WHERE o.client_id = c.id
                               AND (o.id ILIKE '%' || $1 || '%' ESCAPE '\\'
                                    OR o.numero_affiche ILIKE '%' || $1 || '%' ESCAPE '\\')
                             ORDER BY o.date_commande DESC LIMIT 1)
                       END AS trouve_par_commande
                  FROM clients c
                 WHERE $4::boolean
                    OR ($5::boolean AND c.nom   ILIKE '%' || $1 || '%' ESCAPE '\\')
                    OR ($6::boolean AND c.email ILIKE '%' || $1 || '%' ESCAPE '\\')
                    OR ($7::boolean AND $2::text IS NOT NULL AND c.telephone LIKE '%' || $2)
                    OR ($7::boolean AND $2::text IS NOT NULL AND regexp_replace(
                           coalesce(c.telephone_brut, ''), '[^0-9]', '', 'g') LIKE '%' || $2)
                    OR ($8::boolean AND EXISTS (
                           SELECT 1 FROM commandes o
                            WHERE o.client_id = c.id
                              AND (o.id ILIKE '%' || $1 || '%' ESCAPE '\\'
                                   OR o.numero_affiche ILIKE '%' || $1 || '%' ESCAPE '\\')))
             )
             SELECT *, count(*) OVER () AS total
               FROM cible
              WHERE $9::text = ''
                 OR ($9::text = 'premier' AND nb_commandes = 1 AND historique_complet IS TRUE)
                 OR ($9::text = 'deja' AND nb_commandes >= 1
                     AND NOT (nb_commandes = 1 AND historique_complet IS TRUE))
              ORDER BY nom, id
              LIMIT $3 OFFSET $10`,
            [motif, suffixe, LIMITE_RECHERCHE, toutLister,
             !toutLister && cherche('nom'), !toutLister && cherche('email'), !toutLister && cherche('telephone'),
             chercheNumero, fidelite, (pageDemandee - 1) * LIMITE_RECHERCHE]
        );
        const total = Number(clients.rows[0]?.total ?? 0);
        const pages = Math.max(1, Math.ceil(total / LIMITE_RECHERCHE));
        const resultats = clients.rows.map(({ total: _t, ...c }) => ({ type: 'client', ...c }));

        // --- 2. Les commandes SANS FICHE qui portent ce numero ------------
        // commandes.client_id est en ON DELETE SET NULL : une commande peut
        // n'avoir aucun client. Elle EXISTE, on montre ce que la base sait.
        // Premiere page seulement, et seulement sur un numero.
        const orphelines = [];
        if (chercheNumero && pageDemandee === 1) {
            const { rows } = await pool.query(
                `SELECT o.id, o.numero_affiche, o.date_commande, o.statut,
                        o.total_cts, o.transporteur, o.tracking, o.client_id
                   FROM commandes o
                  WHERE o.client_id IS NULL
                    AND (o.id ILIKE '%' || $1 || '%' ESCAPE '\\'
                         OR o.numero_affiche ILIKE '%' || $1 || '%' ESCAPE '\\')
                  ORDER BY o.date_commande DESC
                  LIMIT $2`,
                [motif, LIMITE_RECHERCHE]
            );
            orphelines.push(...rows);
            if (orphelines.length > 0) {
                const lignes = await pool.query(
                    `SELECT commande_id, produit, quantite, prix_unitaire_cts
                       FROM lignes_commande
                      WHERE commande_id = ANY($1::text[])
                      ORDER BY id`,
                    [orphelines.map((o) => o.id)]
                );
                for (const o of orphelines) {
                    o.lignes = lignes.rows.filter((l) => l.commande_id === o.id);
                }
            }
        }

        res.json({
            requete: saisie,
            resultats,
            commandes_orphelines: orphelines,
            total, page: Math.min(pageDemandee, pages), pages, par_page: LIMITE_RECHERCHE,
            champ, fidelite,
            tronque: false,
        });
    } catch (err) {
        console.error('[clients] recherche impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/clients/:id — la fiche.
 *
 * L'ORDRE DES DONNEES RENDUES SUIT L'ORDRE D'AFFICHAGE, et cet ordre est
 * classe PAR COUT DE L'ERREUR, pas par logique du modele de donnees.
 * NE PAS « RANGER » CES BLOCS :
 *
 *   1. identite       — qui est au telephone
 *   2. vigilance      — note_sav, evite, aime, taches ouvertes
 *   3. commandes      — « ou est ma commande » est la question dominante
 *   4. timeline       — le contexte, a l'etape 1 bis
 *
 * La vigilance passe AVANT les commandes. Ignorer l'etat d'une commande coute
 * une seconde de silence, on la lit et on repond. Dire a quelqu'un une chose
 * qu'il fallait eviter de lui dire ne se rattrape pas. C'est le seul bloc ou
 * l'ignorance cause un dommage actif.
 *
 * Requetes SEQUENTIELLES et non paralleles : le pool est a max 5, et une
 * seule fiche en consommerait presque tout. A cette volumetrie l'enchainement
 * coute quelques millisecondes.
 */
app.get('/api/clients/:id', exigerSession, async (req, res) => {
    // clients.id est un integer. On refuse ici plutot que de laisser
    // PostgreSQL lever une erreur de type sur un parametre invalide.
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }

    try {
        const fiche = await pool.query(
            `SELECT id, nom, email, telephone, telephone_brut, telephone_type,
                    telephone_motif, ville, note_sav, aime, evite, cree_le, maj_le
               FROM clients WHERE id = $1`,
            [id]
        );
        if (fiche.rows.length === 0) {
            return res.status(404).json({ erreur: 'fiche introuvable' });
        }

        // Taches OUVERTES seulement. Une tache a_faire est une PROMESSE faite
        // a ce client, et ne pas la voir pendant qu'on lui parle est
        // exactement ce que le CRM existe pour eviter.
        // statut n'a que deux valeurs, a_faire et fait : pas d'etat
        // intermediaire a gerer.
        //
        // Les taches CLOTUREES font l'objet d'une requete distincte plus bas,
        // rendue dans un champ separe. Ne pas fusionner les deux : le front
        // les affiche differemment — promesses en cours d'un cote, historique
        // recent avec bouton « Rouvrir » de l'autre — et une tache close
        // remontee ici s'afficherait comme une promesse encore due.
        const taches = await pool.query(
            `SELECT id, type, detail, priorite, statut, cree_le, fait_le, commande_id
               FROM taches
              WHERE client_id = $1 AND statut = 'a_faire'
              ORDER BY CASE priorite WHEN 'haute' THEN 0 WHEN 'moyenne' THEN 1 ELSE 2 END,
                       cree_le`,
            [id]
        );

        const commandes = await pool.query(
            `SELECT id, numero_affiche, date_commande, date_paiement, statut, primo,
                    paiement, transporteur, tracking, mode_livraison,
                    total_cts, port_cts, source
               FROM commandes
              WHERE client_id = $1
              ORDER BY date_commande DESC`,
            [id]
        );

        // Les lignes de TOUTES les commandes en une requete, redistribuees en
        // JS. Une requete par commande serait N+1 pour rien.
        const lignes = commandes.rows.length > 0
            ? await pool.query(
                `SELECT id, commande_id, produit, quantite, prix_unitaire_cts
                   FROM lignes_commande
                  WHERE commande_id = ANY($1::text[])
                  ORDER BY id`,
                [commandes.rows.map((o) => o.id)]
            )
            : { rows: [] };

        // =============================================================
        // TIMELINE — DEUX SOURCES POUR LES APPELS, ET C'EST VOULU.
        //
        // NE SUPPRIME PAS vue_appels_rattaches EN LA CROYANT REDONDANTE.
        //
        // Les appels apparaissent a deux endroits :
        //   - dans `interactions`, ligne creee par n8n depuis les evenements
        //     Tasker — mais JUSQU'A DEUX MINUTES PLUS TARD ;
        //   - dans `vue_appels_rattaches`, construite directement sur les
        //     evenements Tasker bruts, donc disponible immediatement.
        //
        // L'appel qui vient de se terminer — celui sur lequel Jay rappelle,
        // celui qui compte — n'est PAS encore dans `interactions`. Il n'est
        // visible que par la vue. Retirer cette source ferait disparaitre de
        // la fiche les appels des deux dernieres minutes, et personne ne s'en
        // apercevrait avant longtemps.
        //
        // Precision utile : la vue filtre sur `est_termine`. L'appel EN COURS
        // n'est donc dans aucune des deux sources. Ce que la vue apporte,
        // c'est l'appel qui vient de raccrocher, et celui qui n'a jamais
        // donne lieu a une interaction.
        // =============================================================
        const interactions = await pool.query(
            `SELECT id, type, date_interaction, duree_sec, contenu,
                    envoye_auto, source_evenement_id,
                    qualif_probleme, qualif_issue, qualif_commentaire,
                    qualif_ressenti
               FROM interactions
              WHERE client_id = $1
              ORDER BY date_interaction DESC
              LIMIT $2`,
            [id, LIMITE_TIMELINE]
        );

        // client_id = $1 exclut par construction les appels sans fiche.
        // On ne se sert JAMAIS de nb_fiches_rattachees : ce compteur vaut 1,
        // et non 0, pour un appel sans fiche — c'est un count(*) calcule
        // apres un LEFT JOIN, la ligne orpheline se compte elle-meme.
        // Le test d'un appel orphelin est client_id IS NULL, jamais ce nombre.
        //
        // EXTRACT(EPOCH ...) rend des secondes plutot qu'un interval : `pg`
        // transforme un interval en objet, ce qui obligerait le front a
        // connaitre sa forme. Les deux sources rendent ainsi la meme unite.
        const appels = await pool.query(
            `SELECT appel_id, premier_evenement_id, numero, sens, issue,
                    t_debut, EXTRACT(EPOCH FROM duree)::int AS duree_sec
               FROM vue_appels_rattaches
              WHERE client_id = $1
              ORDER BY t_debut DESC
              LIMIT $2`,
            [id, LIMITE_TIMELINE]
        );

        // --- Les SMS deposes par l'appli ------------------------------
        //
        // POURQUOI CETTE SOURCE EXISTE. Sans elle, un SMS ecrit par Jay
        // n'apparait nulle part pendant les deux minutes ou il attend Tasker —
        // et c'etait le probleme de depart : la timeline montrait ce que le
        // client envoie, pas ce que Jay repond.
        //
        // ============================================================
        // sms_sortants EST LA SEULE SOURCE DES SMS SORTANTS.
        // NE JAMAIS FILTRER SUR envoye_le.
        //
        // Verifie le 07/08/2026, deux mesures sur la base de production :
        //     SELECT count(*) FROM evenements_tasker
        //      WHERE evenement = 'sms_envoye';   ->  0
        //     SELECT count(*) FROM interactions
        //      WHERE type = 'sms_envoye';        ->  0
        //
        // Tasker NE REMONTE PAS ses envois. n8n ne cree donc aucune
        // interaction `sms_envoye`, et il n'existe aucune autre trace d'un SMS
        // sortant que cette table. Aucun doublon n'est possible.
        //
        // AJOUTER `AND envoye_le IS NULL` FERAIT DISPARAITRE CHAQUE SMS AU
        // MOMENT PRECIS OU IL PART. Le message resterait visible tant qu'il
        // attend, puis s'effacerait de la timeline une fois envoye — soit
        // exactement l'inverse de ce que cet ecran doit faire, et la panne la
        // plus difficile a remarquer qui soit : elle ne se voit que sur les
        // messages qui ont REUSSI.
        //
        // Ce filtre ne redeviendrait pertinent que si Tasker se mettait un
        // jour a signaler ses envois et que n8n en faisait des interactions.
        // Dans ce cas SEULEMENT, rouvrir la question — en refaisant d'abord
        // les deux mesures ci-dessus.
        //
        // La portee de cette source depasse ce qu'on cherchait : les SMS
        // AUTOMATIQUES du dispositif n'etaient eux non plus dans aucune
        // interaction. Voir infra/points-ouverts.md, point 6.
        // ============================================================
        const smsSortants = fiche.rows[0].telephone
            ? await pool.query(
                `SELECT id, texte, cree_le, envoye_le, tentatives,
                        ${SQL_ETAT_SMS} AS etat
                   FROM sms_sortants
                  WHERE numero = $1
                  ORDER BY cree_le DESC
                  LIMIT $2`,
                [fiche.rows[0].telephone, LIMITE_TIMELINE]
            )
            : { rows: [] };

        // --- Les AVIS rattaches a cette fiche -------------------------
        //
        // Un avis n'est pas un echange avec le SAV, mais c'est bien un mot du
        // client, date, et souvent celui qui explique tout le reste : voir un
        // 2 etoiles de la semaine derniere pendant qu'on l'a au telephone
        // change la conversation. Il a donc sa place dans la timeline.
        //
        // Seuls les avis RATTACHES a la main remontent ici — client_id = $1.
        // Aucune des trois sources ne permet un rattachement automatique, et
        // les avis orphelins vivent dans l'onglet Avis, pas sur une fiche au
        // hasard.
        const avis = await pool.query(
            `SELECT id, source, note, texte, texte_complet, auteur_nom,
                    date_avis, url_avis, reponse_vendeur
               FROM avis
              WHERE client_id = $1
              ORDER BY date_avis DESC
              LIMIT $2`,
            [id, LIMITE_TIMELINE]
        );

        // --- Deduplication -------------------------------------------
        //
        // n8n inscrit dans interactions.source_evenement_id le PREMIER
        // evenement de la session d'appel — celui de la sonnerie — ce qui
        // correspond au min(id) que la vue expose en premier_evenement_id.
        // Verifie le 03/08/2026 sur 20 lignes, sans exception.
        //
        // MAIS AUCUNE CONTRAINTE NE LE GARANTIT. La deduplication est donc
        // ecrite pour DEGRADER DU BON COTE : on retire une ligne de la VUE
        // quand une interaction la represente deja. Si la correspondance
        // cessait d'etre vraie, plus rien ne serait retire et les appels
        // s'afficheraient EN DOUBLE — genant, mais lisible.
        // L'ecrire dans l'autre sens ferait DISPARAITRE des appels, ce qui ne
        // se verrait pas. En cas de doute, on MONTRE.
        const dejaDansInteractions = new Set(
            interactions.rows
                .filter((i) => i.source_evenement_id !== null)
                .map((i) => String(i.source_evenement_id))
        );

        const timeline = [
            ...interactions.rows.map((i) => ({
                genre: 'interaction',
                date: i.date_interaction,
                type: i.type,
                duree_sec: i.duree_sec,
                contenu: i.contenu,
                envoye_auto: i.envoye_auto,
                // La qualification saisie a la cloture de tache (migration
                // 005). Les noms sont ceux que le front attend ; `issue` est
                // deja pris par les appels de la vue, d'ou le suffixe.
                probleme: i.qualif_probleme,
                issue_qualification: i.qualif_issue,
                ressenti: i.qualif_ressenti,
                commentaire: i.qualif_commentaire,
                cle: `i-${i.id}`,
            })),
            ...appels.rows
                .filter((a) => !dejaDansInteractions.has(String(a.premier_evenement_id)))
                .map((a) => ({
                    genre: 'appel',
                    date: a.t_debut,
                    sens: a.sens,
                    issue: a.issue,
                    duree_sec: a.duree_sec,
                    cle: `a-${a.appel_id}`,
                })),
            ...smsSortants.rows.map((m) => ({
                genre: 'sms',
                date: m.cree_le,
                contenu: m.texte,
                etat: m.etat,
                envoye_le: m.envoye_le,
                cle: `s-${m.id}`,
            })),
            ...avis.rows.map((a) => ({
                genre: 'avis',
                date: a.date_avis,
                source: a.source,
                note: a.note,
                // `contenu` plutot qu'un champ a part : la timeline sait deja
                // afficher ce nom-la, et le texte d'un avis se lit comme le
                // texte d'une note.
                contenu: a.texte,
                texte_complet: a.texte_complet,
                auteur_nom: a.auteur_nom,
                url_avis: a.url_avis,
                reponse_vendeur: a.reponse_vendeur,
                cle: `av-${a.id}`,
            })),
            ...commandes.rows.map((o) => ({
                genre: 'commande',
                date: o.date_commande,
                reference: o.numero_affiche ?? o.id,
                statut: o.statut,
                total_cts: o.total_cts,
                cle: `c-${o.id}`,
            })),
        ].sort((a, b) => new Date(b.date) - new Date(a.date));

        // Taches fermees recemment, pour que la reouverture soit ATTEIGNABLE.
        //
        // Sans cette requete, une tache fermee par erreur disparaitrait de la
        // fiche des le rechargement suivant : il faudrait passer par DBeaver
        // pour la rouvrir, ce qui est hors de question pour Jay. L'appli n'a
        // aucun DELETE et deux statuts seulement — la seule reparation
        // possible est un UPDATE, encore faut-il pouvoir viser la ligne.
        //
        // 24 heures : assez pour rattraper un clic de la veille, assez court
        // pour que le bloc ne devienne pas un historique. L'historique complet
        // des taches n'est pas au perimetre du Lot 3.
        const tachesFaites = await pool.query(
            `SELECT id, type, detail, priorite, cree_le, fait_le, commande_id
               FROM taches
              WHERE client_id = $1
                AND statut = 'fait'
                AND fait_le >= now() - interval '24 hours'
              ORDER BY fait_le DESC`,
            [id]
        );

        res.json({
            client: fiche.rows[0],
            taches: taches.rows,
            taches_faites_recemment: tachesFaites.rows,
            commandes: commandes.rows.map((o) => ({
                ...o,
                lignes: lignes.rows.filter((l) => l.commande_id === o.id),
            })),
            timeline,
        });
    } catch (err) {
        console.error('[clients] fiche impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});


const LIMITE_APPELS = 200;
const LIMITE_CONVERSATIONS = 100;

/**
 * GET /api/appels — l'historique d'appels, tous clients confondus.
 *
 * MEME DEDUPLICATION QUE LA TIMELINE DE LA FICHE, meme cle, meme sens de
 * degradation : on retire une ligne de la VUE quand une interaction la
 * represente deja. Si la correspondance cessait d'etre vraie, les appels
 * s'afficheraient EN DOUBLE — genant mais lisible — plutot que de DISPARAITRE.
 * Le raisonnement complet est sur GET /api/clients/:id.
 */
app.get('/api/appels', exigerSession, async (req, res) => {
    try {
        const interactions = await pool.query(
            `SELECT i.id, i.type, i.date_interaction, i.duree_sec, i.contenu,
                    i.source_evenement_id, i.client_id, i.numero_inconnu,
                    i.qualif_probleme, i.qualif_issue, i.qualif_commentaire,
                    i.qualif_ressenti,
                    c.nom AS client_nom,
                    COALESCE(c.telephone, i.numero_inconnu) AS numero
               FROM interactions i
               LEFT JOIN clients c ON c.id = i.client_id
              WHERE i.type IN ('appel_entrant', 'appel_sortant', 'appel_manque')
              ORDER BY i.date_interaction DESC
              LIMIT $1`,
            [LIMITE_APPELS]
        );

        const appels = await pool.query(
            `SELECT a.appel_id, a.premier_evenement_id, a.numero, a.sens, a.issue,
                    a.t_debut, EXTRACT(EPOCH FROM a.duree)::int AS duree_sec,
                    a.client_id, a.client_nom
               FROM vue_appels_rattaches a
              ORDER BY a.t_debut DESC
              LIMIT $1`,
            [LIMITE_APPELS]
        );

        const dejaVus = new Set(
            interactions.rows
                .filter((i) => i.source_evenement_id !== null)
                .map((i) => String(i.source_evenement_id))
        );

        const lignes = [
            ...interactions.rows.map((i) => ({
                cle: `i-${i.id}`,
                date: i.date_interaction,
                type: i.type,
                duree_sec: i.duree_sec,
                contenu: i.contenu,
                numero: i.numero,
                client_id: i.client_id,
                client_nom: i.client_nom,
                probleme: i.qualif_probleme,
                issue_qualification: i.qualif_issue,
                ressenti: i.qualif_ressenti,
                commentaire: i.qualif_commentaire,
            })),
            ...appels.rows
                .filter((a) => !dejaVus.has(String(a.premier_evenement_id)))
                .map((a) => ({
                    cle: `a-${a.appel_id}`,
                    date: a.t_debut,
                    // La vue ne dit pas « appel_manque » mais issue + sens :
                    // on traduit ici pour que le front n'ait qu'une forme.
                    type: a.issue === 'manque' ? 'appel_manque'
                        : a.sens === 'sortant' ? 'appel_sortant' : 'appel_entrant',
                    duree_sec: a.duree_sec,
                    contenu: null,
                    numero: a.numero,
                    client_id: a.client_id,
                    client_nom: a.client_nom,
                    // La vue lit les evenements bruts : une qualification n'y
                    // existe pas encore — elle arrive avec l'interaction n8n.
                    probleme: null,
                    issue_qualification: null,
                    ressenti: null,
                    commentaire: null,
                })),
        ].sort((x, y) => new Date(y.date) - new Date(x.date));

        res.json({ appels: lignes, tronque: lignes.length >= LIMITE_APPELS });
    } catch (err) {
        console.error('[appels] lecture impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * Les deux sources d'un fil de conversation, reunies.
 *
 * POURQUOI UN `UNION ALL` ICI, ALORS QUE LA TIMELINE ASSEMBLE EN JS.
 * Ce n'est pas une incoherence, c'est la meme regle appliquee a deux cas
 * differents. La timeline reunit QUATRE NATURES : un appel, une commande, une
 * note, un SMS — les forcer dans une projection commune imposerait de tout
 * couler en texte ou d'empiler des colonnes nulles. Ici, DEUX FOIS LA MEME
 * CHOSE : un message, avec un sens, un texte et une date. C'est exactement ce
 * pour quoi UNION existe.
 *
 * LA CLE EST LE NUMERO, JAMAIS client_id. Les 24 conversations relevees le
 * 07/08/2026 ont toutes client_id nul, et une interaction creee avant
 * l'apparition d'une fiche garde ce nul pour toujours — voir
 * infra/points-ouverts.md, point 2. Le numero, lui, ne change jamais.
 *
 * LE TRI SE FAIT SUR cree_le POUR LES SORTANTS, pas envoye_le : un message
 * doit rester la ou Jay l'a ecrit. Trier sur envoye_le ferait sauter les
 * messages dans le fil au fur et a mesure de leur depart, et laisserait ceux
 * en attente sans date. envoye_le sert a l'affichage, pas a l'ordre.
 */
const SQL_MESSAGES = `
    SELECT COALESCE(c.telephone, i.numero_inconnu) AS numero,
           'recu'::text          AS sens,
           i.contenu             AS texte,
           i.date_interaction    AS quand,
           NULL::text            AS etat,
           NULL::timestamptz     AS envoye_le,
           i.envoye_auto
      FROM interactions i
      LEFT JOIN clients c ON c.id = i.client_id
     WHERE i.type = 'sms_recu'
       AND COALESCE(c.telephone, i.numero_inconnu) IS NOT NULL
    UNION ALL
    SELECT s.numero,
           'envoye'::text,
           s.texte,
           s.cree_le,
           ${SQL_ETAT_SMS},
           s.envoye_le,
           false
      FROM sms_sortants s`;

/**
 * GET /api/sms/conversations — le volet gauche : une ligne par NUMERO.
 */
app.get('/api/sms/conversations', exigerSession, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `WITH messages AS (${SQL_MESSAGES}),
             dernier AS (
                 SELECT DISTINCT ON (numero) numero, texte, quand, sens
                   FROM messages
                  ORDER BY numero, quand DESC
             )
             SELECT d.numero, d.texte AS dernier_texte, d.quand AS derniere_date,
                    d.sens AS dernier_sens,
                    ia.client_id, ia.nb_fiches::int AS nb_fiches,
                    cl.nom AS client_nom,
                    (SELECT count(*)::int FROM messages m WHERE m.numero = d.numero)
                        AS nb_messages
               FROM dernier d
               -- LATERAL et non jointure directe : un numero partage par deux
               -- fiches dupliquerait la conversation. identifier_appelant()
               -- rend une seule ligne, c'est la fonction de reference du
               -- projet pour « a qui appartient ce numero ».
               LEFT JOIN LATERAL identifier_appelant(d.numero) ia ON true
               LEFT JOIN clients cl ON cl.id = ia.client_id
              ORDER BY d.quand DESC
              LIMIT $1`,
            [LIMITE_CONVERSATIONS]
        );
        // La fenetre remonte AVEC la liste, pas seulement avec un fil.
        // « Nouveau message » ecrit sans avoir ouvert aucune conversation :
        // sans elle, un message tape a 21h n'annoncerait pas qu'il ne partira
        // que demain matin — precisement le silence que l'etape 4 interdit.
        const { rows: f } = await pool.query(`SELECT ${SQL_FENETRE_SMS} AS fenetre_ouverte`);
        res.json({
            conversations: rows,
            tronque: rows.length >= LIMITE_CONVERSATIONS,
            fenetre_ouverte: f[0].fenetre_ouverte,
        });
    } catch (err) {
        console.error('[sms] conversations impossibles :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/sms/fil?numero=+33... — le volet droit, un fil complet.
 *
 * Le numero passe en PARAMETRE DE REQUETE et non dans le chemin : un E.164
 * commence par « + », qui n'a rien a faire dans un segment d'URL.
 */
app.get('/api/sms/fil', exigerSession, async (req, res) => {
    const numero = String(req.query.numero ?? '').trim();
    if (!/^\+\d{8,15}$/.test(numero)) {
        return res.status(400).json({ erreur: 'numéro invalide' });
    }

    try {
        const { rows } = await pool.query(
            `WITH messages AS (${SQL_MESSAGES})
             SELECT * FROM messages WHERE numero = $1
              ORDER BY quand ASC
              LIMIT $2`,
            [numero, LIMITE_TIMELINE]
        );
        const { rows: ia } = await pool.query(
            `SELECT ia.client_id, ia.nb_fiches::int AS nb_fiches, c.nom AS client_nom
               FROM identifier_appelant($1) ia
               LEFT JOIN clients c ON c.id = ia.client_id`,
            [numero]
        );
        const { rows: f } = await pool.query(`SELECT ${SQL_FENETRE_SMS} AS fenetre_ouverte`);

        res.json({
            numero,
            messages: rows,
            client: ia[0]?.client_id ? { id: ia[0].client_id, nom: ia[0].client_nom } : null,
            nb_fiches: ia[0]?.nb_fiches ?? 0,
            fenetre_ouverte: f[0].fenetre_ouverte,
        });
    } catch (err) {
        console.error('[sms] fil impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/numero?saisie=… — « que fais-tu de ce que je tape ? »
 *
 * Sert le formulaire « Nouveau message ». Trois reponses en une, pour que le
 * front n'ait a deviner AUCUNE des trois.
 *
 * LA NORMALISATION RESTE ICI, ET C'EST TOUT L'INTERET DE CETTE ROUTE.
 * Le front ne doit pas reimplementer normaliserE164() : deux implementations
 * du meme compteur de segments existent deja et c'est un point ouvert connu —
 * voir infra/points-ouverts.md. On ne recommence pas avec les numeros. Le
 * front affiche ce que le serveur a compris, il ne le recalcule pas.
 *
 * `numero: null` n'est PAS une erreur, c'est une reponse. La fonction refuse
 * plutot que de deviner, et pendant une saisie au clavier le refus est l'etat
 * NORMAL des premieres frappes. Repondre 400 ferait clignoter une erreur a
 * chaque caractere.
 *
 * `conversation` se calcule sur SQL_MESSAGES, la MEME source que le volet
 * gauche. C'est ce qui garantit que « une conversation existe » veut dire la
 * meme chose ici et la-bas : si cette route dit oui, le front trouvera bien
 * l'entree dans la liste. Un EXISTS sur sms_sortants seul mentirait pour un
 * numero qui n'a fait qu'ecrire.
 */
app.get('/api/numero', exigerSession, async (req, res) => {
    const saisie = String(req.query.saisie ?? '');
    const numero = normaliserE164(saisie);

    if (numero === null) {
        return res.json({ saisie, numero: null, client: null, conversation: false });
    }

    try {
        // identifier_appelant() plutot qu'un SELECT sur clients : c'est la
        // fonction que Tasker et n8n utilisent deja pour la meme question, et
        // elle rend nb_fiches, donc le cas du numero partage par plusieurs
        // fiches. Poser la question autrement ici finirait par diverger.
        const { rows: ia } = await pool.query(
            `SELECT ia.client_id, ia.nb_fiches::int AS nb_fiches, c.nom AS client_nom
               FROM identifier_appelant($1) ia
               LEFT JOIN clients c ON c.id = ia.client_id`,
            [numero]
        );
        const { rows: ex } = await pool.query(
            `WITH messages AS (${SQL_MESSAGES})
             SELECT EXISTS (SELECT 1 FROM messages WHERE numero = $1) AS existe`,
            [numero]
        );

        res.json({
            saisie,
            numero,
            client: ia[0]?.client_id
                ? { id: ia[0].client_id, nom: ia[0].client_nom, nb_fiches: ia[0].nb_fiches }
                : null,
            conversation: ex[0].existe,
        });
    } catch (err) {
        console.error('[numero] resolution impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

// ---------------------------------------------------------------------
// Mails — vue conversation sur les interactions Gmail, LECTURE SEULE.
//
// L'ingestion est faite par n8n (poll Gmail toutes les 2 minutes) qui cree
// les lignes `interactions` de type mail_recu / mail_envoye avec les
// colonnes gmail_*. L'appli ne fait que lire. Pas d'envoi, pas de brouillon.
//
// TOUT EST ORGANISE PAR gmail_thread_id, le pendant du numero pour les SMS :
// c'est la cle stable, la que Gmail regroupe deja les echanges, et client_id
// est rarement rempli. Les mails SANS gmail_thread_id (lignes anterieures a
// l'ingestion, ou echec d'ingestion) sont EXCLUS de cette vue — decision du
// 07/08/2026 : ils restent visibles dans la timeline de la fiche, c'est
// suffisant, et un fil orphelin par message serait plus dur a deboguer.
// ---------------------------------------------------------------------

/**
 * Le socle commun des deux routes mails, comme SQL_MESSAGES pour les SMS.
 * N'interpole AUCUNE constante : pas de zone morte temporelle possible.
 *
 * `correspondant` est l'adresse du client dans l'echange : celui qui ecrit
 * pour un mail recu, celui a qui Jay ecrit pour un mail envoye.
 */
const SQL_MAILS = `
    SELECT i.gmail_thread_id,
           i.type,
           i.date_interaction,
           i.contenu,
           i.sujet,
           i.email_expediteur,
           i.email_destinataire,
           i.transfere_par,
           i.client_id,
           i.est_traite,
           CASE WHEN i.type = 'mail_recu' THEN i.email_expediteur
                ELSE i.email_destinataire END AS correspondant
      FROM interactions i
     WHERE i.type IN ('mail_recu', 'mail_envoye')
       AND i.gmail_thread_id IS NOT NULL`;

// Un fil est « en retard » quand son dernier message est un mail_recu plus
// vieux que ce delai. Le calcul part du DERNIER message recu, pas du premier :
// une relance du client repart le compteur de sa propre date.
const RETARD_MAIL_HEURES = 48;

// Bornes des appels aux webhooks mail. 20 000 caracteres est une limite de
// bon sens, bien au-dela d'un mail de SAV ; le delai couvre l'envoi Gmail
// par n8n, qui prend quelques secondes.
const LIMITE_CORPS_MAIL = 20_000;
const DELAI_WEBHOOK_MAIL_MS = 15_000;

// Les trois onglets de la liste. Liste blanche : tout autre parametre est
// refuse plutot que devine.
const FILTRES_MAILS = ['a_traiter', 'traites', 'tous'];

/**
 * GET /api/mails/conversations?filtre=a_traiter|traites|tous&q=… — le volet
 * gauche : une ligne par FIL Gmail.
 *
 * Quatre lectures par fil, chacune pour une raison validee le 07/08/2026 :
 *   - dernier  : la date, l'adresse et le TYPE affiches sont ceux du message
 *                le plus recent — le type sert au calcul du retard ;
 *   - premier  : le sujet est celui du message d'ORIGINE, sans les « Re: »
 *                accumules, avec repli sur le plus recent non nul ;
 *   - rattache : client_id non nul le plus recent — la colonne est rarement
 *                remplie et peut differer d'un message a l'autre ;
 *   - etat     : bool_or(est_traite) sur le fil. EST_TRAITE EST UNE PROPRIETE
 *                DU FIL : n8n l'ecrit sur TOUTES les lignes du thread depuis
 *                le libelle Gmail crm-traite — Gmail est la source de verite.
 *                Un fil traite le reste apres une reponse de Jay ; seule une
 *                reponse du client le remet a false, cote n8n. NE PAS lire
 *                l'etat sur le seul message le plus recent.
 *
 * La recherche porte sur l'adresse du correspondant et le nom du client
 * rattache — PAS le sujet, PAS le corps. Meme echappement ILIKE que la
 * recherche clients, et la concatenation '%' || $ || '%' a lieu dans
 * PostgreSQL sur un parametre lie, comme la-bas.
 *
 * Le tri : les fils en retard remontent en tete de « À traiter » SEULEMENT —
 * dans « Tous », l'ordre chronologique reste le repere. Un fil traite n'est
 * jamais en retard, par construction de l'expression.
 */
app.get('/api/mails/conversations', exigerSession, async (req, res) => {
    const filtre = String(req.query.filtre ?? 'tous');
    if (!FILTRES_MAILS.includes(filtre)) {
        return res.status(400).json({ erreur: 'filtre invalide' });
    }
    const saisie = String(req.query.q ?? '').trim();
    const sansRecherche = saisie.length === 0;
    const motif = echapperLike(saisie);

    try {
        const { rows } = await pool.query(
            `WITH mails AS (${SQL_MAILS}),
             dernier AS (
                 SELECT DISTINCT ON (gmail_thread_id)
                        gmail_thread_id, date_interaction, correspondant, type
                   FROM mails
                  ORDER BY gmail_thread_id, date_interaction DESC
             ),
             premier AS (
                 SELECT DISTINCT ON (gmail_thread_id) gmail_thread_id, sujet
                   FROM mails
                  ORDER BY gmail_thread_id, date_interaction ASC
             ),
             repli AS (
                 SELECT DISTINCT ON (gmail_thread_id) gmail_thread_id, sujet
                   FROM mails
                  WHERE sujet IS NOT NULL
                  ORDER BY gmail_thread_id, date_interaction DESC
             ),
             rattache AS (
                 SELECT DISTINCT ON (gmail_thread_id) gmail_thread_id, client_id
                   FROM mails
                  WHERE client_id IS NOT NULL
                  ORDER BY gmail_thread_id, date_interaction DESC
             ),
             etat AS (
                 SELECT gmail_thread_id,
                        bool_or(COALESCE(est_traite, false)) AS traite
                   FROM mails
                  GROUP BY gmail_thread_id
             ),
             fils AS (
                 SELECT d.gmail_thread_id AS thread,
                        d.date_interaction AS derniere_date,
                        d.correspondant,
                        COALESCE(p.sujet, r.sujet) AS sujet,
                        ra.client_id, cl.nom AS client_nom,
                        e.traite,
                        (d.type = 'mail_recu'
                         AND NOT e.traite
                         AND d.date_interaction
                             < now() - make_interval(hours => $2)) AS en_retard,
                        (SELECT count(*)::int FROM mails m
                          WHERE m.gmail_thread_id = d.gmail_thread_id) AS nb_messages
                   FROM dernier d
                   JOIN premier p USING (gmail_thread_id)
                   JOIN etat e USING (gmail_thread_id)
                   LEFT JOIN repli r USING (gmail_thread_id)
                   LEFT JOIN rattache ra USING (gmail_thread_id)
                   LEFT JOIN clients cl ON cl.id = ra.client_id
             )
             SELECT * FROM fils f
              WHERE ($3 = 'tous'
                     OR ($3 = 'traites' AND f.traite)
                     OR ($3 = 'a_traiter' AND NOT f.traite))
                AND ($4::boolean
                     OR f.correspondant ILIKE '%' || $5 || '%' ESCAPE '\\'
                     OR f.client_nom   ILIKE '%' || $5 || '%' ESCAPE '\\')
              ORDER BY ($3 = 'a_traiter' AND f.en_retard) DESC,
                       f.derniere_date DESC
              LIMIT $1`,
            [LIMITE_CONVERSATIONS, RETARD_MAIL_HEURES, filtre, sansRecherche, motif]
        );

        res.json({
            conversations: rows,
            tronque: rows.length >= LIMITE_CONVERSATIONS,
        });
    } catch (err) {
        console.error('[mails] conversations impossibles :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/mails/fil?thread=… — le volet droit, un fil complet.
 *
 * Le thread passe en PARAMETRE DE REQUETE, meme convention que ?numero= :
 * un identifiant opaque n'a rien a faire dans un segment de chemin.
 *
 * Le bloc client remonte avec ses commandes COMPACTES (pas de lignes
 * produits) : l'en-tete du fil les affiche comme la fiche, et le nom
 * cliquable donne acces au reste.
 */
app.get('/api/mails/fil', exigerSession, async (req, res) => {
    const thread = String(req.query.thread ?? '').trim();
    // Identifiant Gmail : opaque mais jamais vide, jamais d'espace, court.
    if (!/^\S{1,128}$/.test(thread)) {
        return res.status(400).json({ erreur: 'fil invalide' });
    }

    try {
        const { rows: messages } = await pool.query(
            `WITH mails AS (${SQL_MAILS})
             SELECT type, date_interaction, contenu, sujet,
                    email_expediteur, email_destinataire, transfere_par
               FROM mails
              WHERE gmail_thread_id = $1
              ORDER BY date_interaction ASC
              LIMIT $2`,
            [thread, LIMITE_TIMELINE]
        );

        // Adresse et sujet du fil, calcules sur le fil ENTIER et non sur les
        // messages renvoyes : LIMIT tronque la fin d'un tres long fil, et
        // l'adresse retenue est celle du message le plus recent.
        const { rows: entete } = await pool.query(
            `WITH mails AS (${SQL_MAILS}),
             dernier AS (
                 SELECT correspondant FROM mails
                  WHERE gmail_thread_id = $1
                  ORDER BY date_interaction DESC LIMIT 1
             ),
             premier AS (
                 SELECT sujet FROM mails
                  WHERE gmail_thread_id = $1
                  ORDER BY date_interaction ASC LIMIT 1
             ),
             repli AS (
                 SELECT sujet FROM mails
                  WHERE gmail_thread_id = $1 AND sujet IS NOT NULL
                  ORDER BY date_interaction DESC LIMIT 1
             ),
             rattache AS (
                 SELECT client_id FROM mails
                  WHERE gmail_thread_id = $1 AND client_id IS NOT NULL
                  ORDER BY date_interaction DESC LIMIT 1
             )
             SELECT (SELECT correspondant FROM dernier) AS correspondant,
                    COALESCE((SELECT sujet FROM premier),
                             (SELECT sujet FROM repli)) AS sujet,
                    (SELECT client_id FROM rattache) AS client_id,
                    -- L'etat du FIL, comme le volet gauche : bool_or, jamais
                    -- le seul message le plus recent — voir la route
                    -- conversations.
                    (SELECT bool_or(COALESCE(est_traite, false)) FROM mails
                      WHERE gmail_thread_id = $1) AS traite`,
            [thread]
        );

        const clientId = entete[0]?.client_id ?? null;
        let client = null;
        if (clientId) {
            const { rows: c } = await pool.query(
                `SELECT id, nom FROM clients WHERE id = $1`,
                [clientId]
            );
            if (c.length > 0) {
                const { rows: commandes } = await pool.query(
                    `SELECT id, numero_affiche, date_commande, statut, primo,
                            transporteur, tracking, mode_livraison, total_cts
                       FROM commandes
                      WHERE client_id = $1
                      ORDER BY date_commande DESC
                      LIMIT $2`,
                    [clientId, LIMITE_COMMANDES]
                );
                client = { id: c[0].id, nom: c[0].nom, commandes };
            }
        }

        res.json({
            thread,
            sujet: entete[0]?.sujet ?? null,
            correspondant: entete[0]?.correspondant ?? null,
            traite: entete[0]?.traite ?? false,
            messages,
            client,
        });
    } catch (err) {
        console.error('[mails] fil impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * POST /api/mails/traiter — { thread_id }. Marque un fil « traite ».
 *
 * MEME ARCHITECTURE QUE LA REPONSE : l'appli n'ecrit pas l'etat elle-meme,
 * elle appelle le webhook n8n, qui pose le libelle crm-traite sur le fil
 * Gmail — LA source de verite — ET met est_traite = true sur toutes les
 * lignes du thread en base AVANT de repondre { ok: true }. Recharger fil et
 * liste apres un succes suffit donc, l'etat est deja juste.
 *
 * Le retour a « a traiter » n'a pas de route : quand un client repond, n8n
 * retire le libelle et remet est_traite a false tout seul.
 *
 * Disponible sur tout fil non traite, MEME SANS REPONSE DE JAY — un mail
 * peut ne pas appeler de reponse.
 */
app.post('/api/mails/traiter', exigerSession, express.json({ limit: '4kb' }), async (req, res) => {
    const thread = typeof req.body?.thread_id === 'string' ? req.body.thread_id.trim() : '';
    if (!/^\S{1,128}$/.test(thread)) {
        return res.status(400).json({ erreur: 'fil invalide' });
    }

    try {
        const reponse = await fetch(URL_WEBHOOK_MAIL_TRAITE, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-crm-secret': SECRET_WEBHOOK_MAIL,
            },
            body: JSON.stringify({ thread_id: thread }),
            signal: AbortSignal.timeout(DELAI_WEBHOOK_MAIL_MS),
        });

        if (!reponse.ok) {
            console.error('[mails] webhook traiter en erreur, statut', reponse.status);
            return res.status(502).json({ erreur: "le marquage n'a pas pu être confirmé" });
        }

        const resultat = await reponse.json().catch(() => null);
        if (resultat?.ok !== true) {
            console.error('[mails] webhook traiter : réponse inattendue');
            return res.status(502).json({ erreur: "le marquage n'a pas pu être confirmé" });
        }

        res.json({ ok: true });
    } catch (err) {
        // err.message ne peut pas contenir le secret : il ne transite que
        // dans l'en-tete.
        console.error(
            '[mails] webhook traiter impossible :',
            err.name === 'TimeoutError' ? 'délai dépassé' : err.message
        );
        res.status(502).json({ erreur: "le marquage n'a pas pu être confirmé" });
    }
});

/**
 * POST /api/mails/repondre — { thread_id, corps }.
 *
 * L'appli N'ENVOIE PAS le mail elle-meme : elle appelle le webhook n8n, qui
 * envoie via Gmail dans le bon fil, journalise le mail_envoye en base et
 * repond { ok, gmail_message_id, gmail_thread_id }. Teste de bout en bout
 * le 07/08/2026. C'est pour ca que le succes ici vaut confirmation : le
 * front peut recharger le fil, la ligne y est deja.
 *
 * UN ECHEC ICI N'EST PAS UNE PREUVE DE NON-ENVOI. Si le delai tombe alors
 * que n8n a fini, le mail est parti et la ligne est en base. Le front le
 * dit a Jay et l'invite a recharger le fil avant de renvoyer — un doublon
 * visible vaut mieux qu'une perte invisible, mais autant verifier d'abord.
 *
 * Le 502 au front ne porte AUCUN detail technique, et surtout jamais le
 * secret : lui ne s'ecrit que dans l'en-tete x-crm-secret, nulle part
 * ailleurs — ni journal, ni erreur, ni reponse.
 */
app.post('/api/mails/repondre', exigerSession, express.json({ limit: '32kb' }), async (req, res) => {
    const thread = typeof req.body?.thread_id === 'string' ? req.body.thread_id.trim() : '';
    if (!/^\S{1,128}$/.test(thread)) {
        return res.status(400).json({ erreur: 'fil invalide' });
    }

    const corps = typeof req.body?.corps === 'string' ? req.body.corps : '';
    if (corps.trim().length === 0) {
        return res.status(400).json({ erreur: 'message vide' });
    }
    if (corps.length > LIMITE_CORPS_MAIL) {
        return res.status(400).json({
            erreur: `message trop long (${LIMITE_CORPS_MAIL} caractères maximum)`,
        });
    }

    try {
        const reponse = await fetch(URL_WEBHOOK_MAIL, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-crm-secret': SECRET_WEBHOOK_MAIL,
            },
            body: JSON.stringify({ thread_id: thread, corps }),
            signal: AbortSignal.timeout(DELAI_WEBHOOK_MAIL_MS),
        });

        if (!reponse.ok) {
            // Le statut suffit au diagnostic (403 = secret refuse par n8n).
            console.error('[mails] webhook envoi en erreur, statut', reponse.status);
            return res.status(502).json({ erreur: "l'envoi n'a pas pu être confirmé" });
        }

        const resultat = await reponse.json().catch(() => null);
        if (resultat?.ok !== true) {
            console.error('[mails] webhook envoi : réponse inattendue');
            return res.status(502).json({ erreur: "l'envoi n'a pas pu être confirmé" });
        }

        res.json({
            ok: true,
            gmail_message_id: resultat.gmail_message_id ?? null,
            gmail_thread_id: resultat.gmail_thread_id ?? null,
        });
    } catch (err) {
        // TimeoutError = AbortSignal.timeout. err.message ne peut pas contenir
        // le secret : il ne transite que dans l'en-tete.
        console.error(
            '[mails] webhook envoi impossible :',
            err.name === 'TimeoutError' ? 'délai dépassé' : err.message
        );
        res.status(502).json({ erreur: "l'envoi n'a pas pu être confirmé" });
    }
});

// ---------------------------------------------------------------------
// Retours — tableau saisi ENTIEREMENT A LA MAIN par Jay.
//
// Aucune API transporteur, aucun workflow n8n, aucune automatisation :
// l'appli est le SEUL ecrivain de cette table. C'est ce qui justifie les
// deux choix de ce bloc :
//   - les listes fermees (statuts, transporteurs) vivent ICI, en liste
//     blanche — pas de CHECK en base, decision de la migration 003 ;
//   - retours est la SEULE table ou crm_web a DELETE — exception nommee,
//     motivee dans db/grants.sql : ligne feuille, rien ne la reference,
//     et une erreur de frappe doit pouvoir etre effacee.
// ---------------------------------------------------------------------

const LIMITE_RETOURS = 200;

// Liste fermee, choisie par Jay, JAMAIS mise a jour automatiquement.
const STATUTS_RETOUR = [
    'Retour programmé',
    'En transit retour',
    'Reçu à l\'entrepôt',
    'Jamais reçu',
];
// Le statut qui fait rentrer la fleur (partie 4) : la reception confirmee.
const STATUT_RETOUR_RECU = 'Reçu à l\'entrepôt';

// Les quatre transporteurs du prototype. Ferme aussi : un transporteur
// inconnu en base s'afficherait brut, mais on n'en cree pas de nouveaux.
const TRANSPORTEURS_RETOUR = ['Chronopost', 'Colissimo', 'Mondial Relay', 'GLS'];

// Bornes de saisie : bien au-dela d'un usage reel, contre l'accident.
const LIMITE_TEXTE_RETOUR = 2_000;

/**
 * GET /api/retours?q=… — le tableau, trie par date de retour decroissante.
 *
 * date_retour est la date SAISIE PAR JAY ; cree_le departage et sert de
 * repli. NULLS LAST : les lignes anterieures a la migration 003 n'ont pas de
 * date_retour et ne doivent pas squatter le haut du tableau.
 *
 * La recherche porte sur le nom, DES DEUX COTES : le nom de la fiche
 * rattachee ET le nom en texte libre (client_nom, migration 004) — la
 * plupart des retours viennent de gens sans fiche.
 *
 * Nommage de la reponse : client_nom = le nom de la FICHE (comme partout
 * ailleurs dans l'appli), nom_libre = ce que Jay a tape sans fiche. Les
 * deux ne sont jamais remplis ensemble, le POST normalise.
 */
app.get('/api/retours', exigerSession, async (req, res) => {
    const saisie = numeroSansEspaces(String(req.query.q ?? '').trim());
    const sansRecherche = saisie.length === 0;
    const motif = echapperLike(saisie);

    try {
        const { rows } = await pool.query(
            `SELECT r.id, r.client_id, cl.nom AS client_nom,
                    r.client_nom AS nom_libre,
                    r.commande_id, o.numero_affiche AS commande_numero,
                    r.transporteur, r.tracking, r.produit, r.motif, r.statut,
                    r.date_retour, r.cree_le, r.lignes, r.recu_le,
                    -- Un retour venu de LUMECAV (migration 034) : son numero
                    -- « SAV n », ses photos, la decision de Jay et sa suite.
                    r.lumecav_retour, r.lumecav_type, r.lumecav_commande,
                    r.lumecav_decision, r.lumecav_decision_le,
                    r.lumecav_decision_envoyee_le, r.lumecav_decision_erreur,
                    r.lumecav_statut, r.lumecav_traite_le, r.lumecav_resume,
                    r.lumecav_note, r.lumecav_complement_le, r.lumecav_complement_envoye_le,
                    (SELECT json_agg(json_build_object('id', p.id, 'pret', p.octets IS NOT NULL)
                                     ORDER BY p.id)
                       FROM retours_photos p WHERE p.retour_id = r.id) AS photos,
                    -- Le renvoi cree par « Renvoyer » (25/10/2026) : son uuid
                    -- est derive de l'id du retour (src/Retours.jsx).
                    (SELECT rv.id FROM renvois rv
                      WHERE rv.uuid = ('00000000-0000-4000-8000-' || lpad(to_hex(r.id), 12, '0'))::uuid)
                        AS renvoi_id,
                    (SELECT count(*)::int FROM mouvements_sav m
                      WHERE m.retour_id = r.id AND m.type <> '${TYPE_CONTRE_PASSATION}'
                        AND NOT EXISTS (SELECT 1 FROM mouvements_sav cp WHERE cp.annule_uuid = m.uuid))
                        AS nb_mouvements
               FROM retours r
               LEFT JOIN clients cl ON cl.id = r.client_id
               LEFT JOIN commandes o ON o.id = r.commande_id
              WHERE $2::boolean
                 OR cl.nom ILIKE '%' || $3 || '%' ESCAPE '\\'
                 OR r.client_nom ILIKE '%' || $3 || '%' ESCAPE '\\'
                 OR r.commande_id ILIKE '%' || $3 || '%' ESCAPE '\\'
                 OR o.numero_affiche ILIKE '%' || $3 || '%' ESCAPE '\\'
                 OR r.lumecav_commande ILIKE '%' || $3 || '%' ESCAPE '\\'
                 OR r.lumecav_retour ILIKE '%' || $3 || '%' ESCAPE '\\'
              ORDER BY r.date_retour DESC NULLS LAST, r.cree_le DESC
              LIMIT $1`,
            [LIMITE_RETOURS, sansRecherche, motif]
        );
        res.json({ retours: rows, tronque: rows.length >= LIMITE_RETOURS, lumecav: etatLumecavPublic() });
    } catch (err) {
        console.error('[retours] liste impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * POST /api/retours — noter un retour.
 *
 * produit et date_retour sont EXIGES ICI alors que les colonnes sont
 * nullables : decision de la migration 003, le serveur porte la regle.
 * client_id et commande_id restent facultatifs — un retour peut exister
 * sans fiche et sans commande. Une commande sans client est refusee : le
 * formulaire la propose depuis la fiche, elle ne peut pas arriver seule.
 */
app.post('/api/retours', exigerSession, express.json({ limit: '16kb' }), async (req, res) => {
    const c = req.body ?? {};

    const transporteur = typeof c.transporteur === 'string' ? c.transporteur.trim() : '';
    if (!TRANSPORTEURS_RETOUR.includes(transporteur)) {
        return res.status(400).json({ erreur: 'transporteur invalide' });
    }
    const statut = typeof c.statut === 'string' ? c.statut.trim() : '';
    if (!STATUTS_RETOUR.includes(statut)) {
        return res.status(400).json({ erreur: 'statut invalide' });
    }

    // Les produits STRUCTURES (partie 4, 29/09/2026) : la liste des produits
    // de la commande, quantites ajustees, poids libre pour un retour
    // partiel. Le texte `produit` en est genere. Sans eux : texte libre.
    let lignes = null;
    if (Array.isArray(c.lignes) && c.lignes.length > 0) {
        const n = normaliserLignesProduits(c.lignes);
        if (!n.ok) return res.status(400).json({ erreur: n.erreur });
        lignes = n.lignes.map((l) => ({ ...l, revendable: null }));
    }
    const produit = lignes ? texteProduits(lignes) : (typeof c.produit === 'string' ? c.produit.trim() : '');
    const motif = typeof c.motif === 'string' ? c.motif.trim() : '';
    if (produit.length === 0 || motif.length === 0) {
        return res.status(400).json({ erreur: 'produit et motif sont obligatoires' });
    }
    if (produit.length > LIMITE_TEXTE_RETOUR || motif.length > LIMITE_TEXTE_RETOUR) {
        return res.status(400).json({ erreur: 'texte trop long' });
    }

    // La date arrive en AAAA-MM-JJ (input type="date"). Le controle par
    // aller-retour attrape les dates impossibles — new Date('2026-02-30')
    // ne leve pas, il CORRIGE en silence, d'ou la comparaison.
    const dateRetour = typeof c.date_retour === 'string' ? c.date_retour : '';
    const d = new Date(`${dateRetour}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateRetour)
        || Number.isNaN(d.getTime())
        || d.toISOString().slice(0, 10) !== dateRetour) {
        return res.status(400).json({ erreur: 'date de retour invalide' });
    }

    const tracking = typeof c.tracking === 'string' && c.tracking.trim().length > 0
        ? c.tracking.trim() : null;
    if (tracking !== null && tracking.length > LIMITE_TEXTE_RETOUR) {
        return res.status(400).json({ erreur: 'texte trop long' });
    }

    const clientId = c.client_id ?? null;
    if (clientId !== null && (!Number.isInteger(clientId) || clientId <= 0)) {
        return res.status(400).json({ erreur: 'client invalide' });
    }

    // Le nom en texte libre (migration 004), EXCLUSIF avec client_id : une
    // fiche rattachee gagne et le nom libre est NORMALISE a NULL — la regle
    // est inviolable ici plutot que promise par le formulaire. Les deux
    // peuvent etre nuls : un retour sans client ni nom reste legal.
    let nomLibre = typeof c.client_nom === 'string' && c.client_nom.trim().length > 0
        ? c.client_nom.trim() : null;
    if (nomLibre !== null && nomLibre.length > LIMITE_TEXTE_RETOUR) {
        return res.status(400).json({ erreur: 'texte trop long' });
    }
    if (clientId !== null) nomLibre = null;

    const commandeId = typeof c.commande_id === 'string' && c.commande_id.trim().length > 0
        ? c.commande_id.trim() : null;

    try {
        // Verifications AVANT l'INSERT, pour repondre 400 avec un message
        // parlant plutot que de laisser la cle etrangere echouer en 503.
        if (clientId !== null) {
            const { rows: cl } = await pool.query(
                `SELECT 1 FROM clients WHERE id = $1`, [clientId]
            );
            if (cl.length === 0) {
                return res.status(400).json({ erreur: 'fiche client introuvable' });
            }
        }
        if (commandeId !== null) {
            if (clientId === null) {
                return res.status(400).json({ erreur: 'une commande sans client rattaché est refusée' });
            }
            const { rows: o } = await pool.query(
                `SELECT 1 FROM commandes WHERE id = $1 AND client_id = $2`,
                [commandeId, clientId]
            );
            if (o.length === 0) {
                return res.status(400).json({ erreur: 'commande introuvable pour ce client' });
            }
        }
        // Des produits structures exigent la commande : les mouvements
        // « Retour revendable » la portent, et le catalogue les verifie.
        if (lignes !== null) {
            if (commandeId === null) return res.status(400).json({ erreur: 'des produits structurés exigent une commande' });
            const p = await preparerLignesStock(lignes, { commande: await lireCommandePourStock(commandeId) });
            if (!p.ok) return res.status(400).json({ erreur: p.erreur });
        }

        const { rows } = await pool.query(
            `INSERT INTO retours
                    (client_id, client_nom, commande_id, transporteur, tracking,
                     produit, motif, statut, date_retour, lignes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING id`,
            [clientId, nomLibre, commandeId, transporteur, tracking,
             produit, motif, statut, dateRetour, lignes ? JSON.stringify(lignes) : null]
        );
        // AUCUN mouvement a la creation, quel que soit le statut : le stock
        // ne bouge qu'a la reception confirmee (PATCH, revendable).
        res.status(201).json({ ok: true, id: rows[0].id });
    } catch (err) {
        console.error('[retours] creation impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * PATCH /api/retours/:id — LE STATUT SEUL, liste blanche.
 * Les autres champs ne se modifient pas : une erreur de saisie se corrige
 * en supprimant la ligne (confirmation explicite) et en la recreant.
 */
app.patch('/api/retours/:id', exigerSession, express.json({ limit: '16kb' }), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }
    const corps = req.body ?? {};
    const statut = typeof corps.statut === 'string' ? corps.statut.trim() : '';
    if (!STATUTS_RETOUR.includes(statut)) {
        return res.status(400).json({ erreur: 'statut invalide' });
    }
    // LA RECEPTION (partie 4) : au passage a « Reçu », pour un retour avec
    // des produits structures pas encore recu, Jay confirme par produit la
    // quantite REVENDABLE — `revendable: [n, n, ...]`, dans l'ordre des
    // lignes — avec l'uuid de la saisie. Mouvement « Retour revendable »
    // (+) pour chaque quantite > 0 ; le reste ne bouge pas, mais le journal
    // le dit. Une seule fois : recu_le fige la reception.
    const revendable = Array.isArray(corps.revendable) ? corps.revendable : null;
    const uuid = typeof corps.uuid === 'string' && FORME_UUID.test(corps.uuid) ? corps.uuid.toLowerCase() : null;

    try {
        const { rows: existants } = await pool.query(
            `SELECT r.id, r.statut, r.lignes, r.recu_le, r.commande_id, r.lumecav_retour FROM retours r WHERE r.id = $1`, [id]);
        if (existants.length === 0) return res.status(404).json({ erreur: 'retour introuvable' });
        const retour = existants[0];
        // Un retour venu de LUMECAV est RECU, c'est un fait constate la-bas :
        // son statut ne se change pas ici, et il n'ecrit JAMAIS de mouvement
        // « Retour revendable » (le stock se compte dans le CRM LUMECAV).
        if (retour.lumecav_retour) {
            return res.status(409).json({ erreur: `${retour.lumecav_retour} vient de LUMECAV : son statut ne se change pas ici.` });
        }
        const lignes = lignesDeBase(retour.lignes);
        const reception = statut === STATUT_RETOUR_RECU && lignes !== null && lignes.length > 0 && !retour.recu_le;

        if (!reception) {
            const { rows } = await pool.query(
                `UPDATE retours SET statut = $1 WHERE id = $2 RETURNING id, statut`, [statut, id]);
            return res.json({ ok: true, id: rows[0].id, statut: rows[0].statut, mouvements: [] });
        }

        // --- La reception : les quantites revendables, ligne par ligne ---
        if (!revendable || revendable.length !== lignes.length) {
            return res.status(409).json({ erreur: 'reception_a_confirmer', lignes, message: 'Confirmez la quantité revendable de chaque produit.' });
        }
        if (!uuid) return res.status(400).json({ erreur: 'identifiant de saisie manquant' });
        for (let i = 0; i < lignes.length; i += 1) {
            const n = revendable[i];
            if (!Number.isInteger(n) || n < 0 || n > lignes[i].quantite) {
                return res.status(400).json({ erreur: `${lignes[i].variete} : revendable de 0 à ${lignes[i].quantite}` });
            }
        }
        const commande = await commandePourStock(retour.commande_id);
        if (!commande) return res.status(400).json({ erreur: 'commande introuvable dans le CRM' });
        const aRentrer = lignes.map((l, i) => ({ ...l, quantite: revendable[i] })).filter((l) => l.quantite > 0);
        // Les lignes du retour ont ete verifiees a sa creation : elles ne
        // repassent pas au catalogue a la reception (12/11/2026).
        const p = await preparerLignesStock(aRentrer, { commande, connues: lignes });
        if (!p.ok) return res.status(400).json({ erreur: p.erreur });
        const confirmees = lignes.map((l, i) => ({ ...l, revendable: revendable[i] }));
        const bilan = confirmees.map((l) => `${l.revendable}/${l.quantite} × ${l.grammage} g ${l.variete}`).join(' ; ');

        const client = await pool.connect();
        let mouvements = [];
        try {
            await client.query('BEGIN');
            await client.query(
                `UPDATE retours SET statut = $1, recu_le = now(), lignes = $3 WHERE id = $2`,
                [statut, id, JSON.stringify(confirmees)]);
            await journaliser(client, {
                commandeId: commande.id, commandeNumero: commande.numero_affiche,
                action: 'retour_recu', motif: null,
                detail: `Retour n° ${id} reçu — revendable : ${bilan}`,
            });
            if (p.lignes.length > 0) {
                mouvements = await ecrireMouvementsSaisie(client, {
                    type: 'retour_revendable', lignes: p.lignes, uuidBase: uuid, commande,
                    retourId: id, commentaire: `Retour n° ${id} reçu`,
                });
            }
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }
        const envoyes = await envoyerLignesStock(mouvements);
        res.json({ ok: true, id, statut, recu: true, mouvements: envoyes });
    } catch (err) {
        console.error('[retours] statut impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * DELETE /api/retours/:id — LA SEULE SUPPRESSION DE TOUTE L'APPLI.
 *
 * Exception nommee a la regle « aucun DELETE » : retours est une ligne
 * FEUILLE saisie a la main, rien ne la reference, aucune cascade possible —
 * le raisonnement complet est dans db/grants.sql. L'ecran demande une
 * confirmation explicite avant d'appeler cette route : un clic seul ne doit
 * jamais effacer.
 */
app.delete('/api/retours/:id', exigerSession, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }

    try {
        // Un retour deja recu a fait rentrer de la fleur : la supprimer
        // contre-passe ses mouvements, dans la meme transaction (partie 4).
        const client = await pool.connect();
        let cp = [];
        try {
            await client.query('BEGIN');
            // Un retour venu de LUMECAV ne se supprime pas : le colis existe
            // la-bas, il attend une decision, et rien ne le ferait revenir.
            const { rows: origine } = await client.query(
                `SELECT lumecav_retour FROM retours WHERE id = $1`, [id]);
            if (origine[0]?.lumecav_retour) {
                await client.query('ROLLBACK');
                return res.status(409).json({ erreur: `${origine[0].lumecav_retour} vient de LUMECAV : il ne se supprime pas.` });
            }
            cp = await contrePasserSaisie(client, { retourId: id, commentaire: `Retour n° ${id} supprimé` });
            const { rows } = await client.query(`DELETE FROM retours WHERE id = $1 RETURNING id`, [id]);
            if (rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ erreur: 'retour introuvable' });
            }
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }
        const envoyes = await envoyerLignesStock(cp);
        res.json({ ok: true, mouvements: envoyes });
    } catch (err) {
        console.error('[retours] suppression impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});


// ---------------------------------------------------------------------
// 4 quinquies ter. RETOURS LUMECAV — le pont (migration 034, 14/11/2026).
//
// CE QUE C'EST. Un colis retour photographie a LUMECAV (ecran « + Retour
// SAV » du CRM LUMECAV) arrive SEUL dans l'onglet Retours : numero
// « SAV n », photo du colis ferme, statut « Reçu à l'entrepôt ». Jay
// decide : « Remettre en stock » ou « Renvoyer ». La decision repart a
// LUMECAV, qui ouvre le colis ou le porte au poste d'expedition.
//
// QUI APPELLE QUI. Ce serveur, et lui seul : toutes les 2 minutes il
// demande a LUMECAV les colis a prendre. LUMECAV n'appelle jamais le SAV.
// Si l'un des deux est arrete, rien ne se perd : les colis attendent
// la-bas (« reçu »), les decisions attendent ici (envoi retente).
// Le contrat (cinq appels) est dans infra/retours-lumecav.md.
//
// LES QUATRE REGLES DE CE BLOC
//   1. REJOUABLE. lumecav_retour est UNIQUE : un colis rendu deux fois ne
//      cree jamais deux lignes. La ligne d'abord, « pris » ensuite : si
//      l'accuse se perd, le tour suivant retrouve la ligne et le refait.
//   2. LA BASE D'ABORD, LUMECAV ENSUITE, JAMAIS DE ROLLBACK. La decision de
//      Jay est ecrite avant d'etre envoyee. Un envoi rate la laisse en
//      base, l'ecran le dit, et le releve la retente.
//   3. AUCUN MOUVEMENT DE STOCK. Le stock d'un retour venu de LUMECAV se
//      compte une fois, dans le CRM LUMECAV, a l'ouverture du colis. Ces
//      lignes ont `lignes` NULL et leur statut est fige (voir PATCH).
//   4. LA CLE NE SORT JAMAIS : ni journal, ni erreur, ni reponse.
// ---------------------------------------------------------------------

// L'etat de la liaison, en memoire : ce que l'onglet Retours affiche quand
// LUMECAV ne repond pas. Rien de secret, rien de persistant.
const etatLumecav = { dernier_essai_le: null, dernier_succes_le: null, erreur: null };
let releveLumecavEnCours = null;

function etatLumecavPublic() {
    return { actif: LUMECAV_ACTIF, ...etatLumecav };
}

/**
 * Un appel au CRM LUMECAV (PostgREST, fonction RPC). Ne leve jamais :
 * rend { ok: true, donnees } ou { ok: false, statut, definitif, message }.
 * `definitif` = un 400 : LUMECAV a compris et refuse (retour inconnu,
 * colis deja traite), reessayer donnerait la meme reponse.
 */
async function appelerLumecav(fonction, corps) {
    let reponse;
    try {
        reponse = await fetch(`${URL_LUMECAV}/rest/v1/rpc/${fonction}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: APIKEY_LUMECAV,
                Authorization: `Bearer ${JETON_LUMECAV}`,
            },
            body: JSON.stringify(corps ?? {}),
            signal: AbortSignal.timeout(DELAI_APPEL_LUMECAV_MS),
        });
    } catch (err) {
        return { ok: false, statut: 0, definitif: false,
                 message: err.name === 'TimeoutError' ? 'LUMECAV ne répond pas (délai dépassé)' : 'LUMECAV injoignable' };
    }
    const texte = await reponse.text().catch(() => '');
    let donnees = null;
    try { donnees = texte ? JSON.parse(texte) : null; } catch { donnees = null; }
    if (reponse.ok) return { ok: true, statut: reponse.status, donnees };
    if (reponse.status === 401 || reponse.status === 403) {
        return { ok: false, statut: reponse.status, definitif: false, message: `clé refusée par LUMECAV (${reponse.status})` };
    }
    const message = typeof donnees?.message === 'string' && donnees.message.trim().length > 0
        ? donnees.message.trim().slice(0, 300) : `LUMECAV a répondu ${reponse.status}`;
    return { ok: false, statut: reponse.status, definitif: reponse.status === 400, message };
}

/**
 * Telecharge UNE photo du stockage de LUMECAV. Ne leve jamais : rend
 * { ok: true, type, octets } ou { ok: false, definitif, message }.
 */
async function telechargerPhotoLumecav(chemin) {
    if (!FORME_CHEMIN_PHOTO_LUMECAV.test(chemin) || chemin.includes('..')) {
        return { ok: false, definitif: true, message: 'chemin de photo refusé' };
    }
    const adresse = `${URL_LUMECAV}/storage/v1/object/authenticated/fichiers/`
        + chemin.split('/').map(encodeURIComponent).join('/');
    let reponse;
    try {
        reponse = await fetch(adresse, {
            headers: { apikey: APIKEY_LUMECAV, Authorization: `Bearer ${JETON_LUMECAV}` },
            signal: AbortSignal.timeout(DELAI_PHOTO_LUMECAV_MS),
        });
    } catch (err) {
        return { ok: false, definitif: false,
                 message: err.name === 'TimeoutError' ? 'délai dépassé' : 'LUMECAV injoignable' };
    }
    if (!reponse.ok) {
        // Le stockage repond 400 ou 404 pour un fichier absent : la photo
        // n'existe pas, insister ne la fera pas apparaitre.
        return { ok: false, definitif: reponse.status === 400 || reponse.status === 404,
                 message: `photo refusée par LUMECAV (${reponse.status})` };
    }
    const type = String(reponse.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!TYPES_PHOTO_LUMECAV.has(type)) {
        return { ok: false, definitif: true, message: `ce n'est pas une image (${type.slice(0, 40) || 'type inconnu'})` };
    }
    if (Number(reponse.headers.get('content-length') ?? 0) > TAILLE_PHOTO_LUMECAV_MAX) {
        return { ok: false, definitif: true, message: 'photo trop lourde' };
    }
    let octets;
    try {
        octets = Buffer.from(await reponse.arrayBuffer());
    } catch {
        return { ok: false, definitif: false, message: 'photo coupée en route' };
    }
    if (octets.length === 0) return { ok: false, definitif: false, message: 'photo vide' };
    if (octets.length > TAILLE_PHOTO_LUMECAV_MAX) return { ok: false, definitif: true, message: 'photo trop lourde' };
    return { ok: true, type, octets };
}

/** Un colis rendu par sav_retours_a_prendre, verifie. null s'il est illisible. */
function lireColisLumecav(brut) {
    const retour = typeof brut?.retour === 'string' ? brut.retour.trim() : '';
    if (!FORME_RETOUR_LUMECAV.test(retour)) return null;
    const type = typeof brut.type === 'string' ? brut.type.trim().slice(0, 40) : null;
    // Le numero lu sur l'etiquette et tape a la main : absent, ou faux.
    const commande = brut.commande === null || brut.commande === undefined
        ? null : numeroSansEspaces(String(brut.commande).trim()).slice(0, 40) || null;
    const commentaire = typeof brut.commentaire === 'string' && brut.commentaire.trim().length > 0
        ? brut.commentaire.trim().slice(0, LIMITE_TEXTE_RETOUR) : null;
    const date = dateValide(String(brut.date_reception ?? '').slice(0, 10))
        ? String(brut.date_reception).slice(0, 10) : null;
    const photos = [...new Set((Array.isArray(brut.photos) ? brut.photos : [])
        .filter((p) => typeof p === 'string' && FORME_CHEMIN_PHOTO_LUMECAV.test(p) && !p.includes('..')))]
        .slice(0, PHOTOS_PAR_RETOUR_LUMECAV);
    return { retour, type, commande, commentaire, date, photos };
}

/**
 * Cree la ligne `retours` d'un colis LUMECAV et les lignes de ses photos,
 * en UNE transaction. Rend true si la ligne vient d'etre creee, false si
 * elle existait deja (tour precedent dont l'accuse s'est perdu).
 */
async function creerRetourLumecav(colis) {
    // La commande, SI le CRM la connait : sinon le retour arrive quand meme,
    // avec le numero lu sur l'etiquette affiche tel quel.
    let commandeId = null;
    let clientId = null;
    if (colis.commande !== null) {
        const { rows } = await pool.query(
            `SELECT o.id, o.client_id FROM commandes o
              WHERE o.id = $1 OR o.numero_affiche = $1
              ORDER BY o.date_commande DESC
              LIMIT 1`,
            [colis.commande]
        );
        if (rows[0]) { commandeId = rows[0].id; clientId = rows[0].client_id ?? null; }
    }
    const motif = (MOTIFS_RETOUR_LUMECAV[colis.type] ?? MOTIF_RETOUR_LUMECAV_INCONNU)
        + (colis.commentaire ? ` · ${colis.commentaire}` : '');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query(
            `INSERT INTO retours
                    (client_id, commande_id, transporteur, motif, statut, produit, date_retour,
                     lumecav_retour, lumecav_type, lumecav_commande, lumecav_commentaire, lumecav_statut)
             VALUES ($1, $2, NULL, $3, $4, $5,
                     COALESCE($6::date, (now() AT TIME ZONE 'Europe/Paris')::date),
                     $7, $8, $9, $10, $11)
             ON CONFLICT (lumecav_retour) WHERE lumecav_retour IS NOT NULL DO NOTHING
             RETURNING id`,
            [clientId, commandeId, motif.slice(0, LIMITE_TEXTE_RETOUR), STATUT_RETOUR_RECU,
             PRODUIT_RETOUR_LUMECAV, colis.date, colis.retour, colis.type, colis.commande,
             colis.commentaire, STATUT_LUMECAV_RECU]
        );
        let id = rows[0]?.id ?? null;
        const cree = id !== null;
        if (!cree) {
            const { rows: existante } = await client.query(
                `SELECT id FROM retours WHERE lumecav_retour = $1`, [colis.retour]);
            id = existante[0]?.id ?? null;
        }
        if (id !== null && colis.photos.length > 0) {
            await client.query(
                `INSERT INTO retours_photos (retour_id, chemin)
                 SELECT $1, c FROM unnest($2::text[]) AS c
                 ON CONFLICT (retour_id, chemin) DO NOTHING`,
                [id, colis.photos]
            );
        }
        await client.query('COMMIT');
        return cree;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

/** Etape 1 du releve : les colis a prendre. La ligne, puis l'accuse. */
async function prendreColisLumecav(bilan) {
    const liste = await appelerLumecav('sav_retours_a_prendre', {});
    if (!liste.ok) throw new Error(liste.message);
    const erreurs = [];
    for (const brut of (Array.isArray(liste.donnees) ? liste.donnees : [])) {
        const colis = lireColisLumecav(brut);
        if (!colis) { erreurs.push('un colis illisible a été écarté'); continue; }
        const cree = await creerRetourLumecav(colis);
        const pris = await appelerLumecav('sav_retour_pris', { p_retour: colis.retour });
        if (!pris.ok) { erreurs.push(`${colis.retour} : accusé refusé (${pris.message})`); continue; }
        await pool.query(
            `UPDATE retours
                SET lumecav_pris_le = COALESCE(lumecav_pris_le, now()),
                    lumecav_statut = CASE WHEN lumecav_statut IS NULL OR lumecav_statut = $2::text
                                          THEN $3::text ELSE lumecav_statut END
              WHERE lumecav_retour = $1`,
            [colis.retour, STATUT_LUMECAV_RECU, STATUT_LUMECAV_PRIS]
        );
        if (cree) bilan.pris += 1;
    }
    if (erreurs.length > 0) throw new Error(erreurs.join(' ; '));
}

/** Etape 2 : les photos pas encore copiees. Une photo ratee est retentee
 *  au tour suivant, ESSAIS_PHOTO_LUMECAV_MAX fois au plus. */
async function copierPhotosLumecav(bilan) {
    const { rows } = await pool.query(
        `SELECT p.id, p.chemin FROM retours_photos p
          WHERE p.octets IS NULL AND p.essais < $1
          ORDER BY p.essais, p.id
          LIMIT $2`,
        [ESSAIS_PHOTO_LUMECAV_MAX, PHOTOS_PAR_RELEVE_LUMECAV]
    );
    for (const photo of rows) {
        const t = await telechargerPhotoLumecav(photo.chemin);
        if (t.ok) {
            await pool.query(
                `UPDATE retours_photos
                    SET octets = $2, type_mime = $3, copie_le = now(), erreur = NULL
                  WHERE id = $1`,
                [photo.id, t.octets, t.type]
            );
            bilan.photos += 1;
        } else {
            await pool.query(
                `UPDATE retours_photos
                    SET essais = CASE WHEN $3::boolean THEN $4::int ELSE essais + 1 END, erreur = $2
                  WHERE id = $1`,
                [photo.id, t.message, t.definitif, ESSAIS_PHOTO_LUMECAV_MAX]
            );
        }
    }
}

/**
 * Envoie a LUMECAV la decision d'UN retour ({ id, lumecav_retour,
 * lumecav_decision }) et note le resultat. Rend 'envoyee', 'refusee'
 * (refus definitif, note en clair) ou 'en_attente' (a retenter).
 */
async function envoyerDecisionLumecav(retour) {
    if (!LUMECAV_ACTIF) return { etat: 'en_attente', message: 'liaison LUMECAV éteinte' };
    const r = await appelerLumecav('sav_decision', {
        p_retour: retour.lumecav_retour, p_decision: retour.lumecav_decision, p_commentaire: null,
    });
    if (r.ok) {
        await pool.query(
            `UPDATE retours
                SET lumecav_decision_envoyee_le = now(), lumecav_decision_erreur = NULL,
                    lumecav_pris_le = COALESCE(lumecav_pris_le, now()),
                    lumecav_statut = CASE WHEN lumecav_statut = $3::text THEN lumecav_statut ELSE $4::text END
              WHERE id = $1 AND lumecav_decision = $2`,
            [retour.id, retour.lumecav_decision, STATUT_LUMECAV_TRAITE, STATUT_LUMECAV_DECIDE]
        );
        return { etat: 'envoyee', message: null };
    }
    if (r.definitif) {
        await pool.query(
            `UPDATE retours SET lumecav_decision_erreur = $3
              WHERE id = $1 AND lumecav_decision = $2 AND lumecav_decision_envoyee_le IS NULL`,
            [retour.id, retour.lumecav_decision, r.message]
        );
        return { etat: 'refusee', message: r.message };
    }
    return { etat: 'en_attente', message: r.message };
}

/**
 * Envoie a LUMECAV ce que Jay a ecrit sur UN colis (motif, transporteur,
 * suivi, note) et note l'accuse. Rend 'envoye', 'refuse' (400) ou
 * 'en_attente' (le releve reessaiera). `vu` est l'heure du complement
 * envoye : s'il a change entre-temps, l'accuse ne le couvre pas.
 */
async function envoyerComplementLumecav(retour) {
    const r = await appelerLumecav('sav_retour_complement', {
        p_retour: retour.lumecav_retour, p_motif: retour.motif ?? null,
        p_transporteur: retour.transporteur ?? null, p_suivi: retour.tracking ?? null,
        p_note: retour.lumecav_note ?? null,
    });
    if (r.ok || r.definitif) {
        // Un refus definitif (retour inconnu la-bas) ne se retente pas non plus.
        await pool.query(
            `UPDATE retours SET lumecav_complement_envoye_le = now()
              WHERE id = $1
                AND date_trunc('milliseconds', lumecav_complement_le) = date_trunc('milliseconds', $2::timestamptz)`,
            [retour.id, retour.lumecav_complement_le]
        );
        if (!r.ok) console.warn(`[lumecav] ${retour.lumecav_retour} : complement refuse par LUMECAV : ${r.message}`);
        return { etat: r.ok ? 'envoye' : 'refuse', message: r.ok ? null : r.message };
    }
    return { etat: 'en_attente', message: r.message };
}

/** Etape 3 bis : les complements de Jay pas encore arrives a LUMECAV. */
async function envoyerComplementsLumecav(bilan) {
    const { rows } = await pool.query(
        `SELECT r.id, r.lumecav_retour, r.motif, r.transporteur, r.tracking, r.lumecav_note, r.lumecav_complement_le
           FROM retours r
          WHERE r.lumecav_retour IS NOT NULL AND r.lumecav_complement_le IS NOT NULL
            AND (r.lumecav_complement_envoye_le IS NULL OR r.lumecav_complement_envoye_le < r.lumecav_complement_le)
          ORDER BY r.lumecav_complement_le
          LIMIT 50`
    );
    const erreurs = [];
    for (const retour of rows) {
        const e = await envoyerComplementLumecav(retour);
        if (e.etat === 'envoye') bilan.complements = (bilan.complements ?? 0) + 1;
        else if (e.etat === 'en_attente') erreurs.push(`${retour.lumecav_retour} : complément en attente (${e.message})`);
    }
    if (erreurs.length > 0) throw new Error(erreurs.join(' ; '));
}

/** Etape 3 : les decisions pas encore parties. */
async function envoyerDecisionsLumecav(bilan) {
    // Un retour LUMECAV qui a son renvoi (bouton « Renvoyer ») mais pas
    // encore sa decision : le renvoi EST la decision. Filet pour le cas ou
    // le navigateur de Jay a cree le renvoi sans arriver au second appel.
    await pool.query(
        `UPDATE retours r
            SET lumecav_decision = $1, lumecav_decision_le = now()
          WHERE r.lumecav_retour IS NOT NULL AND r.lumecav_decision IS NULL
            AND EXISTS (SELECT 1 FROM renvois rv
                         WHERE rv.uuid = ('00000000-0000-4000-8000-' || lpad(to_hex(r.id), 12, '0'))::uuid)`,
        ['renvoi']
    );
    const { rows } = await pool.query(
        `SELECT r.id, r.lumecav_retour, r.lumecav_decision FROM retours r
          WHERE r.lumecav_retour IS NOT NULL AND r.lumecav_decision IS NOT NULL
            AND r.lumecav_decision_envoyee_le IS NULL AND r.lumecav_decision_erreur IS NULL
          ORDER BY r.lumecav_decision_le
          LIMIT 50`
    );
    const erreurs = [];
    for (const retour of rows) {
        const e = await envoyerDecisionLumecav(retour);
        if (e.etat === 'envoyee') bilan.decisions += 1;
        else if (e.etat === 'en_attente') erreurs.push(`${retour.lumecav_retour} : décision en attente (${e.message})`);
        else console.warn(`[lumecav] ${retour.lumecav_retour} : decision refusee par LUMECAV : ${e.message}`);
    }
    if (erreurs.length > 0) throw new Error(erreurs.join(' ; '));
}

/** Etape 4 : ou en est LUMECAV, pour afficher « traité » chez Jay. */
async function lireEtatsLumecav(bilan) {
    const { rows } = await pool.query(
        `SELECT r.lumecav_retour FROM retours r
          WHERE r.lumecav_retour IS NOT NULL AND r.lumecav_statut IS DISTINCT FROM $1
          ORDER BY r.id DESC
          LIMIT $2`,
        [STATUT_LUMECAV_TRAITE, ETATS_PAR_RELEVE_LUMECAV]
    );
    if (rows.length === 0) return;
    const r = await appelerLumecav('sav_retours_etat', { p_retours: rows.map((x) => x.lumecav_retour) });
    if (!r.ok) throw new Error(r.message);
    for (const e of (Array.isArray(r.donnees) ? r.donnees : [])) {
        const retour = typeof e?.retour === 'string' ? e.retour : '';
        const statut = typeof e?.statut === 'string' ? e.statut.trim().slice(0, 40) : '';
        if (!FORME_RETOUR_LUMECAV.test(retour) || statut.length === 0) continue;
        const traiteLe = typeof e.traite_le === 'string' && !Number.isNaN(Date.parse(e.traite_le)) ? e.traite_le : null;
        const resume = typeof e.resume === 'string' && e.resume.trim().length > 0
            ? e.resume.trim().slice(0, LIMITE_TEXTE_RETOUR) : null;
        const { rowCount } = await pool.query(
            `UPDATE retours
                SET lumecav_statut = $2::text, lumecav_traite_le = $3::timestamptz, lumecav_resume = $4::text,
                    lumecav_pris_le = COALESCE(lumecav_pris_le, CASE WHEN $2::text <> $5::text THEN now() END)
              WHERE lumecav_retour = $1
                AND (lumecav_statut IS DISTINCT FROM $2::text
                     OR lumecav_traite_le IS DISTINCT FROM $3::timestamptz
                     OR lumecav_resume IS DISTINCT FROM $4::text)`,
            [retour, statut, traiteLe, resume, STATUT_LUMECAV_RECU]
        );
        bilan.etats += rowCount ?? 0;
    }
}

/**
 * Etape 5 (migration 035) : les lignes de stock de Jay, envoyees au CRM
 * LUMECAV pour que le stock de LUMECAV compte ses remplacements.
 *
 * TOUTES les lignes de mouvements_sav creees depuis la mise en service
 * partent, SANS TRI, contre-passations comprises : c'est le CRM LUMECAV qui
 * decide quoi compter. De la plus ancienne a la plus recente, 50 au plus.
 * 200 (« deja » compris) : lumecav_le. 400 : lumecav_erreur, on n'insiste
 * plus. Tout le reste (reseau, 401, 403, 5xx) : rien n'est note, on
 * S'ARRETE LA pour garder l'ordre, et le tour suivant reprend.
 * INDEPENDANT du webhook n8n crm-stock-mouvement : ni envoi_statut ni
 * l'ecran de Jay ne changent, et rien ici ne bloque une saisie.
 */
async function envoyerMouvementsLumecav(bilan) {
    if (MOUVEMENTS_LUMECAV_DEPUIS === null) return;
    const { rows } = await pool.query(
        `SELECT m.* FROM mouvements_sav m
          WHERE m.lumecav_le IS NULL AND m.lumecav_erreur IS NULL
            AND m.cree_le >= $1::timestamptz
          ORDER BY m.cree_le, m.id
          LIMIT $2`,
        [MOUVEMENTS_LUMECAV_DEPUIS, MOUVEMENTS_PAR_RELEVE_LUMECAV]
    );
    for (const ligne of rows) {
        const r = await appelerLumecav('sav_mouvement', { p_ligne: chargeMouvementStock(ligne) });
        if (r.ok) {
            await pool.query(`UPDATE mouvements_sav SET lumecav_le = now() WHERE id = $1`, [ligne.id]);
            bilan.mouvements += 1;
        } else if (r.definitif) {
            await pool.query(`UPDATE mouvements_sav SET lumecav_erreur = $2 WHERE id = $1`, [ligne.id, r.message]);
            console.warn(`[lumecav] mouvement ${ligne.uuid} refuse par LUMECAV : ${r.message}`);
        } else {
            throw new Error(`ligne de stock en attente (${r.message})`);
        }
    }
}

/**
 * LE RELEVE : colis a prendre, photos, decisions, etats, lignes de stock. Un seul a la fois
 * (la minuterie et le bouton « Relever maintenant » partagent le meme
 * tour). Ne leve jamais : chaque etape echoue seule, et l'etat de la
 * liaison dit laquelle.
 */
function releverRetoursLumecav() {
    if (!LUMECAV_ACTIF) return Promise.resolve(etatLumecavPublic());
    if (!releveLumecavEnCours) {
        releveLumecavEnCours = faireReleveLumecav().finally(() => { releveLumecavEnCours = null; });
    }
    return releveLumecavEnCours;
}

async function faireReleveLumecav() {
    const bilan = { pris: 0, photos: 0, decisions: 0, etats: 0, mouvements: 0 };
    const erreurs = [];
    for (const [nom, etape] of [
        ['colis', prendreColisLumecav], ['photos', copierPhotosLumecav],
        ['décisions', envoyerDecisionsLumecav], ['compléments', envoyerComplementsLumecav],
        ['états', lireEtatsLumecav],
        ['stock', envoyerMouvementsLumecav],
    ]) {
        try {
            await etape(bilan);
        } catch (err) {
            erreurs.push(`${nom} : ${err.message}`);
        }
    }
    const maintenant = new Date().toISOString();
    const erreur = erreurs.length > 0 ? erreurs.join(' | ').slice(0, 600) : null;
    // Une panne qui dure ne remplit pas le journal : une ligne quand elle
    // commence ou change, une ligne quand elle cesse.
    if (erreur !== etatLumecav.erreur) {
        if (erreur) console.error(`[lumecav] releve en echec : ${erreur}`);
        else console.log('[lumecav] releve retabli');
    }
    etatLumecav.dernier_essai_le = maintenant;
    if (!erreur) etatLumecav.dernier_succes_le = maintenant;
    etatLumecav.erreur = erreur;
    if (bilan.pris + bilan.photos + bilan.decisions + bilan.etats + bilan.mouvements > 0) {
        console.log(`[lumecav] releve : ${bilan.pris} colis pris, ${bilan.photos} photo(s) copiee(s), `
            + `${bilan.decisions} decision(s) envoyee(s), ${bilan.etats} etat(s) mis a jour, `
            + `${bilan.mouvements} ligne(s) de stock envoyee(s)`);
    }
    return { ...etatLumecavPublic(), bilan };
}

/**
 * POST /api/retours/lumecav/relever — « Relever maintenant ». Meme tour que
 * la minuterie, sans attendre deux minutes. Rend l'etat de la liaison meme
 * quand le releve a echoue (`erreur` est une reponse, pas une erreur HTTP),
 * comme POST /api/avis/collecter.
 */
app.post('/api/retours/lumecav/relever', exigerSession, async (req, res) => {
    res.json(await releverRetoursLumecav());
});

/**
 * POST /api/retours/:id/decision — { decision: 'remise_en_stock' | 'renvoi' }.
 *
 * Le geste de Jay sur un retour venu de LUMECAV. LA BASE D'ABORD : la
 * decision est ecrite, puis envoyee a LUMECAV. Si l'envoi echoue, la
 * reponse le dit (`envoi: 'en_attente'`) et le releve la retente : le
 * geste n'est jamais perdu, Jay n'a rien a refaire.
 * Rejouable : la meme decision renvoyee ne change rien et retente l'envoi.
 * Une decision DIFFERENTE de celle deja prise est refusee (409).
 * AUCUN mouvement de stock, dans aucun cas.
 */
app.post('/api/retours/:id/decision', exigerSession, express.json({ limit: '1kb' }), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }
    const decision = typeof req.body?.decision === 'string' ? req.body.decision : '';
    if (!DECISIONS_LUMECAV.has(decision)) {
        return res.status(400).json({ erreur: 'décision invalide' });
    }
    try {
        const { rows: existants } = await pool.query(
            `SELECT r.id, r.lumecav_retour, r.lumecav_decision, r.lumecav_decision_envoyee_le,
                    r.lumecav_decision_erreur,
                    (SELECT rv.id FROM renvois rv
                      WHERE rv.uuid = ('00000000-0000-4000-8000-' || lpad(to_hex(r.id), 12, '0'))::uuid)
                        AS renvoi_id
               FROM retours r WHERE r.id = $1`, [id]);
        if (existants.length === 0) return res.status(404).json({ erreur: 'retour introuvable' });
        const retour = existants[0];
        if (!retour.lumecav_retour) {
            return res.status(400).json({ erreur: 'ce retour ne vient pas de LUMECAV' });
        }
        if (retour.lumecav_decision && retour.lumecav_decision !== decision) {
            return res.status(409).json({ erreur: `La décision de ${retour.lumecav_retour} est déjà prise.` });
        }
        if (decision === 'remise_en_stock' && retour.renvoi_id) {
            return res.status(409).json({ erreur: `${retour.lumecav_retour} a déjà un renvoi (n° ${retour.renvoi_id}).` });
        }
        if (!retour.lumecav_decision) {
            await pool.query(
                `UPDATE retours SET lumecav_decision = $2, lumecav_decision_le = now()
                  WHERE id = $1 AND lumecav_decision IS NULL`,
                [id, decision]
            );
        }
        // Deja partie, ou deja refusee pour de bon : rien a renvoyer.
        if (retour.lumecav_decision_envoyee_le) {
            return res.json({ ok: true, id, decision, envoi: 'envoyee', message: null });
        }
        if (retour.lumecav_decision_erreur) {
            return res.json({ ok: true, id, decision, envoi: 'refusee', message: retour.lumecav_decision_erreur });
        }
        // L'ecriture est acquise. L'envoi peut echouer sans rien defaire.
        let envoi = { etat: 'en_attente', message: null };
        try {
            envoi = await envoyerDecisionLumecav({ id, lumecav_retour: retour.lumecav_retour, lumecav_decision: decision });
        } catch (err) {
            console.error('[lumecav] decision ecrite, etat d\'envoi non note :', err.message);
        }
        res.json({ ok: true, id, decision, envoi: envoi.etat, message: envoi.message });
    } catch (err) {
        console.error('[lumecav] decision impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * POST /api/retours/:id/decision/annuler — Jay revient sur sa decision
 * (Lukasz, 16/11/2026 : « Renvoyer » clique par erreur, rien ne permettait
 * de revenir en arriere).
 *
 * LUMECAV D'ABORD, cette fois : tant que LUMECAV n'a pas dit oui, rien ne
 * change ici. Sinon Jay verrait « a decider » pendant que LUMECAV prepare
 * le colis. LUMECAV refuse (400) si le colis est deja traite : le message
 * est rendu tel quel. Injoignable : 503, Jay reessaie.
 * Puis, en une transaction : le renvoi cree par « Renvoyer » est supprime
 * (ses mouvements contre-passes, comme DELETE /api/renvois/:id) et la
 * decision est videe. Enfin la ligne du Google Sheet est retiree.
 * Rejouable : sans decision ni renvoi, repond ok sans rien faire.
 */
app.post('/api/retours/:id/decision/annuler', exigerSession, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }
    try {
        const { rows: existants } = await pool.query(
            `SELECT r.id, r.lumecav_retour, r.lumecav_decision, r.lumecav_statut,
                    (SELECT rv.id FROM renvois rv
                      WHERE rv.uuid = ('00000000-0000-4000-8000-' || lpad(to_hex(r.id), 12, '0'))::uuid)
                        AS renvoi_id
               FROM retours r WHERE r.id = $1`, [id]);
        if (existants.length === 0) return res.status(404).json({ erreur: 'retour introuvable' });
        const retour = existants[0];
        if (!retour.lumecav_retour) {
            return res.status(400).json({ erreur: 'ce retour ne vient pas de LUMECAV' });
        }
        if (retour.lumecav_statut === STATUT_LUMECAV_TRAITE) {
            return res.status(409).json({ erreur: `${retour.lumecav_retour} est déjà traité par LUMECAV : la décision ne peut plus être annulée.` });
        }
        if (!retour.lumecav_decision && !retour.renvoi_id) {
            return res.json({ ok: true, id, deja: true, sheet_ok: null, renvoi_supprime: null });
        }
        if (!LUMECAV_ACTIF) {
            return res.status(503).json({ erreur: 'La liaison avec LUMECAV est éteinte : la décision ne peut pas être annulée.' });
        }
        const r = await appelerLumecav('sav_decision_annuler', { p_retour: retour.lumecav_retour });
        if (!r.ok) {
            return res.status(r.definitif ? 409 : 503).json({
                erreur: r.definitif ? r.message : `LUMECAV ne répond pas (${r.message}) : rien n’est annulé, réessayez.` });
        }
        const client = await pool.connect();
        let cles = null;
        let cp = [];
        try {
            await client.query('BEGIN');
            if (retour.renvoi_id) {
                cp = await contrePasserSaisie(client, { renvoiId: retour.renvoi_id, commentaire: `Renvoi n° ${retour.renvoi_id} supprimé (décision annulée)` });
                const { rows } = await client.query(
                    `DELETE FROM renvois WHERE id = $1
                  RETURNING commande_numero AS cle_commande,
                            to_char(date_renvoi, 'YYYY-MM-DD') AS cle_date`, [retour.renvoi_id]);
                cles = rows[0] ?? null;
            }
            await client.query(
                `UPDATE retours
                    SET lumecav_decision = NULL, lumecav_decision_le = NULL,
                        lumecav_decision_envoyee_le = NULL, lumecav_decision_erreur = NULL,
                        lumecav_statut = $2::text
                  WHERE id = $1`, [id, STATUT_LUMECAV_PRIS]);
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }
        const sheetOk = cles ? await relayerRenvoiSheet(URL_WEBHOOK_RENVOI_SUPPRIMER, cles, 'suppression') : null;
        const envoyes = await envoyerLignesStock(cp);
        console.log(`[lumecav] ${retour.lumecav_retour} : decision annulee par Jay`
            + (retour.renvoi_id ? `, renvoi n° ${retour.renvoi_id} supprime` : ''));
        res.json({ ok: true, id, deja: false, sheet_ok: sheetOk, renvoi_supprime: retour.renvoi_id ?? null, mouvements: envoyes });
    } catch (err) {
        console.error('[lumecav] annulation impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * PATCH /api/retours/:id/complement — { motif, transporteur, tracking, note }.
 *
 * Ce que Jay ecrit sur un colis venu de LUMECAV. LA BASE D'ABORD, puis
 * l'envoi a LUMECAV ; s'il echoue, le releve le retente (etape 3 bis).
 * Le motif est obligatoire (retours.motif l'est). Le transporteur est
 * libre : LUMECAV a pu en saisir un hors liste.
 */
app.patch('/api/retours/:id/complement', exigerSession, express.json({ limit: '4kb' }), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }
    const texte = (v, max) => (typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, max) : null);
    const corps = req.body ?? {};
    const motif = texte(corps.motif, 300);
    if (!motif) return res.status(400).json({ erreur: 'Le motif est obligatoire.' });
    const transporteur = texte(corps.transporteur, 100);
    const tracking = texte(corps.tracking, 100);
    const note = texte(corps.note, 1000);
    try {
        const { rows } = await pool.query(
            `UPDATE retours
                SET motif = $2, transporteur = $3, tracking = $4, lumecav_note = $5,
                    lumecav_complement_le = now()
              WHERE id = $1 AND lumecav_retour IS NOT NULL
          RETURNING id, lumecav_retour, motif, transporteur, tracking, lumecav_note, lumecav_complement_le`,
            [id, motif, transporteur, tracking, note]);
        if (rows.length === 0) {
            return res.status(404).json({ erreur: 'retour introuvable, ou pas venu de LUMECAV' });
        }
        let envoi = { etat: 'en_attente', message: null };
        if (LUMECAV_ACTIF) {
            try {
                envoi = await envoyerComplementLumecav(rows[0]);
            } catch (err) {
                console.error('[lumecav] complement ecrit, etat d\'envoi non note :', err.message);
            }
        }
        res.json({ ok: true, id, envoi: envoi.etat, message: envoi.message });
    } catch (err) {
        console.error('[lumecav] complement impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/retours/:id/photos/:photoId — la photo du colis ferme, telle que
 * copiee depuis LUMECAV. Derriere la session, comme tout le reste : la
 * photo montre une etiquette d'expedition, donc un nom et une adresse.
 */
app.get('/api/retours/:id/photos/:photoId', exigerSession, async (req, res) => {
    const id = Number(req.params.id);
    const photoId = Number(req.params.photoId);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(photoId) || photoId <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }
    try {
        const { rows } = await pool.query(
            `SELECT p.type_mime, p.octets FROM retours_photos p
              WHERE p.id = $2 AND p.retour_id = $1 AND p.octets IS NOT NULL`,
            [id, photoId]
        );
        if (rows.length === 0) return res.status(404).json({ erreur: 'photo introuvable' });
        res.set({
            'Content-Type': TYPES_PHOTO_LUMECAV.has(rows[0].type_mime) ? rows[0].type_mime : 'application/octet-stream',
            'Cache-Control': 'private, max-age=86400',
            'X-Content-Type-Options': 'nosniff',
        });
        res.send(rows[0].octets);
    } catch (err) {
        console.error('[lumecav] photo illisible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});


// ---------------------------------------------------------------------
// 4 sexies. RENVOIS — le CRM ecrit, il ne lit jamais le Sheet.
//
// La table porte 1 432 lignes importees du Google Sheet « Renvois » par un
// workflow n8n a DECLENCHEUR MANUEL, un one-shot termine (verifie le
// 17/08/2026) : l'appli est desormais le SEUL ecrivain. Le sens unique est
// assume — une modification faite directement dans le Sheet ne remontera
// jamais.
//
// ETAPE 2 BRANCHEE (18/08/2026) : chaque ecriture — creation,
// modification, bascule du traite, suppression — est RELAYEE au Sheet par
// un webhook n8n, APRES l'ecriture en base. LA BASE D'ABORD, LE SHEET
// ENSUITE, et JAMAIS de rollback : si le relais echoue, la ligne reste en
// base et le front recoit sheet_ok: false pour avertir Jay — une donnee en
// base sans son reflet dans le Sheet vaut mieux qu'une saisie perdue.
// n8n retrouve la ligne du Sheet par la paire (commande, date) d'AVANT
// modification — d'ou la lecture des cles avant l'UPDATE et le DELETE.
//
// commande_numero est du TEXTE LIBRE, sans cle etrangere — deliberement pas
// le modele de retours.commande_id : le Sheet ne connait pas commandes.id
// et son historique porte des numeros de toutes formes. Le transporteur
// aussi est libre : le Sheet y range parfois des notes (« on profite de sa
// commande 450699 pour envoyer avec »).
//
// statut ('À expédier' par defaut) est INUTILISEE : ni lue, ni ecrite.
// sheet_ligne_id reste NULL sur les lignes creees ici — l'identite Sheet se
// decidera avec les webhooks (etape 2).
// ---------------------------------------------------------------------

const LIMITE_RENVOIS = 200;
// Ce que le poste d'expedition lit en une fois (GET /api/expedition/renvois) :
// quelques renvois par jour, 100 couvre une fenetre de deux semaines.
const LIMITE_RENVOIS_POSTE = 100;
const LIMITE_TEXTE_RENVOI = 2_000;
// L'etiquette transporteur d'un renvoi (migration 037) : 2 Mo, le CHECK de
// la table ; une etiquette Colissimo ou Chronopost pese 30 a 200 ko.
const TAILLE_ETIQUETTE_MAX = 2 * 1024 * 1024;
const LONGUEUR_NOM_ETIQUETTE_MAX = 200;

/** Controle d'une date AAAA-MM-JJ par aller-retour — new Date('2026-02-30')
 *  ne leve pas, il CORRIGE en silence, d'ou la comparaison. */
function dateValide(saisie) {
    if (typeof saisie !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(saisie)) return false;
    const d = new Date(`${saisie}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === saisie;
}

/**
 * Relaye une ecriture de renvoi vers le Google Sheet, via n8n.
 *
 * Rend true si le Sheet a confirme ({ ok: true }), false sinon — L'ECHEC NE
 * FAIT JAMAIS ECHOUER LA ROUTE : la base a deja ecrit, et il n'y a pas de
 * rollback (decision du 18/08/2026). Le front recoit sheet_ok et avertit.
 * Memes regles que les webhooks mails : meme secret, meme delai, et le
 * secret ne s'ecrit QUE dans l'en-tete — jamais dans un journal, une
 * erreur ou une reponse.
 */
async function relayerRenvoiSheet(url, corps, action) {
    try {
        const reponse = await fetch(url, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-crm-secret': SECRET_WEBHOOK_MAIL,
            },
            body: JSON.stringify(corps),
            signal: AbortSignal.timeout(DELAI_WEBHOOK_MAIL_MS),
        });
        if (!reponse.ok) {
            console.error(`[renvois] webhook ${action} en erreur, statut`, reponse.status);
            return false;
        }
        const resultat = await reponse.json().catch(() => null);
        if (resultat?.ok !== true) {
            console.error(`[renvois] webhook ${action} : réponse inattendue`);
            return false;
        }
        return true;
    } catch (err) {
        // TimeoutError = AbortSignal.timeout. err.message ne peut pas
        // contenir le secret : il ne transite que dans l'en-tete.
        console.error(
            `[renvois] webhook ${action} impossible :`,
            err.name === 'TimeoutError' ? 'délai dépassé' : err.message
        );
        return false;
    }
}

/**
 * La ligne relue pour le Sheet, apres ecriture. Les dates partent en
 * 'AAAA-MM-JJ' calcule par PostgreSQL (to_char) : serialiser un Date JS en
 * JSON donnerait un horodatage UTC qui glisse d'un jour selon le fuseau.
 */
async function lireRenvoiPourSheet(id) {
    const { rows } = await pool.query(
        `SELECT r.commande_numero, r.transporteur, r.produits, r.cause,
                r.traite, r.client_nom AS nom_libre, cl.nom AS nom_fiche,
                to_char(r.date_renvoi, 'YYYY-MM-DD') AS date_renvoi
           FROM renvois r
           LEFT JOIN clients cl ON cl.id = r.client_id
          WHERE r.id = $1`,
        [id]
    );
    return rows[0] ?? null;
}

/**
 * Le corps commun des webhooks creation et modification : la ligne telle
 * que le Sheet doit la montrer. `client_nom` y porte LE nom a afficher —
 * celui de la fiche rattachee s'il y en a une, sinon le nom libre : le
 * Sheet n'a qu'une colonne client et ne connait pas les fiches.
 */
function corpsRenvoiSheet(ligne) {
    return {
        date_renvoi: ligne.date_renvoi,
        commande_numero: ligne.commande_numero,
        client_nom: ligne.nom_fiche ?? ligne.nom_libre,
        produits: ligne.produits,
        cause: ligne.cause,
        transporteur: ligne.transporteur,
        traite: ligne.traite,
    };
}

// ---------------------------------------------------------------------
// RENVOIS ET RETOURS RELIES AU STOCK (lot UX + stock du 29/09/2026,
// parties 3 et 4 ; migration 028).
//
//   Un renvoi enregistre avec des produits STRUCTURES (`lignes`) cree ses
//   mouvements « Renvoi colis perdu » (−) lui-meme, dans la meme
//   transaction que la ligne ; modifie, il contre-passe les anciens et en
//   cree de nouveaux ; supprime, il contre-passe. Un retour ne bouge le
//   stock qu'a la reception confirmee (« Reçu »), pour la quantite
//   revendable seulement : « Retour revendable » (+).
//
//   IDEMPOTENCE : l'uuid de la saisie vient du navigateur ; chaque
//   mouvement en derive le sien (uuidDerive, comme le panneau Modifier),
//   ON CONFLICT DO NOTHING. Un nouvel essai ne recree rien.
//   L'ORDRE : la base en transaction, COMMIT, puis les webhooks (Sheet,
//   stock) ligne par ligne, jamais de rollback — meme regle que partout.
//   LA REGLE STOCK / STATUT (partie 0) s'applique : une commande non
//   validee ou en attente ne recoit pas de mouvement de renvoi.
//   RIEN DE RETROACTIF : les renvois et retours existants ont `lignes`
//   NULL, ils ne bougent pas.
// ---------------------------------------------------------------------

/** Les lignes de produits d'un corps de requete : [{ variete, grammage,
 *  quantite, libre }]. Rend { ok, lignes } ou { ok: false, erreur }. */
function normaliserLignesProduits(brutes) {
    if (!Array.isArray(brutes)) return { ok: false, erreur: 'lignes invalides' };
    if (brutes.length > LIMITE_LIGNES_MODIFICATION) return { ok: false, erreur: 'trop de lignes' };
    const lignes = [];
    for (const l of brutes) {
        const variete = typeof l?.variete === 'string' ? l.variete.trim() : '';
        if (variete.length === 0) return { ok: false, erreur: 'variété manquante' };
        const grammage = l?.grammage;
        if (typeof grammage === 'number' && !Number.isInteger(grammage)) return { ok: false, erreur: `${variete} : grammes entiers` };
        if (!Number.isInteger(grammage) || grammage <= 0) return { ok: false, erreur: `grammage invalide pour ${variete}` };
        const quantite = l?.quantite ?? 1;
        if (!Number.isInteger(quantite) || quantite < 1 || quantite > QUANTITE_MAX_LIGNE) {
            return { ok: false, erreur: `quantité invalide pour ${variete}` };
        }
        const libre = l?.libre === true;
        if (libre && grammage > GRAMMES_LIBRES_MAX) return { ok: false, erreur: `${variete} : poids libre au plus ${GRAMMES_LIBRES_MAX} g` };
        lignes.push({ variete, grammage, quantite, libre });
    }
    return { ok: true, lignes };
}

/**
 * Les lignes d'un renvoi ou d'un retour, pretes pour mouvements_sav. Rend
 * { ok, lignes } ou { ok: false, erreur }.
 *
 * DEUX SORTES DE LIGNES (12/11/2026, suite de 46 14 33) :
 *   - une ligne SURE : sa variete est une variete de la COMMANDE (cadeau
 *     compris, grammage quel qu'il soit : un cadeau de 2 g, un retour
 *     partiel de 3 g sur 10), ou c'est une ligne DEJA ENREGISTREE sur ce
 *     renvoi / ce retour (`connues` : elle a ete verifiee le jour de la
 *     saisie, le catalogue a pu changer depuis). Elle passe telle quelle ;
 *     le catalogue ne lui donne que ses identifiants, s'il les a, et peut
 *     etre injoignable.
 *   - toute autre ligne passe au catalogue (variete connue, palier ou
 *     poids libre), comme un ajout du panneau Modifier.
 * Avant, TOUTES passaient au catalogue a chaque etape (creation, « Reçu »,
 * modification, « Renvoyer ») : une variete retiree de la vente ou un
 * palier disparu bloquait la reception d'un retour deja saisi.
 */
async function preparerLignesStock(lignes, { commande = null, connues = [] } = {}) {
    if (lignes.length === 0) return { ok: true, lignes: [] };
    const varietesCommande = new Set((commande?.lignes ?? [])
        .filter((l) => typeof l.variete === 'string' && l.variete.length > 0)
        .map((l) => cleNom(l.variete)));
    const cleLigne = (l) => `${cleNom(l.variete)}|${l.grammage}`;
    const dejaConnues = new Set((Array.isArray(connues) ? connues : [])
        .filter((l) => typeof l?.variete === 'string' && Number.isInteger(l?.grammage))
        .map(cleLigne));
    const sure = (l) => varietesCommande.has(cleNom(l.variete)) || dejaConnues.has(cleLigne(l));
    // Le catalogue : obligatoire s'il y a une ligne a verifier, sinon
    // seulement pour les identifiants (best effort).
    const catalogue = lignes.every(sure)
        ? await lireCatalogue().catch((err) => {
            console.error('[stock] catalogue injoignable, lignes sans identifiants boutique :', err.message);
            return null;
        })
        : await lireCatalogue();
    const pretes = [];
    for (const l of lignes) {
        if (sure(l)) {
            pretes.push({ ...ligneStockConnue(catalogue, l, { libre: l.libre === true }), libre: l.libre });
            continue;
        }
        const p = preparerLigneCatalogue(catalogue, {
            variete: l.variete, grammage: l.grammage, quantite: l.quantite, libre: l.libre,
        });
        if (!p.ok) return { ok: false, erreur: p.erreur };
        pretes.push({ ...p.ligne, libre: l.libre });
    }
    return { ok: true, lignes: pretes };
}

/** Le texte « Produits renvoyés » du Google Sheet, genere des lignes :
 *  « 2 × 10 g WHITE WIDOW V3 ; 3 g GELATO ». Meme forme que la note du
 *  panneau Modifier. */
function texteProduits(lignes) {
    return lignes.map((l) => `${l.quantite > 1 ? `${l.quantite} × ` : ''}${l.grammage} g ${l.variete}`).join(' ; ');
}

/** Les lignes structurees rendues a l'ecran : ce qui est en base, tel quel. */
function lignesDeBase(json) {
    return Array.isArray(json) ? json : null;
}

/**
 * La commande d'un renvoi / retour, par son numero (texte libre) : la ligne
 * CRM si elle existe, avec son statut CRM. null si le CRM ne la connait pas.
 */
async function commandePourStock(numero) {
    const n = numeroSansEspaces(String(numero ?? '').trim());
    if (n.length === 0 || n.length > 40) return null;
    const commande = await lireCommandePourStock(n);
    if (!commande) return null;
    const enrichie = await lireCommandeEnrichie(commande.id);
    return { ...commande, crm: enrichie?.crm ?? null };
}

/**
 * Ecrit les mouvements d'une saisie (renvoi ou retour), dans la transaction
 * `client`. `uuidBase` : l'uuid de la saisie ; chaque ligne en derive le
 * sien. Rend les lignes INSEREES (une ligne deja la — nouvel essai — n'est
 * pas rendue : elle a deja son etat d'envoi).
 */
async function ecrireMouvementsSaisie(client, { type, lignes, uuidBase, commande, renvoiId = null, retourId = null, commentaire = null }) {
    const ecrites = [];
    const reference = commande.numero_affiche ?? commande.id;
    for (let rang = 0; rang < lignes.length; rang += 1) {
        const l = lignes[rang];
        const { rows: [{ nextval }] } = await client.query(`SELECT nextval('mouvements_sav_id_seq') AS nextval`);
        const { rows } = await client.query(
            `INSERT INTO mouvements_sav
                    (id, uuid, type, variete, produit, product_id, variation_id,
                     grammage, quantite, grammes, reference, commande_id,
                     saisi_par, commentaire, renvoi_id, retour_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
             ON CONFLICT (uuid) DO NOTHING
             RETURNING *`,
            [Number(nextval), uuidDerive(uuidBase, rang), type, l.variete, l.produit, l.product_id,
             l.variation_id, l.grammage, l.quantite, l.grammes, reference, commande.id,
             UTILISATEUR_SAV, commentaire, renvoiId, retourId]
        );
        if (rows[0]) ecrites.push(rows[0]);
    }
    if (ecrites.length > 0) {
        const grammes = ecrites.reduce((s, l) => s + (l.grammes ?? 0), 0);
        const sens = typeMouvement(type)?.sens ?? -1;
        await journaliser(client, {
            commandeId: commande.id, commandeNumero: commande.numero_affiche,
            action: 'mouvement_stock', motif: type,
            detail: `${libelleType(type)} : ${ecrites.length} ligne${ecrites.length > 1 ? 's' : ''}, `
                + `${sens === 1 ? '+' : '−'}${grammes} g`
                + (commentaire ? ` — ${commentaire}` : ''),
        });
    }
    return ecrites;
}

/**
 * Contre-passe les mouvements VIVANTS d'une saisie (ni contre-passation,
 * ni deja contre-passes), dans la transaction `client`. Rend les
 * contre-passations inserees. Un mouvement jamais recu par le stock est
 * contre-passe quand meme : les deux lignes restent visibles dans Stock
 * SAV avec leur etat d'envoi, rien n'est cache.
 * La saisie : un renvoi, un retour, ou UN mouvement par son id (un ajout
 * retire depuis le panneau Modifier, 15/10/2026).
 */
async function contrePasserSaisie(client, { renvoiId = null, retourId = null, mouvementId = null, commentaire }) {
    const { rows: vivants } = await client.query(
        `SELECT m.* FROM mouvements_sav m
           LEFT JOIN mouvements_sav cp ON cp.annule_uuid = m.uuid
          WHERE m.type <> $3 AND cp.id IS NULL
            AND (($1::int IS NOT NULL AND m.renvoi_id = $1) OR ($2::int IS NOT NULL AND m.retour_id = $2)
                 OR ($4::int IS NOT NULL AND m.id = $4))
          ORDER BY m.id`,
        [renvoiId, retourId, TYPE_CONTRE_PASSATION, mouvementId]
    );
    const ecrites = [];
    for (const orig of vivants) {
        const { rows } = await client.query(
            `INSERT INTO mouvements_sav
                    (type, variete, produit, product_id, variation_id, grammage, quantite,
                     grammes, reference, commande_id, saisi_par, annule_uuid, commentaire,
                     renvoi_id, retour_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             ON CONFLICT DO NOTHING
             RETURNING *`,
            [TYPE_CONTRE_PASSATION, orig.variete, orig.produit, orig.product_id, orig.variation_id,
             orig.grammage, orig.quantite, orig.grammes, orig.reference, orig.commande_id,
             UTILISATEUR_SAV, orig.uuid, commentaire, orig.renvoi_id ?? null, orig.retour_id ?? null]
        );
        if (rows[0]) ecrites.push({ ...rows[0], type_annule: orig.type });
    }
    if (ecrites.length > 0 && ecrites[0].commande_id) {
        const grammes = ecrites.reduce((s, l) => s + (l.grammes ?? 0), 0);
        await journaliser(client, {
            commandeId: ecrites[0].commande_id, commandeNumero: ecrites[0].reference,
            action: 'mouvement_stock', motif: TYPE_CONTRE_PASSATION,
            detail: `Contre-passation : ${ecrites.length} ligne${ecrites.length > 1 ? 's' : ''}, ${grammes} g — ${commentaire}`,
        });
    }
    return ecrites;
}

/** Les lignes qui ne sont pas encore parties vers le stock, envoyees. */
async function envoyerLignesStock(lignes) {
    const resultats = [];
    for (const l of lignes) resultats.push(l.envoi_statut === 'envoye' ? l : await envoyerEtNoter(l));
    return resultats.map((m) => presenterMouvement(m));
}

/**
 * GET /api/renvois?q=… — le tableau, trie par date de renvoi decroissante.
 *
 * NULLS LAST : l'historique importe du Sheet n'a souvent pas de date, il
 * coule en bas sans casser l'ordre. id DESC departage — la table n'a pas de
 * cree_le, l'id d'insertion est le seul ordre d'arrivee disponible.
 *
 * La recherche porte sur le nom DES DEUX COTES (fiche et texte libre) ET
 * sur commande_numero — avec 1 432 lignes, c'est elle l'outil de rappel.
 * Meme nommage de reponse que les retours : client_nom = la FICHE,
 * nom_libre = le texte tape.
 */
app.get('/api/renvois', exigerSession, async (req, res) => {
    // « 45 73 08 » retrouve le renvoi de la commande 457308 (lot A).
    const saisie = numeroSansEspaces(String(req.query.q ?? '').trim());
    const sansRecherche = saisie.length === 0;
    const motif = echapperLike(saisie);

    try {
        const { rows } = await pool.query(
            `SELECT r.id, r.client_id, cl.nom AS client_nom,
                    r.client_nom AS nom_libre,
                    r.commande_numero, r.transporteur, r.produits, r.cause,
                    r.date_renvoi, r.traite, r.lignes,
                    EXISTS (SELECT 1 FROM renvois_etiquettes e WHERE e.renvoi_id = r.id) AS etiquette,
                    (SELECT count(*)::int FROM mouvements_sav m
                      WHERE m.renvoi_id = r.id AND m.type <> '${TYPE_CONTRE_PASSATION}'
                        AND NOT EXISTS (SELECT 1 FROM mouvements_sav cp WHERE cp.annule_uuid = m.uuid))
                        AS nb_mouvements
               FROM renvois r
               LEFT JOIN clients cl ON cl.id = r.client_id
              WHERE $2::boolean
                 OR cl.nom ILIKE '%' || $3 || '%' ESCAPE '\\'
                 OR r.client_nom ILIKE '%' || $3 || '%' ESCAPE '\\'
                 OR r.commande_numero ILIKE '%' || $3 || '%' ESCAPE '\\'
              ORDER BY r.date_renvoi DESC NULLS LAST, r.id DESC
              LIMIT $1`,
            [LIMITE_RENVOIS, sansRecherche, motif]
        );
        res.json({ renvois: rows, tronque: rows.length >= LIMITE_RENVOIS });
    } catch (err) {
        console.error('[renvois] liste impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * Le tronc commun POST / PATCH : valider et normaliser les champs recus.
 *
 * Rend { erreur } ou { champs } — un objet ne contenant QUE les champs
 * presents dans la requete, normalises. Le POST exige ensuite ce qui est
 * obligatoire a la creation ; le PATCH applique tel quel (modification
 * partielle, seuls les champs envoyes bougent).
 *
 * La regle d'exclusivite client est NORMALISEE ici, comme aux retours : une
 * fiche rattachee gagne, le nom libre passe a NULL. Rattacher une fiche en
 * edition efface donc le nom libre, et inversement.
 */
function normaliserRenvoi(c) {
    const champs = {};

    if ('client_id' in c) {
        const clientId = c.client_id ?? null;
        if (clientId !== null && (!Number.isInteger(clientId) || clientId <= 0)) {
            return { erreur: 'client invalide' };
        }
        champs.client_id = clientId;
    }
    if ('client_nom' in c) {
        const nomLibre = typeof c.client_nom === 'string' && c.client_nom.trim().length > 0
            ? c.client_nom.trim() : null;
        if (nomLibre !== null && nomLibre.length > LIMITE_TEXTE_RENVOI) {
            return { erreur: 'texte trop long' };
        }
        champs.client_nom = nomLibre;
    }
    // L'exclusivite : la fiche gagne. Elle s'applique des qu'un des deux
    // champs est envoye — le formulaire envoie toujours les deux ensemble.
    if (champs.client_id != null) champs.client_nom = null;

    for (const nom of ['commande_numero', 'transporteur', 'cause']) {
        if (!(nom in c)) continue;
        const valeur = typeof c[nom] === 'string' && c[nom].trim().length > 0
            ? c[nom].trim() : null;
        if (valeur !== null && valeur.length > LIMITE_TEXTE_RENVOI) {
            return { erreur: 'texte trop long' };
        }
        champs[nom] = valeur;
    }

    if ('produits' in c) {
        const produits = typeof c.produits === 'string' ? c.produits.trim() : '';
        if (produits.length === 0) return { erreur: 'les produits renvoyés sont obligatoires' };
        if (produits.length > LIMITE_TEXTE_RENVOI) return { erreur: 'texte trop long' };
        champs.produits = produits;
    }

    // Jamais NULL par ici : l'historique sans date reste tel quel en ne
    // touchant pas au champ, mais une ligne qui EN a une (ou qui nait) ne
    // peut pas la perdre — toutes les nouvelles lignes ont une date.
    if ('date_renvoi' in c) {
        if (!dateValide(c.date_renvoi)) return { erreur: 'date de renvoi invalide' };
        champs.date_renvoi = c.date_renvoi;
    }

    if ('traite' in c) {
        if (typeof c.traite !== 'boolean') return { erreur: 'traite invalide' };
        champs.traite = c.traite;
    }

    return { champs };
}

/** La fiche rattachee doit exister — 400 parlant plutot que la FK en 503. */
async function verifierFiche(clientId) {
    if (clientId == null) return true;
    const { rows } = await pool.query(`SELECT 1 FROM clients WHERE id = $1`, [clientId]);
    return rows.length > 0;
}

/**
 * POST /api/renvois — noter un renvoi.
 *
 * produits et date_renvoi sont EXIGES ICI alors que les colonnes sont
 * nullables : l'historique du Sheet a le droit d'etre troue, pas une saisie
 * neuve — meme partage base/serveur que les retours (migration 003). Tout
 * le reste est facultatif : client (fiche OU texte libre), commande (texte
 * libre), transporteur, cause. `traite` n'est PAS accepte a la creation :
 * une nouvelle ligne nait non traitee, c'est le DEFAULT de la base.
 */
app.post('/api/renvois', exigerSession, express.json({ limit: '32kb' }), async (req, res) => {
    const corps = req.body ?? {};
    const { erreur, champs } = normaliserRenvoi(corps);
    if (erreur) return res.status(400).json({ erreur });
    // Les produits STRUCTURES (partie 3) : avec eux, `produits` est genere
    // et les mouvements suivent. Sans eux (commande inconnue du CRM), le
    // texte libre reste possible, sans mouvement — comme avant.
    const structure = Array.isArray(corps.lignes) && corps.lignes.length > 0;
    let lignes = [];
    if (structure) {
        const n = normaliserLignesProduits(corps.lignes);
        if (!n.ok) return res.status(400).json({ erreur: n.erreur });
        lignes = n.lignes;
    } else if (!('produits' in champs)) {
        return res.status(400).json({ erreur: 'les produits renvoyés sont obligatoires' });
    }
    if (!('date_renvoi' in champs)) {
        return res.status(400).json({ erreur: 'la date de renvoi est obligatoire' });
    }
    const uuid = typeof corps.uuid === 'string' && FORME_UUID.test(corps.uuid) ? corps.uuid.toLowerCase() : null;
    if (structure && !uuid) return res.status(400).json({ erreur: 'identifiant de saisie manquant' });

    try {
        if (!(await verifierFiche(champs.client_id ?? null))) {
            return res.status(400).json({ erreur: 'fiche client introuvable' });
        }
        // Des produits structures exigent une commande connue du CRM (le
        // mouvement « Renvoi colis perdu » porte la commande), payee.
        let commande = null;
        let pretes = [];
        if (structure) {
            commande = await commandePourStock(champs.commande_numero);
            if (!commande) {
                return res.status(400).json({ erreur: 'Commande introuvable dans le CRM : saisissez les produits en texte, sans mouvement de stock.' });
            }
            if (commande.crm && !stockAutorise(commande.crm.code)) {
                return res.status(409).json({ erreur: messageNoteSeule(commande.crm.code), crm: commande.crm });
            }
            const p = await preparerLignesStock(lignes, { commande });
            if (!p.ok) return res.status(400).json({ erreur: p.erreur });
            pretes = p.lignes;
            champs.produits = texteProduits(lignes);
        }

        const client = await pool.connect();
        let id;
        let deja = false;
        let mouvements = [];
        try {
            await client.query('BEGIN');
            const { rows } = await client.query(
                `INSERT INTO renvois
                        (client_id, client_nom, commande_numero, transporteur,
                         produits, cause, date_renvoi, uuid, lignes)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                 ON CONFLICT (uuid) WHERE uuid IS NOT NULL DO NOTHING
                 RETURNING id`,
                [champs.client_id ?? null, champs.client_nom ?? null,
                 champs.commande_numero ?? null, champs.transporteur ?? null,
                 champs.produits, champs.cause ?? null, champs.date_renvoi,
                 uuid, structure ? JSON.stringify(lignes) : null]
            );
            if (rows[0]) {
                id = rows[0].id;
            } else {
                // Nouvel essai : la ligne est deja la, on la retrouve.
                deja = true;
                const { rows: existante } = await client.query(`SELECT id FROM renvois WHERE uuid = $1`, [uuid]);
                id = existante[0]?.id;
            }
            if (structure && id) {
                mouvements = await ecrireMouvementsSaisie(client, {
                    type: 'renvoi_colis_perdu', lignes: pretes, uuidBase: uuid, commande,
                    renvoiId: id, commentaire: `Renvoi n° ${id}${champs.cause ? ` — ${champs.cause}` : ''}`,
                });
                if (deja) {
                    // Les lignes deja en base, pour renvoyer celles en echec.
                    const { rows: toutes } = await client.query(
                        `SELECT * FROM mouvements_sav WHERE renvoi_id = $1 AND type <> $2 ORDER BY id`,
                        [id, TYPE_CONTRE_PASSATION]);
                    mouvements = toutes;
                }
            }
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }

        // La base d'abord, le Sheet et le stock ensuite : l'INSERT est
        // acquis, un relais peut echouer sans rien defaire.
        // Sur un nouvel essai, le Sheet a deja eu sa ligne (ou son echec a
        // ete signale la premiere fois) : null = rien a dire.
        let sheetOk = null;
        if (!deja) {
            const ligne = await lireRenvoiPourSheet(id);
            sheetOk = ligne !== null && await relayerRenvoiSheet(
                URL_WEBHOOK_RENVOI_CREER, corpsRenvoiSheet(ligne), 'création');
        }
        const envoyes = await envoyerLignesStock(mouvements);
        res.status(deja ? 200 : 201).json({ ok: true, id, deja, sheet_ok: sheetOk, mouvements: envoyes });
    } catch (err) {
        console.error('[renvois] creation impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * PATCH /api/renvois/:id — modification PARTIELLE : seuls les champs envoyes
 * bougent. Deux usages, une seule route : l'edition d'une ligne (le
 * formulaire envoie tout) et la bascule du traite (la case n'envoie que
 * lui) — l'equivalent de la case a cocher du Sheet.
 *
 * Le SET est construit champ par champ a partir de la liste blanche de
 * normaliserRenvoi() : rien d'autre ne peut passer, et les valeurs
 * voyagent toutes en parametres.
 */
app.patch('/api/renvois/:id', exigerSession, express.json({ limit: '32kb' }), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }
    const corps = req.body ?? {};
    const { erreur, champs } = normaliserRenvoi(corps);
    if (erreur) return res.status(400).json({ erreur });
    // Des produits structures (partie 3) : les anciens mouvements du renvoi
    // sont contre-passes, les nouveaux crees. `lignes: []` (retour au texte
    // libre) contre-passe seulement.
    const avecLignes = Array.isArray(corps.lignes);
    let lignes = [];
    if (avecLignes) {
        const n = normaliserLignesProduits(corps.lignes);
        if (!n.ok) return res.status(400).json({ erreur: n.erreur });
        lignes = n.lignes;
    }
    const uuid = typeof corps.uuid === 'string' && FORME_UUID.test(corps.uuid) ? corps.uuid.toLowerCase() : null;
    if (avecLignes && lignes.length > 0 && !uuid) return res.status(400).json({ erreur: 'identifiant de saisie manquant' });
    if (avecLignes && lignes.length === 0 && !('produits' in champs)) {
        return res.status(400).json({ erreur: 'les produits renvoyés sont obligatoires' });
    }
    const noms = Object.keys(champs);
    if (noms.length === 0 && !avecLignes) {
        return res.status(400).json({ erreur: 'aucun champ a modifier' });
    }
    // client_id et client_nom se modifient ENSEMBLE — l'exclusivite de
    // normaliserRenvoi() ne peut s'arbitrer qu'en voyant les deux. Un nom
    // libre envoye seul s'ajouterait a une fiche restee rattachee en base.
    // La bascule du traite n'envoie ni l'un ni l'autre : elle passe.
    if (('client_id' in champs) !== ('client_nom' in champs)) {
        return res.status(400).json({ erreur: 'client_id et client_nom se modifient ensemble' });
    }

    try {
        if ('client_id' in champs && !(await verifierFiche(champs.client_id))) {
            return res.status(400).json({ erreur: 'fiche client introuvable' });
        }

        // LES CLES DU SHEET SONT LES VALEURS D'AVANT MODIFICATION : c'est
        // avec elles que n8n retrouve la ligne. On les lit avant l'UPDATE —
        // si Jay change la commande ou la date, l'ancienne paire part en
        // cle et la nouvelle en valeurs.
        const avant = await pool.query(
            `SELECT commande_numero AS cle_commande,
                    to_char(date_renvoi, 'YYYY-MM-DD') AS cle_date,
                    commande_numero, cause, lignes
               FROM renvois WHERE id = $1`,
            [id]
        );
        if (avant.rows.length === 0) {
            return res.status(404).json({ erreur: 'renvoi introuvable' });
        }

        let commande = null;
        let pretes = [];
        if (avecLignes && lignes.length > 0) {
            commande = await commandePourStock(champs.commande_numero ?? avant.rows[0].commande_numero);
            if (!commande) {
                return res.status(400).json({ erreur: 'Commande introuvable dans le CRM : saisissez les produits en texte, sans mouvement de stock.' });
            }
            if (commande.crm && !stockAutorise(commande.crm.code)) {
                return res.status(409).json({ erreur: messageNoteSeule(commande.crm.code), crm: commande.crm });
            }
            // Les lignes deja enregistrees sur ce renvoi ne repassent pas au
            // catalogue (12/11/2026) ; les nouvelles, si.
            const p = await preparerLignesStock(lignes, { commande, connues: lignesDeBase(avant.rows[0].lignes) ?? [] });
            if (!p.ok) return res.status(400).json({ erreur: p.erreur });
            pretes = p.lignes;
            champs.produits = texteProduits(lignes);
        }
        if (avecLignes) champs.lignes = lignes.length > 0 ? JSON.stringify(lignes) : null;

        const client = await pool.connect();
        let nouveaux = [];
        try {
            await client.query('BEGIN');
            const cles = Object.keys(champs);
            const affectations = cles.map((nom, i) => `${nom} = $${i + 2}`).join(', ');
            await client.query(`UPDATE renvois SET ${affectations} WHERE id = $1`, [id, ...cles.map((nom) => champs[nom])]);
            if (avecLignes) {
                const cp = await contrePasserSaisie(client, { renvoiId: id, commentaire: `Renvoi n° ${id} modifié` });
                nouveaux.push(...cp);
                if (lignes.length > 0) {
                    const cause = champs.cause ?? avant.rows[0].cause;
                    nouveaux.push(...await ecrireMouvementsSaisie(client, {
                        type: 'renvoi_colis_perdu', lignes: pretes, uuidBase: uuid, commande,
                        renvoiId: id, commentaire: `Renvoi n° ${id}${cause ? ` — ${cause}` : ''}`,
                    }));
                }
            }
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }

        // La ligne COMPLETE apres coup : le PATCH est partiel — la case
        // « traite » n'envoie qu'un champ — mais le Sheet recoit toujours
        // la ligne entiere, bascule du traite comprise.
        const ligne = await lireRenvoiPourSheet(id);
        const sheetOk = ligne !== null && await relayerRenvoiSheet(
            URL_WEBHOOK_RENVOI_MODIFIER,
            { cle_commande: avant.rows[0].cle_commande, cle_date: avant.rows[0].cle_date, ...corpsRenvoiSheet(ligne) },
            'modification');
        const envoyes = await envoyerLignesStock(nouveaux);
        res.json({ ok: true, id, sheet_ok: sheetOk, mouvements: envoyes });
    } catch (err) {
        console.error('[renvois] modification impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * DELETE /api/renvois/:id — la deuxieme suppression de l'appli, exception
 * nommee comme celle des retours : ligne FEUILLE (seule renvois_etiquettes
 * reference renvois, en CASCADE depuis la migration 037 : effacer un renvoi
 * efface son etiquette transporteur, rien d'autre), appli seule ecrivaine,
 * confirmation explicite en deux temps a l'ecran. Le raisonnement complet
 * est dans db/grants.sql, section 6 ter.
 */
app.delete('/api/renvois/:id', exigerSession, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }

    try {
        // Les mouvements du renvoi sont contre-passes dans la meme
        // transaction que la suppression (partie 3) : rien n'est efface
        // cote stock, une ligne de sens oppose est ajoutee.
        const client = await pool.connect();
        let cles;
        let cp = [];
        try {
            await client.query('BEGIN');
            cp = await contrePasserSaisie(client, { renvoiId: id, commentaire: `Renvoi n° ${id} supprimé` });
            const { rows } = await client.query(
                `DELETE FROM renvois WHERE id = $1
              RETURNING commande_numero AS cle_commande,
                        to_char(date_renvoi, 'YYYY-MM-DD') AS cle_date`, [id]
            );
            if (rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ erreur: 'renvoi introuvable' });
            }
            cles = rows[0];
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }
        const sheetOk = await relayerRenvoiSheet(
            URL_WEBHOOK_RENVOI_SUPPRIMER, cles, 'suppression');
        const envoyes = await envoyerLignesStock(cp);
        res.json({ ok: true, sheet_ok: sheetOk, mouvements: envoyes });
    } catch (err) {
        console.error('[renvois] suppression impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

// ---------------------------------------------------------------------
// L'ETIQUETTE TRANSPORTEUR D'UN RENVOI (migration 037, 17/11/2026).
//
// Lukas : Jay fait l'etiquette du renvoi (Colissimo, Chronopost, GLS), le
// poste d'expedition l'imprime lui-meme sur l'imprimante logistique, au
// scan du bac, comme celle d'une commande. Jay depose le PDF ici (onglet
// Renvois, colonne « Étiquette »), le poste le lit par
// GET /api/expedition/renvois/:id/etiquette.
//
// Le PDF arrive TEL QUEL en corps de requete (Content-Type application/pdf),
// pas en JSON base64 : un tiers de poids en moins et aucun decodage. Une
// etiquette par renvoi : un second depot REMPLACE le premier (UPSERT). Pas
// de retrait (pas de DELETE en base) : on remplace, ou on efface le renvoi.
// ---------------------------------------------------------------------
/** Le PDF d'un renvoi, ou null. Partage par Jay et par le poste. */
async function lireEtiquetteRenvoi(id) {
    const { rows } = await pool.query(
        `SELECT pdf FROM renvois_etiquettes WHERE renvoi_id = $1`, [id]);
    return rows.length > 0 ? rows[0].pdf : null;
}

function envoyerPdf(res, id, pdf) {
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `inline; filename="renvoi-${id}.pdf"`);
    res.set('Cache-Control', 'no-store');
    res.send(pdf);
}

/** GET /api/renvois/:id/etiquette : Jay ouvre le PDF depose. */
app.get('/api/renvois/:id/etiquette', exigerSession, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erreur: 'identifiant invalide' });
    try {
        const pdf = await lireEtiquetteRenvoi(id);
        if (!pdf) return res.status(404).json({ erreur: 'pas d’étiquette pour ce renvoi' });
        envoyerPdf(res, id, pdf);
    } catch (err) {
        console.error('[renvois] etiquette illisible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * PUT /api/renvois/:id/etiquette : deposer (ou remplacer) le PDF. Le nom du
 * fichier vient en en-tete x-nom-fichier (encodeURIComponent), pour info.
 * Un corps qui ne commence pas par %PDF- est refuse : le poste l'enverrait
 * a la Zebra telle quelle.
 */
app.put('/api/renvois/:id/etiquette', exigerSession,
    express.raw({ type: 'application/pdf', limit: TAILLE_ETIQUETTE_MAX }), async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erreur: 'identifiant invalide' });
        const pdf = req.body;
        if (!Buffer.isBuffer(pdf) || pdf.length < 5 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
            return res.status(400).json({ erreur: 'ce fichier n’est pas un PDF' });
        }
        let nom = null;
        try {
            nom = decodeURIComponent(req.get('x-nom-fichier') ?? '').trim().slice(0, LONGUEUR_NOM_ETIQUETTE_MAX) || null;
        } catch { /* un nom mal encode ne bloque pas le depot */ }
        try {
            await pool.query(
                `INSERT INTO renvois_etiquettes (renvoi_id, pdf, nom) VALUES ($1, $2, $3)
                 ON CONFLICT (renvoi_id) DO UPDATE
                    SET pdf = EXCLUDED.pdf, nom = EXCLUDED.nom, depose_le = now()`,
                [id, pdf, nom]);
            console.log(`[renvois] etiquette du renvoi ${id} deposee (${pdf.length} octets)`);
            res.json({ ok: true });
        } catch (err) {
            if (err.code === '23503') return res.status(404).json({ erreur: 'renvoi introuvable' });
            console.error('[renvois] etiquette non enregistree :', err.message);
            res.status(503).json({ erreur: 'donnees indisponibles' });
        }
    });

// ---------------------------------------------------------------------
// 4 septies. ONGLET AVIS — trois sources, rattachement manuel, taches.
//
// CE QUE CE BLOC FAIT, ET CE QU'IL NE FAIT PAS.
//
// Trois sources, deux chemins d'entree :
//   - AVIS GARANTIS : le serveur appelle l'API publique lui-meme, toutes
//     les 30 minutes. Pas de workflow n8n, pas de cle dans le navigateur.
//   - GOOGLE et TRUSTPILOT : ils n'ont pas d'API accessible ici, seulement
//     des mails de notification. n8n les lit et POSTe sur /api/avis/ingerer.
//     Le CRM ne lit aucune boite mail pour les avis.
//
// LE RATTACHEMENT A UNE FICHE N'EST JAMAIS AUTOMATIQUE. Aucune des trois
// sources ne donne le nom complet, l'e-mail ni le numero de commande — la
// documentation d'Avis Garantis le dit explicitement pour son API publique,
// et les mails Google et Trustpilot ne portent qu'un prenom suivi d'une
// initiale, casse et ponctuation sales (« Jean.louis M. »). Rapprocher
// « Thierry B. » d'une fiche serait une DEVINETTE, et une devinette fausse
// accrocherait un avis a 1 etoile au dossier du mauvais client.
// Ce que le serveur fait a la place : il PROPOSE. Voir /api/avis/:id/candidats.
// ---------------------------------------------------------------------

const LIMITE_AVIS = 100;
const LIMITE_TEXTE_AVIS = 10_000;
const LIMITE_CANDIDATS = 30;

// La liste blanche des sources. Elle vit ICI et nulle part ailleurs cote
// serveur : la base n'a volontairement aucun CHECK sur `avis.source` (voir
// db/migrations/007-avis.sql), parce que ce serveur est le SEUL ecrivain de
// la table — n8n ne parle pas a PostgreSQL pour les avis, il POSTe ici.
// Cette constante est donc le seul passage. Les libelles francais, eux,
// vivent cote appli dans src/format.js.
const SOURCES_AVIS = ['google', 'trustpilot', 'avis_garantis'];

// Filtre de l'ecran, cote serveur, liste blanche — meme forme que les mails.
const FILTRES_AVIS = ['tous', 'a_traiter', 'a_rattacher'];

// LA NOTE QUI NE DECLENCHE RIEN. Tout le reste — 4 compris, c'est voulu, et
// meme une note INCONNUE — cree une tache de rappel.
const NOTE_SANS_TACHE = 5;

// La collecte Avis Garantis. 30 minutes : un avis n'est pas un appel, il
// n'attend pas a l'autre bout du fil. 48 appels par jour sur une API
// publique gratuite, c'est negligeable des deux cotes.
const INTERVALLE_COLLECTE_AVIS = 30 * 60 * 1000;
// Le premier tour ne part pas au demarrage : un redeploiement ne doit pas
// declencher une collecte pendant que le conteneur finit de s'installer, et
// `npm run verifier` charge ce fichier sur le Mac — il n'a rien a appeler.
const DELAI_PREMIERE_COLLECTE = 60_000;
const AVIS_GARANTIS_DELAI = 25_000;
// Garde-fou de boucle : 500 avis par page, 8 pages = 4 000, tres au-dessus
// des 1 588 rapatriables mesures. On s'arrete de toute facon sur une page
// vide ; ce plafond n'existe que pour qu'une API qui repondrait toujours la
// meme page ne fasse pas tourner la boucle indefiniment.
const AVIS_GARANTIS_PAGES_MAX = 8;

/**
 * Le dernier releve de la collecte Avis Garantis. EN MEMOIRE, volontairement
 * pas en base : c'est un indicateur d'exploitation, pas une donnee metier, et
 * un redemarrage a le droit de l'oublier — le prochain tour le repose.
 *
 * `annonces` est le `ratings.total` de l'API. Il compte 1 975 avis quand la
 * pagination n'en rend que 1 588 : l'ecran affiche les deux, sans arrondir
 * l'ecart. Voir GET /api/avis.
 */
let dernierReleveAvis = null;

/**
 * Un avis, tel que la base l'attend. Rend { erreur } ou { avis }.
 *
 * C'est la porte d'entree COMMUNE aux deux chemins : la collecte Avis
 * Garantis passe par ici comme les mails relayes par n8n. Une seule
 * validation, donc une seule chose a relire le jour ou quelque chose entre
 * de travers.
 *
 * `zone` accompagne `date_avis` et n'est PAS un detail : Avis Garantis rend
 * « 2026-08-17 12:09 », sans fuseau, en heure de Paris ; n8n rend l'horodatage
 * Gmail en ISO UTC. Les deux sont poses en base par la meme expression SQL
 *     $n::timestamp AT TIME ZONE $zone
 * qui convertit sans jamais passer par l'arithmetique de dates de JavaScript.
 */
function normaliserAvisRecu(c, { zone }) {
    const avis = {};

    if (!SOURCES_AVIS.includes(c.source)) {
        return { erreur: 'source inconnue' };
    }
    avis.source = c.source;

    const identifiant = typeof c.source_avis_id === 'string' ? c.source_avis_id.trim() : '';
    if (identifiant.length === 0 || identifiant.length > 300) {
        return { erreur: 'identifiant d’avis manquant ou invalide' };
    }
    avis.source_avis_id = identifiant;

    // NULL est une valeur legitime, mais c'est un REPLI, pas le cas normal.
    // La note de chaque avis Google se lit dans le nom de fichier de son
    // image d'etoiles (verifie le 18/08/2026, y compris dans un mail
    // groupant plusieurs avis) ; le jour ou Google renomme cet asset, n8n
    // enverra null plutot que d'inventer. La regle de tache degrade alors
    // du bon cote — inconnu != 5, donc tache creee.
    if (c.note === null || c.note === undefined) {
        avis.note = null;
    } else if (!Number.isInteger(c.note) || c.note < 1 || c.note > 5) {
        return { erreur: 'note invalide' };
    } else {
        avis.note = c.note;
    }

    const texte = typeof c.texte === 'string' ? c.texte.trim() : '';
    if (texte.length > LIMITE_TEXTE_AVIS) return { erreur: 'texte trop long' };
    avis.texte = texte.length > 0 ? texte : null;

    // DEFAUT A `false`, ET C'EST VOULU. Prétendre qu'un texte est complet
    // quand il ne l'est pas fait croire a Jay qu'il a lu tout l'avis. Le
    // contraire ne coute qu'un lien affiche en trop. Seul un appelant qui
    // SAIT que le texte est entier — la collecte Avis Garantis — envoie true.
    avis.texte_complet = c.texte_complet === true;

    const auteur = typeof c.auteur_nom === 'string' ? c.auteur_nom.trim() : '';
    if (auteur.length > 200) return { erreur: 'nom d’auteur trop long' };
    avis.auteur_nom = auteur.length > 0 ? auteur : null;

    if (typeof c.date_avis !== 'string' || c.date_avis.trim().length === 0) {
        return { erreur: 'date de l’avis manquante' };
    }
    // La forme est verifiee ici, la conversion est faite par PostgreSQL.
    // En UTC, on EXIGE le Z final : sans lui, « 2026-08-11T13:01:04+02:00 »
    // serait tronque a sa partie naive et relu comme de l'UTC — deux heures
    // d'erreur, invisibles a l'oeil.
    if (zone === 'UTC' && !/Z$/.test(c.date_avis.trim())) {
        return { erreur: 'date_avis doit etre en ISO UTC, terminee par Z' };
    }
    avis.date_avis = c.date_avis.trim();
    avis.zone = zone;

    // La date de la commande associee — l'`odate` d'Avis Garantis. Elle ne
    // rattache rien : elle ORDONNE les suggestions de fiches.
    if (c.date_commande === null || c.date_commande === undefined || c.date_commande === '') {
        avis.date_commande = null;
    } else if (!dateValide(c.date_commande)) {
        return { erreur: 'date de commande invalide' };
    } else {
        avis.date_commande = c.date_commande;
    }

    for (const nom of ['url_avis', 'scope', 'lang', 'reponse_vendeur']) {
        const valeur = typeof c[nom] === 'string' ? c[nom].trim() : '';
        if (valeur.length > LIMITE_TEXTE_AVIS) return { erreur: 'texte trop long' };
        avis[nom] = valeur.length > 0 ? valeur : null;
    }

    if (c.reponse_le === null || c.reponse_le === undefined || c.reponse_le === '') {
        avis.reponse_le = null;
    } else if (!dateValide(c.reponse_le)) {
        return { erreur: 'date de reponse invalide' };
    } else {
        avis.reponse_le = c.reponse_le;
    }

    // Le payload d'origine, entier — `s`, `tags`, `m` et tout ce que la
    // documentation ne decrit pas. On le garde, on ne construit RIEN dessus.
    avis.brut = (c.brut && typeof c.brut === 'object') ? c.brut : null;

    return { avis };
}

/**
 * L'upsert. La cle de deduplication est (source, source_avis_id) : les trois
 * collectes repassent sur les memes avis, et Trustpilot renvoie un mail
 * entier quand un client MODIFIE son avis — meme identifiant, note nouvelle.
 *
 * DEUX POINTS A NE PAS DEFAIRE :
 *
 * 1. `client_id` N'EST PAS DANS LE SET. Le rattachement est le geste de Jay ;
 *    une collecte qui repasse ne doit jamais l'effacer. C'est la raison pour
 *    laquelle la liste des colonnes mises a jour est ecrite a la main plutot
 *    que balayee en boucle.
 *
 * 2. LE `WHERE` DU DO UPDATE. Sans lui, les 1 588 avis seraient « modifies »
 *    a chaque tour — maj_le bougerait pour rien et le compteur du releve ne
 *    voudrait plus rien dire. Avec lui, PostgreSQL ne rend une ligne que si
 *    quelque chose a reellement change : le RETURNING est donc vide pour un
 *    avis inchange, ce qui donne des compteurs honnetes.
 *
 * `cree_le = maj_le` distingue une creation d'une modification : now() est
 * stable dans une transaction, les deux sont donc rigoureusement egaux a
 * l'insertion, et differents des qu'une mise a jour a eu lieu.
 */
async function enregistrerAvis(liste) {
    let nouveaux = 0;
    let modifies = 0;

    for (const a of liste) {
        const { rows } = await pool.query(
            `INSERT INTO avis
                    (source, source_avis_id, note, texte, texte_complet,
                     auteur_nom, date_avis, date_commande, url_avis, scope,
                     lang, reponse_vendeur, reponse_le, brut, maj_le)
             VALUES ($1, $2, $3, $4, $5,
                     $6, ($7::timestamp AT TIME ZONE $8), $9, $10, $11,
                     $12, $13, $14, $15, now())
             ON CONFLICT (source, source_avis_id) DO UPDATE
                SET note            = EXCLUDED.note,
                    texte           = EXCLUDED.texte,
                    texte_complet   = EXCLUDED.texte_complet,
                    auteur_nom      = EXCLUDED.auteur_nom,
                    date_avis       = EXCLUDED.date_avis,
                    date_commande   = EXCLUDED.date_commande,
                    url_avis        = EXCLUDED.url_avis,
                    scope           = EXCLUDED.scope,
                    lang            = EXCLUDED.lang,
                    reponse_vendeur = EXCLUDED.reponse_vendeur,
                    reponse_le      = EXCLUDED.reponse_le,
                    brut            = EXCLUDED.brut,
                    maj_le          = now()
              WHERE (avis.note, avis.texte, avis.texte_complet, avis.auteur_nom,
                     avis.date_avis, avis.date_commande, avis.url_avis,
                     avis.scope, avis.lang, avis.reponse_vendeur,
                     avis.reponse_le, avis.brut)
                 IS DISTINCT FROM
                    (EXCLUDED.note, EXCLUDED.texte, EXCLUDED.texte_complet,
                     EXCLUDED.auteur_nom, EXCLUDED.date_avis,
                     EXCLUDED.date_commande, EXCLUDED.url_avis,
                     EXCLUDED.scope, EXCLUDED.lang, EXCLUDED.reponse_vendeur,
                     EXCLUDED.reponse_le, EXCLUDED.brut)
          RETURNING id, (cree_le = maj_le) AS creation`,
            [a.source, a.source_avis_id, a.note, a.texte, a.texte_complet,
             a.auteur_nom, a.date_avis, a.zone, a.date_commande, a.url_avis,
             a.scope, a.lang, a.reponse_vendeur, a.reponse_le,
             a.brut === null ? null : JSON.stringify(a.brut)]
        );
        if (rows.length === 0) continue;      // avis deja connu, inchange
        if (rows[0].creation) nouveaux += 1; else modifies += 1;
    }

    return { nouveaux, modifies };
}

/**
 * LA CREATION DES TACHES. Une seule requete, pour tous les avis et toutes
 * les sources — appelee apres chaque entree d'avis, quel que soit le chemin.
 *
 * =====================================================================
 * LA DATE DE MISE EN SERVICE N'EST PAS UN CONFORT.
 *
 * On importe TOUT pour l'affichage : l'onglet Avis doit montrer l'historique.
 * On ne cree des taches QUE pour les avis posterieurs a CRM_AVIS_TACHES_DEPUIS.
 *
 * Sans ce filtre, la premiere collecte creerait une tache pour chacun des
 * 196 avis historiques notes autrement que 5 — distribution relevee sur
 * l'API le 18/08/2026 : 1->32, 2->21, 3->25, 4->118, 5->1779. Jay ouvrirait
 * sa file du jour sur deux cents rappels a passer a des clients dont
 * certains ont commande il y a plus d'un an, et la file — le seul ecran qui
 * dit ce qu'il reste a faire aujourd'hui — perdrait tout sens.
 *
 * Meme raisonnement, meme garde-fou que la tache « a_completer » sur appel
 * recu : infra/n8n-a-completer.md, etape 1.
 * =====================================================================
 *
 * `a.note IS DISTINCT FROM 5` et non `a.note <> 5` : `<>` serait NULL sur une
 * note inconnue, donc faux, donc AUCUNE tache. Or une note inconnue est
 * exactement le cas ou il faut aller voir : une note manquante signifie que
 * l'extraction cote n8n a cesse de fonctionner, pas que l'avis est bon.
 *
 * L'IDEMPOTENCE tient a deux verrous plutot qu'un : le NOT EXISTS lit l'etat
 * courant, l'index unique partiel uq_taches_avis (migration 007) tranche les
 * courses. Le ON CONFLICT DO NOTHING avale la collision sans faire echouer
 * tout le lot. Repasser sur le meme avis ne cree jamais une seconde tache,
 * meme si Jay a deja ferme la premiere.
 *
 * `taches.detail` est fige a la creation, comme celui que n8n ecrit pour les
 * appels : il est assemble ici, en SQL, a partir des colonnes de l'avis. Il
 * doit rester lisible SANS fiche rattachee — c'est le cas le plus frequent —
 * et dire ou aller : l'onglet Avis, pas une fiche qui n'existe pas.
 */
async function creerTachesAvis() {
    const { rows } = await pool.query(
        `INSERT INTO taches (avis_id, client_id, type, detail, priorite, statut)
         SELECT a.id,
                a.client_id,
                'avis',
                'Avis ' || coalesce(a.note::text, '?') || '/5 · '
                    || CASE a.source
                           WHEN 'google'        THEN 'Google'
                           WHEN 'trustpilot'    THEN 'Trustpilot'
                           WHEN 'avis_garantis' THEN 'Avis Garantis'
                           ELSE a.source
                       END
                    || coalesce(' · ' || a.auteur_nom, '')
                    || ' — '
                    || CASE WHEN a.client_id IS NULL
                            THEN 'client non identifié : à rattacher dans l''onglet Avis'
                            ELSE 'à rappeler'
                       END,
                CASE WHEN a.note IS NOT NULL AND a.note <= 2 THEN 'haute'
                     ELSE 'moyenne' END,
                'a_faire'
           FROM avis a
          WHERE a.note IS DISTINCT FROM $1
            AND a.date_avis >= ($2::date AT TIME ZONE 'Europe/Paris')
            AND NOT EXISTS (SELECT 1 FROM taches t WHERE t.avis_id = a.id)
             ON CONFLICT DO NOTHING
      RETURNING id`,
        [NOTE_SANS_TACHE, AVIS_TACHES_DEPUIS]
    );
    return rows.length;
}

/**
 * La collecte Avis Garantis, appelee par la minuterie et par le bouton
 * « Relever maintenant ».
 *
 * =====================================================================
 * CE QUE LA PAGINATION DE CETTE API FAIT REELLEMENT — mesure le 18/08/2026.
 *
 * Sa documentation annonce 1 000 avis par requete et ne decrit AUCUN
 * parametre de pagination. La mesure dit autre chose, et il faut la
 * connaitre avant de toucher a cette fonction :
 *   - sans parametre, elle rend 500 avis, pas 1 000 ;
 *   - `?page=N` fonctionne, par tranches de 500 : 500, 500, 500, 88 ;
 *   - `?limit=1000` fonctionne aussi, mais paginé autrement, et les deux
 *     decoupages NE RENDENT PAS LE MEME ENSEMBLE — 1 588 avis chacun,
 *     1 696 en les combinant ;
 *   - `ratings.total` en annonce 1 975.
 *
 * L'HISTORIQUE COMPLET EST DONC INACCESSIBLE, et aucun bricolage de
 * parametres n'y change rien. On s'en tient au decoupage documente le plus
 * simple — `?page=N` jusqu'a la page vide — et L'ECRAN LE DIT : il affiche
 * ce qui est en base et ce que l'API annonce, sans masquer l'ecart. Une
 * liste presentee comme exhaustive alors qu'il en manque 20 % serait un
 * mensonge de plus mauvaise qualite qu'un chiffre incomplet assume.
 *
 * Ne « corrige » pas ce comportement en empilant les deux decoupages pour
 * gratter 108 avis : ce serait deux fois plus d'appels pour un ensemble
 * toujours incomplet, et un code que personne ne saurait relire dans six
 * mois. Si l'historique complet devient necessaire, c'est l'API PRIVEE
 * qu'il faut, avec ses cles.
 * =====================================================================
 *
 * Un echec — reseau, API a terre, JSON illisible — ne casse rien : il est
 * journalise, pose dans le releve, et le tour suivant reessaie. Aucun avis
 * deja en base n'est efface : cette fonction n'ecrit qu'en INSERT/UPDATE.
 */
async function collecterAvisGarantis() {
    const debut = Date.now();
    const parId = new Map();
    let annonces = null;

    try {
        for (let page = 1; page <= AVIS_GARANTIS_PAGES_MAX; page += 1) {
            const url = `https://api.guaranteed-reviews.com/public/v3/reviews/`
                + `${encodeURIComponent(CLE_AVIS_GARANTIS)}/`
                + `${encodeURIComponent(SCOPE_AVIS_GARANTIS)}?page=${page}`;

            const reponse = await fetch(url, {
                headers: { accept: 'application/json' },
                signal: AbortSignal.timeout(AVIS_GARANTIS_DELAI),
            });
            if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);

            const charge = await reponse.json();
            if (annonces === null && Number.isInteger(charge?.ratings?.total)) {
                annonces = charge.ratings.total;
            }
            const page_avis = Array.isArray(charge?.reviews) ? charge.reviews : [];
            if (page_avis.length === 0) break;

            // La cle de la Map dedoublonne d'une page a l'autre : les deux
            // decoupages de cette API se recouvrent par endroits.
            for (const brut of page_avis) {
                if (brut?.id === undefined || brut?.id === null) continue;
                parId.set(String(brut.id), brut);
            }
        }
    } catch (err) {
        console.error('[avis] collecte Avis Garantis impossible :', err.message);
        dernierReleveAvis = {
            horodatage: new Date().toISOString(),
            ok: false, collectes: 0, annonces, nouveaux: 0, modifies: 0, taches: 0,
        };
        return dernierReleveAvis;
    }

    // Traduction du payload vers la forme commune. `c` est le prenom suivi
    // d'une initiale, `r` la note, `txt` le texte, `date` l'horodatage de
    // l'avis EN HEURE DE PARIS et sans fuseau, `odate` la date de la commande
    // associee, `reply`/`rdate` la reponse deja publiee par le vendeur.
    // `transl`, `s`, `tags`, `m` partent dans `brut` sans etre interpretes.
    const aEnregistrer = [];
    for (const brut of parId.values()) {
        const { erreur, avis } = normaliserAvisRecu({
            source: 'avis_garantis',
            source_avis_id: String(brut.id),
            note: Number.isInteger(brut.r) ? brut.r : null,
            texte: typeof brut.txt === 'string' ? brut.txt : null,
            // L'API rend le texte ENTIER, contrairement aux mails Google.
            texte_complet: true,
            auteur_nom: typeof brut.c === 'string' ? brut.c : null,
            date_avis: typeof brut.date === 'string' ? brut.date : null,
            date_commande: typeof brut.odate === 'string' ? brut.odate : null,
            // L'API publique ne donne pas d'URL par avis. On n'en invente pas.
            url_avis: null,
            scope: SCOPE_AVIS_GARANTIS,
            lang: typeof brut.lang === 'string' ? brut.lang : null,
            reponse_vendeur: typeof brut.reply === 'string' ? brut.reply : null,
            reponse_le: typeof brut.rdate === 'string' ? brut.rdate : null,
            brut,
        }, { zone: 'Europe/Paris' });

        // Un avis mal forme est SAUTE, jamais fatal : il ne doit pas priver
        // Jay des 1 587 autres. Il est journalise pour qu'on sache qu'il
        // existe.
        if (erreur) {
            console.warn(`[avis] avis garantis ${brut.id} ignore : ${erreur}`);
            continue;
        }
        aEnregistrer.push(avis);
    }

    try {
        const { nouveaux, modifies } = await enregistrerAvis(aEnregistrer);
        const taches = await creerTachesAvis();
        dernierReleveAvis = {
            horodatage: new Date().toISOString(),
            ok: true,
            collectes: aEnregistrer.length,
            annonces,
            nouveaux, modifies, taches,
        };
        console.log(
            `[avis] collecte terminee en ${Date.now() - debut} ms : `
            + `${aEnregistrer.length} avis lus, ${nouveaux} nouveaux, `
            + `${modifies} mis a jour, ${taches} tache(s) creee(s)`
        );
    } catch (err) {
        console.error('[avis] enregistrement impossible :', err.message);
        dernierReleveAvis = {
            horodatage: new Date().toISOString(),
            ok: false, collectes: aEnregistrer.length, annonces,
            nouveaux: 0, modifies: 0, taches: 0,
        };
    }
    return dernierReleveAvis;
}

/**
 * GET /api/avis?q=&filtre=tous|a_traiter|a_rattacher
 *
 * `q` cherche sur l'auteur, le texte de l'avis et le nom de la fiche
 * rattachee — ILIKE echappe, comme la recherche clients.
 *
 * La liste est PLAFONNEE a 100 et le dit (`tronque`) : il y a plus de
 * 1 500 avis en base, et une page qui essaierait de tous les rendre serait
 * illisible autant qu'inutile. `total` compte les avis qui REPONDENT AU
 * FILTRE, pas seulement ceux qui rentrent dans la page.
 */
app.get('/api/avis', exigerSession, async (req, res) => {
    const saisie = String(req.query.q ?? '').trim();
    const sansRecherche = saisie.length === 0;
    const motif = echapperLike(saisie);

    const filtre = String(req.query.filtre ?? 'tous');
    if (!FILTRES_AVIS.includes(filtre)) {
        return res.status(400).json({ erreur: 'filtre inconnu' });
    }

    try {
        const { rows } = await pool.query(
            `SELECT a.id, a.source, a.source_avis_id, a.note, a.texte,
                    a.texte_complet, a.auteur_nom, a.date_avis, a.date_commande,
                    a.client_id, cl.nom AS client_nom, a.url_avis,
                    a.reponse_vendeur, a.reponse_le,
                    -- La tache de rappel, si elle est encore ouverte. L'ecran
                    -- s'en sert pour dire « rappel a passer » sur la carte :
                    -- sans ca, Jay verrait la tache dans sa file sans savoir
                    -- ici laquelle des cartes elle designe.
                    EXISTS (SELECT 1 FROM taches t
                             WHERE t.avis_id = a.id AND t.statut = 'a_faire')
                        AS tache_ouverte,
                    count(*) OVER ()::int AS total
               FROM avis a
               LEFT JOIN clients cl ON cl.id = a.client_id
              WHERE ($2::boolean
                     OR a.auteur_nom ILIKE '%' || $3 || '%' ESCAPE '\\'
                     OR a.texte      ILIKE '%' || $3 || '%' ESCAPE '\\'
                     OR cl.nom       ILIKE '%' || $3 || '%' ESCAPE '\\')
                AND ($4 = 'tous'
                     OR ($4 = 'a_traiter'   AND a.note IS DISTINCT FROM $5)
                     OR ($4 = 'a_rattacher' AND a.client_id IS NULL))
              ORDER BY a.date_avis DESC, a.id DESC
              LIMIT $1`,
            [LIMITE_AVIS, sansRecherche, motif, filtre, NOTE_SANS_TACHE]
        );

        res.json({
            avis: rows.map(({ total, ...reste }) => reste),
            total: rows[0]?.total ?? 0,
            tronque: rows.length >= LIMITE_AVIS,
            // Ce que la collecte a vu la derniere fois. `annonces` est le
            // total revendique par Avis Garantis : l'ecart avec ce qui est
            // en base est REEL et s'affiche tel quel.
            releve: dernierReleveAvis,
        });
    } catch (err) {
        console.error('[avis] liste impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/avis/:id/candidats — les fiches a PROPOSER pour un rattachement.
 *
 * L'idee tient en une phrase : un avis porte la date de la commande qui l'a
 * declenche (`odate` chez Avis Garantis), et cette date-la ne se retrouve
 * que chez quelques clients. Ouvrir la liste sur toute la base obligerait
 * Jay a deviner un nom a partir de « Jean.louis M. » ; l'ouvrir sur les
 * clients qui ont commande CE JOUR-LA la ramene le plus souvent a trois ou
 * quatre lignes.
 *
 * LA FENETRE EST DE PLUS OU MOINS UN JOUR, et c'est deliberé : l'`odate`
 * d'Avis Garantis et la `date_commande` de WooCommerce ne sont pas
 * garanties identiques a la journee pres (fuseaux, heure de la commande,
 * moment ou l'avis est sollicite). Une fenetre trop etroite ne proposerait
 * rien du tout les jours de bascule, ce qui est le pire des deux defauts :
 * une suggestion en trop se voit, une suggestion manquante non.
 *
 * CE N'EST QU'UNE SUGGESTION. Rien n'est ecrit ici, la route est en lecture
 * seule, et le front garde la recherche libre sous la liste.
 */
app.get('/api/avis/:id/candidats', exigerSession, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }

    try {
        // to_char plutot que la colonne brute : `pg` rend un type `date` en
        // objet Date JavaScript, cale sur le fuseau du PROCESSUS. Reinjecte
        // en `$1::date` puis compare a une date calculee en Europe/Paris,
        // il decalerait d'un jour des que le conteneur ne tourne pas en UTC.
        // Une chaine AAAA-MM-JJ ne se prete a aucune interpretation.
        const avis = await pool.query(
            `SELECT to_char(date_commande, 'YYYY-MM-DD') AS date_commande
               FROM avis WHERE id = $1`, [id]
        );
        if (avis.rows.length === 0) {
            return res.status(404).json({ erreur: 'avis introuvable' });
        }
        const jour = avis.rows[0].date_commande;
        // Pas de date de commande : aucune suggestion a faire. On le DIT,
        // plutot que de rendre une liste vide qui se lirait comme « aucun
        // client n'a commande ce jour-la ».
        if (jour === null) {
            return res.json({ date_commande: null, candidats: [] });
        }

        const { rows } = await pool.query(
            `SELECT c.id, c.nom, c.email,
                    o.numero_affiche, o.date_commande, o.total_cts,
                    (o.date_commande AT TIME ZONE 'Europe/Paris')::date = $1::date
                        AS jour_exact
               FROM commandes o
               JOIN clients c ON c.id = o.client_id
              WHERE (o.date_commande AT TIME ZONE 'Europe/Paris')::date
                    BETWEEN $1::date - 1 AND $1::date + 1
              ORDER BY jour_exact DESC, c.nom, o.date_commande DESC
              LIMIT $2`,
            [jour, LIMITE_CANDIDATS]
        );
        res.json({ date_commande: jour, candidats: rows });
    } catch (err) {
        console.error('[avis] candidats impossibles :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * PATCH /api/avis/:id — le rattachement a une fiche, ET RIEN D'AUTRE.
 *
 * `{ client_id: 42 }` rattache, `{ client_id: null }` detache. Aucun autre
 * champ n'est modifiable : le contenu d'un avis appartient a sa source, le
 * CRM n'a pas a le reecrire.
 *
 * LA TACHE SUIT L'AVIS, dans la meme transaction. Une tache creee sur un
 * avis orphelin n'a pas de client_id ; la rattacher ensuite la fait
 * apparaitre sur la fiche, la ou Jay la cherchera pendant l'appel. Sans
 * cette ligne, l'avis serait rattache et sa tache resterait aveugle.
 *
 * La transaction n'est pas decorative : `taches_check` exige qu'une tache
 * vise une fiche, un numero ou un avis. Detacher les deux lignes dans deux
 * requetes separees laisserait, entre les deux, un etat ou l'une est a jour
 * et l'autre non.
 */
app.patch('/api/avis/:id', exigerSession, express.json({ limit: '4kb' }), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ erreur: 'identifiant invalide' });
    }

    const corps = req.body ?? {};
    if (!('client_id' in corps)) {
        return res.status(400).json({ erreur: 'aucun champ a modifier' });
    }
    const clientId = corps.client_id ?? null;
    if (clientId !== null && (!Number.isInteger(clientId) || clientId <= 0)) {
        return res.status(400).json({ erreur: 'client invalide' });
    }

    const client = await pool.connect();
    try {
        if (!(await verifierFiche(clientId))) {
            return res.status(400).json({ erreur: 'fiche client introuvable' });
        }

        await client.query('BEGIN');
        const { rows } = await client.query(
            `UPDATE avis SET client_id = $2, maj_le = now()
              WHERE id = $1
          RETURNING id, client_id`,
            [id, clientId]
        );
        if (rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ erreur: 'avis introuvable' });
        }
        await client.query(
            `UPDATE taches SET client_id = $2 WHERE avis_id = $1`,
            [id, clientId]
        );
        await client.query('COMMIT');

        res.json({ ok: true, id, client_id: rows[0].client_id });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[avis] rattachement impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    } finally {
        client.release();
    }
});

/**
 * POST /api/avis/collecter — le bouton « Relever maintenant ».
 *
 * La minuterie fait le travail toutes les 30 minutes ; ce bouton existe
 * parce qu'attendre une demi-heure devant un ecran pour savoir si la
 * collecte fonctionne est intenable — le premier jour surtout.
 *
 * Il rend le releve, y compris quand la collecte a echoue : `ok: false` est
 * une reponse, pas une erreur HTTP. L'ecran l'affiche tel quel.
 */
app.post('/api/avis/collecter', exigerSession, async (req, res) => {
    const releve = await collecterAvisGarantis();
    res.json({ ok: true, releve });
});

/**
 * POST /api/avis/ingerer : UNE DES DEUX ROUTES DE L'APPLI SANS SESSION
 * (l'autre est POST /api/expedition/exports, avec son propre secret).
 *
 * C'est n8n qui appelle, pas un navigateur : il lit les mails de
 * notification Google Business Profile et Trustpilot, en extrait ce qu'il
 * peut, et POSTe ici. La specification des deux workflows est dans
 * infra/n8n-avis-mails.md — le CRM ne lit aucune boite mail.
 *
 * L'AUTHENTIFICATION est un secret partage dans l'en-tete x-crm-secret,
 * compare en TEMPS CONSTANT : une comparaison ordinaire s'arrete au premier
 * caractere different, et la duree de la reponse renseigne alors sur le
 * prefixe juste. Le secret n'apparait NULLE PART ailleurs — ni journal, ni
 * message d'erreur, ni reponse.
 *
 * Le corps accepte un avis seul ou `{ avis: [...] }` : un mail Google
 * GROUPE (« CBDOO, vous avez 2 nouveaux avis ») en porte plusieurs, et les
 * separer en deux appels obligerait n8n a gerer un demi-echec.
 *
 * TOLERANCE AUX LIGNES FAUTIVES, et c'est un choix : un avis invalide dans
 * un lot de trois n'annule pas les deux autres. Le detail par ligne revient
 * dans la reponse, pour que le workflow n8n puisse le journaliser.
 */
app.post('/api/avis/ingerer', express.json({ limit: '256kb' }), async (req, res) => {
    const presente = req.get('x-crm-secret') ?? '';
    const attendu = SECRET_INGESTION_AVIS;
    const octetsPresente = Buffer.from(presente);
    const octetsAttendu = Buffer.from(attendu);
    const autorise = octetsPresente.length === octetsAttendu.length
        && timingSafeEqual(octetsPresente, octetsAttendu);
    if (!autorise) {
        console.warn('[avis] ingestion refusee : secret absent ou faux');
        return res.status(401).json({ erreur: 'non autorise' });
    }

    const corps = req.body ?? {};
    const recus = Array.isArray(corps.avis) ? corps.avis
        : Array.isArray(corps) ? corps
        : [corps];
    if (recus.length === 0 || recus.length > 50) {
        return res.status(400).json({ erreur: 'lot vide ou trop grand' });
    }

    const valides = [];
    const resultats = [];
    for (const brut of recus) {
        // Les mails n'ont pas de date de commande, et n'ont pas de scope :
        // ces deux colonnes restent nulles pour Google et Trustpilot.
        const { erreur, avis } = normaliserAvisRecu(brut ?? {}, { zone: 'UTC' });
        if (erreur) {
            resultats.push({ source_avis_id: brut?.source_avis_id ?? null, etat: 'refuse', motif: erreur });
            continue;
        }
        if (avis.source === 'avis_garantis') {
            resultats.push({ source_avis_id: avis.source_avis_id, etat: 'refuse',
                motif: 'avis_garantis est collecte par le serveur, pas ingere' });
            continue;
        }
        valides.push(avis);
        resultats.push({ source_avis_id: avis.source_avis_id, etat: 'accepte' });
    }

    if (valides.length === 0) {
        return res.status(400).json({ ok: false, resultats });
    }

    try {
        const { nouveaux, modifies } = await enregistrerAvis(valides);
        const taches = await creerTachesAvis();
        console.log(
            `[avis] ingestion : ${valides.length} avis recus, `
            + `${nouveaux} nouveaux, ${modifies} mis a jour, ${taches} tache(s) creee(s)`
        );
        res.json({ ok: true, nouveaux, modifies, taches, resultats });
    } catch (err) {
        console.error('[avis] ingestion impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});


// =====================================================================
// POSTE D'EXPEDITION : les exports, le bac et le numero d'export du jour
// (migration 032, 20/10/2026)
// =====================================================================
//
// Le poste d'expedition (appli Python du portable, hors de ce depot) POSTe
// chaque clic "Exporter" ici, par une file qui reessaie jusqu'au 200, dans
// l'ordre (une annulation arrive toujours apres son export). Le CRM est le
// SEUL ecrivain de exports_poste et exports_poste_commandes, et il n'efface
// rien : un second envoi est un UPSERT, une annulation pose annule_le.
//
// LE CONTRAT EST CELUI QUE LE POSTE PARLE DEJA. Ne pas le changer ici sans
// changer le poste :
//   200 { ok: true, ... }               accepte, Y COMPRIS un second envoi
//                                       du meme id (idempotent)
//   200 { ok: true, inconnu: true }     annulation d'un id jamais recu :
//                                       le poste passe au suivant
//   401                                 secret absent ou faux : le poste reessaie
//   400 { ok: false, erreur }           jamais acceptable : le poste l'ecarte.
//                                       Les lignes fautives de `commandes`
//                                       sont ECARTEES une a une (`ignorees`),
//                                       400 seulement s'il n'en reste aucune.
//                                       Aussi une erreur de la base de classe
//                                       22 ou 23 (estRefusDeLaBase)
//   503                                 base indisponible : le poste reessaie

const TYPES_ENVOI_POSTE = new Set(['export', 'annulation']);
// L'heure du clic, heure de Paris, a la seconde ; a la minute pour les plus
// anciens exports du poste ("2026-09-30 10:55").
const FORME_ID_EXPORT_POSTE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/;
// `quand` en ISO AVEC son decalage (+02:00, ou Z). Sans decalage, l'heure
// serait lue dans le fuseau du conteneur (UTC) : l'export glisserait d'une
// ou deux heures, parfois sur la journee d'avant, et son numero serait faux.
const FORME_QUAND_EXPORT_POSTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const LIMITE_COMMANDES_EXPORT_POSTE = 500;
const LONGUEUR_BAC_MAX = 8;
const LONGUEUR_INFO_POSTE_MAX = 200;   // fichier, verification_site : pour information

// Une erreur de PostgreSQL qui vient du CORPS de l'envoi et non d'une panne :
// classe SQLSTATE 22 (donnee invalide : une date impossible comme
// 2026-02-30T10:00+02:00, qui passe la forme et Date.parse mais que la base
// refuse en 22008 ; un octet NUL, 22021) ou 23 (contrainte). Le meme envoi
// echouerait a l'identique a chaque essai : il repond 400, que le poste
// ecarte. En 503, le poste le reessaierait sans fin, et sa file, servie dans
// l'ordre, bloquerait tous les exports suivants. Tout le reste (connexion,
// droits, table absente) reste un 503 : ca se repare, le poste reessaie.
const estRefusDeLaBase = (err) => /^2[23]/.test(String(err?.code ?? ''));

/**
 * LE BAC ET LE NUMERO D'EXPORT d'une commande, pour l'onglet Commandes.
 * A ajouter au SELECT (colonne) et au FROM (jointure) de toute requete qui
 * rend des commandes ; attend l'alias `o` sur commandes. Declares AVANT la
 * premiere route qui les interpole, comme SQL_COLONNES_STATUT_CRM, et ils
 * n'interpolent eux-memes aucune autre constante.
 *
 * export_poste = { bac, numero, quand } du DERNIER export NON annule qui
 * contient la commande, ou NULL. La commande est cherchee sur son id ET sur
 * son numero_affiche : le poste donne le numero qu'il a lu.
 * `numero` = rang de cet export parmi les exports NON annules de la meme
 * journee de Paris, par heure (1 = premier export du jour). Il se calcule a
 * la lecture : une annulation renumerote les exports suivants d'elle-meme.
 * La borne basse (minuit de Paris du jour de l'export) passe par l'index
 * ix_exports_poste_quand. Le controle SQL autonome de la migration 033
 * reprend la MEME expression : si l'une change, l'autre aussi.
 */
const SQL_COLONNES_EXPORT_POSTE = `
                    CASE WHEN xp.quand IS NULL THEN NULL
                         ELSE json_build_object('bac', xp.bac, 'numero', xp.numero, 'quand', xp.quand)
                    END AS export_poste`;
const SQL_JOINTURE_EXPORT_POSTE = `
               LEFT JOIN LATERAL (
                    SELECT epc.bac, ep.quand,
                           (SELECT count(*)::int
                              FROM exports_poste ep2
                             WHERE ep2.annule_le IS NULL
                               AND ep2.quand >= date_trunc('day', ep.quand AT TIME ZONE 'Europe/Paris')
                                                AT TIME ZONE 'Europe/Paris'
                               AND (ep2.quand, ep2.id) <= (ep.quand, ep.id)) AS numero
                      FROM exports_poste_commandes epc
                      JOIN exports_poste ep ON ep.id = epc.export_id AND ep.annule_le IS NULL
                     WHERE epc.commande IN (o.id, o.numero_affiche)
                     ORDER BY ep.quand DESC, ep.id DESC
                     LIMIT 1
               ) xp ON true`;

/**
 * Une ligne de `commandes` telle que le poste l'envoie, normalisee :
 * { ligne: { commande, bac } } ou { erreur }. Le numero est fait de
 * chiffres seuls (1 a 20) ; le bac est NULL ou un texte court, sans
 * espaces autour, en majuscules ("c41" devient "C41").
 */
function normaliserLigneExportPoste(brut) {
    if (!brut || typeof brut !== 'object' || Array.isArray(brut)) return { erreur: 'ligne illisible' };
    const commande = typeof brut.commande === 'number' && Number.isInteger(brut.commande)
        ? String(brut.commande)
        : typeof brut.commande === 'string' ? brut.commande.trim() : '';
    if (!/^\d{1,20}$/.test(commande)) return { erreur: 'numero de commande invalide' };
    let bac = null;
    if (brut.bac !== null && brut.bac !== undefined) {
        if (typeof brut.bac !== 'string') return { erreur: 'bac invalide' };
        bac = brut.bac.trim().toUpperCase() || null;
        if (bac !== null && bac.length > LONGUEUR_BAC_MAX) return { erreur: 'bac trop long' };
    }
    return { ligne: { commande, bac } };
}

/** Un champ d'information du poste (fichier, verification_site), ou NULL. */
const infoPoste = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, LONGUEUR_INFO_POSTE_MAX) : null);

/**
 * POST /api/expedition/exports : LA DEUXIEME ROUTE SANS SESSION.
 *
 * Authentification : x-crm-secret contre CRM_SECRET_EXPORT_POSTE, en temps
 * constant, comme /api/avis/ingerer. Le secret n'apparait NULLE PART
 * ailleurs : ni journal, ni message d'erreur, ni reponse.
 *
 * Corps, un par clic au poste :
 *   { id, type: 'export', quand, fichier?, verification_site?,
 *     commandes: [{ commande, bac }] }
 *   { id, type: 'annulation', quand }
 *
 * L'export et ses lignes s'ecrivent en UNE transaction : un export a moitie
 * ecrit montrerait des bacs a Jay sans les autres. Une ligne absente d'un
 * second envoi reste en base (aucun DELETE) ; le poste renvoie de toute
 * facon le meme contenu. Un second envoi ne touche JAMAIS annule_le : une
 * annulation recue reste acquise.
 * Une ligne de journal par appel, sans le secret.
 */
app.post('/api/expedition/exports', express.json({ limit: '256kb' }), async (req, res) => {
    const presente = req.get('x-crm-secret') ?? '';
    const octetsPresente = Buffer.from(presente);
    const octetsAttendu = Buffer.from(SECRET_EXPORT_POSTE);
    const autorise = octetsPresente.length === octetsAttendu.length
        && timingSafeEqual(octetsPresente, octetsAttendu);
    if (!autorise) {
        console.warn('[poste] envoi refuse : secret absent ou faux');
        return res.status(401).json({ ok: false, erreur: 'non autorise' });
    }

    // `detail` va au journal seulement (le message de PostgreSQL, par exemple).
    const refuserEnvoi = (erreur, extra = {}, detail = '') => {
        console.warn(`[poste] envoi refuse (400) : ${erreur}${detail ? ` (${detail})` : ''}`);
        return res.status(400).json({ ok: false, erreur, ...extra });
    };
    const corps = req.body;
    if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return refuserEnvoi('corps illisible');
    const id = typeof corps.id === 'string' ? corps.id : '';
    if (!FORME_ID_EXPORT_POSTE.test(id)) return refuserEnvoi('id invalide');
    if (!TYPES_ENVOI_POSTE.has(corps.type)) return refuserEnvoi('type inconnu');
    const quand = typeof corps.quand === 'string' ? corps.quand.trim() : '';
    if (!FORME_QUAND_EXPORT_POSTE.test(quand) || Number.isNaN(Date.parse(quand))) {
        return refuserEnvoi('quand invalide (ISO avec decalage attendu)');
    }

    // --- Annulation : annule_le, une fois, jamais de DELETE --------------
    // Le CTE lit l'etat d'AVANT l'UPDATE : `connu` dit si l'id existe, que
    // l'annulation vienne d'etre posee ou l'ait ete deja.
    if (corps.type === 'annulation') {
        try {
            const { rows } = await pool.query(
                `WITH maj AS (
                     UPDATE exports_poste SET annule_le = now()
                      WHERE id = $1 AND annule_le IS NULL
                  RETURNING id)
                 SELECT EXISTS (SELECT 1 FROM maj) AS annule,
                        EXISTS (SELECT 1 FROM exports_poste WHERE id = $1) AS connu`,
                [id]
            );
            const { annule, connu } = rows[0];
            if (!connu) {
                console.log(`[poste] annulation ${id} : export inconnu, rien a annuler`);
                return res.json({ ok: true, id, inconnu: true });
            }
            console.log(`[poste] annulation ${id} : ${annule ? 'posee' : 'deja posee'}`);
            return res.json({ ok: true, id, deja_annule: !annule });
        } catch (err) {
            // pool.query rend lui-meme sa connexion au pool, et la detruit
            // si l'erreur la concerne : rien a liberer ici.
            if (estRefusDeLaBase(err)) {
                return refuserEnvoi(`annulation refusee par la base (${err.code})`, {}, err.message);
            }
            console.error(`[poste] annulation ${id} impossible :`, err.message);
            return res.status(503).json({ ok: false, erreur: 'donnees indisponibles' });
        }
    }

    // --- Export : les lignes, triees une a une ---------------------------
    if (!Array.isArray(corps.commandes)) return refuserEnvoi('commandes absentes');
    if (corps.commandes.length > LIMITE_COMMANDES_EXPORT_POSTE) {
        return refuserEnvoi(`plus de ${LIMITE_COMMANDES_EXPORT_POSTE} commandes`);
    }
    const lignes = [];
    const ignorees = [];
    const vues = new Set();
    corps.commandes.forEach((brut, index) => {
        const { erreur, ligne } = normaliserLigneExportPoste(brut);
        const lu = ['string', 'number'].includes(typeof brut?.commande) ? String(brut.commande).slice(0, 40) : null;
        if (erreur) { ignorees.push({ index, commande: lu, motif: erreur }); return; }
        // La cle (export, commande) est unique : un doublon dans le meme
        // envoi ferait echouer tout l'INSERT. La premiere occurrence gagne.
        if (vues.has(ligne.commande)) {
            ignorees.push({ index, commande: ligne.commande, motif: 'commande en double dans l\'export' });
            return;
        }
        vues.add(ligne.commande);
        lignes.push(ligne);
    });
    if (lignes.length === 0) return refuserEnvoi('aucune commande valide', { ignorees });

    let client = null;
    let erreurClient;   // passee a release() : une connexion en erreur est detruite
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        // (xmax = 0) : vrai quand la ligne vient d'etre INSEREE, faux quand
        // ON CONFLICT l'a mise a jour. C'est ce qui dit "deja recu".
        const { rows } = await client.query(
            `INSERT INTO exports_poste (id, quand, fichier, verification_site)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (id) DO UPDATE
                SET quand = EXCLUDED.quand,
                    fichier = COALESCE(EXCLUDED.fichier, exports_poste.fichier),
                    verification_site = COALESCE(EXCLUDED.verification_site, exports_poste.verification_site)
             RETURNING (xmax = 0) AS nouveau, annule_le`,
            [id, quand, infoPoste(corps.fichier), infoPoste(corps.verification_site)]
        );
        await client.query(
            `INSERT INTO exports_poste_commandes (export_id, commande, bac)
             SELECT $1, l.commande, l.bac
               FROM unnest($2::text[], $3::text[]) AS l (commande, bac)
             ON CONFLICT (export_id, commande) DO UPDATE SET bac = EXCLUDED.bac`,
            [id, lignes.map((l) => l.commande), lignes.map((l) => l.bac)]
        );
        await client.query('COMMIT');
        const { nouveau, annule_le: annuleLe } = rows[0];
        console.log(
            `[poste] export ${id} : ${lignes.length} commande(s), ${ignorees.length} ignoree(s), `
            + `${nouveau ? 'nouveau' : 'deja recu'}${annuleLe ? ', deja annule' : ''}`
        );
        res.json({ ok: true, id, deja_recu: !nouveau, annule: annuleLe !== null,
                   lignes: lignes.length, ignorees });
    } catch (err) {
        erreurClient = err;
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (estRefusDeLaBase(err)) {
            return refuserEnvoi(`export refuse par la base (${err.code})`, { ignorees }, err.message);
        }
        console.error(`[poste] export ${id} impossible :`, err.message);
        res.status(503).json({ ok: false, erreur: 'donnees indisponibles' });
    } finally {
        // release(err) et non release() : une connexion coupee au milieu de
        // la transaction ne doit pas retourner au pool, la requete suivante
        // tomberait dessus. Les autres transactions du fichier liberent par
        // release() seul ; celle-ci sert un appelant qui reessaie, d'ou le
        // soin en plus.
        client?.release(erreurClient);
    }
});

/**
 * GET /api/expedition/renvois?depuis=AAAA-MM-JJ&jusqua=AAAA-MM-JJ : LES
 * RENVOIS A PREPARER, pour le poste d'expedition (10/11/2026).
 *
 * Le bureau de Bordeaux preparait les renvois a part (un fichier, les
 * etiquettes dans une conversation Signal). Le poste les lit ici a chaque
 * « Preparer les etiquettes » et les traite comme des commandes : un bac,
 * des etiquettes sachet, la liste a cocher.
 *
 * Meme authentification que POST /api/expedition/exports : x-crm-secret
 * contre CRM_SECRET_EXPORT_POSTE, en temps constant. LECTURE SEULE : la
 * route n'ecrit rien, et ne coche jamais « traite » (c'est le geste de Jay).
 *
 * Rend les renvois NON TRAITES dont la date de renvoi est dans la fenetre,
 * les plus anciens d'abord. `lignes` = les produits structures
 * [{ variete, grammage, quantite, libre }], ou null quand Jay les a saisis
 * en texte (commande inconnue du CRM) : le poste montre alors `produits`
 * tel quel, sans etiquette. `client` = le nom de la fiche, sinon le nom
 * libre. `etiquette` = Jay a depose le PDF du transporteur (migration 037),
 * que le poste lit a part. Le poste retient lui-meme ceux qu'il a deja pris : un renvoi
 * rendu deux fois n'est prepare qu'une fois.
 */
app.get('/api/expedition/renvois', async (req, res) => {
    const presente = Buffer.from(req.get('x-crm-secret') ?? '');
    const attendu = Buffer.from(SECRET_EXPORT_POSTE);
    if (presente.length !== attendu.length || !timingSafeEqual(presente, attendu)) {
        console.warn('[poste] renvois refuses : secret absent ou faux');
        return res.status(401).json({ ok: false, erreur: 'non autorise' });
    }
    const depuis = String(req.query.depuis ?? '');
    const jusqua = String(req.query.jusqua ?? '');
    if (!dateValide(depuis) || !dateValide(jusqua)) {
        return res.status(400).json({ ok: false, erreur: 'depuis et jusqua attendus en AAAA-MM-JJ' });
    }
    try {
        const { rows } = await pool.query(
            `SELECT r.id, to_char(r.date_renvoi, 'YYYY-MM-DD') AS date_renvoi,
                    r.commande_numero, COALESCE(cl.nom, r.client_nom) AS client,
                    r.transporteur, r.produits, r.cause, r.lignes,
                    EXISTS (SELECT 1 FROM renvois_etiquettes e WHERE e.renvoi_id = r.id) AS etiquette
               FROM renvois r
               LEFT JOIN clients cl ON cl.id = r.client_id
              WHERE NOT r.traite
                AND r.date_renvoi BETWEEN $1::date AND $2::date
              ORDER BY r.date_renvoi, r.id
              LIMIT $3`,
            [depuis, jusqua, LIMITE_RENVOIS_POSTE]
        );
        console.log(`[poste] renvois ${depuis} a ${jusqua} : ${rows.length}`);
        res.json({ ok: true, renvois: rows.map((r) => ({ ...r, lignes: lignesDeBase(r.lignes) })) });
    } catch (err) {
        console.error('[poste] renvois illisibles :', err.message);
        res.status(503).json({ ok: false, erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/expedition/renvois/:id/etiquette : le PDF de l'etiquette
 * transporteur que Jay a depose sur ce renvoi (migration 037, 17/11/2026).
 * Le poste le lit au scan du bac (et a « Réimprimer ») et l'imprime sur la
 * Zebra EXPEDITION. Meme secret que les deux routes ci-dessus. LECTURE
 * SEULE. 404 { ok: false, absente: true } quand Jay ne l'a pas encore
 * deposee : le poste le dit au packer, sans rien imprimer.
 */
app.get('/api/expedition/renvois/:id/etiquette', async (req, res) => {
    const presente = Buffer.from(req.get('x-crm-secret') ?? '');
    const attendu = Buffer.from(SECRET_EXPORT_POSTE);
    if (presente.length !== attendu.length || !timingSafeEqual(presente, attendu)) {
        console.warn('[poste] etiquette de renvoi refusee : secret absent ou faux');
        return res.status(401).json({ ok: false, erreur: 'non autorise' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ ok: false, erreur: 'identifiant invalide' });
    try {
        const pdf = await lireEtiquetteRenvoi(id);
        if (!pdf) return res.status(404).json({ ok: false, absente: true, erreur: 'pas d etiquette pour ce renvoi' });
        console.log(`[poste] etiquette du renvoi ${id} lue (${pdf.length} octets)`);
        envoyerPdf(res, id, pdf);
    } catch (err) {
        console.error('[poste] etiquette de renvoi illisible :', err.message);
        res.status(503).json({ ok: false, erreur: 'donnees indisponibles' });
    }
});


// =====================================================================
// ONGLET COMMANDES — liste paginee et filtree (lot B, 24/09/2026)
// =====================================================================
//
// PLUS DE LIMITE A 200 : toutes les commandes de la table locale, 50 par
// page, et le total. La table locale ne porte que ce que le Lot 1 a ingere
// (primo-commandes jusqu'au 22/08/2026, tout depuis) — pas les 87 000 de
// WooCommerce, et c'est decide (brief du 24/09 : pas d'import).
//
// LA PAGINATION SE FAIT EN MEMOIRE, COTE SERVEUR, PAS EN SQL. Le brief
// demandait LIMIT/OFFSET ; ce n'est pas ce qui est fait, et voici pourquoi :
// le statut CRM et le retard d'expedition (lot C) se CALCULENT — validation
// par Jay, livraison, anciennete du statut, calendrier d'expedition avec
// heure limite, samedi Colissimo seul, jours ouvres. Ce calcul vit dans
// statut-commande.js, partage avec l'appli ; le refaire en SQL pour
// pouvoir filtrer et compter en base serait une seconde implementation qui
// finirait par diverger de la premiere. La requete SQL fait donc ce qu'elle
// sait faire (recherche, periode, paiement, livraison), le serveur calcule
// le reste sur les lignes retenues, filtre, compte, et decoupe la page.
// Cout : quelques centaines de lignes aujourd'hui, ~5 000 par an au rythme
// de 15 commandes par jour. Rien pour PostgreSQL ni pour Node.
// Le jour ou la table depasse 50 000 lignes, il faudra revoir ce choix ; ce
// jour est loin et le commentaire est la pour qu'on s'en souvienne.
//
// LES FILTRES SONT COMBINABLES et tous en liste blanche : un parametre
// inconnu est ignore, jamais interprete.

const COMMANDES_PAR_PAGE = 50;
const PERIODES_COMMANDES = new Set(['tout', 'aujourdhui', '7j', '30j']);
const CODES_STATUT_CRM = new Set(STATUTS_CRM.map((s) => s.code));

/**
 * LES COLONNES QUI NOURRISSENT LE STATUT CRM (statut-commande.js), a
 * ajouter au SELECT de toute requete qui rend des commandes a enrichir.
 * Le fragment attend l'alias `o` sur commandes. Declare AVANT la premiere
 * route qui l'interpole — regle d'ordre de CLAUDE.md — et il n'interpole
 * lui-meme aucune autre constante.
 *
 *   validee_le / probleme_*   commandes_crm (migration 019) — ce que Jay a fait
 *   colis_*                   la ligne colis la plus recente (Chronopost / GLS)
 *   statut_depuis             la date d'ENTREE dans le statut courant : le
 *                             premier webhook de la derniere serie portant
 *                             ce statut. NULL si evenements_woo est purge
 *                             (30 jours) : le calcul retombe sur date_commande.
 *   expedie_le                le premier webhook completed / lpc_transit,
 *                             meme source, meme purge.
 */
const SQL_COLONNES_STATUT_CRM = `
                    crm.validee_le, crm.validee_par,
                    crm.probleme_motif, crm.probleme_detail, crm.probleme_le,
                    -- TOUS les colis de la commande (partie 5, 29/09/2026) :
                    -- poserCrm en retient le MEILLEUR (statut-commande.js,
                    -- meilleurColis) et pose colis_transporteur, colis_etat...
                    (SELECT json_agg(json_build_object(
                                'transporteur', k.transporteur, 'statut', k.statut,
                                'dernier_code', k.dernier_code, 'dernier_label', k.dernier_label,
                                'dernier_evenement_le', k.dernier_evenement_le,
                                'numero_suivi', k.numero_suivi, 'maj_le', k.maj_le,
                                'livre_le', k.livre_le, 'retire_le', k.retire_le,
                                'relais_depuis', k.relais_depuis)
                            ORDER BY k.maj_le DESC)
                       FROM colis k WHERE k.commande_id = o.id) AS colis_tous,
                    o.livre_confirme_le,
                    -- Point relais Colissimo (031) : la meta LPC posee par le
                    -- plugin quand le client a choisi un point de retrait.
                    -- Meme test que vue_colis. Vaut false une fois les
                    -- webhooks purges : poserCrm garde le libelle en repli.
                    EXISTS (SELECT 1 FROM evenements_woo e
                             WHERE e.commande_woo = o.id
                               AND COALESCE(lower(trim(jsonb_path_query_first(e.payload,
                                       '$.meta_data[*] ? (@.key == "lpc_forced_shipping_address_on_relay").value') #>> '{}')), '')
                                   NOT IN ('', '0', 'false', 'no', 'null')) AS lpc_relais,
                    (SELECT min(e.recu_le) FROM evenements_woo e
                      WHERE e.commande_woo = o.id
                        AND e.payload->>'status' = o.statut
                        AND e.recu_le > COALESCE(
                            (SELECT max(e2.recu_le) FROM evenements_woo e2
                              WHERE e2.commande_woo = o.id
                                AND e2.payload->>'status' IS DISTINCT FROM o.statut),
                            '-infinity'::timestamptz)) AS statut_depuis,
                    (SELECT min(e.recu_le) FROM evenements_woo e
                      WHERE e.commande_woo = o.id
                        AND e.payload->>'status' IN ('completed', 'lpc_transit')) AS expedie_le`;
const SQL_JOINTURES_STATUT_CRM = `
               LEFT JOIN commandes_crm crm ON crm.commande_id = o.id`;

/**
 * L'adresse de livraison, le telephone et la note client d'un lot de
 * commandes, lus dans le DERNIER webhook WooCommerce de chacune
 * (evenements_woo.payload). Pour le bloc de validation (C3).
 *
 * Rend Map(commande_id -> { adresse, telephone, email, note_client }).
 * Une commande absente de la Map : webhook purge (30 jours) ou jamais
 * recu — l'ecran le dit, il n'invente pas une adresse.
 */
async function detailsLivraison(ids) {
    if (ids.length === 0) return new Map();
    const { rows } = await pool.query(
        `SELECT DISTINCT ON (e.commande_woo)
                e.commande_woo AS commande_id,
                e.recu_le,
                e.payload->'shipping' AS shipping,
                e.payload->'billing'  AS billing,
                e.payload->>'customer_note' AS note_client
           FROM evenements_woo e
          WHERE e.commande_woo = ANY($1::text[])
          ORDER BY e.commande_woo, e.recu_le DESC`,
        [ids]
    );
    // Le dernier REMPLACEMENT de la note client reussi (crayon, partie
    // 1.2), s'il est plus recent que le webhook : c'est lui qui a raison,
    // le webhook order.updated de WooCommerce n'est pas encore arrive.
    const { rows: remplacements } = await pool.query(
        `SELECT DISTINCT ON (n.commande_id) n.commande_id, n.texte, n.cree_le
           FROM notes_commande n
          WHERE n.commande_id = ANY($1::text[]) AND n.genre = 'remplacement' AND n.woo_ok = true
          ORDER BY n.commande_id, n.cree_le DESC`,
        [ids]
    );
    const remplacementDe = new Map(remplacements.map((r) => [r.commande_id, r]));
    const resultat = new Map();
    for (const r of rows) {
        const rempl = remplacementDe.get(r.commande_id);
        if (rempl && (!r.recu_le || new Date(rempl.cree_le) > new Date(r.recu_le))) {
            r.note_client = rempl.texte === NOTE_CLIENT_VIDE ? null : rempl.texte;
        }
        const s = r.shipping ?? {};
        const b = r.billing ?? {};
        const champ = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
        // L'adresse de livraison, a defaut celle de facturation (Woo
        // laisse shipping vide quand elles sont identiques).
        const src = champ(s.address_1) || champ(s.city) ? s : b;
        // Un webhook sans la moindre adresse (un order.updated de statut,
        // par exemple) rend adresse: null — l'ecran le dit, il n'affiche
        // pas un bloc vide.
        const uneAdresse = champ(src.address_1) || champ(src.city) || champ(src.postcode);
        resultat.set(r.commande_id, {
            adresse: !uneAdresse ? null : {
                nom: [champ(src.first_name), champ(src.last_name)].filter(Boolean).join(' ') || null,
                societe: champ(src.company),
                ligne1: champ(src.address_1),
                ligne2: champ(src.address_2),
                code_postal: champ(src.postcode),
                ville: champ(src.city),
                pays: champ(src.country),
                depuis_facturation: src === b,
            },
            telephone: champ(s.phone) ?? champ(b.phone),
            email: champ(b.email),
            note_client: champ(r.note_client),
        });
    }
    return resultat;
}

/** Une ligne de commande + son enrichissement CRM, prete pour l'ecran. */
function poserCrm(o, maintenant) {
    // Le MEILLEUR colis de la commande (partie 5) : c'est lui que le
    // statut CRM, le retard d'expedition et la ligne regardent. Les autres
    // numeros restent listes (colis_numeros) pour l'ecran.
    // Chaque colis est d'abord SITUE (partie B : au relais, retire, tenu
    // pour retire) — meme regle que vue_colis — puis le meilleur est choisi.
    // Point relais : le libelle du mode de livraison, ou la meta LPC
    // (lpc_relais, 031) pour Colissimo.
    const modeRelais = libelleLivraison(o.mode_livraison, o.transporteur).type === 'relais' || o.lpc_relais === true;
    const tous = (Array.isArray(o.colis_tous) ? o.colis_tous : []).map((x) => {
        const sit = situerColis(x, {
            modeRelais, statutWoo: o.statut, livreConfirmeLe: o.livre_confirme_le ?? null,
            // La date du webhook lpc_delivered = l'entree dans ce statut.
            livreWebhookLe: o.statut === SLUGS_WOO.lpcDelivered ? (o.statut_depuis ?? null) : null,
            maintenant,
        });
        return { ...x, statut: sit.etat, situation: sit };
    });
    const k = meilleurColis(tous);
    const { colis_tous: _tous, lpc_relais: _lpc, ...reste } = o;
    Object.assign(reste, {
        colis_transporteur: k?.transporteur ?? null,
        colis_etat: k?.statut ?? null,
        colis_dernier_code: k?.dernier_code ?? null,
        colis_dernier_label: k?.dernier_label ?? null,
        colis_dernier_evenement_le: k?.dernier_evenement_le ?? null,
        colis_numero_suivi: k?.numero_suivi ?? null,
        colis_numeros: tous.map((x) => x.numero_suivi).filter(Boolean),
        colis_relais_depuis: k?.situation?.relais_depuis ?? null,
        colis_relais_jours: k?.situation?.relais_jours ?? null,
        colis_non_confirme: k?.situation?.non_confirme ?? false,
        colis_retire_le: k?.situation?.retire_le ?? null,
    });
    o = reste;
    return {
        ...o,
        paiement_court: libellePaiement(o.paiement).court,
        livraison_court: libelleLivraison(o.mode_livraison, o.transporteur).court,
        livraison_brut: [o.mode_livraison, o.transporteur].filter(Boolean).join(' · ') || null,
        crm: enrichirCommande(o, maintenant),
    };
}

/** Une ligne du journal des actions, dans la meme transaction que le geste. */
async function journaliser(client, { commandeId, commandeNumero, action, motif = null, detail = null }) {
    await client.query(
        `INSERT INTO journal_actions (utilisateur, commande_id, commande_numero, action, motif, detail)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [UTILISATEUR_SAV, commandeId, commandeNumero ?? commandeId, action, motif, detail]
    );
}

/** L'en-tete d'une commande par son id, verrouillee dans la transaction. */
async function verrouillerCommande(client, commandeId) {
    const { rows } = await client.query(
        `SELECT id, numero_affiche, statut, date_commande FROM commandes WHERE id = $1 FOR UPDATE`,
        [commandeId]
    );
    return rows[0] ?? null;
}

/**
 * Les libelles bruts distincts de la table, traduits en libelles courts.
 * Rend { paiements: Map(court -> [bruts]), livraisons: Map(court -> [bruts]),
 *        detail: { paiements: [...], livraisons: [...] } }.
 * Sert aux listes deroulantes ET a traduire un filtre (un court) en la
 * liste des bruts a chercher en SQL.
 */
async function libellesCommandes() {
    const { rows } = await pool.query(
        `SELECT 'paiement' AS genre, o.paiement AS brut, NULL::text AS colonne, count(*)::int AS n
           FROM commandes o WHERE o.paiement IS NOT NULL GROUP BY 1, 2, 3
         UNION ALL
         SELECT 'livraison', o.mode_livraison, o.transporteur, count(*)::int
           FROM commandes o WHERE o.mode_livraison IS NOT NULL OR o.transporteur IS NOT NULL
          GROUP BY 1, 2, 3`
    );
    const paiements = new Map();
    const detail = { paiements: [], livraisons: [] };
    let autre = 0;
    for (const r of rows) {
        if (r.genre === 'paiement') {
            const t = libellePaiement(r.brut);
            if (!paiements.has(t.court)) paiements.set(t.court, []);
            paiements.get(t.court).push(r.brut);
            detail.paiements.push({ brut: r.brut, court: t.court, connu: t.connu, n: r.n });
        } else {
            // LIVRAISON : le mode se calcule (libelles-commande.js), le
            // libelle brut et la colonne transporteur sont rendus tels
            // quels pour verification.
            const t = libelleLivraison(r.brut, r.colonne);
            if (t.court === MODE_AUTRE) autre += r.n;
            detail.livraisons.push({ brut: r.brut, colonne: r.colonne, court: t.court, connu: t.connu,
                                     transporteur: t.transporteur, type: t.type, n: r.n });
        }
    }
    detail.livraisons.sort((a, b) => b.n - a.n);
    // Les six modes, toujours ; « Autre » seulement si une commande y tombe.
    const livraisons = autre > 0 ? [...MODES_LIVRAISON, MODE_AUTRE] : [...MODES_LIVRAISON];
    return { paiements, livraisons, detail };
}

/**
 * GET /api/commandes/libelles — les libelles bruts et leur traduction,
 * pour completer le dictionnaire (libelles-commande.js). Lecture seule.
 * ?non_mappes=1 ne rend que ceux qui tombent sur le repli.
 */
app.get('/api/commandes/libelles', exigerSession, async (req, res) => {
    try {
        const { detail } = await libellesCommandes();
        const seulementRepli = req.query.non_mappes === '1';
        const filtre = (l) => (seulementRepli ? l.filter((x) => !x.connu) : l);
        res.json({ paiements: filtre(detail.paiements), livraisons: filtre(detail.livraisons) });
    } catch (err) {
        console.error('[commandes] libelles illisibles :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/commandes?page=1&q=&periode=tout|aujourdhui|7j|30j
 *                   &paiement=<court>&livraison=<court>
 *
 * LEFT JOIN sur clients : une commande peut n'avoir AUCUN client, la cle
 * etrangere etant en ON DELETE SET NULL. Ces lignes s'affichent quand meme,
 * sans lien vers une fiche — meme traitement que partout ailleurs.
 *
 * `q` est UNE barre pour tout : numero (avec ou sans espaces, id ou
 * numero_affiche), nom, e-mail, telephone (par suffixe, comme /api/clients).
 * La periode est en heure de Paris pour « aujourd'hui » (minuit de Paris,
 * pas d'UTC), et en fenetre glissante pour 7 et 30 jours.
 *
 * Les lignes de produits remontent en JSON plutot qu'en texte assemble : la
 * mise en forme appartient a l'affichage, pas a SQL.
 *
 * Reponse : { commandes, total, page, pages, par_page, filtres: { paiements,
 * livraisons } } — `filtres` porte les libelles courts distincts, pour les
 * listes deroulantes de l'ecran.
 *
 * Chaque commande porte `export_poste` : { bac, numero, quand } du dernier
 * export non annule du poste d'expedition qui la contient, ou null
 * (SQL_COLONNES_EXPORT_POSTE, migration 033). Lecture seule.
 */
app.get('/api/commandes', exigerSession, async (req, res) => {
    const q = numeroSansEspaces(String(req.query.q ?? '').trim());
    const periode = PERIODES_COMMANDES.has(req.query.periode) ? req.query.periode : 'tout';
    const pageDemandee = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const paiementVoulu = String(req.query.paiement ?? '').trim();
    const livraisonVoulue = String(req.query.livraison ?? '').trim();
    // Lot C : statut CRM (liste blanche) et « expedition en retard ».
    const statutVoulu = CODES_STATUT_CRM.has(req.query.statut) ? req.query.statut : '';
    const retardVoulu = req.query.retard === '1';
    const maintenant = new Date();

    try {
        const libelles = await libellesCommandes();

        // Un filtre sur un court inconnu ne rend rien — c'est ce qu'il dit.
        const brutsPaiement = paiementVoulu ? (libelles.paiements.get(paiementVoulu) ?? []) : null;
        // La livraison se filtre sur le MODE CALCULE (six valeurs + Autre),
        // pas sur le libelle brut : en JS, apres calcul, comme le statut CRM.
        // Un mode inconnu ne correspond a aucune ligne : liste vide, pas d'erreur.
        const modeLivraison = livraisonVoulue || null;

        const motif = echapperLike(q);
        const suffixe = q.length > 0 ? suffixeTelephone(q) : null;
        const params = [
            q.length === 0,            // $1 : pas de recherche
            motif,                     // $2
            suffixe,                   // $3
            periode,                   // $4
            brutsPaiement,             // $5 : NULL = pas de filtre
        ];

        const { rows } = await pool.query(
            `SELECT o.id, o.numero_affiche, o.date_commande, o.date_paiement,
                    o.statut, o.primo, o.paiement, o.transporteur, o.mode_livraison,
                    o.tracking, o.total_cts, o.pays,
                    o.client_id, c.nom AS client_nom, c.telephone AS client_telephone,
                    -- ligne_id depuis le 21/09/2026 : « Modifier la commande »
                    -- doit pouvoir designer UNE ligne sans grammage (cadeau,
                    -- box, grinder) pour la retirer. Le nom ne suffit pas, une
                    -- commande peut porter deux fois la meme ligne.
                    COALESCE(
                        (SELECT json_agg(
                                    json_build_object('ligne_id', l.id,
                                                      'produit', l.produit,
                                                      'quantite', l.quantite)
                                    ORDER BY l.id)
                           FROM lignes_commande l WHERE l.commande_id = o.id),
                        '[]'::json) AS lignes,
                    ${SQL_COLONNES_STATUT_CRM},
                    ${SQL_COLONNES_EXPORT_POSTE}
               FROM commandes o
               LEFT JOIN clients c ON c.id = o.client_id
               ${SQL_JOINTURES_STATUT_CRM}
               ${SQL_JOINTURE_EXPORT_POSTE}
              WHERE ($1::boolean
                     OR o.id             ILIKE '%' || $2 || '%' ESCAPE '\\'
                     OR o.numero_affiche ILIKE '%' || $2 || '%' ESCAPE '\\'
                     OR c.nom            ILIKE '%' || $2 || '%' ESCAPE '\\'
                     OR c.email          ILIKE '%' || $2 || '%' ESCAPE '\\'
                     OR ($3::text IS NOT NULL AND c.telephone LIKE '%' || $3))
                AND (CASE $4::text
                        WHEN 'aujourdhui' THEN o.date_commande
                            >= date_trunc('day', now() AT TIME ZONE 'Europe/Paris')
                               AT TIME ZONE 'Europe/Paris'
                        WHEN '7j'  THEN o.date_commande >= now() - interval '7 days'
                        WHEN '30j' THEN o.date_commande >= now() - interval '30 days'
                        ELSE true
                     END)
                AND ($5::text[] IS NULL OR o.paiement = ANY($5::text[]))
              ORDER BY o.date_commande DESC, o.id DESC`,
            params
        );

        // Les libelles courts et le statut CRM, poses sur chaque ligne :
        // l'ecran n'a pas a refaire la correspondance, et le brut reste la
        // pour le survol.
        const enrichies = rows.map((o) => poserCrm(o, maintenant))
            .filter((o) => modeLivraison === null || o.livraison_court === modeLivraison);

        // LES COMPTEURS DES PASTILLES se calculent AVANT le filtre de
        // statut, sur tout ce que les autres filtres ont retenu : une
        // pastille compte ce qu'elle montrerait si on cliquait dessus.
        const compteurs = { statuts: {}, retard: 0 };
        for (const s of STATUTS_CRM) compteurs.statuts[s.code] = 0;
        for (const o of enrichies) {
            compteurs.statuts[o.crm.code] += 1;
            if (o.crm.retard_expedition) compteurs.retard += 1;
        }

        const commandes = enrichies.filter((o) =>
            (statutVoulu === '' || o.crm.code === statutVoulu)
            && (!retardVoulu || o.crm.retard_expedition !== null));

        const total = commandes.length;
        const pages = Math.max(1, Math.ceil(total / COMMANDES_PAR_PAGE));
        const page = Math.min(pageDemandee, pages);
        const debut = (page - 1) * COMMANDES_PAR_PAGE;
        const pageCommandes = commandes.slice(debut, debut + COMMANDES_PAR_PAGE);

        // Le bloc de validation (C3) : adresse, telephone, note client —
        // pour les commandes A VALIDER de cette page. La NOTE CLIENT, elle,
        // est lue pour toute la page (partie 2.3, 29/09/2026) : la ligne
        // la montre quand elle n'est pas vide, quel que soit le statut.
        const details = await detailsLivraison(pageCommandes.map((o) => o.id));
        for (const o of pageCommandes) {
            const d = details.get(o.id) ?? null;
            if (o.crm.code === 'a_valider') o.livraison = d;
            o.note_client = d?.note_client ?? null;
        }

        res.json({
            commandes: pageCommandes,
            total, page, pages, par_page: COMMANDES_PAR_PAGE,
            compteurs,
            filtres: {
                paiements: [...libelles.paiements.keys()].sort((a, b) => a.localeCompare(b, 'fr')),
                livraisons: libelles.livraisons,
            },
        });
    } catch (err) {
        console.error('[commandes] lecture impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

// =====================================================================
// VALIDATION PAR JAY, PROBLEMES, JOURNAL — lot C, migration 019
// =====================================================================
//
// RIEN N'EST ECRIT DANS WOOCOMMERCE, ni statut ni note. Tout l'etat vit
// dans commandes_crm et journal_actions. Chaque geste est UNE transaction :
// la ligne commandes_crm ET sa ligne de journal, ou rien.
//
// FOR UPDATE sur la commande : deux clics sur « Valider » depuis deux
// onglets se serialisent au lieu d'ecrire deux lignes de journal pour un
// seul geste — meme garde que la qualification d'appel.

/**
 * Une ligne de commande enrichie, par son id — ce que les routes d'ecriture
 * rendent apres coup, pour que l'ecran se mette a jour sans recharger.
 */
async function lireCommandeEnrichie(commandeId, maintenant = new Date()) {
    const parId = await lireCommandesEnrichies([commandeId], maintenant);
    return parId.get(commandeId) ?? null;
}

/** Plusieurs commandes enrichies, par id : Map(id -> commande). */
async function lireCommandesEnrichies(ids, maintenant = new Date()) {
    const parId = new Map();
    if (ids.length === 0) return parId;
    const { rows } = await pool.query(
        `SELECT o.id, o.numero_affiche, o.date_commande, o.date_paiement,
                o.statut, o.primo, o.paiement, o.transporteur, o.mode_livraison,
                o.tracking, o.total_cts, o.pays,
                o.client_id, c.nom AS client_nom, c.telephone AS client_telephone,
                COALESCE(
                    (SELECT json_agg(json_build_object('ligne_id', l.id,
                                                       'produit', l.produit,
                                                       'quantite', l.quantite)
                                     ORDER BY l.id)
                       FROM lignes_commande l WHERE l.commande_id = o.id),
                    '[]'::json) AS lignes,
                ${SQL_COLONNES_STATUT_CRM},
                -- Le bac et le numero d'export (migration 033) : la ligne
                -- rendue apres un geste les garde, et le panneau
                -- (/api/commandes/:id/details) les recoit aussi.
                ${SQL_COLONNES_EXPORT_POSTE}
           FROM commandes o
           LEFT JOIN clients c ON c.id = o.client_id
           ${SQL_JOINTURES_STATUT_CRM}
           ${SQL_JOINTURE_EXPORT_POSTE}
          WHERE o.id = ANY($1::text[])`,
        [ids]
    );
    for (const r of rows) parId.set(r.id, poserCrm(r, maintenant));
    return parId;
}

/** L'identifiant de commande d'une route, ou null. Texte : c'est l'id Woo. */
function idCommandeDe(req) {
    const id = String(req.params.id ?? '').trim();
    return id.length > 0 && id.length <= 64 ? id : null;
}

/**
 * POST /api/commandes/:id/valider — « Valider » : Prete a expedier.
 * N'a de sens que sur une commande `processing` : ailleurs, 409. Leve le
 * probleme ouvert s'il y en a un (la validation le clot, C3), et le
 * journal dit lequel.
 */
app.post('/api/commandes/:id/valider', exigerSession, async (req, res) => {
    const commandeId = idCommandeDe(req);
    if (!commandeId) return res.status(400).json({ erreur: 'commande invalide' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const cmd = await verrouillerCommande(client, commandeId);
        if (!cmd) { await client.query('ROLLBACK'); return res.status(404).json({ erreur: 'commande introuvable' }); }
        if (cmd.statut !== SLUGS_WOO.processing) {
            await client.query('ROLLBACK');
            return res.status(409).json({ erreur: 'Cette commande n’est plus à valider (statut WooCommerce : ' + cmd.statut + ').' });
        }
        // Anterieure a la mise en service du cycle (config-metier.js) : le
        // CRM ne la propose pas a la validation, il ne l'accepte pas non plus.
        if (estAvantMiseEnService(cmd.date_commande)) {
            await client.query('ROLLBACK');
            return res.status(409).json({ erreur: 'Cette commande est antérieure à la mise en service du cycle de validation.' });
        }
        // Le probleme ouvert AVANT le geste : la validation le leve, et le
        // journal doit dire lequel. Lu sous le verrou de la commande.
        const avant = await client.query(
            `SELECT probleme_motif FROM commandes_crm WHERE commande_id = $1`, [commandeId]
        );
        const ancienProbleme = avant.rows[0]?.probleme_motif ?? null;
        await client.query(
            `INSERT INTO commandes_crm (commande_id, validee_le, validee_par, maj_le)
             VALUES ($1, now(), $2, now())
             ON CONFLICT (commande_id) DO UPDATE
                SET validee_le = now(), validee_par = EXCLUDED.validee_par,
                    probleme_motif = NULL, probleme_detail = NULL, probleme_le = NULL,
                    maj_le = now()`,
            [commandeId, UTILISATEUR_SAV]
        );
        await journaliser(client, {
            commandeId, commandeNumero: cmd.numero_affiche, action: 'validation',
            motif: ancienProbleme ? `probleme_leve:${ancienProbleme}` : null,
            detail: ancienProbleme ? `Problème levé : ${libelleMotifProbleme(ancienProbleme)}` : null,
        });
        await client.query('COMMIT');
        res.json({ ok: true, commande: await lireCommandeEnrichie(commandeId) });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[commandes] validation impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    } finally {
        client.release();
    }
});

/**
 * POST /api/commandes/:id/remettre-a-valider — le bandeau « Annuler » et
 * le bouton de l'historique. validee_le repasse a NULL, le journal garde
 * les deux gestes.
 */
app.post('/api/commandes/:id/remettre-a-valider', exigerSession, async (req, res) => {
    const commandeId = idCommandeDe(req);
    if (!commandeId) return res.status(400).json({ erreur: 'commande invalide' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const cmd = await verrouillerCommande(client, commandeId);
        if (!cmd) { await client.query('ROLLBACK'); return res.status(404).json({ erreur: 'commande introuvable' }); }
        const { rowCount } = await client.query(
            `UPDATE commandes_crm SET validee_le = NULL, maj_le = now()
              WHERE commande_id = $1 AND validee_le IS NOT NULL`,
            [commandeId]
        );
        if (rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({ erreur: 'Cette commande n’était pas validée.' });
        }
        await journaliser(client, { commandeId, commandeNumero: cmd.numero_affiche, action: 'remise_a_valider' });
        await client.query('COMMIT');
        res.json({ ok: true, commande: await lireCommandeEnrichie(commandeId) });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[commandes] remise a valider impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    } finally {
        client.release();
    }
});

/**
 * POST /api/commandes/:id/signaler — { motif, detail }. La commande RESTE
 * a valider, avec le probleme visible, jusqu'a ce que Jay valide.
 */
app.post('/api/commandes/:id/signaler', exigerSession, express.json({ limit: '8kb' }), async (req, res) => {
    const commandeId = idCommandeDe(req);
    if (!commandeId) return res.status(400).json({ erreur: 'commande invalide' });
    const motif = String(req.body?.motif ?? '').trim();
    if (!MOTIFS_PROBLEME.some((m) => m.valeur === motif)) {
        return res.status(400).json({ erreur: 'motif inconnu' });
    }
    const detail = typeof req.body?.detail === 'string' ? req.body.detail.trim().slice(0, 2000) : '';
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const cmd = await verrouillerCommande(client, commandeId);
        if (!cmd) { await client.query('ROLLBACK'); return res.status(404).json({ erreur: 'commande introuvable' }); }
        await client.query(
            `INSERT INTO commandes_crm (commande_id, probleme_motif, probleme_detail, probleme_le, maj_le)
             VALUES ($1, $2, $3, now(), now())
             ON CONFLICT (commande_id) DO UPDATE
                SET probleme_motif = EXCLUDED.probleme_motif,
                    probleme_detail = EXCLUDED.probleme_detail,
                    probleme_le = now(), maj_le = now()`,
            [commandeId, motif, detail || null]
        );
        await journaliser(client, {
            commandeId, commandeNumero: cmd.numero_affiche, action: 'signalement',
            motif, detail: detail || null,
        });
        await client.query('COMMIT');
        res.json({ ok: true, commande: await lireCommandeEnrichie(commandeId) });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[commandes] signalement impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    } finally {
        client.release();
    }
});

/**
 * GET /api/commandes/:id/details — ce que le panneau d'une commande
 * montre en plus de la ligne : la commande enrichie, l'adresse et la note
 * client (dernier webhook), et le journal des actions de Jay sur elle.
 */
app.get('/api/commandes/:id/details', exigerSession, async (req, res) => {
    const commandeId = idCommandeDe(req);
    if (!commandeId) return res.status(400).json({ erreur: 'commande invalide' });
    try {
        const commande = await lireCommandeEnrichie(commandeId);
        if (!commande) return res.status(404).json({ erreur: 'commande introuvable' });
        const details = await detailsLivraison([commandeId]);
        const journal = await pool.query(
            `SELECT id, utilisateur, action, motif, detail, cree_le
               FROM journal_actions WHERE commande_id = $1
              ORDER BY cree_le DESC, id DESC LIMIT 200`,
            [commandeId]
        );
        res.json({
            commande,
            livraison: details.get(commandeId) ?? null,
            journal: journal.rows,
            notes: await lireNotesCommande(commandeId),
            ajouts: await lireAjoutsCommande(commandeId),
        });
    } catch (err) {
        console.error('[commandes] details impossibles :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

// =====================================================================
// NOTES DE COMMANDE — lot D (migration 020), redefini le 27/09/2026
// =====================================================================
//
// REGLE DEFINITIVE (Karol, 27/09/2026) : LE CRM NE MODIFIE JAMAIS LES
// PRODUITS NI LE TOTAL D'UNE COMMANDE WOOCOMMERCE. La seule ecriture Woo
// autorisee est l'ajout de texte a customer_note, par le webhook n8n
// crm-commande-modifier — qui ne recoit PLUS AUCUNE LIGNE (pas meme
// `line_items: []`) et n'envoie a WooCommerce que customer_note.
//
// Le 27/09, le panneau « Modifier la commande » a change le total d'une
// commande en prod (457668 : 61,50 EUR au lieu du montant paye) parce
// qu'il reecrivait les line_items. C'est fini : le panneau « Modifier »
// ecrit UNE NOTE (ce que le preparateur doit ajouter ou retirer) et LES
// MOUVEMENTS STOCK SAV correspondants, directement — et rien dans
// lignes_commande : la commande affichee reste celle qui a ete payee, et
// l'export compte toujours la commande d'origine.
//
// Une note en base sans son reflet Woo vaut mieux qu'une note perdue :
// la base d'abord, le webhook ensuite, jamais de rollback, et `woo_ok`
// dit a l'ecran ce qui s'est passe.

async function lireNotesCommande(commandeId) {
    const { rows } = await pool.query(
        `SELECT id, texte, auteur, mouvement, woo_ok, woo_erreur, cree_le, genre, avant
           FROM notes_commande WHERE commande_id = $1
          ORDER BY cree_le DESC, id DESC LIMIT 200`,
        [commandeId]
    );
    return rows.map((n) => ({ ...n, mouvement_libelle: n.mouvement ? libelleType(n.mouvement) : null }));
}

/**
 * Les AJOUTS vivants d'une commande (15/10/2026) : ses mouvements Stock SAV
 * d'ajout, d'echantillon ou d'echange, ni contre-passes ni
 * contre-passations, nes du panneau (uuid derive, estUuidDerive : une
 * saisie manuelle de l'onglet Stock SAV n'a ecrit aucune note, elle
 * s'annule la-bas). Ce que le CRM a mis dans le colis en plus des lignes
 * payees, et que le panneau Modifier propose de retirer
 * (POST /api/commandes/:id/retirer-ajout). Un ajout retire est
 * contre-passe : il sort de cette liste.
 */
async function lireAjoutsCommande(commandeId) {
    const { rows } = await pool.query(
        `${SQL_MOUVEMENTS_SAV}
          WHERE m.commande_id = $1 AND m.type = ANY($2::text[]) AND cp.id IS NULL
          ORDER BY m.cree_le, m.id`,
        [commandeId, [...MOTIFS_AJOUT]]
    );
    return rows.filter((m) => estUuidDerive(m.uuid)).map((m) => presenterMouvement(m));
}

/**
 * Le reflet d'une note dans customer_note WooCommerce, par le webhook
 * crm-commande-modifier. Rend { ok, erreur }. Ne leve jamais.
 *
 * LE CORPS NE PORTE QUE LA NOTE. Ni `retirer`, ni `ajouter`, ni
 * `line_items` : n8n n'a plus rien a faire des lignes, et le workflow
 * ignore de toute facon tout ce qui ressemblerait a une ligne
 * (infra/n8n-commande-modifier.md, correctif du 27/09/2026).
 */
async function envoyerNoteWoo(commande, texte, { mode = 'ajouter' } = {}) {
    try {
        const r = await fetch(URL_WEBHOOK_COMMANDE, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-crm-secret': SECRET_WEBHOOK_MAIL },
            body: JSON.stringify({
                commande_id: commande.id,
                numero_affiche: commande.numero_affiche,
                note: texte,
                // 'ajouter' (defaut, la note s'ajoute a la suite) ou
                // 'remplacer' (le crayon « Note client », partie 1.2 du
                // 29/09/2026 : customer_note = note). n8n sans ce champ
                // ajoute, comme avant.
                mode,
            }),
            signal: AbortSignal.timeout(DELAI_WEBHOOK_COMMANDE_MS),
        });
        if (!r.ok) return { ok: false, erreur: `statut HTTP ${r.status}` };
        const reponse = await r.json().catch(() => ({}));
        return reponse?.ok ? { ok: true, erreur: null }
            : { ok: false, erreur: String(reponse?.erreur ?? 'réponse n8n inexploitable').slice(0, 200) };
    } catch (err) {
        return { ok: false, erreur: String(err.message ?? err).slice(0, 200) };
    }
}

/**
 * GET /api/commandes/a-traiter — ce que la FILE DU JOUR montre en tete
 * (C4) : les commandes a valider (avec adresse, note, produits, memes
 * boutons que l'onglet Commandes) et les expeditions en retard.
 *
 * Tri des « a valider » : « A valider avant 14h » d'abord, puis les plus
 * anciennes en premier. Retards : du jour prevu le plus ancien au plus
 * recent.
 */
app.get('/api/commandes/a-traiter', exigerSession, async (req, res) => {
    const maintenant = new Date();
    try {
        // Les commandes qui peuvent etre a valider ou en retard : processing
        // et completed. Le calcul tranche ensuite ; le reste ne peut pas
        // etre concerne (statut-commande.js) et n'est pas lu.
        const { rows } = await pool.query(
            `SELECT o.id, o.numero_affiche, o.date_commande, o.date_paiement,
                    o.statut, o.primo, o.paiement, o.transporteur, o.mode_livraison,
                    o.tracking, o.total_cts, o.pays,
                    o.client_id, c.nom AS client_nom, c.telephone AS client_telephone,
                    o.suivi_ecarte_le,
                    COALESCE(
                        (SELECT json_agg(json_build_object('ligne_id', l.id,
                                                           'produit', l.produit,
                                                           'quantite', l.quantite)
                                         ORDER BY l.id)
                           FROM lignes_commande l WHERE l.commande_id = o.id),
                        '[]'::json) AS lignes,
                    ${SQL_COLONNES_STATUT_CRM}
               FROM commandes o
               LEFT JOIN clients c ON c.id = o.client_id
               ${SQL_JOINTURES_STATUT_CRM}
              WHERE o.statut IN ('processing', 'completed')
              ORDER BY o.date_commande ASC`
        );
        const enrichies = rows.map((o) => poserCrm(o, maintenant));
        const aValider = enrichies
            .filter((o) => o.crm.code === 'a_valider')
            .sort((a, b) => (b.crm.avant_heure_limite ? 1 : 0) - (a.crm.avant_heure_limite ? 1 : 0)
                || new Date(a.date_paiement ?? a.date_commande) - new Date(b.date_paiement ?? b.date_commande));
        // Une expedition en retard BARREE dans l'onglet Transporteur (25/10/2026,
        // Karol) : Jay l'a vue et traitee, elle ne revient plus dans la file.
        // Debarrer la ligne la fait revenir.
        const barrees = new Set(rows.filter((o) => o.suivi_ecarte_le).map((o) => o.id));
        const retards = enrichies
            .filter((o) => o.crm.retard_expedition !== null && !barrees.has(o.id))
            .sort((a, b) => a.crm.retard_expedition.prevu.localeCompare(b.crm.retard_expedition.prevu)
                || new Date(a.date_commande) - new Date(b.date_commande));
        const details = await detailsLivraison(aValider.map((o) => o.id));
        for (const o of aValider) o.livraison = details.get(o.id) ?? null;
        res.json({ a_valider: aValider, retards });
    } catch (err) {
        console.error('[commandes] a-traiter impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/journal?date=AAAA-MM-JJ&action=&numero= — la vue « Historique »
 * globale (C5). Les trois filtres sont facultatifs et combinables. Le jour
 * est borne minuit-minuit heure de Paris, comme l'historique des taches.
 */
const LIMITE_JOURNAL = 300;
app.get('/api/journal', exigerSession, async (req, res) => {
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date : null;
    const action = ACTIONS_JOURNAL.some((a) => a.valeur === req.query.action) ? req.query.action : null;
    const numero = numeroSansEspaces(String(req.query.numero ?? '').trim()) || null;
    try {
        const { rows } = await pool.query(
            `SELECT j.id, j.utilisateur, j.commande_id, j.commande_numero,
                    j.action, j.motif, j.detail, j.cree_le,
                    c.nom AS client_nom, o.client_id
               FROM journal_actions j
               LEFT JOIN commandes o ON o.id = j.commande_id
               LEFT JOIN clients c ON c.id = o.client_id
              WHERE ($1::date IS NULL
                     OR (j.cree_le >= $1::date::timestamp AT TIME ZONE 'Europe/Paris'
                         AND j.cree_le < ($1::date + 1)::timestamp AT TIME ZONE 'Europe/Paris'))
                AND ($2::text IS NULL OR j.action = $2)
                AND ($3::text IS NULL
                     OR j.commande_numero ILIKE '%' || $4 || '%' ESCAPE '\\'
                     OR j.commande_id     ILIKE '%' || $4 || '%' ESCAPE '\\')
              ORDER BY j.cree_le DESC, j.id DESC
              LIMIT $5`,
            [date, action, numero, echapperLike(numero ?? ''), LIMITE_JOURNAL]
        );
        res.json({ actions: rows, tronque: rows.length >= LIMITE_JOURNAL });
    } catch (err) {
        console.error('[journal] lecture impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/historique?date=&type=&numero=
 *
 * L'ONGLET HISTORIQUE COMPLET (partie 2.7, 29/09/2026) : le journal des
 * actions de Jay sur les commandes (journal_actions, comme /api/journal)
 * ET tout ce qui s'est passe au SAV — appels entrants, sortants, manques
 * (avec l'issue de qualification), SMS recus et envoyes, mails traites et
 * envoyes, taches faites. Cinq sources, lues chacune avec le meme filtre de
 * jour, assemblees en JS dans une forme commune, triees par date.
 *
 * `type` : '' (tout) | un code d'ACTIONS_JOURNAL | 'appel' | 'appel_manque'
 *          | 'sms' | 'mail' | 'tache'.
 * `numero` : un n° de commande — seules les sources qui en portent un
 *            (journal, taches) repondent ; les autres sont vides.
 *
 * Chaque ligne : { cle, source, cree_le, libelle, ton, detail, commande_id,
 *   commande_numero, client_id, client_nom, numero, utilisateur, action,
 *   motif }. Le front n'a qu'une forme a rendre.
 */
const TYPES_HISTORIQUE = new Set(['appel', 'appel_manque', 'sms', 'mail', 'tache']);

app.get('/api/historique', exigerSession, async (req, res) => {
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date : null;
    const typeDemande = String(req.query.type ?? '');
    const action = ACTIONS_JOURNAL.some((a) => a.valeur === typeDemande) ? typeDemande : null;
    const type = TYPES_HISTORIQUE.has(typeDemande) ? typeDemande : null;
    const numero = numeroSansEspaces(String(req.query.numero ?? '').trim()) || null;
    const motifNumero = echapperLike(numero ?? '');
    // Le meme intervalle de jour (Europe/Paris) pour toutes les sources.
    const fenetre = (col) => `($1::date IS NULL
                     OR (${col} >= $1::date::timestamp AT TIME ZONE 'Europe/Paris'
                         AND ${col} < ($1::date + 1)::timestamp AT TIME ZONE 'Europe/Paris'))`;
    const veut = (s) => (type === null && action === null) || (s === 'action' && action !== null)
        || (s === 'appel' && (type === 'appel' || type === 'appel_manque')) || type === s;
    try {
        const lignes = [];

        if (veut('action')) {
            const { rows } = await pool.query(
                `SELECT j.id, j.utilisateur, j.commande_id, j.commande_numero,
                        j.action, j.motif, j.detail, j.cree_le,
                        c.nom AS client_nom, o.client_id
                   FROM journal_actions j
                   LEFT JOIN commandes o ON o.id = j.commande_id
                   LEFT JOIN clients c ON c.id = o.client_id
                  WHERE ${fenetre('j.cree_le')}
                    AND ($2::text IS NULL OR j.action = $2)
                    AND ($3::text IS NULL
                         OR j.commande_numero ILIKE '%' || $4 || '%' ESCAPE '\\'
                         OR j.commande_id     ILIKE '%' || $4 || '%' ESCAPE '\\')
                  ORDER BY j.cree_le DESC, j.id DESC
                  LIMIT $5`,
                [date, action, numero, motifNumero, LIMITE_JOURNAL]
            );
            for (const j of rows) {
                lignes.push({
                    cle: `j-${j.id}`, source: 'action', cree_le: j.cree_le,
                    libelle: null, ton: null, action: j.action, motif: j.motif, detail: j.detail,
                    commande_id: j.commande_id, commande_numero: j.commande_numero,
                    client_id: j.client_id, client_nom: j.client_nom, numero: null,
                    utilisateur: j.utilisateur,
                });
            }
        }

        if (veut('tache')) {
            const { rows } = await pool.query(
                `SELECT t.id, t.type, t.detail, t.fait_le, t.client_id, t.commande_id,
                        c.nom AS client_nom, COALESCE(c.telephone, t.numero_inconnu) AS numero,
                        o.numero_affiche AS commande_numero,
                        i.qualif_issue, i.qualif_probleme
                   FROM taches t
                   LEFT JOIN clients c ON c.id = t.client_id
                   LEFT JOIN commandes o ON o.id = t.commande_id
                   LEFT JOIN interactions i ON i.id = t.interaction_id
                  WHERE t.statut = 'fait' AND t.fait_le IS NOT NULL
                    AND ${fenetre('t.fait_le')}
                    AND ($2::text IS NULL
                         OR o.numero_affiche ILIKE '%' || $3 || '%' ESCAPE '\\'
                         OR t.commande_id    ILIKE '%' || $3 || '%' ESCAPE '\\')
                  ORDER BY t.fait_le DESC
                  LIMIT $4`,
                [date, numero, motifNumero, LIMITE_JOURNAL]
            );
            for (const t of rows) {
                lignes.push({
                    cle: `t-${t.id}`, source: 'tache', cree_le: t.fait_le,
                    libelle: 'Tâche faite', ton: 'sage', action: null, motif: t.type,
                    detail: [t.detail, t.qualif_issue ? `issue : ${t.qualif_issue}` : null].filter(Boolean).join(' — '),
                    commande_id: t.commande_id, commande_numero: t.commande_numero ?? t.commande_id,
                    client_id: t.client_id, client_nom: t.client_nom, numero: t.numero,
                    utilisateur: UTILISATEUR_SAV,
                });
            }
        }

        // Les sources sans commande : rien a rendre sur un filtre par numero.
        if (numero === null && veut('appel')) {
            // Les appels : interactions (avec la qualification) d'abord, la
            // vue Tasker pour ceux que n8n n'a pas encore ecrits — memes
            // deux sources, meme dedoublonnage que /api/appels.
            const interactions = await pool.query(
                `SELECT i.id, i.type, i.date_interaction, i.duree_sec, i.source_evenement_id,
                        i.client_id, c.nom AS client_nom, COALESCE(c.telephone, i.numero_inconnu) AS numero,
                        i.qualif_issue, i.qualif_probleme, i.qualif_commentaire
                   FROM interactions i
                   LEFT JOIN clients c ON c.id = i.client_id
                  WHERE i.type IN ('appel_entrant', 'appel_sortant', 'appel_manque')
                    AND ${fenetre('i.date_interaction')}
                    AND ($2::text IS NULL OR i.type = 'appel_manque')
                  ORDER BY i.date_interaction DESC
                  LIMIT $3`,
                [date, type === 'appel_manque' ? 'oui' : null, LIMITE_JOURNAL]
            );
            const tasker = await pool.query(
                `SELECT a.appel_id, a.premier_evenement_id, a.numero, a.sens, a.issue, a.t_debut,
                        EXTRACT(EPOCH FROM a.duree)::int AS duree_sec, a.client_id, a.client_nom
                   FROM vue_appels_rattaches a
                  WHERE ${fenetre('a.t_debut')}
                    AND ($2::text IS NULL OR a.issue = 'manque')
                  ORDER BY a.t_debut DESC
                  LIMIT $3`,
                [date, type === 'appel_manque' ? 'oui' : null, LIMITE_JOURNAL]
            );
            const dejaVus = new Set(interactions.rows.filter((i) => i.source_evenement_id !== null)
                .map((i) => String(i.source_evenement_id)));
            const libelleAppel = (t) => (t === 'appel_manque' ? ['Appel manqué', 'red']
                : t === 'appel_sortant' ? ['Appel passé', 'sage'] : ['Appel reçu', 'sage']);
            const duree = (sec) => (Number.isInteger(sec) && sec > 0 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : null);
            for (const i of interactions.rows) {
                const [libelle, ton] = libelleAppel(i.type);
                lignes.push({
                    cle: `i-${i.id}`, source: 'appel', cree_le: i.date_interaction, libelle, ton,
                    action: null, motif: i.qualif_issue,
                    detail: [duree(i.duree_sec), i.qualif_probleme ? `problème : ${i.qualif_probleme}` : null,
                             i.qualif_issue ? `issue : ${i.qualif_issue}` : null, i.qualif_commentaire]
                        .filter(Boolean).join(' — '),
                    commande_id: null, commande_numero: null,
                    client_id: i.client_id, client_nom: i.client_nom, numero: i.numero,
                    utilisateur: i.type === 'appel_sortant' ? UTILISATEUR_SAV : null,
                });
            }
            for (const a of tasker.rows) {
                if (dejaVus.has(String(a.premier_evenement_id))) continue;
                const t = a.issue === 'manque' ? 'appel_manque' : a.sens === 'sortant' ? 'appel_sortant' : 'appel_entrant';
                const [libelle, ton] = libelleAppel(t);
                lignes.push({
                    cle: `a-${a.appel_id}`, source: 'appel', cree_le: a.t_debut, libelle, ton,
                    action: null, motif: null, detail: duree(a.duree_sec),
                    commande_id: null, commande_numero: null,
                    client_id: a.client_id, client_nom: a.client_nom, numero: a.numero,
                    utilisateur: t === 'appel_sortant' ? UTILISATEUR_SAV : null,
                });
            }
        }

        if (numero === null && veut('sms')) {
            const { rows } = await pool.query(
                `SELECT 'r' || i.id AS cle, i.date_interaction AS cree_le, 'SMS reçu' AS libelle,
                        i.contenu AS texte, i.client_id, c.nom AS client_nom,
                        COALESCE(c.telephone, i.numero_inconnu) AS numero
                   FROM interactions i
                   LEFT JOIN clients c ON c.id = i.client_id
                  WHERE i.type = 'sms_recu' AND ${fenetre('i.date_interaction')}
                 UNION ALL
                 SELECT 'e' || s.id, COALESCE(s.envoye_le, s.cree_le),
                        CASE WHEN s.envoye_le IS NULL THEN 'SMS en attente' ELSE 'SMS envoyé' END,
                        s.texte, c.id, c.nom, s.numero
                   FROM sms_sortants s
                   LEFT JOIN LATERAL (SELECT c.id, c.nom FROM clients c WHERE c.telephone = s.numero LIMIT 1) c ON true
                  WHERE ${fenetre('COALESCE(s.envoye_le, s.cree_le)')}
                 ORDER BY cree_le DESC
                 LIMIT $2`,
                [date, LIMITE_JOURNAL]
            );
            for (const r of rows) {
                lignes.push({
                    cle: `s-${r.cle}`, source: 'sms', cree_le: r.cree_le, libelle: r.libelle,
                    ton: r.libelle === 'SMS reçu' ? 'blue' : 'ink', action: null, motif: null,
                    detail: r.texte, commande_id: null, commande_numero: null,
                    client_id: r.client_id, client_nom: r.client_nom, numero: r.numero,
                    utilisateur: r.libelle === 'SMS reçu' ? null : UTILISATEUR_SAV,
                });
            }
        }

        if (numero === null && veut('mail')) {
            const { rows } = await pool.query(
                `SELECT i.id, i.type, i.date_interaction, i.sujet, i.email_expediteur, i.email_destinataire,
                        i.client_id, c.nom AS client_nom
                   FROM interactions i
                   LEFT JOIN clients c ON c.id = i.client_id
                  WHERE ((i.type = 'mail_recu' AND i.est_traite = true) OR i.type = 'mail_envoye')
                    AND ${fenetre('i.date_interaction')}
                  ORDER BY i.date_interaction DESC
                  LIMIT $2`,
                [date, LIMITE_JOURNAL]
            );
            for (const m of rows) {
                const recu = m.type === 'mail_recu';
                lignes.push({
                    cle: `m-${m.id}`, source: 'mail', cree_le: m.date_interaction,
                    libelle: recu ? 'Mail traité' : 'Mail envoyé', ton: recu ? 'sage' : 'ink',
                    action: null, motif: null,
                    detail: [m.sujet, recu ? m.email_expediteur : m.email_destinataire].filter(Boolean).join(' — '),
                    commande_id: null, commande_numero: null,
                    client_id: m.client_id, client_nom: m.client_nom, numero: null,
                    utilisateur: recu ? null : UTILISATEUR_SAV,
                });
            }
        }

        lignes.sort((x, y) => new Date(y.cree_le) - new Date(x.cree_le));
        const rendues = lignes.slice(0, LIMITE_JOURNAL);
        res.json({ evenements: rendues, tronque: lignes.length > LIMITE_JOURNAL });
    } catch (err) {
        console.error('[historique] lecture impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

// =====================================================================
// MODIFIER LA COMMANDE — onglet Commandes. Redefini le 27/09/2026.
// =====================================================================
//
// CE QUE « MODIFIER » VEUT DIRE DEPUIS LE 27/09/2026
//   Jay dit ce qu'il faut AJOUTER (ajout, echantillon, echange) ou
//   ENLEVER (annulation) dans le colis, produit par produit, au
//   catalogue. Le CRM en fait, en une fois :
//     a. la note generee, ajoutee a customer_note WooCommerce
//        (crm-commande-modifier) — c'est le preparateur qui la lit ;
//     b. les mouvements Stock SAV, ecrits directement (mouvements_sav +
//        webhook crm-stock-mouvement), exportee ou non : les lignes Woo
//        ne changent plus, l'export comptera toujours la commande
//        d'origine, donc chaque ecart doit etre dans le stock ;
//     c. notes_commande + journal_actions ;
//     d. RIEN dans lignes_commande.
//   AUCUNE LIGNE NE PART VERS WOOCOMMERCE, jamais. Voir le bloc « NOTES DE
//   COMMANDE » plus haut, et DECISIONS-stock.md, D3.
//
// IDEMPOTENCE PAR UUID
//   Le navigateur donne un uuid a chaque saisie et le garde jusqu'au
//   succes complet. Chaque ligne de mouvement en derive le sien
//   (uuidDerive) : un nouvel essai retrouve ce qui est deja en base, ne
//   reecrit rien, et ne refait que ce qui a echoue — la note Woo si
//   woo_ok est faux, les lignes stock en echec. Rien n'est compte deux
//   fois, rien n'est silencieux.

/**
 * Le catalogue, lu sur la boutique. Detail dans catalogue-boutique.js.
 *
 * Rend une Map : nom normalise -> { nom, product_id, poids: Map(g -> variation_id) }
 */
const lireCatalogue = () => catalogueBoutique(URL_BOUTIQUE);

/**
 * GET /api/produits — les varietes et leurs paliers, pour la recherche du
 * panneau. Lecture seule.
 *
 * AUCUN PRIX N'EST RENDU, et aucun identifiant non plus. L'appli n'a
 * besoin que des grammages : ils lui suffisent pour composer, pour dire
 * ce qui est faisable, et pour griser Valider. Les `variation_id` sont
 * resolus cote serveur au moment de la validation — le navigateur n'a
 * aucune raison de les connaitre, et un identifiant qui ne circule pas
 * est un identifiant qui ne peut pas etre bricole.
 */
app.get('/api/produits', exigerSession, async (req, res) => {
    try {
        const varietes = await lireCatalogue();
        res.json({
            produits: [...varietes.values()]
                .map((v) => ({
                    variete: v.nom,
                    poids: [...v.poids.keys()].sort((a, b) => a - b),
                }))
                .sort((a, b) => a.variete.localeCompare(b.variete, 'fr')),
        });
    } catch (err) {
        console.error('[produits] catalogue boutique illisible :', err.message);
        res.status(503).json({ erreur: 'catalogue indisponible' });
    }
});


// Ce que le panneau peut demander. Les codes sont ceux de
// mouvements-stock.js ; « Renvoi colis perdu » et « Retour revendable »
// restent dans l'onglet Stock SAV.
const MOTIFS_AJOUT = new Set(['cadeau_ajout', 'echantillon', 'echange_envoi']);
const MOTIF_RETRAIT = 'annulation_export';
const QUANTITE_MAX_LIGNE = 20;
const GRAMMES_LIBRES_MAX = 500;   // un poids libre tape a la main (partie 1.1)
const LIMITE_COMMENTAIRE_NOTE = 1_000;
// Une note client EFFACEE par le crayon : notes_commande.texte ne peut pas
// etre vide (CHECK, migration 020), ce marqueur tient la place.
const NOTE_CLIENT_VIDE = '(vide)';
const FORME_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * L'uuid d'une ligne de mouvement, derive de l'uuid de la saisie et du
 * rang de la ligne (forme v5 : sha1, version 5, variante RFC 4122). Le
 * meme couple donne toujours le meme uuid : c'est ce qui rend un nouvel
 * essai inoffensif, ici comme dans la base Stock (D12).
 */
function uuidDerive(base, rang) {
    const h = createHash('sha1').update(`${String(base).toLowerCase()}:${rang}`).digest('hex');
    const v = h.slice(0, 12) + '5' + h.slice(13, 16)
        + ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16) + h.slice(17, 20)
        + h.slice(20, 32);
    return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`;
}

/**
 * Une ligne nee d'une saisie du panneau Modifier (ou d'un renvoi, d'un
 * retour) porte un uuid DERIVE, version 5 (uuidDerive). Une saisie manuelle
 * de l'onglet Stock SAV laisse la base poser un uuid aleatoire (version 4).
 * Le chiffre de version est le 15e caractere de la forme texte.
 */
function estUuidDerive(uuid) {
    return String(uuid ?? '').charAt(14) === '5';
}

/**
 * Une ligne de stock depuis le catalogue : { variete, grammage, quantite,
 * hors_catalogue }. Rend { ok: true, ligne } ou { ok: false, erreur }.
 * Partagee par le panneau « Modifier » et l'onglet Stock SAV : une seule
 * facon de refuser une variete inconnue ou un palier qui n'existe pas.
 *
 * HORS CATALOGUE, accepte avec le drapeau `hors_catalogue` (Stock SAV,
 * D17). Le panneau Modifier ne passe plus par ici pour un RETRAIT
 * (12/11/2026) : il lit la ligne de commande (lignesARetirer).
 */
function preparerLigneCatalogue(catalogue, { variete, grammage, quantite = 1, hors_catalogue = false, libre = false }) {
    const nom = typeof variete === 'string' ? variete.trim() : '';
    if (nom.length === 0) return { ok: false, erreur: 'variété manquante' };
    if (typeof grammage === 'number' && !Number.isInteger(grammage)) return { ok: false, erreur: `${nom} : grammes entiers` };
    const entree = catalogue?.get(normaliserNom(nom)) ?? null;
    if (!entree) {
        if (hors_catalogue !== true) return { ok: false, erreur: `variété inconnue : ${nom}` };
        const grammes = grammesLigne(grammage, quantite);
        if (grammes === null) return { ok: false, erreur: `quantité ou grammage invalide pour ${nom}` };
        return { ok: true, ligne: { variete: nom, produit: nommerProduit(nom, grammage),
                                    product_id: null, variation_id: null, grammage, quantite, grammes } };
    }
    // POIDS LIBRE (partie 1.1, 29/09/2026) : « 3 g de GELATO », hors des
    // paliers du site. La base Stock rattache une ligne a sa VARIETE
    // (vue_stock somme par `variete`), pas a une variation : product_id
    // de la variete, variation_id NULL, grammage = les grammes tapes.
    if (libre === true) {
        const grammes = grammesLigne(grammage, quantite);
        if (grammes === null) return { ok: false, erreur: `poids invalide pour ${entree.nom}` };
        return { ok: true, ligne: { variete: entree.nom, produit: nommerProduit(entree.nom, grammage),
                                    product_id: entree.product_id, variation_id: null,
                                    grammage, quantite, grammes } };
    }
    if (!entree.poids.has(grammage)) {
        return { ok: false, erreur: `${grammage} g n'existe pas pour ${entree.nom}, cette variété existe `
            + `en ${[...entree.poids.keys()].sort((a, b) => a - b).join(', ')} g.` };
    }
    const grammes = grammesLigne(grammage, quantite);
    if (grammes === null) return { ok: false, erreur: `quantité invalide pour ${entree.nom}` };
    return { ok: true, ligne: { variete: entree.nom, produit: nommerProduit(entree.nom, grammage),
                                product_id: entree.product_id, variation_id: entree.poids.get(grammage),
                                grammage, quantite, grammes } };
}

/**
 * Les retraits d'une saisie du panneau, rattaches chacun a SA ligne de
 * commande (12/11/2026). `lignesCommande` : avant.lignes ({ ligne_id,
 * produit, quantite }). Complete EN PLACE chaque retrait (ligne_id,
 * variete, grammage, produit, cadeau) et rend { ok } ou { ok: false, erreur }.
 *
 * Aucun catalogue ici : la ligne dit ce qui est dans le colis. Le seul
 * controle est celui de la commande elle-meme : la ligne existe, et on
 * n'en retire pas plus que sa quantite (toutes saisies de cet envoi
 * confondues).
 */
function lignesARetirer(lignesCommande, lignes) {
    const commande = (lignesCommande ?? []).map((lc) => ({
        ligne_id: lc.ligne_id, produit: lc.produit,
        quantite: Number.isInteger(lc.quantite) && lc.quantite > 0 ? lc.quantite : 1,
        ...ligneARetirer(lc.produit),
    }));
    const demandees = new Map();      // ligne_id -> quantite deja retiree dans cette saisie
    const reste = (lc) => lc.quantite - (demandees.get(lc.ligne_id) ?? 0);
    for (const l of lignes) {
        if (l.action !== 'enlever') continue;
        let src;
        if (l.ligne_id !== undefined && l.ligne_id !== null) {
            src = commande.find((lc) => lc.ligne_id === l.ligne_id);
            if (!src) return { ok: false, erreur: 'Ce produit n’est pas (ou plus) dans la commande : rechargez la page.' };
        } else {
            // Ancienne forme (onglet ouvert avant la mise a jour).
            src = commande.find((lc) => lc.grammage === l.grammage && cleNom(lc.variete) === cleNom(l.variete)
                && reste(lc) >= l.quantite);
            if (!src) {
                // Sans poids, rien ne part au stock : la note seule, comme avant.
                if (l.grammage === null) continue;
                return { ok: false, erreur: `${l.variete} ${l.grammage} g n’est pas dans la commande : rechargez la page.` };
            }
        }
        if (l.quantite > reste(src)) {
            return { ok: false, erreur: `${src.variete} : au plus ${src.quantite} à retirer` };
        }
        demandees.set(src.ligne_id, (demandees.get(src.ligne_id) ?? 0) + l.quantite);
        Object.assign(l, { ligne_id: src.ligne_id, variete: src.variete, grammage: src.grammage,
                           produit: src.produit, cadeau: src.cadeau });
    }
    return { ok: true };
}

/**
 * La ligne de stock d'une ligne SURE (un retrait du panneau, une ligne de
 * renvoi / retour venue de la commande ou deja enregistree) : la variete
 * et le grammage tels quels. Le catalogue (peut etre null) ne fournit que
 * le nom de la variete au stock et ses identifiants s'il les connait ;
 * un palier qu'il ne vend pas (cadeau 2 g), ou un poids libre, donne
 * variation_id null, comme une ligne « depuis la commande » de Stock SAV.
 * Ne refuse jamais.
 */
function ligneStockConnue(catalogue, { variete, grammage, quantite }, { libre = false } = {}) {
    const entree = catalogue?.get(normaliserNom(variete)) ?? null;
    const nom = entree?.nom ?? variete;
    return { variete: nom, produit: nommerProduit(nom, grammage),
             product_id: entree?.product_id ?? null,
             variation_id: libre ? null : (entree?.poids.get(grammage) ?? null),
             grammage, quantite, grammes: grammesLigne(grammage, quantite) };
}
const ligneStockRetrait = (catalogue, l) => ligneStockConnue(catalogue, l);

/**
 * Un resolveur « nom tape -> nom du catalogue » (casse et accents
 * ignores), pour normaliserNoteClient. Catalogue injoignable : rend
 * toujours null, le nom tape reste tel quel — la note n'attend pas Woo.
 */
async function resolveurCatalogue() {
    try {
        const catalogue = await lireCatalogue();
        const parCle = new Map([...catalogue.values()].map((e) => [cleNom(e.nom), e.nom]));
        return (nom) => parCle.get(cleNom(nom)) ?? null;
    } catch {
        return () => null;
    }
}

/**
 * POST /api/commandes/:id/modifier
 *
 * Corps :
 *   {
 *     uuid: '...',                       // l'identifiant de la saisie, garde par le navigateur
 *     lignes: [
 *       { action: 'ajouter', motif: 'cadeau_ajout' | 'echantillon' | 'echange_envoi',
 *         variete: 'WHITE WIDOW V3', grammage: 10, quantite: 1 },
 *       { action: 'enlever', ligne_id: 8412, quantite: 1 },  // lignes_commande.id
 *     ],
 *     commentaire: 'facultatif'
 *   }
 *
 * UN RETRAIT DESIGNE UNE LIGNE DE LA COMMANDE (12/11/2026, commande
 * 46 14 33 : « 2 g n'existe pas pour AMNESIA HAZE » sur un cadeau). La
 * variete, le grammage et la quantite viennent de CETTE ligne
 * (lignes_commande, telle que WooCommerce l'a envoyee), jamais d'une
 * recherche au catalogue : un cadeau a un grammage que la boutique ne
 * vend pas, ou un nom different, et doit pouvoir s'enlever quand meme.
 * Le catalogue ne sert au retrait qu'a poser product_id / variation_id
 * quand il les connait (best effort, comme Stock SAV « depuis la
 * commande »). Le controle « ce palier existe » reste pour les AJOUTS.
 * Ancienne forme { action: 'enlever', variete, grammage } (un onglet
 * ouvert avant la mise a jour) : retrouvee dans les lignes de la
 * commande par variete + grammage, refusee si elle n'y est pas.
 *
 * Rend { ok, deja, note: { id, texte, woo_ok, woo_erreur }, mouvements,
 *        commande } — 200 MEME si Woo ou le stock a echoue : la base est
 * ecrite, l'ecran montre ce qui manque, et « Réessayer » (meme uuid) ne
 * refait que ce qui a echoue.
 */
app.post('/api/commandes/:id/modifier', exigerSession, express.json({ limit: '32kb' }), async (req, res) => {
    const commandeId = idCommandeDe(req);
    if (!commandeId) return res.status(400).json({ erreur: 'commande invalide' });
    const corps = req.body ?? {};
    const uuid = typeof corps.uuid === 'string' && FORME_UUID.test(corps.uuid) ? corps.uuid.toLowerCase() : null;
    if (!uuid) return res.status(400).json({ erreur: 'identifiant de saisie manquant' });
    const brutes = Array.isArray(corps.lignes) ? corps.lignes : [];
    if (brutes.length > LIMITE_LIGNES_MODIFICATION) return res.status(400).json({ erreur: 'trop de lignes' });
    const commentaire = typeof corps.commentaire === 'string'
        ? corps.commentaire.trim().slice(0, LIMITE_COMMENTAIRE_NOTE) : '';
    if (brutes.length === 0 && commentaire.length === 0) {
        return res.status(400).json({ erreur: 'rien à enregistrer' });
    }

    // --- La forme, avant tout -------------------------------------------
    const lignes = [];
    for (const l of brutes) {
        const action = l?.action === 'enlever' ? 'enlever' : l?.action === 'ajouter' ? 'ajouter' : null;
        if (!action) return res.status(400).json({ erreur: 'action inconnue' });
        const motif = action === 'enlever' ? MOTIF_RETRAIT : String(l?.motif ?? '');
        if (action === 'ajouter' && !MOTIFS_AJOUT.has(motif)) {
            return res.status(400).json({ erreur: 'motif inconnu' });
        }
        // Un retrait par ligne de commande : l'id suffit, le reste est lu
        // dans la ligne plus bas (lignesARetirer).
        if (action === 'enlever' && l?.ligne_id !== undefined && l?.ligne_id !== null) {
            if (!Number.isInteger(l.ligne_id) || l.ligne_id <= 0) {
                return res.status(400).json({ erreur: 'ligne de commande invalide' });
            }
            const q = l?.quantite ?? 1;
            if (!Number.isInteger(q) || q < 1 || q > QUANTITE_MAX_LIGNE) {
                return res.status(400).json({ erreur: 'quantité invalide pour le produit à retirer' });
            }
            lignes.push({ action, motif, ligne_id: l.ligne_id, variete: null, grammage: null, quantite: q, libre: false });
            continue;
        }
        const variete = typeof l?.variete === 'string' ? l.variete.trim() : '';
        if (variete.length === 0) return res.status(400).json({ erreur: 'variété manquante' });
        const quantite = l?.quantite ?? 1;
        if (!Number.isInteger(quantite) || quantite < 1 || quantite > QUANTITE_MAX_LIGNE) {
            return res.status(400).json({ erreur: `quantité invalide pour ${variete}` });
        }
        const grammage = l?.grammage === null || l?.grammage === undefined ? null : l.grammage;
        // GRAMMES ENTIERS UNIQUEMENT (Saad, 30/09) : 2,5 g est refuse, pas arrondi.
        if (grammage !== null && (typeof grammage !== 'number' || !Number.isInteger(grammage))) {
            return res.status(400).json({ erreur: `${variete} : grammes entiers` });
        }
        if (grammage !== null && grammage <= 0) {
            return res.status(400).json({ erreur: `grammage invalide pour ${variete}` });
        }
        // Sans poids (grinder, box) : on ne peut que l'ENLEVER, et ca ne
        // fait pas de mouvement de stock — la note seule.
        if (grammage === null && action === 'ajouter') {
            return res.status(400).json({ erreur: `${variete} : un ajout se fait au catalogue, avec un poids` });
        }
        // Poids libre (partie 1.1) : un ajout hors des paliers du site.
        const libre = action === 'ajouter' && l?.libre === true;
        if (libre && grammage > GRAMMES_LIBRES_MAX) {
            return res.status(400).json({ erreur: `${variete} : poids libre au plus ${GRAMMES_LIBRES_MAX} g` });
        }
        lignes.push({ action, motif, variete, grammage, quantite, libre });
    }

    try {
        // --- La regle stock / statut (partie 0) --------------------------
        // Non validee ou en attente : la note seule. Le serveur le refuse
        // meme si l'ecran l'a propose. Le code CRM est fige sur la note.
        const avant = await lireCommandeEnrichie(commandeId);
        if (!avant) return res.status(404).json({ erreur: 'commande introuvable' });
        const codeCrm = avant.crm.code;
        // 25/10/2026 (Karol) : en attente ou non validee, les produits
        // ajoutes / enleves vont DANS LA NOTE, sans aucun mouvement de
        // stock. Quand la commande devient payee, l'alerte « note a
        // reporter » de Stock SAV dit de reporter les gestes en stock.
        const noteSeule = !stockAutorise(codeCrm);

        // --- Les retraits : chacun sur SA ligne de commande --------------
        const retraits = lignesARetirer(avant.lignes, lignes);
        if (!retraits.ok) return res.status(400).json({ erreur: retraits.erreur });

        // --- Les lignes de stock ----------------------------------------
        // Un AJOUT passe au catalogue (variete connue, palier ou poids
        // libre) : le catalogue doit repondre. Un RETRAIT n'en a pas
        // besoin : il ne lui demande que ses identifiants, s'il les a.
        const catalogue = lignes.some((l) => l.action === 'ajouter')
            ? await lireCatalogue()
            : (!noteSeule && lignes.some((l) => l.grammage !== null)
                ? await lireCatalogue().catch((err) => {
                    console.error('[commandes] catalogue injoignable, retrait sans identifiants boutique :', err.message);
                    return null;
                })
                : null);
        const aEcrire = [];
        const pourNote = [];
        for (const l of lignes) {
            if (l.grammage === null) { pourNote.push(l); continue; }
            if (l.action === 'enlever') {
                if (!noteSeule) aEcrire.push({ type: l.motif, uuid: uuidDerive(uuid, aEcrire.length), ...ligneStockRetrait(catalogue, l) });
                pourNote.push(l);    // la note dit la ligne telle qu'elle est dans la commande
                continue;
            }
            const p = preparerLigneCatalogue(catalogue, {
                variete: l.variete, grammage: l.grammage, quantite: l.quantite, libre: l.libre,
            });
            if (!p.ok) return res.status(400).json({ erreur: p.erreur });
            if (!noteSeule) aEcrire.push({ type: l.motif, uuid: uuidDerive(uuid, aEcrire.length), ...p.ligne });
            pourNote.push({ ...l, variete: p.ligne.variete });
        }
        const note = redigerNoteModification(pourNote, commentaire);

        // --- Deja enregistre ? (nouvel essai apres un echec) ------------
        let ecrites = [];
        let deja = false;
        if (aEcrire.length > 0) {
            const { rows } = await pool.query(
                `${SQL_MOUVEMENTS_SAV} WHERE m.uuid = ANY($1::uuid[]) ORDER BY m.id`,
                [aEcrire.map((l) => l.uuid)]
            );
            if (rows.length > 0) { deja = true; ecrites = rows; }
            // Une ligne de cette saisie a ete contre-passee depuis (« Retirer »
            // ou « Annuler » dans Stock SAV, 15/10/2026) : renvoyer sa note
            // vers Woo remettrait dans le colis ce que Jay vient d'enlever.
            if (rows.some((r) => r.annule_par_uuid)) {
                return res.status(409).json({ erreur: 'Une ligne de cette saisie a été retirée depuis : '
                    + 'saisie close, rien n’est renvoyé (une ligne de stock en échec se renvoie dans Stock SAV).',
                    saisie_close: true });
            }
        }

        const client = await pool.connect();
        let cmd;
        let noteRow = null;
        try {
            await client.query('BEGIN');
            cmd = await verrouillerCommande(client, commandeId);
            if (!cmd) { await client.query('ROLLBACK'); return res.status(404).json({ erreur: 'commande introuvable' }); }

            // La note existante, sur un nouvel essai (meme texte, meme
            // commande). Une note seule, sans mouvement, se retrouve de la
            // meme facon dans les 24 heures : pas de doublon non plus.
            const { rows: existantes } = await client.query(
                `SELECT * FROM notes_commande
                  WHERE commande_id = $1 AND texte = $2
                    AND ($3::boolean OR cree_le > now() - interval '24 hours')
                  ORDER BY id DESC LIMIT 1`,
                [commandeId, note, deja]
            );
            if (existantes.length > 0 && (deja || aEcrire.length === 0)) {
                deja = true;
                noteRow = existantes[0];
            }

            if (!deja) {
                const { rows } = await client.query(
                    `INSERT INTO notes_commande (commande_id, commande_numero, texte, auteur, mouvement, statut_crm)
                     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
                    [commandeId, cmd.numero_affiche ?? commandeId, note, UTILISATEUR_SAV,
                     aEcrire[0]?.type ?? null, codeCrm]
                );
                noteRow = rows[0];
                await journaliser(client, {
                    commandeId, commandeNumero: cmd.numero_affiche, action: 'note',
                    motif: aEcrire[0]?.type ?? null,
                    detail: note.length > 200 ? `${note.slice(0, 200)}…` : note,
                });
                const reference = cmd.numero_affiche ?? cmd.id;
                for (const l of aEcrire) {
                    const { rows: [{ nextval }] } = await client.query(
                        `SELECT nextval('mouvements_sav_id_seq') AS nextval`
                    );
                    const { rows: inseres } = await client.query(
                        `INSERT INTO mouvements_sav
                                (id, uuid, type, variete, produit, product_id, variation_id,
                                 grammage, quantite, grammes, reference, commande_id,
                                 saisi_par, commentaire)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
                         ON CONFLICT (uuid) DO NOTHING
                         RETURNING *`,
                        [Number(nextval), l.uuid, l.type, l.variete, l.produit, l.product_id,
                         l.variation_id, l.grammage, l.quantite, l.grammes, reference, cmd.id,
                         UTILISATEUR_SAV, commentaire || null]
                    );
                    if (inseres[0]) ecrites.push(inseres[0]);
                }
                // Le journal : une ligne par type de mouvement, comme l'onglet
                // Stock SAV.
                const parType = new Map();
                for (const l of ecrites) {
                    const t = parType.get(l.type) ?? { n: 0, grammes: 0 };
                    t.n += 1; t.grammes += l.grammes ?? 0;
                    parType.set(l.type, t);
                }
                for (const [code, t] of parType) {
                    const sens = typeMouvement(code)?.sens ?? -1;
                    await journaliser(client, {
                        commandeId, commandeNumero: cmd.numero_affiche,
                        action: 'mouvement_stock', motif: code,
                        detail: `${libelleType(code)} : ${t.n} ligne${t.n > 1 ? 's' : ''}, `
                            + `${sens === 1 ? '+' : '−'}${t.grammes} g`
                            + (commentaire ? ` — ${commentaire}` : ''),
                    });
                }
            }
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('[commandes] modification impossible :', err.message);
            return res.status(503).json({ erreur: 'La saisie n’a pas pu être enregistrée. Votre saisie est conservée.' });
        } finally {
            client.release();
        }

        // --- WooCommerce : la note, et rien d'autre ----------------------
        let wooOk = noteRow?.woo_ok === true;
        let wooErreur = noteRow?.woo_erreur ?? null;
        if (noteRow && !wooOk) {
            const woo = await envoyerNoteWoo(cmd, note);
            wooOk = woo.ok; wooErreur = woo.erreur;
            if (!woo.ok) console.error('[commandes] note non reflétée dans WooCommerce :', woo.erreur);
            try {
                await pool.query(`UPDATE notes_commande SET woo_ok = $2, woo_erreur = $3 WHERE id = $1`,
                    [noteRow.id, woo.ok, woo.erreur]);
            } catch (err) {
                console.error('[commandes] etat woo de la note non enregistre :', err.message);
            }
        }

        // --- Le stock : ligne par ligne, celles qui ne sont pas parties --
        const resultats = [];
        for (const l of ecrites) {
            resultats.push(l.envoi_statut === 'envoye' ? l : await envoyerEtNoter(l));
        }

        res.json({
            ok: true,
            deja,
            note: noteRow ? { id: noteRow.id, texte: noteRow.texte, woo_ok: wooOk, woo_erreur: wooErreur } : null,
            mouvements: resultats.map((m) => presenterMouvement(m)),
            commande: await lireCommandeEnrichie(commandeId),
        });
    } catch (err) {
        console.error('[commandes] modification impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * PUT /api/commandes/:id/note-client { texte } — le crayon du rectangle
 * « Note client » (partie 1.2, 29/09/2026) : customer_note WooCommerce
 * est REMPLACEE par `texte`. La seule ecriture Woo autorisee ; aucun
 * effet stock ; aucune ligne, aucun total.
 *
 * WOO D'ABORD, la trace ensuite : sans reflet Woo, rien n'a change, on ne
 * trace rien et on le dit (502). Avec : une note genre 'remplacement'
 * (texte = apres, avant = avant) + une ligne de journal, motif
 * note_client. Rend { ok, note, commande } — la commande enrichie AVEC sa
 * livraison, pour que la carte se mette a jour sans attendre le webhook.
 */
app.put('/api/commandes/:id/note-client', exigerSession, express.json({ limit: '16kb' }), async (req, res) => {
    const commandeId = idCommandeDe(req);
    if (!commandeId) return res.status(400).json({ erreur: 'commande invalide' });
    const brut = typeof req.body?.texte === 'string' ? req.body.texte.trim().slice(0, LIMITE_COMMENTAIRE_NOTE) : null;
    if (brut === null) return res.status(400).json({ erreur: 'texte manquant' });
    try {
        const cmd = await lireCommandeEnrichie(commandeId);
        if (!cmd) return res.status(404).json({ erreur: 'commande introuvable' });
        // LE FORMAT DES LIGNES PRODUIT (30/09/2026, Saad) : chaque ligne qui
        // commence par un verbe et que le crayon sait lire est remise au
        // format exact de redigerNoteModification, nom du catalogue s'il est
        // reconnu ; une ligne qu'il ne sait pas lire passe TELLE QUELLE
        // (07/10/2026, Karol — plus de blocage). Le catalogue est un confort
        // (le nom exact), pas une condition.
        const resoudre = await resolveurCatalogue();
        const norm = normaliserNoteClient(brut, resoudre);
        if (norm.ignorees?.length) console.log('[commandes] note client : lignes laissees telles quelles —', norm.ignorees.join(' · '));
        const texte = norm.texte;
        const avant = (await detailsLivraison([commandeId])).get(commandeId)?.note_client ?? '';
        if (texte === avant) return res.json({ ok: true, deja: true, note: null, commande: cmd });

        const woo = await envoyerNoteWoo(cmd, texte, { mode: 'remplacer' });
        if (!woo.ok) {
            console.error('[commandes] note client non remplacée dans WooCommerce :', woo.erreur);
            return res.status(502).json({ erreur: `Note client inchangée (WooCommerce : ${woo.erreur}).` });
        }

        const client = await pool.connect();
        let noteRow;
        try {
            await client.query('BEGIN');
            const { rows } = await client.query(
                `INSERT INTO notes_commande
                        (commande_id, commande_numero, texte, auteur, statut_crm, genre, avant, woo_ok)
                 VALUES ($1, $2, $3, $4, $5, 'remplacement', $6, true) RETURNING *`,
                [commandeId, cmd.numero_affiche ?? commandeId, texte || NOTE_CLIENT_VIDE, UTILISATEUR_SAV, cmd.crm.code, avant]
            );
            noteRow = rows[0];
            const court = (s) => (s.length > 120 ? `${s.slice(0, 120)}…` : s);
            await journaliser(client, {
                commandeId, commandeNumero: cmd.numero_affiche, action: 'note', motif: 'note_client',
                detail: `Note client remplacée : « ${court(avant)} » → « ${court(texte)} »`,
            });
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            // Woo est a jour, la trace manque : on le dit, on ne cache rien.
            console.error('[commandes] trace du remplacement de note non ecrite :', err.message);
            return res.status(503).json({ erreur: 'Note client remplacée dans WooCommerce, mais la trace n’a pas pu être écrite.' });
        } finally {
            client.release();
        }
        const commande = await lireCommandeEnrichie(commandeId);
        commande.livraison = (await detailsLivraison([commandeId])).get(commandeId) ?? null;
        res.json({ ok: true, deja: false, note: { id: noteRow.id, texte, avant }, commande });
    } catch (err) {
        console.error('[commandes] remplacement de la note client impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * POST /api/commandes/:id/retirer-ajout { mouvement_id } (15/10/2026,
 * demande de Jay sur 459149) : un produit AJOUTE depuis le panneau Modifier
 * s'enleve. Deux effets, et toujours rien sur les lignes ni le total Woo :
 *   - la note client perd le segment qui demandait l'ajout, et lui seul
 *     (retirerAjoutDeLaNote) : customer_note est REMPLACEE, comme par le
 *     crayon ;
 *   - le mouvement d'ajout est CONTRE-PASSE (D4) : le stock reprend ses
 *     grammes.
 *
 * LA NOTE DU CRM DOIT ETRE A JOUR. Le CRM connait customer_note par le
 * dernier webhook WooCommerce (detailsLivraison). Juste apres un
 * Enregistrer du panneau, n8n a ajoute la ligne chez Woo mais le webhook
 * n'est pas encore revenu : la copie du CRM ne la porte pas. Retirer a ce
 * moment-la ne trouverait pas le segment et laisserait l'ajout dans Woo
 * (le poste ajouterait le sachet), ou ecraserait la ligne toute neuve.
 * Donc : une note du panneau plus recente que le dernier webhook (et que
 * le dernier remplacement) = 409, « réessayez dans une minute ». Aucun
 * webhook connu (commande purgee a 30 jours) = 409 aussi.
 *
 * UN RETRAIT A LA FOIS PAR COMMANDE : la commande est verrouillee (FOR
 * UPDATE) du debut a la fin, appel Woo compris (20 s au plus). Deux
 * retraits ne calculent jamais leur note depuis le meme texte.
 *
 * DANS LA TRANSACTION, dans cet ordre : la contre-passation (non encore
 * validee), puis Woo, puis la trace du remplacement et le journal, puis
 * COMMIT. Woo refuse : ROLLBACK, rien n'a change (502), Jay reessaie. Le
 * segment n'est plus dans une note A JOUR (Jay l'a deja enleve dans
 * WordPress, le cas de 459149) : rien ne part vers Woo, la
 * contre-passation se fait quand meme. Le stock en
 * dernier, apres COMMIT, jamais de rollback ; l'ajout d'abord s'il n'etait
 * jamais arrive au stock (la base Stock refuse la contre-passation d'un
 * uuid qu'elle ne connait pas) ; s'il n'y arrive toujours pas, la
 * contre-passation attend, « Renvoyer » dans Stock SAV.
 *
 * Seuls les ajouts du PANNEAU se retirent ici (uuid derive, estUuidDerive) :
 * une saisie manuelle de l'onglet Stock SAV n'a ecrit aucune note, elle
 * s'annule la-bas.
 *
 * Rend { ok, note: { modifiee, texte, avant }, mouvements, commande } : la
 * commande enrichie AVEC sa livraison, comme le crayon.
 */
app.post('/api/commandes/:id/retirer-ajout', exigerSession, express.json({ limit: '1kb' }), async (req, res) => {
    const commandeId = idCommandeDe(req);
    if (!commandeId) return res.status(400).json({ erreur: 'commande invalide' });
    const mouvementId = req.body?.mouvement_id;
    if (!Number.isInteger(mouvementId) || mouvementId <= 0) {
        return res.status(400).json({ erreur: 'ajout invalide' });
    }
    let client = null;
    let ecritDansWoo = false;
    let ajout;
    let cp;
    let retrait;
    let avant;
    try {
        const cmd = await lireCommandeEnrichie(commandeId);
        if (!cmd) return res.status(404).json({ erreur: 'commande introuvable' });
        client = await pool.connect();
        const refuser = async (statut, erreur) => {
            await client.query('ROLLBACK');
            return res.status(statut).json({ erreur });
        };
        await client.query('BEGIN');
        if (!(await verrouillerCommande(client, commandeId))) return await refuser(404, 'commande introuvable');

        // --- L'ajout, relu sous le verrou --------------------------------
        const { rows } = await client.query(`${SQL_MOUVEMENTS_SAV} WHERE m.id = $1`, [mouvementId]);
        ajout = rows[0];
        if (!ajout || ajout.commande_id !== commandeId || !MOTIFS_AJOUT.has(ajout.type) || !estUuidDerive(ajout.uuid)) {
            return await refuser(404, 'ajout introuvable sur cette commande');
        }
        if (ajout.annule_par_uuid) return await refuser(409, 'Cet ajout est déjà retiré.');

        // --- La note client, a jour : le segment de l'ajout, et lui seul ---
        const etat = await etatNoteClient(commandeId);
        if (!etat.connue) {
            return await refuser(409, 'Note client inconnue du CRM (aucun webhook WooCommerce récent) : '
                + 'corrigez-la dans WordPress, puis « Annuler » la ligne dans Stock SAV.');
        }
        if (!etat.aJour) {
            return await refuser(409, 'La note client n’est pas encore revenue de WooCommerce. Réessayez dans une minute.');
        }
        avant = etat.note;
        retrait = retirerAjoutDeLaNote(avant, { motif: ajout.type, variete: ajout.variete, grammes: ajout.grammes });

        // --- La contre-passation AVANT Woo, dans la transaction : un
        // « Annuler » simultane dans Stock SAV l'emporte ici, avant que la
        // note ne bouge ; un refus de Woo l'efface au ROLLBACK.
        cp = (await contrePasserSaisie(client, { mouvementId, commentaire: 'Ajout retiré (panneau Modifier)' }))[0];
        if (!cp) return await refuser(409, 'Cet ajout est déjà retiré.');

        if (retrait.trouve) {
            const woo = await envoyerNoteWoo(cmd, retrait.texte, { mode: 'remplacer' });
            if (!woo.ok) {
                console.error('[commandes] ajout non retiré de la note client :', woo.erreur);
                return await refuser(502, `Ajout non retiré (WooCommerce : ${woo.erreur}). Réessayez.`);
            }
            ecritDansWoo = true;
            // clock_timestamp() et non now() : now() est l'heure du BEGIN,
            // AVANT l'appel Woo ; un webhook arrive pendant cet appel (il
            // porte encore l'ancienne note) passerait alors devant la trace
            // dans detailsLivraison.
            await client.query(
                `INSERT INTO notes_commande
                        (commande_id, commande_numero, texte, auteur, statut_crm, genre, avant, woo_ok, cree_le)
                 VALUES ($1, $2, $3, $4, $5, 'remplacement', $6, true, clock_timestamp())`,
                [commandeId, cmd.numero_affiche ?? commandeId, retrait.texte || NOTE_CLIENT_VIDE,
                 UTILISATEUR_SAV, cmd.crm.code, avant]
            );
        }

        // --- Le journal ----------------------------------------------------
        const segment = redigerNoteModification([{ action: 'ajouter', motif: ajout.type,
            variete: ajout.variete, grammage: ajout.grammage, quantite: ajout.quantite }]).replace(/\.$/, '');
        await journaliser(client, {
            commandeId, commandeNumero: cmd.numero_affiche, action: 'note', motif: 'ajout_retire',
            detail: `Ajout retiré : ${segment}${retrait.trouve ? '' : ' (déjà absent de la note client)'}`,
        });
        await client.query('COMMIT');
    } catch (err) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        console.error('[commandes] retrait d’ajout impossible :', err.message);
        return res.status(503).json({ erreur: ecritDansWoo
            ? 'Note client corrigée dans WooCommerce, mais le stock n’a pas pu être corrigé. Réessayez.'
            : 'L’ajout n’a pas pu être retiré. Réessayez.' });
    } finally {
        client?.release();
    }

    try {
        // --- Le stock, apres COMMIT ---------------------------------------
        let envoye = cp;
        const ajoutRecu = ajout.envoi_statut === 'envoye' || (await envoyerEtNoter(ajout)).envoi_statut === 'envoye';
        if (ajoutRecu) envoye = await envoyerEtNoter(cp);
        const commande = await lireCommandeEnrichie(commandeId);
        commande.livraison = (await detailsLivraison([commandeId])).get(commandeId) ?? null;
        res.json({
            ok: true,
            note: { modifiee: retrait.trouve, texte: retrait.texte, avant },
            mouvements: [presenterMouvement({ ...envoye, type_annule: ajout.type })],
            commande,
        });
    } catch (err) {
        // La base est ecrite : le retrait est fait, l'etat du stock n'est pas
        // connu (l'envoi a pu ne pas partir). L'ecran le dit.
        console.error('[commandes] retrait d’ajout enregistré, compte rendu impossible :', err.message);
        res.json({ ok: true, stock_a_verifier: true, note: { modifiee: retrait.trouve, texte: retrait.texte, avant },
                   mouvements: [], commande: null });
    }
});

/**
 * Ce que le CRM sait de customer_note, et s'il peut s'y fier pour en
 * retirer un segment. Rend { connue, aJour, note }.
 *   connue  un webhook WooCommerce existe (evenements_woo, purge a 30 jours).
 *   aJour   aucune note du panneau (genre 'ajout', woo_ok vrai ou encore
 *           inconnu) n'est plus recente que le dernier webhook ET que le
 *           dernier remplacement reussi : sinon n8n a ajoute une ligne que
 *           la copie du CRM n'a pas encore.
 */
async function etatNoteClient(commandeId) {
    const livraison = (await detailsLivraison([commandeId])).get(commandeId) ?? null;
    const { rows: [d] } = await pool.query(
        `SELECT (SELECT max(e.recu_le) FROM evenements_woo e WHERE e.commande_woo = $1) AS webhook_le,
                (SELECT max(n.cree_le) FROM notes_commande n
                  WHERE n.commande_id = $1 AND n.genre = 'remplacement' AND n.woo_ok = true) AS remplacement_le,
                (SELECT max(n.cree_le) FROM notes_commande n
                  WHERE n.commande_id = $1 AND n.genre = 'ajout' AND n.woo_ok IS DISTINCT FROM false) AS ajout_le`,
        [commandeId]
    );
    const dates = [d?.webhook_le, d?.remplacement_le].filter(Boolean).map((x) => new Date(x).getTime());
    const reference = dates.length > 0 ? Math.max(...dates) : null;
    const aJour = !d?.ajout_le || (reference !== null && new Date(d.ajout_le).getTime() <= reference);
    return { connue: livraison !== null, aJour, note: livraison?.note_client ?? '' };
}

// =====================================================================
// STOCK SAV — les mouvements de stock, envoyes a la base stock_cbdoo
// =====================================================================
//
// LE PRINCIPE (brief-stock.md, DECISIONS-stock.md)
//   La base Stock ne calcule rien : elle additionne des lignes. Chaque
//   geste de Jay qui touche a la fleur envoie une ligne. LE SAV ENVOIE,
//   IL NE LIT JAMAIS LE STOCK ET NE LE MODIFIE JAMAIS DIRECTEMENT — a une
//   exception pres, l'ecran Mouvements, qui LIT stock_cbdoo pour montrer
//   a Jay que ses lignes sont bien arrivees.
//
// L'ORDRE DES ECRITURES, NON NEGOCIABLE
//   1. mouvements_sav, en transaction, statut en_attente ;
//   2. COMMIT ;
//   3. le webhook n8n, ligne par ligne ;
//   4. UPDATE du statut : envoye, ou echec avec l'erreur.
//   Jamais de rollback apres un echec d'envoi : la saisie de Jay reste
//   visible en echec, avec un bouton « Renvoyer ». Meme regle que les
//   renvois vers le Sheet. Un doublon visible vaut mieux qu'une perte
//   invisible.
//
// L'IDEMPOTENCE
//   L'uuid nait dans mouvements_sav et voyage dans le webhook. Un renvoi
//   porte le MEME uuid. Si la premiere tentative etait passee sans que
//   l'accuse revienne, la base Stock refuse le doublon et n8n repond 409 :
//   le CRM en deduit que la ligne est la-bas et la marque envoyee. Rien ne
//   peut etre compte deux fois.
//
// LES GRAMMES SONT TOUJOURS POSITIFS. Le sens vient du type, et il est
//   pose COTE STOCK par un trigger. Ce serveur ne l'envoie pas.

/** Les colonnes de mouvements_sav rendues a l'ecran, avec le type de la
 *  ligne annulee (pour le sens d'une contre-passation) et l'uuid de la
 *  contre-passation qui annule cette ligne, s'il y en a une. */
const SQL_MOUVEMENTS_SAV = `
    SELECT m.id, m.uuid, m.type, m.variete, m.produit, m.product_id,
           m.variation_id, m.grammage, m.quantite, m.grammes, m.reference,
           m.commande_id, m.saisi_par, m.cree_le, m.annule_uuid, m.commentaire,
           m.envoi_statut, m.envoi_tentatives, m.envoye_le, m.envoi_erreur,
           o.type AS type_annule,
           cp.uuid AS annule_par_uuid
      FROM mouvements_sav m
      LEFT JOIN mouvements_sav o  ON o.uuid = m.annule_uuid
      LEFT JOIN mouvements_sav cp ON cp.annule_uuid = m.uuid`;

/** Le sens d'une ligne locale, pour l'AFFICHAGE seulement. */
function sensLocal(ligne) {
    if (ligne.type === TYPE_CONTRE_PASSATION) {
        const orig = typeMouvement(ligne.type_annule);
        return orig ? -orig.sens : null;
    }
    return typeMouvement(ligne.type)?.sens ?? null;
}

/** La forme rendue au front pour une ligne de mouvements_sav. */
function presenterMouvement(ligne, stock = null) {
    return {
        id: ligne.id,
        uuid: ligne.uuid,
        type: ligne.type,
        type_libelle: libelleType(ligne.type),
        sens: sensLocal(ligne),
        variete: ligne.variete,
        produit: ligne.produit,
        grammage: ligne.grammage,
        quantite: ligne.quantite,
        grammes: ligne.grammes,
        reference: ligne.reference,
        commande_id: ligne.commande_id,
        saisi_par: ligne.saisi_par,
        cree_le: ligne.cree_le,
        commentaire: ligne.commentaire,
        annule_uuid: ligne.annule_uuid,
        annule_par_uuid: ligne.annule_par_uuid ?? null,
        envoi_statut: ligne.envoi_statut,
        envoi_tentatives: ligne.envoi_tentatives,
        envoye_le: ligne.envoye_le,
        envoi_erreur: ligne.envoi_erreur,
        // Ce que la base STOCK en dit, quand on a pu la lire : { id, recu_le }
        // ou null si elle ne connait pas l'uuid.
        stock,
    };
}

/**
 * L'etat d'export d'une commande, lu EN DIRECT chez WooCommerce par le
 * webhook n8n de lecture. Rend { exportee: true | false | null, detail }.
 * null = INCONNU : webhook injoignable, reponse inexploitable, ou meta
 * absente quand CRM_EXPORT_META_ABSENTE vaut 'inconnue'.
 *
 * C'EST LA SEULE FONCTION QUI CONNAIT LE NOM DE LA META. Il est en
 * configuration (CRM_EXPORT_META_CLES) parce qu'il n'a pas pu etre
 * verifie depuis le Mac : voir infra/stock.md pour le relever.
 *
 * Pourquoi pas evenements_woo : rien ne garantit que le plugin d'export
 * declenche un webhook en posant sa meta, et la table est purgee a 30
 * jours. Une lecture au moment du geste de Jay ne se perime pas.
 */
async function lireExportCommande(commandeId) {
    let reponse;
    try {
        const r = await fetch(URL_WEBHOOK_COMMANDE_LIRE, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-crm-secret': SECRET_WEBHOOK_MAIL,
            },
            body: JSON.stringify({ commande_id: String(commandeId) }),
            signal: AbortSignal.timeout(DELAI_WEBHOOK_LECTURE_MS),
        });
        if (!r.ok) throw new Error(`statut ${r.status}`);
        reponse = await r.json();
    } catch (err) {
        console.error("[stock] etat d'export illisible :", err.message);
        return { exportee: null, detail: 'WooCommerce injoignable pour le moment' };
    }
    if (reponse?.ok !== true || typeof reponse.meta !== 'object' || reponse.meta === null) {
        return { exportee: null, detail: 'réponse WooCommerce inexploitable' };
    }
    for (const cle of CLES_META_EXPORT) {
        if (!Object.hasOwn(reponse.meta, cle)) continue;
        const valeur = String(reponse.meta[cle] ?? '').trim().toLowerCase();
        const exportee = ['1', 'yes', 'true', 'oui', 'exported'].includes(valeur);
        return { exportee, detail: `${cle} = ${valeur || '(vide)'}`, meta: cle };
    }
    if (META_EXPORT_ABSENTE === 'non_exportee') {
        return { exportee: false, detail: "aucune meta d'export : pas encore exportée", meta: null };
    }
    return { exportee: null, detail: "aucune meta d'export sur la commande", meta: null };
}

/**
 * Envoie UNE ligne de mouvements_sav au webhook et rend ce que le CRM en
 * retient : { statut: 'envoye' | 'echec', erreur }.
 *
 * 200 -> envoye. 409 doublon -> envoye AUSSI : la ligne est deja dans le
 * stock (DECISIONS-stock.md, D12). Tout le reste -> echec, avec un
 * message que Jay peut lire ; le detail technique reste dans le journal,
 * et le secret n'apparait nulle part.
 */
async function envoyerMouvementStock(ligne) {
    const charge = chargeMouvementStock(ligne);
    let r;
    let corps = null;
    try {
        r = await fetch(URL_WEBHOOK_STOCK, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-crm-secret': SECRET_WEBHOOK_MAIL,
            },
            body: JSON.stringify(charge),
            signal: AbortSignal.timeout(DELAI_WEBHOOK_STOCK_MS),
        });
        corps = await r.json().catch(() => null);
    } catch (err) {
        console.error('[stock] webhook injoignable :', err.message);
        return { statut: 'echec', erreur: 'Base Stock injoignable (n8n ne répond pas).' };
    }
    if (r.ok && corps?.ok === true) return { statut: 'envoye', erreur: null };
    if (r.status === 409 && corps?.doublon === true) {
        return { statut: 'envoye', erreur: null };
    }
    // Un 5xx n'est pas un refus : n8n ou la base est a terre, la ligne
    // n'est pas arrivee, « Renvoyer » suffira. Un 4xx est un refus motive.
    if (r.status >= 500) {
        console.error(`[stock] mouvement ${ligne.uuid} : n8n a repondu ${r.status}`);
        return { statut: 'echec', erreur: `Base Stock indisponible (n8n a répondu ${r.status}). À renvoyer.` };
    }
    const detail = typeof corps?.erreur === 'string' && corps.erreur.length > 0
        ? corps.erreur.slice(0, 200)
        : `statut HTTP ${r.status}`;
    console.error(`[stock] mouvement ${ligne.uuid} refuse :`, detail);
    return { statut: 'echec', erreur: `Refusé par la base Stock : ${detail}` };
}

/**
 * La charge d'UNE ligne de mouvements_sav, telle qu'elle voyage. UNE SEULE
 * forme, deux destinataires : le webhook n8n crm-stock-mouvement (base
 * stock_cbdoo) et le CRM LUMECAV (sav_mouvement, migration 035). Les deux
 * contrats la decrivent champ par champ : ne la change pas pour l'un sans
 * regarder l'autre.
 */
function chargeMouvementStock(ligne) {
    return {
        uuid: ligne.uuid,
        source: 'sav',
        type: ligne.type,
        variete: ligne.variete,
        produit: ligne.produit,
        product_id: ligne.product_id,
        variation_id: ligne.variation_id,
        grammage: ligne.grammage,
        quantite: ligne.quantite,
        grammes: ligne.grammes,
        reference: ligne.reference,
        commande_id: ligne.commande_id,
        saisi_par: ligne.saisi_par,
        saisi_le: ligne.cree_le,
        annule_uuid: ligne.annule_uuid,
        commentaire: ligne.commentaire,
    };
}

/**
 * Envoie une ligne et ecrit le resultat dans mouvements_sav. Rend la ligne
 * relue. L'UPDATE ne touche que l'etat d'envoi.
 */
async function envoyerEtNoter(ligne) {
    const resultat = await envoyerMouvementStock(ligne);
    const { rows } = await pool.query(
        `UPDATE mouvements_sav
            SET envoi_statut = $2,
                envoi_tentatives = envoi_tentatives + 1,
                envoye_le = CASE WHEN $2 = 'envoye' THEN now() ELSE envoye_le END,
                envoi_erreur = $3
          WHERE id = $1
      RETURNING *`,
        [ligne.id, resultat.statut, resultat.erreur]
    );
    return rows[0] ?? ligne;
}

/**
 * Une commande par son numero (numero_affiche ou id WooCommerce), avec
 * ses lignes decoupees en variete / grammage / quantite. Les lignes sans
 * grammage (grinder, feuilles, box sans poids) sont rendues avec
 * grammage null : elles ne sont pas de la fleur, l'ecran ne les propose
 * pas a cocher. Les cadeaux sont de la fleur (D10) : variete sans le
 * paquet-cadeau, `cadeau: true`.
 */
async function lireCommandePourStock(numero) {
    const { rows } = await pool.query(
        `SELECT o.id, o.numero_affiche, o.date_commande, o.statut, o.client_id,
                c.nom AS client_nom,
                COALESCE(
                    (SELECT json_agg(json_build_object('ligne_id', l.id,
                                                       'produit', l.produit,
                                                       'quantite', l.quantite)
                                     ORDER BY l.id)
                       FROM lignes_commande l WHERE l.commande_id = o.id),
                    '[]'::json) AS lignes
           FROM commandes o
           LEFT JOIN clients c ON c.id = o.client_id
          WHERE o.id = $1 OR o.numero_affiche = $1
          ORDER BY o.date_commande DESC
          LIMIT 1`,
        [numero]
    );
    if (rows.length === 0) return null;
    const o = rows[0];
    const lignes = (o.lignes ?? []).map((l) => {
        const d = decouperProduit(l.produit);
        if (!d) {
            return { ligne_id: l.ligne_id, produit: l.produit, quantite: l.quantite,
                     variete: null, grammage: null, grammes: null, cadeau: false };
        }
        const { nom, cadeau } = sansMarqueCadeau(d.variete);
        const quantite = Number.isInteger(l.quantite) && l.quantite > 0 ? l.quantite : 1;
        return { ligne_id: l.ligne_id, produit: l.produit, quantite,
                 variete: nom, grammage: d.grammes,
                 grammes: grammesLigne(d.grammes, quantite), cadeau };
    });
    return { id: o.id, numero_affiche: o.numero_affiche, date_commande: o.date_commande,
             statut: o.statut, client_id: o.client_id, client_nom: o.client_nom, lignes };
}

/** Les identifiants boutique d'une variation, si le catalogue les connait.
 *  Best effort : un catalogue injoignable ne bloque pas une saisie. */
async function identifiantsBoutique(variete, grammage) {
    try {
        const catalogue = await lireCatalogue();
        const entree = catalogue.get(normaliserNom(variete));
        if (!entree) return { product_id: null, variation_id: null };
        return { product_id: entree.product_id,
                 variation_id: entree.poids.get(grammage) ?? null };
    } catch {
        return { product_id: null, variation_id: null };
    }
}

/**
 * GET /api/stock/commande?numero=457118
 *
 * La commande telle que le formulaire Stock la montre : en-tete, client,
 * lignes de fleur, et l'etat d'export. Lecture seule.
 */
app.get('/api/stock/commande', exigerSession, async (req, res) => {
    const numero = numeroSansEspaces(String(req.query.numero ?? '').trim());
    if (numero.length === 0 || numero.length > 40) {
        return res.status(400).json({ erreur: 'numéro de commande invalide' });
    }
    try {
        const commande = await lireCommandePourStock(numero);
        if (commande === null) {
            return res.status(404).json({ erreur: `Commande ${numero} introuvable dans le CRM.` });
        }
        const exportation = await lireExportCommande(commande.id);
        res.json({ commande, export: exportation });
    } catch (err) {
        console.error('[stock] lecture commande impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/commandes/client?numero=457308 — le client d'une commande, par
 * son numero (id WooCommerce ou numero_affiche, avec ou sans espaces).
 *
 * Pour le formulaire Renvois (lot A, 24/09/2026) : quand Jay tape le n° de
 * commande, le nom du client se remplit tout seul. TABLE LOCALE SEULEMENT,
 * aucun webhook — /api/stock/commande fait le meme travail mais interroge
 * aussi WooCommerce pour l'etat d'export (10 s), trop lourd pour une saisie
 * au fil de la frappe.
 *
 * Rend TOUJOURS 200 : { trouvee: false } n'est pas une erreur, c'est une
 * reponse normale pendant la frappe (meme regle que /api/numero). Une
 * commande sans fiche (client_id NULL, FK en ON DELETE SET NULL) est
 * trouvee mais sans client — l'ecran le dit.
 *
 * Declaree APRES /api/commandes/:id/export et AVANT tout eventuel
 * /api/commandes/:id : Express prend la premiere route qui correspond.
 */
app.get('/api/commandes/client', exigerSession, async (req, res) => {
    const numero = numeroSansEspaces(String(req.query.numero ?? '').trim());
    if (numero.length === 0 || numero.length > 40) {
        return res.status(400).json({ erreur: 'numéro de commande invalide' });
    }
    try {
        const { rows } = await pool.query(
            `SELECT o.id, o.numero_affiche, o.date_commande, o.client_id,
                    c.nom AS client_nom
               FROM commandes o
               LEFT JOIN clients c ON c.id = o.client_id
              WHERE o.id = $1 OR o.numero_affiche = $1
              ORDER BY o.date_commande DESC
              LIMIT 1`,
            [numero]
        );
        if (rows.length === 0) return res.json({ trouvee: false, numero });
        const o = rows[0];
        // Les produits de fleur de la commande et son statut CRM (partie 3 :
        // « reprendre les produits de la commande », et la regle stock /
        // statut). Une lecture locale de plus, toujours sans webhook.
        const pourStock = await lireCommandePourStock(o.id);
        const enrichie = await lireCommandeEnrichie(o.id);
        res.json({
            trouvee: true,
            numero,
            commande_id: o.id,
            numero_affiche: o.numero_affiche,
            date_commande: o.date_commande,
            client_id: o.client_id,
            client_nom: o.client_nom,
            lignes: (pourStock?.lignes ?? []).filter((l) => l.grammage !== null)
                .map((l) => ({ variete: l.variete, grammage: l.grammage, quantite: l.quantite })),
            crm: enrichie ? { code: enrichie.crm.code, texte: enrichie.crm.texte, ton: enrichie.crm.ton } : null,
        });
    } catch (err) {
        console.error('[commandes] client par numero impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/stock/mouvements?q=
 *
 * Le carnet de Jay (mouvements_sav, les 300 dernieres lignes), rapproche
 * de la base STOCK par uuid : pour chaque ligne, `stock` dit si
 * stock_cbdoo la connait. Si stock_cbdoo ne repond pas, le carnet est
 * rendu quand meme avec stock_joignable: false — l'ecran le dit.
 * `q` filtre sur la reference, la variete et le produit.
 */
app.get('/api/stock/mouvements', exigerSession, async (req, res) => {
    const q = numeroSansEspaces(String(req.query.q ?? '').trim());
    try {
        const params = [LIMITE_MOUVEMENTS_AFFICHES];
        let ou = '';
        if (q.length > 0) {
            const motif = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
            params.push(motif);
            ou = ` WHERE m.reference ILIKE $2 ESCAPE '\\'
                  OR m.variete ILIKE $2 ESCAPE '\\'
                  OR m.produit ILIKE $2 ESCAPE '\\'`;
        }
        const { rows } = await pool.query(
            `${SQL_MOUVEMENTS_SAV}${ou} ORDER BY m.cree_le DESC, m.id DESC LIMIT $1`,
            params
        );

        // Le rapprochement avec le STOCK, en lecture seule, source = sav.
        let stockJoignable = true;
        const connus = new Map();
        if (rows.length > 0) {
            try {
                const { rows: stock } = await poolStock.query(
                    `SELECT uuid, id, recu_le, sens, grammes_signes
                       FROM vue_mouvements
                      WHERE source = 'sav' AND uuid = ANY($1::uuid[])`,
                    [rows.map((m) => m.uuid)]
                );
                for (const s of stock) connus.set(s.uuid, s);
            } catch (err) {
                console.error('[stock] base stock injoignable :', err.message);
                stockJoignable = false;
            }
        }

        res.json({
            mouvements: rows.map((m) => {
                const s = connus.get(m.uuid);
                return presenterMouvement(m, s
                    ? { id: s.id, recu_le: s.recu_le, sens: s.sens, grammes_signes: s.grammes_signes }
                    : null);
            }),
            stock_joignable: stockJoignable,
            tronque: rows.length >= LIMITE_MOUVEMENTS_AFFICHES,
            utilisateur: UTILISATEUR_SAV,
        });
    } catch (err) {
        console.error('[stock] lecture des mouvements impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * POST /api/stock/mouvements — une saisie, une ou plusieurs lignes.
 *
 * Corps :
 *   {
 *     type: 'echantillon',                   // un des six codes
 *     numero_commande: '457118',             // selon le type : obligatoire, facultatif
 *     commentaire: '...',                    // facultatif
 *     lignes: [
 *       { ligne_id: 8412 },                             // produits: 'commande'
 *       { variete: 'WHITE WIDOW V3', grammage: 4, quantite: 1 }  // produits: 'catalogue'
 *     ]
 *   }
 *
 * Reponse 200 : { ok: true, mouvements: [ ... ] } avec l'etat d'envoi de
 * chaque ligne — 200 MEME si l'envoi a echoue : la saisie est en base,
 * c'est l'accuse qui manque, et l'ecran le montre ligne par ligne.
 */
app.post('/api/stock/mouvements', exigerSession, express.json({ limit: '32kb' }),
    async (req, res) => {

    const corps = req.body ?? {};
    const type = typeMouvement(corps.type);
    if (!type) return res.status(400).json({ erreur: 'type de mouvement inconnu' });

    const lignes = Array.isArray(corps.lignes) ? corps.lignes : null;
    if (!lignes || lignes.length === 0) {
        return res.status(400).json({ erreur: 'aucune ligne à saisir' });
    }
    if (lignes.length > LIMITE_LIGNES_MOUVEMENT) {
        return res.status(400).json({ erreur: 'trop de lignes' });
    }
    const commentaire = typeof corps.commentaire === 'string' && corps.commentaire.trim()
        ? corps.commentaire.trim().slice(0, LONGUEUR_COMMENTAIRE_MAX)
        : null;
    const numero = typeof corps.numero_commande === 'string' ? corps.numero_commande.trim() : '';
    if (numero.length === 0 && type.commande === 'obligatoire') {
        return res.status(400).json({ erreur: `Un n° de commande est obligatoire pour « ${type.court} ».` });
    }

    try {
        // --- La commande, si elle est nommee --------------------------
        let commande = null;
        if (numero.length > 0) {
            commande = await lireCommandePourStock(numero);
            if (commande === null) {
                return res.status(404).json({ erreur: `Commande ${numero} introuvable dans le CRM.` });
            }
            // La regle stock / statut (partie 0) : rien ne sort du stock
            // pour une commande non validee ou en attente. Un retour
            // revendable (+) reste possible : c'est de la fleur qui rentre.
            if (type.code !== 'retour_revendable') {
                const enrichie = await lireCommandeEnrichie(commande.id);
                if (enrichie && !stockAutorise(enrichie.crm.code)) {
                    return res.status(409).json({ erreur: messageNoteSeule(enrichie.crm.code), crm: enrichie.crm });
                }
            }
        }

        // --- Les lignes, dans la forme qui part -----------------------
        // DEUX FORMES, MELANGEABLES : { ligne_id } designe une ligne de la
        // commande (annulation, renvoi, retour : c'est ce colis-la) ;
        // { variete, grammage, quantite } designe un produit du catalogue.
        // La seconde sert aux types « depuis le catalogue » (echantillon,
        // cadeau, echange), ET aux autres pour un produit qui n'est PLUS
        // dans la commande — retire via « Modifier la commande » apres
        // l'export, donc a annuler partiellement (Karol, 23/09/2026).
        const aEcrire = [];
        const parId = new Map((commande?.lignes ?? []).map((l) => [l.ligne_id, l]));
        const vues = new Set();
        let catalogue = null;
        for (const l of lignes) {
            if (l?.ligne_id !== undefined) {
                const id = l.ligne_id;
                if (!commande || !Number.isInteger(id) || !parId.has(id)) {
                    return res.status(400).json({ erreur: 'ligne absente de cette commande' });
                }
                if (vues.has(id)) return res.status(400).json({ erreur: 'ligne cochée deux fois' });
                vues.add(id);
                const src = parId.get(id);
                if (src.grammage === null) {
                    return res.status(400).json({
                        erreur: `« ${src.produit} » n'a pas de grammage : ce n'est pas de la fleur, rien à saisir.`,
                    });
                }
                const ids = await identifiantsBoutique(src.variete, src.grammage);
                aEcrire.push({
                    variete: src.variete, produit: src.produit, ...ids,
                    grammage: src.grammage, quantite: src.quantite, grammes: src.grammes,
                });
            } else {
                if (catalogue === null) catalogue = await lireCatalogue();
                // Meme controle que le panneau « Modifier » (preparerLigneCatalogue) ;
                // hors catalogue seulement avec le drapeau (D17).
                const p = preparerLigneCatalogue(catalogue, {
                    variete: l?.variete, grammage: l?.grammage, quantite: l?.quantite ?? 1,
                    hors_catalogue: l?.hors_catalogue === true, libre: l?.libre === true,
                });
                if (!p.ok) return res.status(400).json({ erreur: p.erreur });
                aEcrire.push(p.ligne);
            }
        }

        // --- L'annulation exige une commande EXPORTEE, confirmee -------
        // Avant l'export, la commande n'a jamais quitte le stock : rien a
        // saisir. Inconnu = refuse aussi : Jay reessaie quand WooCommerce
        // repond, sa saisie reste a l'ecran. DECISIONS-stock.md, D11.
        if (type.code === 'annulation_export') {
            const exportation = await lireExportCommande(commande.id);
            if (exportation.exportee !== true) {
                return res.status(409).json({
                    erreur: exportation.exportee === false
                        ? `La commande ${commande.numero_affiche ?? commande.id} n'est pas exportée : `
                            + 'avant l’export, il n’y a rien à saisir.'
                        : `Impossible de vérifier l’export de la commande (${exportation.detail}). `
                            + 'Réessayez dans un instant, votre saisie est conservée.',
                    export: exportation,
                });
            }
        }

        // --- La base d'abord, en transaction ----------------------------
        const client = await pool.connect();
        let ecrites;
        try {
            await client.query('BEGIN');
            ecrites = [];
            // La reference : le n° de commande, sinon UN ticket pour toute
            // la saisie, numerote d'apres la premiere ligne (D7).
            let reference = commande ? (commande.numero_affiche ?? commande.id) : null;
            for (const l of aEcrire) {
                const { rows: [{ nextval }] } = await client.query(
                    `SELECT nextval('mouvements_sav_id_seq') AS nextval`
                );
                const id = Number(nextval);
                if (reference === null) reference = referenceTicket(id);
                const { rows } = await client.query(
                    `INSERT INTO mouvements_sav
                            (id, type, variete, produit, product_id, variation_id,
                             grammage, quantite, grammes, reference, commande_id,
                             saisi_par, commentaire)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                  RETURNING *`,
                    [id, type.code, l.variete, l.produit, l.product_id, l.variation_id,
                     l.grammage, l.quantite, l.grammes, reference, commande?.id ?? null,
                     UTILISATEUR_SAV, commentaire]
                );
                ecrites.push(rows[0]);
            }
            // Le journal des actions de Jay (lot C5) : un mouvement de stock
            // rattache a une commande y va, dans la meme transaction que les
            // lignes — une saisie sans commande (ticket SAV) n'y est pas.
            if (commande) {
                const grammes = ecrites.reduce((s, l) => s + (l.grammes ?? 0), 0);
                await journaliser(client, {
                    commandeId: commande.id, commandeNumero: commande.numero_affiche,
                    action: 'mouvement_stock', motif: type.code,
                    detail: `${libelleType(type.code)} : ${ecrites.length} ligne${ecrites.length > 1 ? 's' : ''}, `
                        + `${type.sens === 1 ? '+' : '−'}${grammes} g`
                        + (commentaire ? ` — ${commentaire}` : ''),
                });
            }
            await client.query('COMMIT');
        } catch (err) {
            await client.query('ROLLBACK').catch(() => {});
            throw err;
        } finally {
            client.release();
        }

        // --- Le webhook ensuite, ligne par ligne, jamais de rollback ----
        const resultats = [];
        for (const l of ecrites) resultats.push(await envoyerEtNoter(l));

        res.json({ ok: true, mouvements: resultats.map((m) => presenterMouvement(m)) });
    } catch (err) {
        console.error('[stock] saisie impossible :', err.message);
        res.status(503).json({ erreur: 'La saisie n’a pas pu être enregistrée. Votre saisie est conservée.' });
    }
});

/**
 * POST /api/stock/mouvements/:id/renvoyer — une ligne en echec repart,
 * avec le meme uuid. Une ligne deja envoyee n'a rien a renvoyer.
 */
app.post('/api/stock/mouvements/:id/renvoyer', exigerSession, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erreur: 'mouvement invalide' });
    try {
        const { rows } = await pool.query(`SELECT * FROM mouvements_sav WHERE id = $1`, [id]);
        if (rows.length === 0) return res.status(404).json({ erreur: 'mouvement introuvable' });
        if (rows[0].envoi_statut === 'envoye') {
            return res.status(400).json({ erreur: 'Cette ligne est déjà reçue par le stock.' });
        }
        const ligne = await envoyerEtNoter(rows[0]);
        res.json({ ok: true, mouvement: presenterMouvement(ligne) });
    } catch (err) {
        console.error('[stock] renvoi impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * POST /api/stock/mouvements/:id/annuler — la CONTRE-PASSATION.
 *
 * Une nouvelle ligne, type technique contre_passation, annule_uuid = la
 * ligne fautive. La base Stock recopie produit et grammes et pose le sens
 * oppose ; ici on recopie aussi, pour que le carnet se lise sans le
 * stock. Refusee si la ligne n'est pas encore recue (renvoyez-la, ou
 * attendez), si c'est deja une contre-passation, ou si elle est deja
 * contre-passee. DECISIONS-stock.md, D4.
 */
app.post('/api/stock/mouvements/:id/annuler', exigerSession, express.json({ limit: '4kb' }),
    async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ erreur: 'mouvement invalide' });
    const commentaire = typeof req.body?.commentaire === 'string' && req.body.commentaire.trim()
        ? req.body.commentaire.trim().slice(0, LONGUEUR_COMMENTAIRE_MAX)
        : null;
    try {
        const { rows } = await pool.query(
            `${SQL_MOUVEMENTS_SAV} WHERE m.id = $1`, [id]
        );
        if (rows.length === 0) return res.status(404).json({ erreur: 'mouvement introuvable' });
        const orig = rows[0];
        if (orig.type === TYPE_CONTRE_PASSATION) {
            return res.status(409).json({ erreur: 'Une contre-passation ne s’annule pas.' });
        }
        if (orig.annule_par_uuid) {
            return res.status(409).json({ erreur: 'Cette ligne est déjà annulée.' });
        }
        if (orig.envoi_statut !== 'envoye') {
            return res.status(409).json({
                erreur: 'Cette ligne n’est pas encore reçue par le stock : renvoyez-la d’abord, '
                    + 'ou attendez qu’elle le soit.',
            });
        }

        const { rows: nouvelles } = await pool.query(
            `INSERT INTO mouvements_sav
                    (type, variete, produit, product_id, variation_id, grammage, quantite,
                     grammes, reference, commande_id, saisi_par, annule_uuid, commentaire)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
          RETURNING *`,
            [TYPE_CONTRE_PASSATION, orig.variete, orig.produit, orig.product_id,
             orig.variation_id, orig.grammage, orig.quantite, orig.grammes, orig.reference,
             orig.commande_id, UTILISATEUR_SAV, orig.uuid, commentaire]
        );
        const ligne = await envoyerEtNoter(nouvelles[0]);
        res.json({ ok: true, mouvement: presenterMouvement({ ...ligne, type_annule: orig.type }) });
    } catch (err) {
        // L'index unique partiel : deux clics simultanes sur « Annuler ».
        if (err.code === '23505') {
            return res.status(409).json({ erreur: 'Cette ligne est déjà annulée.' });
        }
        console.error('[stock] contre-passation impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

// ---------------------------------------------------------------------
// LES ALERTES STOCK (partie 0, 29/09/2026). Deux cas, calcules a la
// lecture, jamais figes :
//   commande_annulee   la commande a des mouvements SAV non contre-passes
//                      et elle est « Non validée » aujourd'hui (annulee,
//                      remboursee, attente expiree) : la fleur n'est pas
//                      partie, Jay fait « Annuler » (contre-passation).
//                      PAS DE CONTRE-PASSATION AUTOMATIQUE.
//                      Depuis le 12/11/2026, les RETRAITS (+, annulation_export
//                      ecrite par « Enlever ») comptent aussi : un retrait
//                      compense un export qui, commande annulee avant, n'aura
//                      jamais lieu. Les grammes sortis et retires sont donnes
//                      a part, jamais additionnes.
//   note_a_reporter    une note ecrite pendant que la commande etait
//                      « En attente » (note seule, stock inchange), et la
//                      commande est payee depuis, sans mouvement SAV
//                      posterieur a la note : les gestes sont a reporter.
// Une alerte disparait d'elle-meme (tout contre-passe, un mouvement
// apres la note) ou par « Ignorer » (journal, motif ignoree:<cle>). La
// premiere apparition d'une alerte ecrit UNE ligne dans le journal
// (Historique), motif = cle.
// ---------------------------------------------------------------------
const INTERVALLE_ALERTES_STOCK = 15 * 60 * 1000;
const DELAI_PREMIERES_ALERTES_STOCK = 90 * 1000;

async function lireAlertesStock({ journal = true } = {}) {
    const maintenant = new Date();
    // 1. Les commandes qui ont des SORTIES de stock vivantes (types de sens
    //    −1) ou des RETRAITS vivants (annulation_export, +), ni
    //    contre-passation, ni contre-passes. Un retour revendable (+) sur
    //    une commande remboursee est normal, il n'alerte pas.
    const typesSortie = TYPES_MOUVEMENT.filter((t) => t.sens === -1).map((t) => t.code);
    const typesAlerte = [...typesSortie, 'annulation_export'];
    const { rows: vivants } = await pool.query(
        `SELECT m.commande_id, count(*)::int AS n,
                COALESCE(sum(m.grammes) FILTER (WHERE m.type = ANY($2::text[])), 0)::int AS grammes_sortis,
                COALESCE(sum(m.grammes) FILTER (WHERE m.type = 'annulation_export'), 0)::int AS grammes_retires,
                max(m.cree_le) AS dernier_le
           FROM mouvements_sav m
           LEFT JOIN mouvements_sav cp ON cp.annule_uuid = m.uuid
          WHERE m.commande_id IS NOT NULL
            AND m.type = ANY($1::text[]) AND cp.id IS NULL
          GROUP BY m.commande_id`,
        [typesAlerte, typesSortie]
    );
    // 2. Les notes ecrites En attente, sans mouvement SAV apres elles.
    const { rows: notes } = await pool.query(
        `SELECT n.id, n.commande_id, n.texte, n.cree_le
           FROM notes_commande n
          WHERE n.statut_crm = 'en_attente' AND n.commande_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM mouvements_sav m
                             WHERE m.commande_id = n.commande_id AND m.cree_le > n.cree_le)
          ORDER BY n.cree_le`
    );
    // 3. Ce que le journal sait deja : les alertes deja ecrites, les ignorees.
    const { rows: connues } = await pool.query(
        `SELECT motif FROM journal_actions WHERE action = 'alerte_stock'`
    );
    const dejaEcrites = new Set();
    const ignorees = new Set();
    for (const c of connues) {
        const motif = String(c.motif ?? '');
        if (motif.startsWith('ignoree:')) ignorees.add(motif.slice('ignoree:'.length));
        else dejaEcrites.add(motif);
    }

    const ids = [...new Set([...vivants.map((v) => v.commande_id), ...notes.map((n) => n.commande_id)])];
    const commandes = await lireCommandesEnrichies(ids, maintenant);
    const alertes = [];
    for (const v of vivants) {
        const cmd = commandes.get(v.commande_id);
        if (!cmd || cmd.crm.code !== 'non_validee') continue;
        const gestes = [
            v.grammes_sortis > 0 ? `${v.grammes_sortis} g sortis` : null,
            v.grammes_retires > 0 ? `${v.grammes_retires} g retirés` : null,
        ].filter(Boolean).join(', ');
        alertes.push({
            cle: `commande_annulee:${cmd.id}`, motif: 'commande_annulee',
            commande_id: cmd.id, numero_affiche: cmd.numero_affiche ?? cmd.id,
            crm: { code: cmd.crm.code, texte: cmd.crm.texte, ton: cmd.crm.ton, slug: cmd.crm.slug },
            // `grammes` : les sorties seules, comme avant le 12/11 ; les
            // retraits a part.
            mouvements: v.n, grammes: v.grammes_sortis, grammes_retires: v.grammes_retires, le: v.dernier_le,
            detail: `${cmd.crm.texte} (${cmd.crm.slug}) avec ${v.n} mouvement${v.n > 1 ? 's' : ''} SAV (${gestes}) : à contre-passer`,
        });
    }
    for (const n of notes) {
        const cmd = commandes.get(n.commande_id);
        if (!cmd || !stockAutorise(cmd.crm.code)) continue;
        alertes.push({
            cle: `note_a_reporter:${n.id}`, motif: 'note_a_reporter',
            commande_id: cmd.id, numero_affiche: cmd.numero_affiche ?? cmd.id,
            crm: { code: cmd.crm.code, texte: cmd.crm.texte, ton: cmd.crm.ton, slug: cmd.crm.slug },
            note_id: n.id, note_texte: n.texte, le: n.cree_le,
            detail: `Note écrite en attente, commande ${cmd.crm.texte.toLowerCase()} depuis : à reporter en stock — ${n.texte.length > 120 ? `${n.texte.slice(0, 120)}…` : n.texte}`,
        });
    }
    const visibles = alertes.filter((a) => !ignorees.has(a.cle));

    // La premiere apparition va dans l'Historique, une fois.
    if (journal) {
        for (const a of visibles) {
            if (dejaEcrites.has(a.cle)) continue;
            try {
                await pool.query(
                    `INSERT INTO journal_actions (utilisateur, commande_id, commande_numero, action, motif, detail)
                     VALUES ($1, $2, $3, 'alerte_stock', $4, $5)`,
                    [UTILISATEUR_SAV, a.commande_id, a.numero_affiche, a.cle, a.detail]
                );
                dejaEcrites.add(a.cle);
            } catch (err) {
                console.error('[stock] alerte non journalisee :', err.message);
            }
        }
    }
    return visibles;
}

async function signalerAlertesStock() {
    try {
        const alertes = await lireAlertesStock({ journal: true });
        if (alertes.length > 0) console.log(`[stock] ${alertes.length} alerte(s) stock en cours`);
    } catch (err) {
        console.error('[stock] verification des alertes impossible :', err.message);
    }
}

/** GET /api/stock/alertes — les alertes en cours, journalisees au passage. */
app.get('/api/stock/alertes', exigerSession, async (req, res) => {
    try {
        res.json({ alertes: await lireAlertesStock({ journal: true }) });
    } catch (err) {
        console.error('[stock] lecture des alertes impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/** POST /api/stock/alertes/ignorer { cle } — l'alerte ne revient plus. */
app.post('/api/stock/alertes/ignorer', exigerSession, express.json({ limit: '4kb' }), async (req, res) => {
    const cle = typeof req.body?.cle === 'string' ? req.body.cle.trim() : '';
    if (!/^(commande_annulee|note_a_reporter):[A-Za-z0-9_-]{1,64}$/.test(cle)) {
        return res.status(400).json({ erreur: 'alerte inconnue' });
    }
    try {
        const alertes = await lireAlertesStock({ journal: false });
        const a = alertes.find((x) => x.cle === cle);
        if (!a) return res.status(404).json({ erreur: 'alerte inconnue' });
        await pool.query(
            `INSERT INTO journal_actions (utilisateur, commande_id, commande_numero, action, motif, detail)
             VALUES ($1, $2, $3, 'alerte_stock', $4, $5)`,
            [UTILISATEUR_SAV, a.commande_id, a.numero_affiche, `ignoree:${cle}`, 'Alerte ignorée par le SAV']
        );
        res.json({ ok: true });
    } catch (err) {
        console.error('[stock] alerte non ignoree :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/file-du-jour — l'ecran d'accueil de Jay. ETAPE 3.
 *
 * Toutes les taches `a_faire`, avec de quoi decider laquelle traiter en
 * premier. Aucune ecriture : on ouvre la fiche pour agir.
 *
 * DEUX REQUETES, pas une jointure de plus : la file d'un cote, la sante du
 * canal Tasker de l'autre. Elles repondent a deux questions independantes, et
 * la seconde doit arriver MEME si la premiere ne rend rien — c'est tout
 * l'interet, voir plus bas.
 */
app.get('/api/file-du-jour', exigerSession, async (req, res) => {
    try {
        // --- 1. Les taches -----------------------------------------------
        //
        // AUCUN FILTRE DE DATE, et ce n'est pas un oubli : la file affiche
        // toutes les taches `a_faire`, quelle que soit leur anciennete. Le nom
        // « File du jour » vient du cahier des charges et decrit mal ce
        // qu'elle fait — une promesse non tenue ne s'efface pas a minuit.
        // Seule la requete 3, « fait aujourd'hui », est quotidienne.
        //
        // LEFT JOIN : une tache peut n'avoir AUCUN client. taches_check impose
        // seulement qu'un de client_id / numero_inconnu soit renseigne. Ces
        // lignes-la sont des appels manques de gens sans fiche — souvent les
        // plus urgents a rappeler, justement parce qu'on ne sait rien d'eux.
        //
        // Le compte d'appels manques se lit dans vue_appels_tasker et NON dans
        // vue_appels_rattaches : la seconde joint les clients, donc un numero
        // partage par plusieurs fiches y produirait plusieurs lignes pour un
        // meme appel et gonflerait le compte. vue_appels_tasker a exactement
        // une ligne par session d'appel. `issue = 'manque'` implique de toute
        // facon une session terminee.
        //
        // t_debut >= t.cree_le : on compte les appels DEPUIS la creation de la
        // tache, pas depuis toujours. Sinon un client qui appelle souvent
        // trainerait un compteur historique qui ne dirait plus rien de sa
        // journee.
        // nb_commandes alimente le badge de la carte : « Nouveau client » (0),
        // « 1re commande » (1), « N commandes ». NULL quand la tache n'a pas
        // de fiche — le front n'affiche alors AUCUN badge, par decision du
        // retour de demo du 11/08/2026, pas par oubli.
        const taches = await pool.query(
            `SELECT t.id, t.type, t.detail, t.priorite, t.cree_le, t.commande_id,
                    t.client_id, t.numero_inconnu,
                    c.nom AS client_nom, c.ville AS client_ville,
                    COALESCE(c.telephone, t.numero_inconnu) AS numero,
                    -- La tache d'AVIS n'a ni fiche ni numero : c'est le seul
                    -- type de la file dont la ligne dominante ne peut pas
                    -- etre un telephone. Ces trois colonnes lui donnent de
                    -- quoi se rendre — sans elles, la carte afficherait
                    -- « numero inconnu » en 19 px pour un avis Trustpilot.
                    t.avis_id, av.note AS avis_note, av.source AS avis_source,
                    (SELECT count(*)::int
                       FROM vue_appels_tasker a
                      WHERE a.issue = 'manque'
                        AND a.numero = COALESCE(c.telephone, t.numero_inconnu)
                        AND a.t_debut >= t.cree_le) AS nb_appels_manques,
                    CASE WHEN t.client_id IS NULL THEN NULL
                         ELSE (SELECT count(*)::int
                                 FROM commandes cmd
                                WHERE cmd.client_id = t.client_id)
                    END AS nb_commandes
               FROM taches t
               LEFT JOIN clients c ON c.id = t.client_id
               LEFT JOIN avis av ON av.id = t.avis_id
              WHERE t.statut = 'a_faire'
              ORDER BY CASE t.priorite WHEN 'haute' THEN 0 WHEN 'moyenne' THEN 1 ELSE 2 END,
                       nb_appels_manques DESC,
                       t.cree_le
              LIMIT $1`,
            [LIMITE_FILE]
        );

        // --- 2. La sante du canal Tasker ---------------------------------
        //
        // CE BLOC EST LA PARTIE LA PLUS IMPORTANTE DE L'ECRAN, et c'est
        // contre-intuitif puisqu'il ne concerne aucune tache.
        //
        // Une file vide est une bonne nouvelle — sauf si elle est vide parce
        // que le telephone de Jay ne parle plus au serveur. Les deux
        // produisent le MEME ecran serein. Sans ce bloc, une chaine morte
        // depuis trois jours ressemble a une journee calme, et Jay rentre chez
        // lui.
        //
        // L'alerte ne se declenche que pendant la fenetre 8h-20h59, heure de
        // Paris : hors de ces heures, le silence est normal et une alerte
        // permanente la nuit apprendrait a l'ignorer le jour.
        // Le seuil passe en PARAMETRE et non par interpolation, bien qu'il
        // vienne d'une constante du code et non d'une saisie : la regle est
        // « requetes parametrees, sans exception ». Une exception tolerée
        // pour une valeur reputee sure est exactement ce qui rend la suivante
        // discutable. $1::interval convertit le texte en intervalle.
        const sante = await pool.query(
            `SELECT max(recu_le) AS dernier_evenement,
                    (EXTRACT(HOUR FROM now() AT TIME ZONE 'Europe/Paris') BETWEEN 8 AND 20)
                        AS fenetre_ouverte,
                    (EXTRACT(HOUR FROM now() AT TIME ZONE 'Europe/Paris') BETWEEN 8 AND 20)
                        AND (max(recu_le) IS NULL
                             OR max(recu_le) < now() - $1::interval)
                        AS silence_anormal
               FROM evenements_tasker`,
            [SILENCE_TASKER_ALERTE]
        );

        // --- 3. Ce qui a ete fait AUJOURD'HUI ----------------------------
        //
        // Une tache cochee ne disparait pas de l'ecran : elle passe sous
        // « Fait aujourd'hui », barree et decochable. C'est ce qui rend la
        // case a cocher acceptable — l'erreur de clic se repare sur place, et
        // Jay voit sa journee avancer au lieu de voir des lignes s'evanouir.
        //
        // « Aujourd'hui » au sens de Jay, pas au sens d'UTC : on tronque a
        // minuit HEURE DE PARIS. Sans ca, entre minuit et 2h du matin l'heure
        // locale, la liste se viderait alors que la journee n'est pas finie —
        // ou garderait la veille selon la saison.
        const faites = await pool.query(
            `SELECT t.id, t.type, t.detail, t.priorite, t.cree_le, t.fait_le,
                    t.client_id, t.numero_inconnu,
                    c.nom AS client_nom, c.ville AS client_ville,
                    COALESCE(c.telephone, t.numero_inconnu) AS numero
               FROM taches t
               LEFT JOIN clients c ON c.id = t.client_id
              WHERE t.statut = 'fait'
                AND t.fait_le >= date_trunc('day', now() AT TIME ZONE 'Europe/Paris')
                                 AT TIME ZONE 'Europe/Paris'
              ORDER BY t.fait_le DESC
              LIMIT $1`,
            [LIMITE_FILE]
        );

        res.json({
            taches: taches.rows,
            taches_faites: faites.rows,
            tasker: sante.rows[0],
            tronque: taches.rows.length >= LIMITE_FILE,
        });
    } catch (err) {
        console.error('[file] lecture impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * GET /api/taches/faites?date=AAAA-MM-JJ — l'historique des taches closes.
 *
 * L'archive de la file, un jour a la fois. « Fait aujourd'hui » reste le
 * raccourci du jour dans /api/file-du-jour — cette route sert a remonter
 * plus loin, elle ne le remplace pas. Elle est SEPAREE plutot qu'un
 * parametre de date sur la file : l'ecran d'accueil et la consultation
 * d'archive sont deux intentions, et changer de jour ne doit pas recharger
 * toute la file.
 *
 * La « journee » est bornee minuit-minuit HEURE DE PARIS, comme le bloc
 * « fait aujourd'hui » : $1::date::timestamp est un minuit sans fuseau, que
 * AT TIME ZONE 'Europe/Paris' convertit en l'instant exact de ce minuit-la
 * a Paris.
 *
 * La qualification vient de la jointure sur taches.interaction_id
 * (migration 005). Deux absences NORMALES, a afficher sans bruit : une
 * tache close avant le deploiement de la qualification n'a pas
 * d'interaction_id — elle rend ses champs qualif_* a NULL — et une tache
 * close puis rouverte puis reclose n'apparait qu'a la date de sa DERNIERE
 * cloture, fait_le etant ecrase a chaque passage.
 */
app.get('/api/taches/faites', exigerSession, async (req, res) => {
    const date = req.query.date;
    // Format strict, puis validite reelle : '2026-02-31' passe la forme mais
    // pas le calendrier. On refuse ici — laisser PostgreSQL lever une erreur
    // de cast transformerait une saisie invalide en fausse panne 503.
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return res.status(400).json({ erreur: 'date invalide' });
    }
    const controle = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(controle.getTime()) || controle.toISOString().slice(0, 10) !== date) {
        return res.status(400).json({ erreur: 'date invalide' });
    }

    try {
        const faites = await pool.query(
            `SELECT t.id, t.type, t.detail, t.priorite, t.cree_le, t.fait_le,
                    t.client_id, t.numero_inconnu, t.commande_id,
                    c.nom AS client_nom,
                    COALESCE(c.telephone, t.numero_inconnu) AS numero,
                    i.qualif_probleme, i.qualif_issue, i.qualif_commentaire,
                    i.qualif_ressenti,
                    -- Memes trois colonnes que la file : une tache d'avis
                    -- close doit s'afficher comme elle s'affichait ouverte.
                    -- Sans elles, la carte de l'historique retomberait sur
                    -- « numero inconnu » en gros, pour un avis.
                    t.avis_id, av.note AS avis_note, av.source AS avis_source
               FROM taches t
               LEFT JOIN clients c ON c.id = t.client_id
               LEFT JOIN interactions i ON i.id = t.interaction_id
               LEFT JOIN avis av ON av.id = t.avis_id
              WHERE t.statut = 'fait'
                AND t.fait_le >= $1::date::timestamp AT TIME ZONE 'Europe/Paris'
                AND t.fait_le <  ($1::date + 1)::timestamp AT TIME ZONE 'Europe/Paris'
              ORDER BY t.fait_le DESC
              LIMIT $2`,
            [date, LIMITE_FILE]
        );
        res.json({
            taches: faites.rows,
            tronque: faites.rows.length >= LIMITE_FILE,
        });
    } catch (err) {
        console.error('[taches] historique impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});


// ---------------------------------------------------------------------
// 4 ter. ECRITURE LEGERE — ETAPE 2.
//
// PREMIERES ECRITURES DE L'APPLI. Ce que crm_web peut faire, et rien d'autre :
//   INSERT + UPDATE sur clients, taches, interactions
//   AUCUN DELETE, nulle part, par conception (db/grants.sql, section 0)
//
// Trois pieges du schema, traites ici et rappeles a chaque route :
//   - maj_le n'existe QUE sur clients et commandes, et n'a AUCUN trigger :
//     toute ecriture sur clients doit le poser elle-meme ;
//   - taches.fait_le n'a pas de trigger non plus. Une colonne prevue que
//     personne n'alimente est pire qu'une colonne absente : elle donne
//     l'illusion d'une information ;
//   - uq_interactions_source est un index PARTIEL, `WHERE source_evenement_id
//     IS NOT NULL`. Une note manuelle n'y entre donc jamais.
// ---------------------------------------------------------------------

const LONGUEUR_NOTE_MAX = 5000;
const LONGUEUR_ETIQUETTE_MAX = 80;
const NOMBRE_ETIQUETTES_MAX = 20;

/** Rend un entier positif, ou null. Evite de laisser PostgreSQL trancher. */
function identifiant(brut) {
    const n = Number(brut);
    return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Nettoie un tableau d'etiquettes (aime, evite).
 * Coupe les blancs, retire les vides et les doublons, plafonne.
 */
function etiquettes(brut) {
    if (brut === undefined || brut === null) return [];
    if (!Array.isArray(brut)) return null; // refus : la forme est fausse
    const propres = [];
    for (const valeur of brut) {
        if (typeof valeur !== 'string') return null;
        const v = valeur.trim();
        if (v.length === 0) continue;
        if (v.length > LONGUEUR_ETIQUETTE_MAX) return null;
        if (!propres.includes(v)) propres.push(v);
    }
    return propres.length > NOMBRE_ETIQUETTES_MAX ? null : propres;
}

const PRIORITES = ['haute', 'moyenne', 'basse'];
const LONGUEUR_TYPE_MAX = 60;

/**
 * Normalise un numero saisi a la main en E.164, ou rend `null`.
 *
 * AUCUNE NORMALISATION E.164 N'EXISTAIT DANS CETTE APPLI avant celle-ci.
 * `suffixeTelephone()` fait l'operation INVERSE et destructrice : elle reduit
 * une saisie a un suffixe pour chercher. Ne pas la reutiliser ici.
 * libphonenumber-js, qui fait ce travail dans n8n, est depuis le 11/08/2026
 * une devDependency du FRONT — empaquetee par Vite pour l'AFFICHAGE des
 * numeros etrangers (format.js), jamais chargee par ce processus Node.
 * L'utiliser ici pour NORMALISER resterait une decision a part entiere.
 *
 * CETTE FONCTION REFUSE PLUTOT QUE DE DEVINER. Chaque branche est exacte ;
 * tout ce qui n'y entre pas rend `null` et l'appel echoue avec un message.
 * C'est la regle de CLAUDE.md appliquee ici : « un mauvais numero est une
 * panne silencieuse, un NULL est visible ». Un numero approximatif dans
 * `numero_inconnu` casserait DEUX choses sans rien signaler — le garde-fou
 * n8n, qui compare ce champ au numero E.164 de l'appelant, et le compteur
 * d'appels manques de la file, qui joint sur la meme valeur.
 *
 *   +33 6 42 18 77 03  -> +33642187703   (indicatif explicite, on garde)
 *   0642187703         -> +33642187703   (10 chiffres commencant par 0 = FR)
 *   0048533910267      -> +48533910267   (00 international = +)
 *   533910267          -> null           (sans indicatif ni 0 : ambigu)
 *   06 42 18          -> null           (incomplet)
 */
function normaliserE164(saisie) {
    if (typeof saisie !== 'string') return null;
    let v = saisie.trim().replace(/[\s.\-()/]/g, '');
    if (v.startsWith('00')) v = `+${v.slice(2)}`;

    // Indicatif explicite : on fait confiance a ce que Jay a tape, on ne
    // reinterprete pas. 8 a 15 chiffres est la plage E.164.
    if (/^\+\d{8,15}$/.test(v)) return v;

    // Numero national francais : exactement 10 chiffres commencant par 0.
    // C'est la SEULE deduction de pays qu'on s'autorise, et elle est sure —
    // aucun autre format ne correspond a ce motif.
    if (/^0\d{9}$/.test(v)) return `+33${v.slice(1)}`;

    return null;
}

/**
 * Cherche la fiche qui detient deja une adresse.
 *
 * Sert a transformer une violation d'unicite en information UTILE : savoir
 * que l'adresse est prise n'apprend rien, savoir QUI la detient apprend qu'on
 * a affaire a un doublon — et c'est presque toujours le vrai sujet.
 */
async function ficheAvecEmail(email) {
    const { rows } = await pool.query(
        'SELECT id, nom FROM clients WHERE email = $1', [email]
    );
    return rows[0] ?? null;
}

/**
 * Transforme une erreur PostgreSQL en reponse, ou rend false si ce n'est pas
 * un conflit d'e-mail.
 *
 * ON NE RATTRAPE QUE 23505 SUR clients_email_key, pas toute erreur
 * d'ecriture : `err.constraint` nomme la contrainte exacte. Attraper tous les
 * 23505 masquerait un jour une autre violation d'unicite en la presentant
 * comme un doublon d'adresse.
 */
async function repondreConflitEmail(err, email, res) {
    if (err.code !== '23505' || err.constraint !== 'clients_email_key') return false;
    const autre = await ficheAvecEmail(email).catch(() => null);
    res.status(409).json({
        erreur: autre
            ? `Cette adresse est déjà utilisée par la fiche « ${autre.nom} ».`
            : 'Cette adresse e-mail est déjà utilisée par une autre fiche.',
        conflit: { champ: 'email', client_id: autre?.id ?? null, nom: autre?.nom ?? null },
    });
    return true;
}

/**
 * POST /api/clients — creer une fiche.
 *
 * Le cas d'usage est precis : Jay est au telephone avec quelqu'un qui n'est
 * pas en base, il apprend son nom. Sans cette route il ne peut noter qu'un
 * numero brut et perd l'information en raccrochant.
 *
 * LE GAIN SORT DE L'APPLI. identifier_appelant(text) cherche
 * `clients WHERE telephone = ...` : des cette fiche creee, le NOM APPARAIT
 * DANS LA NOTIFICATION TASKER sur le telephone de Jay au prochain appel.
 * Aucune autre facon de noter ce nom ne produit cet effet.
 *
 * `email` peut etre NULL depuis la migration 001. `nom` reste obligatoire —
 * c'est la colonne NOT NULL, et c'est de toute facon la raison d'etre de la
 * fiche.
 *
 * ON N'ECRIT PAS telephone_brut / telephone_type / telephone_motif : ces
 * colonnes appartiennent a la normalisation n8n, qui les remplira a la
 * prochaine commande de ce client. Les inventer ici serait affirmer une
 * normalisation qu'on n'a pas faite.
 */
app.post('/api/clients', exigerSession, express.json({ limit: '16kb' }), async (req, res) => {
    const brut = req.body ?? {};

    const nom = typeof brut.nom === 'string' ? brut.nom.trim() : '';
    if (nom.length === 0) return res.status(400).json({ erreur: 'nom manquant' });
    if (nom.length > 200) return res.status(400).json({ erreur: 'nom trop long' });

    const ville = typeof brut.ville === 'string' && brut.ville.trim().length > 0
        ? brut.ville.trim() : null;

    const email = typeof brut.email === 'string' && brut.email.trim().length > 0
        ? brut.email.trim().toLowerCase() : null;
    if (email !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return res.status(400).json({ erreur: 'adresse e-mail invalide' });
    }

    // Meme normalisation que pour une tache : elle REFUSE ce dont elle n'est
    // pas sure plutot que de deviner. clients.telephone est en E.164 ou NULL,
    // jamais approximatif — un mauvais numero est une panne silencieuse.
    const numeroSaisi = typeof brut.telephone === 'string' ? brut.telephone.trim() : '';
    let telephone = null;
    if (numeroSaisi.length > 0) {
        telephone = normaliserE164(numeroSaisi);
        if (telephone === null) {
            return res.status(400).json({
                erreur: 'numéro non reconnu : saisir 10 chiffres (0X XX XX XX XX) '
                      + 'ou un format international (+33…)',
            });
        }
    }

    try {
        const { rows } = await pool.query(
            `INSERT INTO clients (nom, email, telephone, ville, maj_le)
             VALUES ($1, $2, $3, $4, now())
             RETURNING id, nom, email, telephone, telephone_motif, ville,
                       aime, evite, note_sav, cree_le, maj_le`,
            [nom, email, telephone, ville]
        );
        console.log(`[client] fiche creee : ${nom}${telephone ? ` / ${telephone}` : ''}`);
        res.status(201).json({ client: rows[0] });
    } catch (err) {
        if (await repondreConflitEmail(err, email, res)) return;
        console.error('[client] creation impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    }
});

const LONGUEUR_SMS_MAX = 1000;

/**
 * Resout le numero d'un destinataire : soit la fiche, soit une saisie.
 * Rend { numero } ou { erreur, statut }.
 */
async function numeroDestinataire({ clientId, saisie }) {
    if (clientId !== null) {
        const { rows } = await pool.query(
            'SELECT telephone FROM clients WHERE id = $1', [clientId]
        );
        if (rows.length === 0) return { erreur: 'fiche introuvable', statut: 404 };
        if (!rows[0].telephone) {
            return {
                erreur: 'cette fiche n’a pas de numéro exploitable',
                statut: 400,
            };
        }
        return { numero: rows[0].telephone };
    }
    const numero = normaliserE164(saisie);
    if (numero === null) {
        return {
            erreur: 'numéro non reconnu : saisir 10 chiffres (0X XX XX XX XX) '
                  + 'ou un format international (+33…)',
            statut: 400,
        };
    }
    return { numero };
}

/**
 * POST /api/sms — deposer un SMS dans la file.
 *
 * L'APPLI N'ENVOIE RIEN. Elle insere dans sms_sortants, et Tasker vient
 * chercher la file toutes les 2 minutes. Un SMS part donc AVEC DU RETARD, par
 * conception. Toute l'interface est batie la-dessus : un delai annonce est
 * supportable, un delai silencieux ne l'est pas.
 *
 * LE MOTIF EST GENERE ICI, EN UTC, ET C'EST IMPORTANT.
 * uq_sms_numero_motif_jour porte sur (numero, motif, (cree_le AT TIME ZONE
 * 'UTC')::date) : deux SMS au meme numero, le meme jour, avec le meme motif —
 * le second est AVALE EN SILENCE, sans erreur. Un horodatage ISO complet rend
 * la collision impossible.
 * Le motif ne doit JAMAIS deriver d'une date locale : la « journee » de
 * l'index bascule a minuit UTC, soit 1h ou 2h du matin a Paris.
 *
 * LE « | » EST REFUSE. Le canal transmet id|numero|texte en texte brut a
 * Tasker : un texte qui en contient casse l'envoi. Le refus est ici ET dans le
 * front — celui du front informe, celui-ci protege.
 */
app.post('/api/sms', exigerSession, express.json({ limit: '16kb' }), async (req, res) => {
    const brut = req.body ?? {};

    const texte = typeof brut.texte === 'string' ? brut.texte.trim() : '';
    if (texte.length === 0) return res.status(400).json({ erreur: 'message vide' });
    if (texte.length > LONGUEUR_SMS_MAX) {
        return res.status(400).json({ erreur: 'message trop long' });
    }

    const analyse = analyser(texte);
    if (analyse.contientSeparateur) {
        return res.status(400).json({
            erreur: 'le caractère « | » est interdit : il sert de séparateur au '
                  + 'canal d’envoi et casserait le message',
        });
    }

    const clientId = brut.client_id === undefined || brut.client_id === null
        ? null : Number(brut.client_id);
    if (clientId !== null && (!Number.isInteger(clientId) || clientId <= 0)) {
        return res.status(400).json({ erreur: 'identifiant client invalide' });
    }

    const cible = await numeroDestinataire({
        clientId,
        saisie: typeof brut.numero === 'string' ? brut.numero : '',
    }).catch(() => ({ erreur: 'donnees indisponibles', statut: 503 }));
    if (cible.erreur) return res.status(cible.statut).json({ erreur: cible.erreur });

    const motif = `manuel:${new Date().toISOString()}`;

    try {
        const { rows } = await pool.query(
            `INSERT INTO sms_sortants (numero, texte, motif)
             VALUES ($1, $2, $3)
             RETURNING id, numero, texte, motif, cree_le, pris_le, envoye_le,
                       tentatives, erreur, ${SQL_ETAT_SMS} AS etat`,
            [cible.numero, texte, motif]
        );
        const { rows: f } = await pool.query(`SELECT ${SQL_FENETRE_SMS} AS fenetre_ouverte`);
        console.log(`[sms] depose pour ${cible.numero} (${analyse.segments} segment(s))`);
        res.status(201).json({ sms: rows[0], fenetre_ouverte: f[0].fenetre_ouverte });
    } catch (err) {
        // Ne devrait pas arriver, l'horodatage rendant le motif unique. Si ca
        // se produit, on le DIT au lieu de laisser le SMS disparaitre — c'est
        // exactement le silence que cet index provoque par defaut.
        if (err.code === '23505' && err.constraint === 'uq_sms_numero_motif_jour') {
            return res.status(409).json({
                erreur: 'un message identique a déjà été déposé aujourd’hui pour ce numéro',
            });
        }
        console.error('[sms] insertion impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    }
});

/**
 * GET /api/clients/:id/sms — l'etat d'envoi, pour cette fiche.
 *
 * Rend aussi `fenetre_ouverte` : le champ de saisie doit annoncer AVANT
 * l'envoi qu'un message ecrit a 21h ne partira que demain matin. Prevenir
 * apres coup ne sert a rien.
 */
app.get('/api/clients/:id/sms', exigerSession, async (req, res) => {
    const id = identifiant(req.params.id);
    if (id === null) return res.status(400).json({ erreur: 'identifiant invalide' });

    try {
        const { rows: c } = await pool.query(
            'SELECT telephone FROM clients WHERE id = $1', [id]
        );
        if (c.length === 0) return res.status(404).json({ erreur: 'fiche introuvable' });

        const { rows: f } = await pool.query(`SELECT ${SQL_FENETRE_SMS} AS fenetre_ouverte`);

        // Pas de numero : pas de SMS possible, et on le dit plutot que de
        // rendre une liste vide qui ressemblerait a « aucun message envoye ».
        if (!c[0].telephone) {
            return res.json({
                numero: null, sms: [], fenetre_ouverte: f[0].fenetre_ouverte,
                envoi_possible: false,
            });
        }

        const { rows } = await pool.query(
            `SELECT id, numero, texte, motif, cree_le, pris_le, envoye_le,
                    tentatives, erreur, ${SQL_ETAT_SMS} AS etat
               FROM sms_sortants
              WHERE numero = $1
              ORDER BY cree_le DESC
              LIMIT $2`,
            [c[0].telephone, LIMITE_TIMELINE]
        );

        res.json({
            numero: c[0].telephone,
            sms: rows,
            fenetre_ouverte: f[0].fenetre_ouverte,
            envoi_possible: true,
        });
    } catch (err) {
        console.error('[sms] lecture impossible :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});

/**
 * POST /api/taches — creer une tache a la main.
 *
 * Le seul moyen pour Jay d'organiser son travail au-dela de ce que n8n lui
 * envoie : « rappeler ce client jeudi », « verifier le colis de Mme X ».
 *
 * LE TYPE EST NORMALISE EN MINUSCULES, ET CE N'EST PAS COSMETIQUE.
 * `taches.type` est du texte libre, mais le garde-fou anti-doublons de n8n
 * compare `t.type = 'rappeler'` de facon STRICTE. Une tache creee ici en
 * « Rappeler » avec une majuscule serait invisible pour lui : il recreerait
 * une tache a chaque appel manque de ce numero, et l'on retomberait sur les
 * sept taches empilees qu'on vient de corriger — a cause d'une majuscule que
 * personne ne voit. Voir infra/n8n-tache-rappeler.md, section 3 bis.
 *
 * taches_check impose au moins un de client_id / numero_inconnu : une tache
 * sans interlocuteur est donc impossible. Voir infra/points-ouverts.md n° 3.
 *
 * source_evenement_id reste NULL : uq_taches_source est un index PARTIEL
 * `WHERE source_evenement_id IS NOT NULL`, les taches manuelles n'y entrent
 * pas et plusieurs peuvent coexister sur le meme client.
 */
app.post('/api/taches', exigerSession, express.json({ limit: '16kb' }), async (req, res) => {
    const brut = req.body ?? {};

    // --- type ---------------------------------------------------------
    const type = typeof brut.type === 'string' ? brut.type.trim().toLowerCase() : '';
    if (type.length === 0) {
        return res.status(400).json({ erreur: 'type manquant' });
    }
    if (type.length > LONGUEUR_TYPE_MAX) {
        return res.status(400).json({ erreur: 'type trop long' });
    }

    // --- priorite -----------------------------------------------------
    // Les trois valeurs viennent du CHECK taches_priorite_check. On valide
    // ici pour rendre un message clair plutot qu'une erreur PostgreSQL.
    const priorite = typeof brut.priorite === 'string' ? brut.priorite.trim() : 'moyenne';
    if (!PRIORITES.includes(priorite)) {
        return res.status(400).json({ erreur: `priorite doit valoir ${PRIORITES.join(', ')}` });
    }

    const detail = typeof brut.detail === 'string' ? brut.detail.trim() : '';
    if (detail.length > LONGUEUR_NOTE_MAX) {
        return res.status(400).json({ erreur: 'detail trop long' });
    }

    // --- destinataire : un client OU un numero, jamais ni l'un ni l'autre --
    const clientId = brut.client_id === undefined || brut.client_id === null
        ? null : Number(brut.client_id);
    const numeroSaisi = typeof brut.numero === 'string' ? brut.numero.trim() : '';

    if (clientId !== null && (!Number.isInteger(clientId) || clientId <= 0)) {
        return res.status(400).json({ erreur: 'identifiant client invalide' });
    }
    if (clientId === null && numeroSaisi.length === 0) {
        return res.status(400).json({
            erreur: 'une tâche doit porter sur un client ou sur un numéro',
        });
    }

    let numero = null;
    if (clientId === null) {
        numero = normaliserE164(numeroSaisi);
        if (numero === null) {
            return res.status(400).json({
                erreur: 'numéro non reconnu : saisir 10 chiffres (0X XX XX XX XX) '
                      + 'ou un format international (+33…)',
            });
        }
    }

    try {
        const { rows } = await pool.query(
            `INSERT INTO taches
                 (client_id, numero_inconnu, type, detail, priorite, statut, source_evenement_id)
             VALUES ($1, $2, $3, NULLIF($4, ''), $5, 'a_faire', NULL)
             RETURNING id, client_id, numero_inconnu, type, detail, priorite,
                       statut, cree_le, fait_le, commande_id`,
            [clientId, numero, type, detail, priorite]
        );
        console.log(`[tache] creee : ${type} / ${priorite} / ${clientId ? `client ${clientId}` : numero}`);
        res.status(201).json({ tache: rows[0] });
    } catch (err) {
        // 23503 = cle etrangere : le client n'existe pas.
        if (err.code === '23503') {
            return res.status(404).json({ erreur: 'fiche introuvable' });
        }
        console.error('[tache] creation impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    }
});

/**
 * POST /api/clients/:id/note — la note apres appel.
 *
 * LIGNE `interactions` AUTONOME de type note_vocale, JAMAIS une modification
 * de la ligne d'appel. Deux raisons, decidees au cadrage :
 *   - ca evite la course avec le workflow n8n, qui ne cree l'interaction de
 *     l'appel que jusqu'a DEUX MINUTES plus tard ;
 *   - ca marche meme pour un appel qui n'est jamais remonte de Tasker.
 *
 * source_evenement_id reste NULL, et c'est ce qui rend l'insertion sure :
 * uq_interactions_source est un index PARTIEL, `WHERE source_evenement_id IS
 * NOT NULL`. Les notes manuelles n'y figurent pas, donc plusieurs notes le
 * meme jour sur la meme fiche ne peuvent pas entrer en collision.
 *
 * date_interaction n'est pas passee : la colonne est en DEFAULT now().
 */
app.post('/api/clients/:id/note', exigerSession, express.json({ limit: '32kb' }), async (req, res) => {
    const id = identifiant(req.params.id);
    if (id === null) return res.status(400).json({ erreur: 'identifiant invalide' });

    const contenu = typeof req.body?.contenu === 'string' ? req.body.contenu.trim() : '';
    if (contenu.length === 0) {
        return res.status(400).json({ erreur: 'note vide' });
    }
    if (contenu.length > LONGUEUR_NOTE_MAX) {
        return res.status(400).json({ erreur: 'note trop longue' });
    }

    try {
        const { rows } = await pool.query(
            `INSERT INTO interactions (client_id, type, contenu)
             VALUES ($1, 'note_vocale', $2)
             RETURNING id, type, contenu, date_interaction, duree_sec, envoye_auto`,
            [id, contenu]
        );
        const n = rows[0];
        // Rendue dans la forme d'une entree de timeline, pour que le front
        // l'ajoute en tete sans avoir a recharger toute la fiche — et sans
        // avoir a connaitre deux formes pour la meme chose.
        res.status(201).json({
            entree: {
                genre: 'interaction',
                date: n.date_interaction,
                type: n.type,
                duree_sec: n.duree_sec,
                contenu: n.contenu,
                envoye_auto: n.envoye_auto,
                cle: `i-${n.id}`,
            },
        });
    } catch (err) {
        // 23503 = violation de cle etrangere : la fiche n'existe pas.
        if (err.code === '23503') {
            return res.status(404).json({ erreur: 'fiche introuvable' });
        }
        console.error('[note] insertion impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    }
});

/**
 * PATCH /api/clients/:id — note_sav, aime, evite.
 *
 * LE TABLEAU COMPLET EST ENVOYE A CHAQUE FOIS, ET C'EST VOLONTAIRE.
 * NE PAS « OPTIMISER » EN AJOUT OU RETRAIT INCREMENTIEL.
 * Un ajout incrementiel ferait diverger deux onglets ouverts sur la meme
 * fiche : chacun ajouterait a l'etat qu'il croit courant, et le dernier
 * ecrirait un tableau amputé de ce que l'autre vient de poser. En envoyant
 * l'etat complet, le dernier qui enregistre gagne — comportement simple,
 * previsible, et explicable a Jay en une phrase.
 *
 * maj_le = now() est pose ICI : la colonne n'a AUCUN trigger. C'est la seule
 * table de cette etape qui la possede — interactions et taches ne l'ont pas.
 */
app.patch('/api/clients/:id', exigerSession, express.json({ limit: '32kb' }), async (req, res) => {
    const id = identifiant(req.params.id);
    if (id === null) return res.status(400).json({ erreur: 'identifiant invalide' });

    const corps = req.body ?? {};

    // UN CHAMP ABSENT N'EST PAS UN CHAMP VIDE.
    //
    // Cette route est appelee par DEUX formulaires independants : le bloc de
    // vigilance (note_sav, aime, evite) et le bloc d'identite (email, ville).
    // Si l'absence valait effacement, enregistrer l'e-mail depuis l'identite
    // effacerait la note SAV et les etiquettes, sans que rien ne le signale.
    //
    // Chaque champ porte donc un drapeau de PRESENCE. Envoye et vide = on
    // efface ; pas envoye du tout = on ne touche pas.
    //
    // Ce qui suit reste vrai quand un tableau EST envoye : il l'est COMPLET,
    // jamais en ajout incrementiel — deux onglets ouverts s'effaceraient
    // mutuellement. Le dernier enregistrement gagne, comportement simple et
    // visible a l'ecran.
    const aNote = Object.hasOwn(corps, 'note_sav');
    const aAime = Object.hasOwn(corps, 'aime');
    const aEvite = Object.hasOwn(corps, 'evite');
    const aEmail = Object.hasOwn(corps, 'email');
    const aVille = Object.hasOwn(corps, 'ville');

    if (!aNote && !aAime && !aEvite && !aEmail && !aVille) {
        return res.status(400).json({ erreur: 'aucun champ à modifier' });
    }

    let noteSav = null;
    if (aNote) {
        const brutNote = corps.note_sav;
        if (brutNote !== null && typeof brutNote !== 'string') {
            return res.status(400).json({ erreur: 'note_sav invalide' });
        }
        noteSav = typeof brutNote === 'string' && brutNote.trim().length > 0
            ? brutNote.trim()
            : null; // une note videe redevient NULL, pas une chaine vide
        if (noteSav !== null && noteSav.length > LONGUEUR_NOTE_MAX) {
            return res.status(400).json({ erreur: 'note_sav trop longue' });
        }
    }

    const aime = aAime ? etiquettes(corps.aime) : [];
    const evite = aEvite ? etiquettes(corps.evite) : [];
    if (aime === null || evite === null) {
        return res.status(400).json({ erreur: 'liste aime ou evite invalide' });
    }

    // L'e-mail est nullable depuis la migration 001. Vide = on efface.
    let email = null;
    if (aEmail) {
        const brutEmail = corps.email;
        if (brutEmail !== null && typeof brutEmail !== 'string') {
            return res.status(400).json({ erreur: 'email invalide' });
        }
        email = typeof brutEmail === 'string' && brutEmail.trim().length > 0
            ? brutEmail.trim().toLowerCase()
            : null;
        if (email !== null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
            return res.status(400).json({ erreur: 'adresse e-mail invalide' });
        }
    }

    let ville = null;
    if (aVille) {
        const brutVille = corps.ville;
        if (brutVille !== null && typeof brutVille !== 'string') {
            return res.status(400).json({ erreur: 'ville invalide' });
        }
        ville = typeof brutVille === 'string' && brutVille.trim().length > 0
            ? brutVille.trim() : null;
    }

    // clients.telephone n'est VOLONTAIREMENT PAS modifiable ici. Il lie la
    // fiche aux evenements Tasker — vue_appels_rattaches joint dessus, et
    // identifier_appelant() aussi. Le changer romprait ces liens en silence.
    // Une fiche cree avec un numero le garde ; le corriger est un sujet a
    // part, pas un champ de formulaire.

    try {
        const { rows } = await pool.query(
            `UPDATE clients
                SET note_sav = CASE WHEN $2::boolean THEN $3::text   ELSE note_sav END,
                    aime     = CASE WHEN $4::boolean THEN $5::text[] ELSE aime     END,
                    evite    = CASE WHEN $6::boolean THEN $7::text[] ELSE evite    END,
                    email    = CASE WHEN $8::boolean THEN $9::text   ELSE email    END,
                    ville    = CASE WHEN $10::boolean THEN $11::text ELSE ville    END,
                    maj_le   = now()
              WHERE id = $1
          RETURNING id, nom, email, telephone, telephone_motif, ville,
                    note_sav, aime, evite, maj_le`,
            [id, aNote, noteSav, aAime, aime, aEvite, evite,
             aEmail, email, aVille, ville]
        );
        if (rows.length === 0) {
            return res.status(404).json({ erreur: 'fiche introuvable' });
        }
        res.json({ client: rows[0] });
    } catch (err) {
        if (await repondreConflitEmail(err, email, res)) return;
        console.error('[client] mise a jour impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    }
});

/**
 * PATCH /api/taches/:id — passer une tache a « fait », ou la rouvrir.
 *
 * LES DEUX SENS SONT AUTORISES, deliberement. taches.statut n'accepte que
 * a_faire et fait, il n'y a pas d'etat intermediaire — et l'appli n'a aucun
 * DELETE. Sans reouverture, un clic sur la mauvaise ligne serait
 * IRREPARABLE depuis l'appli : il faudrait ouvrir DBeaver, ce qui est exclu
 * pour Jay.
 *
 * fait_le suit le statut, dans les deux sens. La colonne n'a AUCUN trigger :
 * si l'appli ne la remplit pas, elle reste vide et donne l'illusion d'une
 * information. A la reouverture elle repasse a NULL, sinon une tache ouverte
 * porterait une date d'achevement — pire qu'un vide, parce que ca se lit.
 */
app.patch('/api/taches/:id', exigerSession, express.json({ limit: '4kb' }), async (req, res) => {
    const id = identifiant(req.params.id);
    if (id === null) return res.status(400).json({ erreur: 'identifiant invalide' });

    const statut = req.body?.statut;
    // Refuse ici plutot que de laisser la contrainte CHECK lever une erreur :
    // le message est comprehensible, et la base n'est pas sollicitee pour rien.
    // `archivee` ne se pose pas par cette route : l'archivage est un geste de
    // migration (022), ici on ne fait que rouvrir (a_faire) ou clore (fait).
    if (statut !== 'fait' && statut !== 'a_faire') {
        return res.status(400).json({ erreur: 'statut invalide' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const avant = await client.query(`SELECT statut FROM taches WHERE id = $1 FOR UPDATE`, [id]);
        if (avant.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ erreur: 'tache introuvable' });
        }
        const { rows } = await client.query(
            `UPDATE taches
                SET statut  = $2,
                    fait_le = CASE WHEN $2 = 'fait' THEN now() ELSE NULL END
              WHERE id = $1
          RETURNING id, type, detail, priorite, statut, cree_le, fait_le, commande_id`,
            [id, statut]
        );
        // Une tache ARCHIVEE remise en file : c'est un geste de Jay sur
        // l'historique, il se journalise (migration 022).
        if (avant.rows[0].statut === 'archivee' && statut === 'a_faire') {
            const t = rows[0];
            const cmd = t.commande_id
                ? (await client.query(`SELECT id, numero_affiche FROM commandes WHERE id = $1`, [t.commande_id])).rows[0]
                : null;
            await journaliser(client, {
                commandeId: cmd?.id ?? null, commandeNumero: cmd?.numero_affiche ?? t.commande_id ?? null,
                action: 'desarchivage', motif: t.type,
                detail: `Tâche #${t.id} (${t.type}) remise dans la file`,
            });
        }
        await client.query('COMMIT');
        res.json({ tache: rows[0] });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[tache] mise a jour impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    } finally {
        client.release();
    }
});

/**
 * GET /api/taches/archivees — les taches rangees par la migration 022
 * (statut archivee), pour l'onglet Historique. Lecture seule ; le retour
 * en file passe par PATCH /api/taches/:id { statut: 'a_faire' }.
 */
app.get('/api/taches/archivees', exigerSession, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT t.id, t.type, t.detail, t.priorite, t.cree_le, t.commande_id,
                    t.client_id, t.numero_inconnu,
                    c.nom AS client_nom,
                    COALESCE(c.telephone, t.numero_inconnu) AS numero,
                    o.numero_affiche AS commande_numero,
                    (SELECT j.cree_le FROM journal_actions j
                      WHERE j.action = 'archivage_auto' AND j.motif = t.type
                        AND j.detail LIKE 'Tâche #' || t.id || ' (%'
                      ORDER BY j.cree_le DESC LIMIT 1) AS archivee_le
               FROM taches t
               LEFT JOIN clients c ON c.id = t.client_id
               LEFT JOIN commandes o ON o.id = t.commande_id
              WHERE t.statut = 'archivee'
              ORDER BY t.cree_le DESC
              LIMIT $1`,
            [LIMITE_FILE]
        );
        res.json({ taches: rows, tronque: rows.length >= LIMITE_FILE, seuils: JOURS_ARCHIVAGE_TACHES });
    } catch (err) {
        console.error('[taches] archivees illisibles :', err.message);
        res.status(503).json({ erreur: 'donnees indisponibles' });
    }
});


// ---------------------------------------------------------------------
// 4 quater. QUALIFICATION DES APPELS — retour de demo du 11/08/2026.
// ---------------------------------------------------------------------

// LISTES BLANCHES, PAS DE CHECK EN BASE — meme decision que retours.statut,
// reconduite par la migration 005. Les valeurs sont STABLES en base ; les
// libelles francais n'existent que cote appli, dans src/format.js. Les deux
// listes doivent rester alignees avec celles de format.js.
// `sans_suite` est la sortie pour ce qui n'est pas un client — demarcheur,
// faux numero, sans reponse. Sans elle, ces taches seraient incloturables :
// le panneau est obligatoire et les six autres motifs presupposent un client.
const PROBLEMES_APPEL = ['livraison', 'produits', 'information', 'grattage', 'paiement', 'satisfaction', 'autre', 'sans_suite'];
const ISSUES_APPEL = ['resolu', 'en_cours'];
// L'ETAT DU CLIENT, dimension distincte de l'etat du probleme. « Resolu »
// + « mecontent » est un cas frequent et important, non representable dans
// ISSUES_APPEL — d'ou une quatrieme question et non un troisieme bouton.
// FACULTATIF, contrairement aux deux listes ci-dessus : voir la validation.
const RESSENTIS_APPEL = ['satisfait', 'mecontent'];

/**
 * POST /api/taches/:id/qualifier — le panneau « Je suis en train d'appeler
 * le client ». Probleme et issue obligatoires, commentaire facultatif.
 *
 * LA QUALIFICATION APPARTIENT A L'APPEL, PAS A LA TACHE. Elle s'ecrit sur
 * `interactions` — c'est ce que la fiche et l'onglet Telephone affichent —
 * et la tache ne fait que POINTER la ligne qualifiee via `interaction_id`.
 *
 * OU ELLE S'ECRIT, deux cas valides le 12/08/2026 :
 *   - la tache vient d'un appel (`source_evenement_id` renseigne) et n8n a
 *     deja cree l'interaction : la qualification se pose SUR CETTE LIGNE.
 *     C'est elle que l'onglet Telephone affiche — creer une ligne d'appel
 *     sortant a la place ferait doublon avec celle que n8n peut creer.
 *   - pas d'interaction a qualifier (tache manuelle, ou n8n pas encore
 *     passe — il peut avoir jusqu'a 2 minutes de retard) : on CREE une ligne
 *     `note_vocale` autonome qui porte la qualification. Le precedent exact
 *     de la note apres appel : aucune course avec n8n, et ca marche pour un
 *     appel qui n'est jamais remonte.
 *
 * `contenu` N'EST JAMAIS MODIFIE. Il porte le texte machine de n8n
 * (« Appel manque. Sonnerie 18 s. ») que la colonne « Contenu enregistre »
 * affiche. Le commentaire de Jay vit dans `qualif_commentaire`, toujours.
 *
 * UNE TRANSACTION — la premiere de l'appli, et elle est necessaire : la
 * tache ne doit pas pouvoir se clore sans sa qualification, ni l'inverse.
 * Deux ecritures separees pourraient laisser, sur une coupure, une tache
 * close muette ou une qualification orpheline — et la regle « la saisie de
 * Jay ne disparait jamais » vaut aussi pour ces trois champs.
 *
 * COCHER NE CLOT RIEN TOUT SEUL : c'est cette route qui passe la tache a
 * `fait`, jamais un PATCH depuis le panneau. Tant qu'elle n'a pas repondu,
 * la tache reste ouverte.
 */
app.post('/api/taches/:id/qualifier', exigerSession, express.json({ limit: '32kb' }), async (req, res) => {
    const id = identifiant(req.params.id);
    if (id === null) return res.status(400).json({ erreur: 'identifiant invalide' });

    const { probleme, issue } = req.body ?? {};
    if (!PROBLEMES_APPEL.includes(probleme)) {
        return res.status(400).json({ erreur: 'probleme invalide' });
    }
    if (!ISSUES_APPEL.includes(issue)) {
        return res.status(400).json({ erreur: 'issue invalide' });
    }

    // Facultatif, jamais dans `contenu`. NULL plutot que chaine vide : une
    // colonne « rien a dire » doit se lire comme un NULL, pas comme un texte.
    const brut = req.body?.commentaire;
    if (brut !== undefined && brut !== null && typeof brut !== 'string') {
        return res.status(400).json({ erreur: 'commentaire invalide' });
    }
    const commentaire = (brut ?? '').trim().slice(0, LONGUEUR_NOTE_MAX) || null;

    // *** FACULTATIF — NE PAS RECOPIER LE TEST DE probleme ET issue. ***
    // Ceux-la sont obligatoires et se testent en une ligne :
    //     if (!LISTE.includes(x)) return 400
    // Appliquee a `ressenti`, cette forme le rendrait OBLIGATOIRE en
    // silence : `[].includes(undefined)` est faux, donc toute validation
    // sans ressenti tomberait en 400 — et le panneau garderait la saisie
    // de Jay a l'ecran sans qu'il comprenne ce qu'on lui reproche.
    // On normalise donc l'absence en NULL D'ABORD, et on ne verifie la
    // liste QUE si une valeur est presente.
    // NULL veut dire « Jay ne sait pas », pas « neutre » : l'obliger
    // produirait des clics au hasard, c'est-a-dire des donnees pires que
    // pas de donnees.
    const ressentiBrut = req.body?.ressenti;
    const ressenti = (ressentiBrut === undefined || ressentiBrut === null
                      || ressentiBrut === '')
        ? null
        : ressentiBrut;
    if (ressenti !== null && !RESSENTIS_APPEL.includes(ressenti)) {
        return res.status(400).json({ erreur: 'ressenti invalide' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // FOR UPDATE : deux validations simultanees du meme panneau — double
        // clic, deux onglets — se serialisent ici au lieu d'ecrire deux fois.
        const taches = await client.query(
            `SELECT id, client_id, numero_inconnu, source_evenement_id, statut
               FROM taches WHERE id = $1 FOR UPDATE`,
            [id]
        );
        if (taches.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ erreur: 'tache introuvable' });
        }
        const tache = taches.rows[0];
        if (tache.statut !== 'a_faire') {
            await client.query('ROLLBACK');
            return res.status(409).json({ erreur: 'tache deja close' });
        }

        // L'interaction de l'appel d'origine, si n8n l'a creee. Un meme
        // evenement peut avoir produit PLUSIEURS interactions — c'est la cle
        // de uq_interactions_source, (source_evenement_id, COALESCE(client_id,
        // 0)) — on prefere celle qui porte le meme client que la tache.
        let interactionId = null;
        if (tache.source_evenement_id !== null) {
            const existantes = await client.query(
                `SELECT id FROM interactions
                  WHERE source_evenement_id = $1
                  ORDER BY (client_id IS NOT DISTINCT FROM $2::int) DESC, id
                  LIMIT 1
                    FOR UPDATE`,
                [tache.source_evenement_id, tache.client_id]
            );
            if (existantes.rows.length > 0) interactionId = existantes.rows[0].id;
        }

        if (interactionId !== null) {
            await client.query(
                `UPDATE interactions
                    SET qualif_probleme = $2, qualif_issue = $3,
                        qualif_commentaire = $4, qualif_ressenti = $5
                  WHERE id = $1`,
                [interactionId, probleme, issue, commentaire, ressenti]
            );
        } else {
            // interactions_check exige client_id OU numero_inconnu OU
            // email_expediteur ; taches_check garantit un des deux premiers.
            // date_interaction prend son defaut now() : l'appel, c'est
            // maintenant — Jay remplit ce panneau le combine en main.
            const creee = await client.query(
                `INSERT INTO interactions
                     (client_id, numero_inconnu, type,
                      qualif_probleme, qualif_issue, qualif_commentaire,
                      qualif_ressenti)
                 VALUES ($1, $2, 'note_vocale', $3, $4, $5, $6)
                 RETURNING id`,
                [tache.client_id, tache.numero_inconnu, probleme, issue,
                 commentaire, ressenti]
            );
            interactionId = creee.rows[0].id;
        }

        const maj = await client.query(
            `UPDATE taches
                SET statut = 'fait', fait_le = now(), interaction_id = $2
              WHERE id = $1
          RETURNING id, type, detail, priorite, statut, cree_le, fait_le,
                    commande_id, interaction_id`,
            [id, interactionId]
        );

        await client.query('COMMIT');
        res.json({ tache: maj.rows[0] });
    } catch (err) {
        // Un ROLLBACK qui echoue n'a rien a ajouter : la connexion part en
        // release et PostgreSQL annule la transaction restee ouverte.
        try { await client.query('ROLLBACK'); } catch { /* deja perdu */ }
        console.error('[tache] qualification impossible :', err.message);
        res.status(503).json({ erreur: 'enregistrement impossible' });
    } finally {
        client.release();
    }
});




// ---------------------------------------------------------------------
// 5. Replis.
// ---------------------------------------------------------------------

// Tout /api inconnu repond en JSON, jamais en HTML — sinon un appel a une
// route pas encore ecrite recevrait la page d'accueil avec un code 200, une
// erreur qui coute une demi-heure a comprendre cote navigateur.
app.use('/api', (req, res) => {
    res.status(404).json({ erreur: 'route inconnue', chemin: req.originalUrl });
});

// Toute autre URL rend index.html, pour que la navigation cote React
// fonctionne au rechargement de page.
//
// Ecrit en middleware et NON en app.get('*') : Express 5 s'appuie sur
// path-to-regexp v8, ou le motif '*' nu n'est plus valide et provoque une
// erreur au demarrage. Un middleware sans motif evite completement le sujet.
app.use((req, res) => {
    res.sendFile(path.join(DIST, 'index.html'));
});


// ---------------------------------------------------------------------
// 6. Demarrage.
// ---------------------------------------------------------------------
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[demarrage] a l'ecoute sur le port ${PORT}`);
    console.log(`[demarrage] cookie de session : Secure=${EN_PRODUCTION}, SameSite=Lax, HttpOnly, 30 jours glissants`);
    console.log(`[demarrage] avis : collecte Avis Garantis toutes les 30 min, scope '${SCOPE_AVIS_GARANTIS}', taches a partir du ${AVIS_TACHES_DEPUIS}`);
    console.log(LUMECAV_ACTIF
        ? `[demarrage] retours LUMECAV : releve toutes les ${INTERVALLE_RELEVE_LUMECAV / 60000} min ; lignes de stock `
            + (MOUVEMENTS_LUMECAV_DEPUIS ? `envoyees depuis le ${MOUVEMENTS_LUMECAV_DEPUIS}` : 'NON envoyees (CRM_LUMECAV_MOUVEMENTS_DEPUIS absente)')
        : '[demarrage] retours LUMECAV : pont eteint (CRM_LUMECAV_URL, CRM_LUMECAV_APIKEY, CRM_LUMECAV_JETON)');
    verifierBase();
});

// ---------------------------------------------------------------------
// 6 bis. La minuterie de collecte des avis.
//
//    LES DEUX unref() NE SONT PAS DECORATIFS. Sans eux, ces minuteries
//    retiennent la boucle d'evenements de Node, et deux choses cassent :
//    `npm run verifier`, qui CHARGE ce fichier et ne rendrait plus la main,
//    et l'arret propre du conteneur, qui attendrait la fin du delai avant
//    de sortir. Avec unref(), c'est le serveur HTTP qui tient le processus
//    en vie — ce qui est exactement son role — et les minuteries suivent.
//
//    Le premier tour est DIFFERE d'une minute : au demarrage, le conteneur
//    a mieux a faire que d'aller chercher 1 500 avis, et un redeploiement
//    ne doit pas declencher un appel sortant avant meme que la base soit
//    verifiee.
//
//    Rien ici ne s'appuie sur le resultat : une collecte qui echoue est
//    journalisee et retentee au tour suivant. Voir collecterAvisGarantis().
// ---------------------------------------------------------------------
setTimeout(() => {
    collecterAvisGarantis();
    setInterval(collecterAvisGarantis, INTERVALLE_COLLECTE_AVIS).unref();
}, DELAI_PREMIERE_COLLECTE).unref();

// Les alertes stock (partie 0) : memes regles, toutes les 15 minutes —
// une commande annulee apres coup doit apparaitre dans l'Historique
// meme si personne n'ouvre l'onglet Stock SAV ce jour-la.
setTimeout(() => {
    signalerAlertesStock();
    setInterval(signalerAlertesStock, INTERVALLE_ALERTES_STOCK).unref();
}, DELAI_PREMIERES_ALERTES_STOCK).unref();

// Les colis au point relais (partie B) : la tache « Colis non retiré »
// (Chronopost, apres JOURS_RELAIS_ALERTE jours) et son archivage au
// retrait, toutes les heures — le polling Chronopost est horaire aussi.
setTimeout(() => {
    signalerColisNonRetires();
    setInterval(signalerColisNonRetires, INTERVALLE_COLIS_RELAIS).unref();
}, DELAI_PREMIER_COLIS_RELAIS).unref();

// Les retours LUMECAV (migration 034) : memes regles, toutes les 2
// minutes. Pont eteint (variables absentes) : aucune minuterie, aucun
// appel sortant.
if (LUMECAV_ACTIF) {
    setTimeout(() => {
        releverRetoursLumecav();
        setInterval(releverRetoursLumecav, INTERVALLE_RELEVE_LUMECAV).unref();
    }, DELAI_PREMIER_RELEVE_LUMECAV).unref();
}

// Verification de la base au demarrage : on veut savoir tout de suite, dans
// le journal du conteneur, si le role, le mot de passe ou le reseau sont
// mauvais.
//
// DECISION : un echec ici n'arrete PAS l'appli, contrairement a une variable
// manquante. Ce sont deux pannes de nature differente. Une variable absente
// est une erreur de configuration : elle ne se reparera pas toute seule, et
// un conteneur qui redemarre en boucle le signale clairement. Une base
// injoignable est le plus souvent transitoire — crm-postgres qui redemarre.
// Si l'appli s'arretait, elle entrerait en boucle de redemarrage juste au
// moment ou on a besoin qu'elle serve /api/sante pour dire ce qui ne va pas.
async function verifierBase() {
    try {
        const { rows } = await pool.query(
            'SELECT current_user AS utilisateur, current_database() AS base'
        );
        const { utilisateur, base } = rows[0];
        console.log(`[base] connexion etablie : ${utilisateur}@${base}`);
        if (utilisateur !== 'crm_web') {
            console.warn(
                `[base] ATTENTION : connecte en '${utilisateur}' et non 'crm_web'. ` +
                `Verifier CRM_DATABASE_URL — l'appli ne doit jamais emprunter crm_app ni postgres.`
            );
        }
    } catch (err) {
        console.error(
            `[base] connexion IMPOSSIBLE : ${err.message}\n` +
            `       L'appli reste demarree et sert l'interface, mais aucune donnee ne remontera.\n` +
            `       Pistes : mot de passe de crm_web, reseau root_default, conteneur crm-postgres arrete.\n` +
            `       Voir infra/crm-web-role.md, section 4.`
        );
    }
}


// ---------------------------------------------------------------------
// 7. Arret propre — indispensable, pas decoratif.
//
//    Sans pool.end(), les 5 connexions de l'ancien processus ne sont pas
//    liberees au moment ou le nouveau conteneur en ouvre 5 : 5 + 5 = 10,
//    exactement le CONNECTION LIMIT du role. Le redeploiement echoue alors
//    sur « FATAL: too many connections for role "crm_web" », de facon
//    intermittente donc incomprehensible.
//    Raisonnement complet : infra/crm-web-role.md, section 2 bis.
//
//    Docker envoie SIGTERM, puis attend son delai de grace — 10 secondes par
//    defaut — avant SIGKILL. Le garde-fou ci-dessous est regle a 8 secondes
//    pour sortir DANS cette fenetre.
//
//    L'ordre compte : on ferme d'abord le serveur HTTP — plus de nouvelles
//    requetes, les requetes en cours vont au bout — et seulement ensuite le
//    pool. L'inverse couperait la base sous une requete en vol.
// ---------------------------------------------------------------------
let arretEnCours = false;

async function arreter(signal) {
    if (arretEnCours) return;
    arretEnCours = true;
    console.log(`[arret] ${signal} recu, fermeture en cours`);

    const garde = setTimeout(() => {
        console.error('[arret] delai de 8 s depasse, sortie forcee');
        process.exit(1);
    }, 8_000);
    garde.unref();

    server.close(async () => {
        try {
            await pool.end();
            console.log('[arret] serveur HTTP et pool PostgreSQL fermes proprement');
            process.exit(0);
        } catch (err) {
            console.error('[arret] echec de la fermeture du pool :', err.message);
            process.exit(1);
        }
    });
}

process.on('SIGTERM', () => arreter('SIGTERM')); // Docker, redeploiement
process.on('SIGINT', () => arreter('SIGINT'));   // Ctrl-C en developpement
