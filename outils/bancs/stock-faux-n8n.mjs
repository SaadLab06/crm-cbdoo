// =====================================================================
// Banc d'essai — un FAUX n8n pour le chantier Stock SAV
// =====================================================================
//
// CE QU'IL EST. Un petit serveur HTTP qui joue les deux webhooks du
// chantier Stock :
//     POST /webhook/crm-stock-mouvement   (infra/n8n-stock-mouvement.md)
//     POST /webhook/crm-commande-lire     (infra/n8n-commande-lire.md)
// Il verifie l'en-tete x-crm-secret comme le ferait le Header Auth de
// n8n, puis EXECUTE LE CODE DES SPECS — les blocs ```javascript des .md,
// extraits exactement comme le fait outils/synchroniser-workflows.mjs —
// et, pour le mouvement, la requete SQL que ce code produit, contre une
// vraie base stock_cbdoo. Ce n'est donc pas une imitation du workflow :
// c'est son code, avec une base dessous.
//
// CE QU'IL N'EST PAS. n8n. Les noeuds Webhook, Postgres et Respond sont
// remplaces par dix lignes chacun. Ce qui n'est pas verifie ici : les
// reglages de ces noeuds dans l'interface (credential, Response Code en
// expression, On Error du HTTP Request). Ils sont decrits dans les specs.
//
// LA LECTURE DE COMMANDE ne peut pas joindre WooCommerce d'ici : l'etat
// d'export est PILOTE par le banc, via POST /banc/export { commande_id,
// meta } — la reponse est ensuite mise en forme par le code de la spec,
// comme si WooCommerce avait repondu ca.
//
// UNE PANNE SE SIMULE : POST /banc/panne { actif: true } fait repondre
// 503 a tout webhook jusqu'a { actif: false }. C'est ce qui permet
// d'essayer « echec d'envoi puis renvoi ».
//
// USAGE (lance par outils/bancs/stock-mouvements.mjs, ou a la main) :
//     BANC_STOCK_URL=postgres://stock_app:...@127.0.0.1:5432/stock_cbdoo \
//     BANC_SECRET=... BANC_PORT=3988 node outils/bancs/stock-faux-n8n.mjs
// =====================================================================

import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const RACINE = path.dirname(path.dirname(import.meta.dirname));
const PORT = Number(process.env.BANC_PORT ?? 3988);
const SECRET = process.env.BANC_SECRET ?? 'banc-secret-webhook-sans-valeur-reelle';
const URL_STOCK = process.env.BANC_STOCK_URL;
if (!URL_STOCK) { console.error('BANC_STOCK_URL manquante'); process.exit(1); }

const pool = new pg.Pool({ connectionString: URL_STOCK, max: 2 });

// --- Les blocs de code, extraits des specs ---------------------------
// Meme extraction que synchroniser-workflows.mjs : le premier bloc
// ```javascript entre deux bornes de section, cherchees telles quelles.
function extraire(chemin, debut, fin) {
    const md = readFileSync(path.join(RACINE, chemin), 'utf8');
    const d = md.indexOf(debut);
    if (d === -1) throw new Error(`${chemin} : section introuvable « ${debut} »`);
    const f = md.indexOf(fin, d + debut.length);
    if (f === -1) throw new Error(`${chemin} : fin introuvable « ${fin} »`);
    const m = md.slice(d, f).match(/```javascript\n([\s\S]*?)\n```/);
    if (!m) throw new Error(`${chemin} : aucun bloc javascript dans « ${debut} »`);
    return m[1];
}

const CODE_PREPARER = extraire('infra/n8n-stock-mouvement.md',
    "### 3.2 — Préparer l'appel", '### 3.3 —');
const CODE_REPONSE_STOCK = extraire('infra/n8n-stock-mouvement.md',
    '### 3.4 — Mettre en forme la réponse', '### 3.5 —');
const CODE_REPONSE_LIRE = extraire('infra/n8n-commande-lire.md',
    '### 3.3 — Mettre en forme la réponse', '### 3.4 —');

/**
 * Execute un noeud Code de n8n. `noeuds` donne ce que $('Nom') rend,
 * `entree` ce que $input.first() rend. Rend le premier item produit.
 */
