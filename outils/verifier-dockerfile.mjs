// Controle de PRE-DEPLOIEMENT : les modules de la RACINE sont-ils copies
// dans l'image ?
//
// =====================================================================
// POURQUOI CE FICHIER EXISTE.
//
// Le 22/09/2026, `docker compose build crm` est tombe sur le VPS :
//
//     [UNRESOLVED_IMPORT] Could not resolve '../composition-commande.js'
//     in src/Commandes.jsx
//
// Le module existait, il etait commite, il etait sur le VPS. Il n'etait
// simplement pas dans la ligne `COPY` du Dockerfile. `COPY src ./src`
// n'emporte QUE src/ : un module de la racine partage avec l'appli doit
// etre nomme un par un, comme sms-segments.js l'est depuis toujours.
//
// CE QUI REND CE BUG INVISIBLE ICI. Sur le poste, tous les fichiers sont
// la : `npm run build` passe, `npm run verifier` passe, tout est vert. La
// difference n'apparait QUE dans l'image, ou seul ce que le Dockerfile
// nomme existe. Le controle ne pouvait donc pas etre « construire et
// voir » sans docker sur le poste, il fallait comparer les imports a ce
// que le Dockerfile copie. C'est tout ce que fait ce script.
//
// LES DEUX ETAGES NE MERITENT PAS LE MEME OUBLI :
//   - etage build : un oubli casse `npm run build`, donc le deploiement
//     s'arrete tout seul. Genant, pas dangereux.
//   - etage runtime : un oubli ne casse RIEN a la construction. L'image
//     se fabrique, se lance, et le conteneur meurt au chargement de
//     server.js, en boucle de redemarrage. C'est le scenario du
//     07/08/2026, et c'est celui-la qu'on veut vraiment attraper.
//
// USAGE : npm run verifier
// =====================================================================

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const RACINE = path.dirname(import.meta.dirname);
const lire = (p) => readFileSync(path.join(RACINE, p), 'utf8');

// --- Ce que le Dockerfile copie, par etage ---------------------------
//
// On decoupe sur les `FROM ... AS <nom>`. Un COPY --from=build ne compte
// pas : il rapatrie un resultat de construction, pas une source.
function copiesParEtage() {
    const etages = new Map();
    let courant = null;
    // Les continuations « \ » en fin de ligne sont recollees AVANT toute
    // analyse. Sans ca, un COPY sur deux lignes ne serait vu que par sa
    // premiere moitie, et le controle annoncerait un fichier manquant qui
    // est en fait bien copie — un faux positif qui pousse a « corriger »
    // un Dockerfile correct.
    const texte = lire('Dockerfile').replace(/\\\r?\n\s*/g, ' ');
    for (const brute of texte.split('\n')) {
        const ligne = brute.trim();
        const from = ligne.match(/^FROM\s+\S+\s+AS\s+(\S+)/i);
        if (from) { courant = from[1]; etages.set(courant, new Set()); continue; }
        if (courant === null || !/^COPY\b/i.test(ligne)) continue;
        if (/--from=/i.test(ligne)) continue;
        for (const jeton of ligne.split(/\s+/)) {
            if (jeton.endsWith('.js')) etages.get(courant).add(path.basename(jeton));
        }
    }
    return etages;
}

// --- Ce que le code importe DEPUIS LA RACINE -------------------------
//
// Deux formes, et une seule compte de chaque cote :
//   - server.js, a la racine :        import ... from './module.js'
//   - src/*.jsx, un cran plus bas :   import ... from '../module.js'
// Un import de src/ vers src/ (`./palette.js`) n'est pas concerne : tout
// src/ est copie d'un bloc.
function importsRacine(source, prefixe) {
    const trouves = new Set();
    // `[\s\S]*?` : un import peut tenir sur plusieurs lignes, et le
    // notre en tient trois. Une regex par ligne les aurait manques.
    for (const m of source.matchAll(/import[\s\S]*?from\s+['"]([^'"]+)['"]/g)) {
        const cible = m[1];
        if (!cible.startsWith(prefixe)) continue;
        const nom = cible.slice(prefixe.length);
        if (nom.includes('/') || !nom.endsWith('.js')) continue;
        trouves.add(nom);
    }
    return trouves;
}

const etages = copiesParEtage();
const manques = [];

// 1. L'etage d'execution doit porter ce que server.js charge.
const attenduRuntime = importsRacine(lire('server.js'), './');
for (const nom of attenduRuntime) {
    if (!etages.get('runtime')?.has(nom)) {
        manques.push(`etage runtime : server.js importe « ${nom} », le Dockerfile ne le copie pas`);
    }
}

// 2. L'etage de construction doit porter ce que src/ remonte chercher.
const attenduBuild = new Set();
for (const f of readdirSync(path.join(RACINE, 'src'))) {
    if (!/\.(js|jsx)$/.test(f)) continue;
    for (const nom of importsRacine(lire(path.join('src', f)), '../')) attenduBuild.add(nom);
}
for (const nom of attenduBuild) {
    if (!etages.get('build')?.has(nom)) {
        manques.push(`etage build : src/ importe « ${nom} », le Dockerfile ne le copie pas`);
    }
}

if (manques.length > 0) {
    console.error('\n[dockerfile] DES MODULES DE LA RACINE MANQUENT DANS L\'IMAGE.');
    for (const m of manques) console.error(`[dockerfile]   ${m}`);
    console.error('[dockerfile] Ajoute-les a la ligne COPY de l\'etage concerne.');
    console.error('[dockerfile] NE DEPLOIE PAS.\n');
    process.exit(1);
}

console.log(`[dockerfile] ${attenduRuntime.size} module(s) racine cote execution, `
    + `${attenduBuild.size} cote construction : tous copies.`);
