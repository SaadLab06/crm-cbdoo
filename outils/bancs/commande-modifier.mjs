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
//   - un retrait qui ne part pas en quantite zero ;
//   - un ajout qui emporte un « id » et deviendrait une modification ;
//   - une note client qui ECRASE l'ancienne au lieu de s'y ajouter ;
//   - un prix unitaire calcule sur le total de ligne quand la quantite
//     n'est pas 1.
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
const corps = {
    commande_id: '457118',
    retirer: ['428258', '428260', '428256'],
    ajouter: [
        { produit: 'WHITE WIDOW V3 - 10 grammes', product_id: 45380, variation_id: 45385, quantite: 1 },
        { produit: 'WHITE WIDOW V3 - 4 grammes', product_id: 45380, variation_id: 45386, quantite: 1 },
        { produit: 'WHITE WIDOW V3 - 1 gramme', product_id: 45380, variation_id: 48427, quantite: 1 },
        { produit: 'AK-47 CBD - 50 grammes', product_id: 91992, variation_id: 91997, quantite: 1 },
    ],
    note: 'Enlever 50 g AK-47 CBD. Ajouter 14 g WHITE WIDOW V3.',
};
const construire = (noteWoo) => executer('Construire la modification', {
    entree: [{ json: noteWoo === undefined ? {} : { customer_note: noteWoo } }],
    parNom: { Webhook: [{ json: { body: corps } }] },
})[0].json;

const s = construire('Livrer avant vendredi.');
dit('7 line_items (3 retraits + 4 ajouts)', s.line_items.length === 7, String(s.line_items.length));
dit('les retraits sont en quantite 0',
    s.line_items.slice(0, 3).every((l) => l.quantity === 0 && Number.isInteger(l.id)));
dit('les retraits portent un id NUMERIQUE', s.line_items[0].id === 428258, String(s.line_items[0].id));
dit('les ajouts n ont PAS d id', s.line_items.slice(3).every((l) => l.id === undefined));
dit('les ajouts portent product_id + variation_id',
    s.line_items[3].product_id === 45380 && s.line_items[3].variation_id === 45385);
dit('aucun prix n est envoye',
    s.line_items.every((l) => l.total === undefined && l.subtotal === undefined));
dit('la note est AJOUTEE a la suite',
    s.customer_note === 'Livrer avant vendredi.\nEnlever 50 g AK-47 CBD. Ajouter 14 g WHITE WIDOW V3.',
    JSON.stringify(s.customer_note));
dit('note vide au depart : pas de saut de ligne en tete',
    construire('').customer_note === corps.note);
dit('customer_note absente : pas de « undefined » dans la note',
    construire(undefined).customer_note === corps.note);

const simple = executer('Construire la modification', {
    entree: [{ json: { customer_note: '' } }],
    parNom: { Webhook: [{ json: { body: {
        commande_id: '1', retirer: [], note: 'x',
        ajouter: [{ produit: 'GRINDER', product_id: 123, quantite: 2 }],
    } } }] },
})[0].json;
dit('produit sans variation : pas de variation_id a zero',
    simple.line_items[0].variation_id === undefined && simple.line_items[0].quantity === 2);

// --- 2. Mettre en forme la reponse -----------------------------------
// Vraies valeurs de la commande 457118 : les prix doivent ressortir
// EXACTEMENT comme ils sont en base.
const mis = executer('Mettre en forme la reponse', { entree: [{ json: { line_items: [
    { id: 428256, name: '\u{1F381} - GORILLA GLUE - 10 grammes', quantity: 1, total: '0.00' },
    { id: 428257, name: 'LA CRÈME - 20 grammes', quantity: 1, total: '59.98' },
    { id: 428258, name: 'WHITE WIDOW V3 - 1 gramme', quantity: 1, total: '3.47' },
    { id: 428259, name: 'SMALL BUD OG - 10 grammes', quantity: 1, total: '15.76' },
    { id: 428260, name: 'AK-47 CBD - 100 grammes', quantity: 1, total: '127.76' },
    { id: 428261, name: 'BOX SIGNATURE - 5 grammes', quantity: 1, total: '18.90' },
] } }] })[0].json;

dit('ok: true', mis.ok === true);
dit('six lignes rendues', mis.lignes.length === 6);
dit('LA CRÈME ressort a 5998 cts', mis.lignes[1].prix_unitaire_cts === 5998,
    String(mis.lignes[1].prix_unitaire_cts));
dit('WHITE WIDOW 1 g ressort a 347 cts', mis.lignes[2].prix_unitaire_cts === 347,
    String(mis.lignes[2].prix_unitaire_cts));
dit('AK-47 ressort a 12776 cts', mis.lignes[4].prix_unitaire_cts === 12776,
    String(mis.lignes[4].prix_unitaire_cts));
dit('le cadeau reste a 0', mis.lignes[0].prix_unitaire_cts === 0);
dit('total_cts = 22587, comme en base', mis.total_cts === 22587, String(mis.total_cts));
dit('woo_line_id est une chaine', typeof mis.lignes[0].woo_line_id === 'string');

const qte = executer('Mettre en forme la reponse', { entree: [{ json: { line_items: [
    { id: 1, name: 'OG KUSH - 10 grammes', quantity: 3, total: '90.00' },
] } }] })[0].json;
dit('quantite 3 : prix UNITAIRE, pas total de ligne',
    qte.lignes[0].prix_unitaire_cts === 3000, String(qte.lignes[0].prix_unitaire_cts));
dit('quantite 3 : total_cts = 9000', qte.total_cts === 9000, String(qte.total_cts));

console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko ? 1 : 0);