function executerCode(code, noeuds, entree) {
    const $ = (nom) => {
        if (!(nom in noeuds)) throw new Error(`noeud inconnu dans le banc : ${nom}`);
        return { first: () => ({ json: noeuds[nom] }) };
    };
    const $input = { first: () => ({ json: entree }) };
    const fn = new Function('$', '$input', code);
    const items = fn($, $input);
    return items[0].json;
}

// --- L'etat pilote par le banc ---------------------------------------
let panne = false;
const exportsPilotes = new Map();   // commande_id -> { id, status, meta_data } | 'introuvable'

// --- Le serveur ------------------------------------------------------
function lireCorps(req) {
    return new Promise((resolve) => {
        let t = '';
        req.on('data', (c) => { t += c; });
        req.on('end', () => { try { resolve(t ? JSON.parse(t) : {}); } catch { resolve(null); } });
    });
}
function repondre(res, code, corps) {
    const donnees = JSON.stringify(corps);
    res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(donnees) });
    res.end(donnees);
}

const serveur = createServer(async (req, res) => {
    const corps = await lireCorps(req);

    // Les commandes du banc, sans secret : elles ne sont pas des webhooks.
    if (req.url === '/banc/panne') {
        panne = corps?.actif === true;
        return repondre(res, 200, { ok: true, panne });
    }
    if (req.url === '/banc/export') {
        // `introuvable` : WooCommerce ne connait pas la commande (404).
        // `absente` : la commande existe, SANS aucune meta — c'est le cas
        // d'une commande pas encore exportee (releve du 23/09/2026).
        if (corps?.introuvable) exportsPilotes.set(String(corps.commande_id), 'introuvable');
        else {
            // WooCommerce rend un id NUMERIQUE ; l'id du banc est prefixe
            // (« banc-457118 »), on n'en garde que les chiffres.
            exportsPilotes.set(String(corps.commande_id), {
                id: Number(String(corps.commande_id).replace(/\D/g, '') || '1'),
                status: corps.statut ?? 'processing',
                meta_data: Object.entries(corps.meta ?? {}).map(([key, value], i) => ({ id: i, key, value })),
            });
        }
        return repondre(res, 200, { ok: true });
    }

    // Le Header Auth du noeud Webhook.
    if (req.headers['x-crm-secret'] !== SECRET) return repondre(res, 403, { message: 'Authorization data is wrong!' });
    if (panne) return repondre(res, 503, { message: 'panne simulee' });
    if (corps === null) return repondre(res, 400, { message: 'JSON illisible' });

    try {
        if (req.url === '/webhook/crm-stock-mouvement') {
            const webhook = { body: corps };
            const prepare = executerCode(CODE_PREPARER, { Webhook: webhook }, webhook);
            const { rows } = await pool.query(prepare.sql);
            const sortie = executerCode(CODE_REPONSE_STOCK,
                { Webhook: webhook, "Préparer l'appel": prepare }, rows[0] ?? {});
            return repondre(res, sortie.http, sortie.corps);
        }
        if (req.url === '/webhook/crm-commande-lire') {
            const webhook = { body: corps };
            const pilote = exportsPilotes.get(String(corps.commande_id));
            // Ce que le noeud HTTP Request rendrait : la commande, ou une
            // erreur passee par « Continue on error » (pas d'id).
            const reponseWoo = pilote && pilote !== 'introuvable'
                ? pilote
                : { error: { message: '404 - Not Found' } };
            const sortie = executerCode(CODE_REPONSE_LIRE, { Webhook: webhook }, reponseWoo);
            return repondre(res, 200, sortie);
        }
        repondre(res, 404, { message: 'webhook inconnu' });
    } catch (err) {
        // Un noeud en erreur : n8n repond 500. Le detail sort sur stderr.
        console.error('[faux-n8n] noeud en erreur :', err.message);
        repondre(res, 500, { message: 'Error in workflow' });
    }
});

serveur.listen(PORT, '127.0.0.1', () => {
    console.log(`[faux-n8n] a l'ecoute sur http://127.0.0.1:${PORT} — code des specs charge`);
});

process.on('SIGTERM', () => { serveur.close(); pool.end().finally(() => process.exit(0)); });
