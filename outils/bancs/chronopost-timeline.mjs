// =====================================================================
// Banc d'essai — « Lire l'etat Chronopost »
// =====================================================================
//
// CINQUIEME FORME SUPPOSEE, TROISIEME PERTE SILENCIEUSE PAR pairedItem.
// Le noeud lisait `retour.events` alors que les evenements sont sous
// `retour.listEventInfoComp.events`, et resolvait l'origine par
// pairedItem seul — que le noeud « XML vers JSON » ne propage pas.
// 47 colis interroges chaque heure depuis lundi, zero ecriture, zero
// trace : dernier_check_le NULL partout.
//
// Meme banc que pour Colissimo, meme raison : un parseur de reponse
// externe ne se livre pas sans avoir ete EXECUTE contre la forme mesuree.
// Le code teste est EXTRAIT DU WORKFLOW, pas recopie.
//
//     node outils/bancs/chronopost-timeline.mjs
// =====================================================================

import { readFileSync } from 'node:fs';

const wf = JSON.parse(readFileSync('infra/n8n-colis-polling.workflow.json', 'utf8'));
const code = wf.nodes.find((n) => n.name === "Lire l'etat Chronopost")
    .parameters.jsCode;

// Forme MESUREE le 24/08/2026. Noter le padding : "DC " et "D " avec une
// espace finale, "D" sans — c'est inconstant, et texte() doit l'absorber.
const soap = (numero, events, errorCode = '0') => ({
    'soap:Envelope': { 'soap:Body': { 'ns2:trackSkybillV2Response': {
        return: {
            errorCode,
            listEventInfoComp: { skybillNumber: numero, events },
        },
    } } },
});
const ev = (code, date, label) => ({ code, eventDate: date, eventLabel: label });

const cas = [
    ['LIVRE — code "D " avec espace', soap('XN163160001JB', [
        ev('TA ', '2026-08-22T09:00:00+02:00', 'Pris en charge'),
        ev('D ',  '2026-08-24T12:41:04+02:00', 'Livraison effectuee')])],
    ['EN COURS — dernier code "DC "', soap('XN161113794JB', [
        ev('TA ', '2026-08-23T08:00:00+02:00', 'Pris en charge'),
        ev('DC ', '2026-08-24T12:41:04+02:00', 'En cours de livraison')])],
    ['POINT RELAIS — AB n est PAS une livraison', soap('XS473683111FR', [
        ev('AB', '2026-08-24T10:00:00+02:00', 'Mis a disposition au point de retrait')])],
    ['EXPEDIE, AUCUN SCAN', soap('CG036866375FR', [])],
    ['events OBJET et non tableau', soap('XN159951573JB',
        ev('D', '2026-08-19T11:14:00+02:00', 'Livraison effectuee'))],
    ['errorCode non nul', soap('XX000000000FR', [], '102')],
    ['reponse illisible (pas de return)', { autre: 'chose' }],
];

const entrees = [
    { json: { id: 1, numero_suivi: 'XN163160001JB' } },
    { json: { id: 2, numero_suivi: 'XN161113794JB' } },
    { json: { id: 3, numero_suivi: 'XS473683111FR' } },
    { json: { id: 4, numero_suivi: 'CG036866375FR' } },
    { json: { id: 5, numero_suivi: 'XN159951573JB' } },
    { json: { id: 6, numero_suivi: 'XX000000000FR' } },
    { json: { id: 7, numero_suivi: 'ILLISIBLE' } },
];

// LE NOEUD XML NE PROPAGE PAS pairedItem : on le simule absent, c'est le
// bug de production. itemMatching leve, le repli doit prendre le relais.
const $input = { all: () => cas.map(([, r]) => ({ json: r })) };
const $ = () => ({
    all: () => entrees,
    itemMatching: () => { throw new Error('pairedItem absent (noeud XML)'); },
});
const journal = [];
const sortie = new Function('$input', '$', 'console', code)(
    $input, $, { log: (m) => journal.push(m) });

console.log('--- JOURNAL ---');
journal.forEach((l) => console.log('  ' + l));
console.log('\n--- SORTIE : ' + sortie.length + ' items pour ' + cas.length + ' entrees ---');
sortie.forEach((o, i) => console.log('  ' + cas[i][0].padEnd(42) + ' -> ' + JSON.stringify(o.json)));

const livre = sortie.filter((o) => o.json.statut === 'livre');
console.log('\n--- ASSERTIONS ---');
const t = [
    ['un item par colis', sortie.length === cas.length],
    ['exactement 2 livres (D et D , jamais AB ni DC)', livre.length === 2],
    ['la date de livraison est celle du code D',
        livre[0]?.json.livre_le === '2026-08-24T12:41:04+02:00'],
    ['AB reste en_cours', sortie[2].json.statut === 'en_cours'],
    ['DC reste en_cours', sortie[1].json.statut === 'en_cours'],
    ['errorCode non nul : tout a null, seul check_le avancera',
        sortie[5].json.statut === null && sortie[5].json.code === null],
    ['reponse illisible : idem, aucune perte', sortie[6].json.statut === null],
    ['origine retrouvee malgre pairedItem absent',
        sortie.every((o, i) => o.json.colis_id === entrees[i].json.id)],
];
let ok = true;
for (const [nom, vrai] of t) { if (!vrai) ok = false; console.log('  ' + (vrai ? 'OK  ' : 'ECHEC ') + nom); }
process.exit(ok ? 0 : 1);
