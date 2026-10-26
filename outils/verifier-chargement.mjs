// Controle de PRE-DEPLOIEMENT : est-ce que server.js se CHARGE ?
//
// =====================================================================
// POURQUOI CE FICHIER EXISTE.
//
// Le 07/08/2026, l'appli est restee hors service, le conteneur en boucle de
// redemarrage, sur :
//
//     ReferenceError: Cannot access 'SQL_ETAT_SMS' before initialization
//
// SQL_ETAT_SMS etait interpolee dans SQL_MESSAGES — une autre constante de
// module — alors qu'elle etait declaree plus bas dans le fichier. En ESM, un
// `const` n'est pas remonte comme une fonction : entre le debut du module et
// sa ligne de declaration il est dans sa « zone morte temporelle », et y
// toucher leve cette erreur. AU CHARGEMENT, donc avant la premiere requete.
//
// `node --check server.js` ne l'attrape PAS, et c'est normal : il valide la
// GRAMMAIRE, jamais l'ordre d'initialisation. Le fichier etait parfaitement
// bien forme. Il fallait quelque chose qui EXECUTE le corps du module.
//
// C'est tout ce que fait ce script : il importe server.js. Si l'import
// aboutit, tout le code de niveau module s'est execute — donc plus aucune
// constante n'est lue avant sa declaration, ou l'import aurait echoue.
// =====================================================================
//
// CE QU'IL NE VERIFIE PAS, et il faut le savoir pour ne pas lui faire dire
// plus qu'il ne dit :
//   - il ne touche pas a PostgreSQL. Le pool `pg` n'ouvre aucune connexion
//     tant qu'on ne lui demande pas de requete ; verifierBase() echoue dans
//     le vide et l'appli, par conception, ne s'arrete pas pour autant ;
//   - il ne teste aucune route, aucune requete SQL, aucun comportement ;
//   - il ne dit rien de dist/. Le build Vite se verifie avec `npm run build`.
//
// Il repond a UNE question, celle qui a coute la production : le processus
// Node arrive-t-il au bout de server.js sans lever d'exception.

import { pathToFileURL } from 'node:url';
import path from 'node:path';

const RACINE = path.dirname(import.meta.dirname);
const CIBLE = path.join(RACINE, 'server.js');

// Valeurs FACTICES, uniquement destinees a franchir la section 1 de
// server.js, qui refuse de demarrer mal configure. Aucune n'est un secret :
// elles ne servent qu'a faire exister les variables.
//
// L'empreinte doit commencer par $argon2id$ et le secret faire au moins
// 32 caracteres, sinon server.js appelle process.exit(1) et le controle
// echouerait pour la mauvaise raison.
//
// CRM_PORT=0 demande au systeme un port libre au hasard : le controle ne
// peut donc pas entrer en conflit avec un serveur de developpement deja
// lance sur le 3000.
process.env.CRM_DATABASE_URL ??= 'postgres://controle@127.0.0.1:1/controle';
process.env.CRM_SESSION_SECRET ??= 'controle-de-chargement-sans-valeur-secrete';
process.env.CRM_PASSWORD_HASH ??= '$argon2id$v=19$m=19456,t=2,p=1$controle$controle';
process.env.CRM_WEBHOOK_MAIL_ENVOI ??= 'https://controle.invalid/webhook';
process.env.CRM_WEBHOOK_MAIL_TRAITE ??= 'https://controle.invalid/webhook-traite';
process.env.CRM_SECRET_WEBHOOK_MAIL ??= 'controle-sans-valeur-secrete';
process.env.CRM_WEBHOOK_RENVOI_CREER ??= 'https://controle.invalid/webhook-renvoi-creer';
process.env.CRM_WEBHOOK_RENVOI_MODIFIER ??= 'https://controle.invalid/webhook-renvoi-modifier';
process.env.CRM_WEBHOOK_RENVOI_SUPPRIMER ??= 'https://controle.invalid/webhook-renvoi-supprimer';
// Onglet Commandes, « Modifier la commande » : le webhook n8n qui applique
// la modification dans WooCommerce. Factice comme les autres.
process.env.CRM_WEBHOOK_COMMANDE_MODIFIER ??= 'https://controle.invalid/webhook-commande-modifier';
process.env.CRM_WEBHOOK_COMMANDE_LIRE ??= 'https://controle.invalid/webhook-commande-lire';
process.env.CRM_WEBHOOK_STOCK_MOUVEMENT ??= 'https://controle.invalid/webhook-stock-mouvement';
process.env.CRM_STOCK_DATABASE_URL ??= 'postgres://controle@127.0.0.1:1/stock';
// L'adresse de la boutique, pour lire le catalogue. Factice ici : le
// catalogue est charge a la PREMIERE REQUETE, pas au chargement du module,
// donc ce controle ne sort jamais sur le reseau.
process.env.CRM_BOUTIQUE_URL ??= 'https://controle.invalid';
// Onglet Avis. Le secret d'ingestion doit faire 32 caracteres au moins et la
// date etre une vraie date AAAA-MM-JJ, sinon server.js sort en 1 et le
// controle echouerait pour la mauvaise raison.
// La cle Avis Garantis est factice : ce controle CHARGE le module, il
// n'appelle aucune API — la premiere collecte est differee d'une minute et
// sa minuterie est unref(), le processus sort avant.
process.env.CRM_AVIS_GARANTIS_CLE ??= 'cle-factice-de-controle';
process.env.CRM_SECRET_INGESTION_AVIS ??= 'controle-ingestion-avis-sans-valeur-secrete';
// Le poste d'expedition (migration 033) : 32 caracteres au moins, et
// DIFFERENT des autres secrets, sinon server.js sort en 1.
process.env.CRM_SECRET_EXPORT_POSTE ??= 'controle-export-poste-sans-valeur-secrete';
process.env.CRM_AVIS_TACHES_DEPUIS ??= '2026-01-01';
process.env.CRM_PORT = '0';

try {
    await import(pathToFileURL(CIBLE).href);
} catch (err) {
    console.error('\n[controle] server.js NE SE CHARGE PAS.');
    console.error(`[controle] ${err.name} : ${err.message}`);
    if (err instanceof ReferenceError && /before initialization/.test(err.message)) {
        console.error(
            '[controle] Une constante est lue AVANT sa declaration, au niveau du module.\n' +
            '[controle] Remonte la declaration au-dessus de tous ses usages.\n' +
            '[controle] Ne la duplique pas : c\'est ce que le commentaire de\n' +
            '[controle] SQL_ETAT_SMS, dans server.js, interdit explicitement.'
        );
    }
    console.error('[controle] NE DEPLOIE PAS.\n');
    process.exit(1);
}

console.log('[controle] server.js se charge sans erreur.');

// L'import a demarre un vrai serveur HTTP sur un port au hasard, et le pool
// `pg` retient l'evenement de boucle. On sort donc explicitement : sans ca le
// controle ne rendrait jamais la main.
process.exit(0);
