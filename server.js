// =====================================================================
// CRM SAV CBDOO — serveur unique : API JSON + appli React compilee
// =====================================================================
//
// Livrable 2, etape 0. Ce fichier DEMARRE, SERT LE BUILD STATIQUE et SE
// CONNECTE A LA BASE. Rien d'autre. Aucune route metier : login, logout et
// /api/sante arrivent au livrable 6.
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
import pg from 'pg';

const RACINE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(RACINE, 'dist');


// ---------------------------------------------------------------------
// 1. Configuration — on refuse de demarrer mal configure.
//
//    Compose passe les variables une par une (voir le bloc du livrable 5).
//    Si CRM_DATABASE_URL manque de /root/.env, Compose substitue une CHAINE
//    VIDE et se contente d'un avertissement dans sa sortie. Sans le controle
//    ci-dessous, l'appli demarrerait et ne se connecterait a rien — panne
//    silencieuse au premier ecran, deux jours plus tard.
//
//    Le prefixe CRM_ n'est pas decoratif : /root/.env est partage avec n8n.
//    Un DATABASE_URL nu y serait une collision qui attend son heure.
// ---------------------------------------------------------------------
const URL_BASE = process.env.CRM_DATABASE_URL;
const PORT = Number(process.env.CRM_PORT ?? 3000);

if (!URL_BASE) {
    console.error(
        "[config] CRM_DATABASE_URL est absente ou vide.\n" +
        "         Verifier la variable dans /root/.env sur le VPS, puis le bloc\n" +
        "         environment: du service dans /root/docker-compose.yml.\n" +
        "         Procedure : infra/crm-web-role.md"
    );
    process.exit(1);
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

// ---------------------------------------------------------------------
// REGLE DE CODE NON NEGOCIABLE, pour tout ce qui sera ajoute ici :
// toutes les requetes SQL sont parametrees — pool.query('... WHERE id = $1',
// [id]). JAMAIS de concatenation de chaines, JAMAIS de template literal
// contenant une valeur. Les workflows n8n concatenent avec une fonction
// d'echappement maison ; c'est audite et sain la-bas, mais n8n ne recoit pas
// de saisie de formulaire. Cette appli, si.
// ---------------------------------------------------------------------


// ---------------------------------------------------------------------
// 3. L'application HTTP.
// ---------------------------------------------------------------------
const app = express();

// Traefik est le seul a parler a ce conteneur. On lui fait confiance pour
// X-Forwarded-* : sans ca, req.protocol vaudrait 'http' derriere le
// terminateur TLS, ce qui faussera le cookie Secure au livrable 6.
app.set('trust proxy', 1);

// On n'annonce pas le moteur applicatif dans les en-tetes.
app.disable('x-powered-by');

// Le build Vite. immutable : les noms de fichiers produits par Vite
// contiennent une empreinte, ils ne changent jamais a contenu egal.
app.use(express.static(DIST, {
    index: false,
    maxAge: '1y',
    immutable: true,
}));

// Tout /api inconnu repond en JSON, jamais en HTML. Cette route existe des
// maintenant pour qu'un appel a une route pas encore ecrite echoue de facon
// lisible, au lieu de recevoir la page d'accueil avec un code 200 — une
// erreur qui coute une demi-heure a comprendre cote navigateur.
app.use('/api', (req, res) => {
    res.status(404).json({ erreur: 'route inconnue', chemin: req.originalUrl });
});

// Repli : toute autre URL rend index.html, pour que la navigation cote React
// fonctionne au rechargement de page.
//
// Ecrit en middleware et NON en app.get('*') : Express 5 s'appuie sur
// path-to-regexp v8, ou le motif '*' nu n'est plus valide et provoque une
// erreur au demarrage. Un middleware sans motif evite completement le sujet.
app.use((req, res) => {
    res.sendFile(path.join(DIST, 'index.html'));
});


// ---------------------------------------------------------------------
// 4. Demarrage.
// ---------------------------------------------------------------------
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[demarrage] a l'ecoute sur le port ${PORT}`);
    verifierBase();
});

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
// moment ou on a besoin qu'elle serve l'ecran de sante pour dire ce qui ne
// va pas. Elle reste donc debout et le journalise.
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
// 5. Arret propre — indispensable, pas decoratif.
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
//    pour sortir DANS cette fenetre : au-dela, Docker tuerait le processus et
//    on perdrait justement la fermeture propre qu'on cherche a garantir.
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
