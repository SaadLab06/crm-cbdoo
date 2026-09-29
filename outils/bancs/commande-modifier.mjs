// =====================================================================
// Banc d'essai — « Modifier la commande », les blocs de code du workflow
// =====================================================================
//
// POURQUOI CE FICHIER EXISTE.
// Les noeuds Code d'un workflow n8n ne sont testables NULLE PART avant
// d'etre importes dans n8n, et une fois importes ils s'executent sur de
// vraies commandes. Ce banc les sort du JSON et les fait tourner a vide.
//
// Ce qu'il attrape, et qui ne se verrait sinon qu'en production :
//   - UNE LIGNE QUI PARTIRAIT CHEZ WOOCOMMERCE. Regle definitive du
//     27/09/2026 : ce workflow n'ecrit que customer_note. Un corps qui
//     porterait encore retirer / ajouter / line_items doit etre ignore, et
//     l'objet envoye au PUT ne doit contenir que customer_note ;
//   - une note client qui ECRASE l'ancienne au lieu de s'y ajouter ;
//   - une note vide qui passerait en silence.
//
// LE SECRET N'EST PLUS TESTE ICI, et ce n'est pas un oubli : depuis le
// 21/09/2026 il est verifie par le noeud Webhook lui-meme, en Header Auth,
// parce que $env ne rend rien sur cette instance. Il n'y a plus de code a
// sortir du JSON pour le tester. Voir infra/n8n-commande-modifier.md 3.2.
//
// LE CODE TESTE EST EXTRAIT DU .workflow.json LUI-MEME. Ce n'est pas une
// copie qui pourrait deriver : si quelqu'un modifie le workflow, c'est la
// version modifiee qui est verifiee ici.
//
// Les valeurs viennent de la commande d'essai 457118, relevee le
// 21/09/2026. Aucun appel reseau, aucune ecriture.
//
// USAGE : npm run bancs
// =====================================================================

import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const W = JSON.parse(readFileSync(
    new URL('../../infra/n8n-commande-modifier.workflow.json', import.meta.url), 'utf8'));
const codeDe = (nom) => W.nodes.find((n) => n.name === nom).parameters.jsCode;

function executer(nom, { entree, parNom = {}, env = {} }) {
    const $input = { first: () => entree[0], all: () => entree };
    const $ = (n) => ({ first: () => parNom[n][0] });
    const enveloppe = `(function ($input, $, $env) {\n${codeDe(nom)}\n})`;
    return vm.runInNewContext(enveloppe, { console })($input, $, env);
}

let ko = 0;
const dit = (label, ok, detail) => {
    console.log((ok ? '  ok    ' : '  ECHEC ') + label + (detail ? '  ' + detail : ''));
    if (!ok) ko += 1;
};
const leve = (fn) => { try { fn(); return false; } catch { return true; } };

// --- 1. Construire la modification -----------------------------------
// Un corps A L'ANCIENNE FORME, avec des lignes : elles doivent etre
// ignorees. C'est le test qui protege le total des commandes.
const corps = {
    commande_id: '457118',
    retirer: ['428258', '428260', '428256'],
    ajouter: [{ produit: 'WHITE WIDOW V3 - 10 grammes', product_id: 45380, variation_id: 45385, quantite: 1 }],
    line_items: [{ id: 428258, quantity: 0 }],
    note: 'Ajouter 10 g WHITE WIDOW V3 ; retirer 50 g AK-47 CBD.',
};
const construire = (noteWoo, body = corps) => executer('Construire la modification', {
    entree: [{ json: noteWoo === undefined ? {} : { customer_note: noteWoo } }],
    parNom: { Webhook: [{ json: { body } }] },
})[0].json;

const s = construire('Livrer avant vendredi.');
dit('la sortie ne porte QUE commande_id et customer_note',
    Object.keys(s).sort().join(',') === 'commande_id,customer_note', Object.keys(s).join(','));
dit('aucun line_items, meme avec retirer / ajouter / line_items dans le corps',
    s.line_items === undefined);
dit('la note est AJOUTEE a la suite',
    s.customer_note === 'Livrer avant vendredi.\nAjouter 10 g WHITE WIDOW V3 ; retirer 50 g AK-47 CBD.',
    JSON.stringify(s.customer_note));
dit('note vide au depart : pas de saut de ligne en tete',
    construire('').customer_note === corps.note);
dit('customer_note absente : pas de « undefined » dans la note',
    construire(undefined).customer_note === corps.note);
dit('la note recue est nettoyee de ses espaces',
    construire('', { commande_id: '1', note: '  x  ' }).customer_note === 'x');
dit('une note vide LEVE une erreur (rien a ecrire)',
    leve(() => construire('', { commande_id: '1', note: '   ' })));
dit('une note absente LEVE une erreur',
    leve(() => construire('', { commande_id: '1', retirer: ['1'] })));

// Le mode 'remplacer' (29/09/2026, crayon « Note client ») : la note
// DEVIENT customer_note, l'ancienne disparait, une note vide efface.
dit('mode remplacer : la note remplace l ancienne',
    construire('Livrer avant vendredi.', { commande_id: '1', note: 'Sonner deux fois.', mode: 'remplacer' }).customer_note
        === 'Sonner deux fois.');
dit('mode remplacer : une note vide EFFACE customer_note, sans erreur',
    construire('Livrer avant vendredi.', { commande_id: '1', note: '', mode: 'remplacer' }).customer_note === '');
dit('mode inconnu = ajouter (la note s ajoute)',
    construire('A.', { commande_id: '1', note: 'B.', mode: 'ecraser' }).customer_note === 'A.\nB.');
dit('mode ajouter explicite = comme sans mode',
    construire('A.', { commande_id: '1', note: 'B.', mode: 'ajouter' }).customer_note === 'A.\nB.');

// Le corps JSON du PUT, tel que le noeud « Appliquer » le construit : il
// ne doit contenir que customer_note.
const appliquer = W.nodes.find((n) => n.name === 'Appliquer').parameters.jsonBody;
dit('le PUT n envoie que customer_note',
    /customer_note/.test(appliquer) && !/line_items/.test(appliquer), appliquer);

// --- 2. Mettre en forme la reponse -----------------------------------
const mis = executer('Mettre en forme la reponse', { entree: [{ json: {
    id: 457118, customer_note: 'Livrer avant vendredi.\nAjouter 10 g WHITE WIDOW V3.',
    line_items: [{ id: 428256, name: 'LA CRÈME - 20 grammes', quantity: 1, total: '59.98' }],
} }] })[0].json;
dit('ok: true', mis.ok === true);
dit('customer_note rendue telle quelle',
    mis.customer_note === 'Livrer avant vendredi.\nAjouter 10 g WHITE WIDOW V3.');
dit('plus de lignes ni de total dans la reponse',
    mis.lignes === undefined && mis.total_cts === undefined);

console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko ? 1 : 0);
