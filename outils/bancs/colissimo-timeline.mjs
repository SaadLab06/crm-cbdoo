// =====================================================================
// Banc d'essai — « Lire la timeline Colissimo »
// =====================================================================
//
// POURQUOI CE FICHIER EXISTE.
// Quatre formes de reponse supposees en deux jours ont produit quatre
// pannes silencieuses : le suffixe FR de Chronopost, le {8} de GLS, le
// `status` de Colissimo qui est un TABLEAU, et ses steps qui sont sous
// `parcel` et non a la racine. Chaque fois, le code avait ete ecrit
// contre une forme DECRITE, jamais contre une forme CAPTUREE.
//
// LA REGLE QUI EN SORT : un parseur de reponse externe ne se livre pas
// sans avoir ete EXECUTE contre la forme mesuree. Ce banc est ce qui rend
// la regle applicable — il extrait le code du workflow tel qu'il sera
// importe dans n8n, lui donne des reponses batties sur le releve reel, et
// montre ce qui sort.
//
// IL A DEJA SERVI : il a attrape `Number(null) === 0`, qui faisait
// attribuer le numero 0 a tout step depourvu de champ numerique — donc
// aucun step ne valait 5, donc aucune livraison n'aurait ete detectee.
// La relecture ne l'avait pas vu.
//
// CE QU'IL N'EST PAS : une preuve que la forme est la bonne. Les noms de
// champs des steps (`no`, `status`, `date`) restent DEDUITS du releve et
// non confirmes un par un — c'est le releve de forme journalise par le
// noeud qui les confirmera, a la premiere execution reelle.
//
// USAGE
//     node outils/bancs/colissimo-timeline.mjs
// =====================================================================

import { readFileSync } from 'node:fs';
// Le code teste est EXTRAIT DU WORKFLOW, pas recopie : on eprouve ce qui
// sera importe dans n8n, jamais une variante.
const wf = JSON.parse(readFileSync('infra/n8n-colissimo-rattrapage.workflow.json', 'utf8'));
const code = wf.nodes.find((n) => n.name === 'Lire la timeline Colissimo')
    .parameters.jsCode;

const etape = (no, statut, date, ev) => {
    const s = { no: String(no), status: statut };
    if (date) s.date = date;
    if (ev) s.event = { code: ev, labelLong: 'peu importe' };
    return s;
};
const A = 'STEP_STATUS_ACTIVE', I = 'STEP_STATUS_INACTIVE';

// Forme MESUREE le 22/08/2026 : racine {lang,status,parcel}, status TABLEAU,
// steps sous parcel.step.
const reponse = (numero, steps, ev) => ({
    lang: 'fr_FR',
    status: [{ code: '0', message: 'OK' }],
    parcel: { parcelNumber: numero, step: steps, ...(ev ? { event: { code: ev } } : {}) },
});

const cas = [
    ['451238 LIVREE (le cas qui compte)', reponse('6C21166344180', [
        etape(0, A), etape(1, A, '2026-08-16T09:00:00.000'), etape(2, A),
        etape(3, A), etape(4, A),
        etape(5, A, '2026-08-18T15:03:09.994', 'LIVRDT')])],
    ['450911 retour expediteur (step 4)', reponse('6C21165879348', [
        etape(0, A), etape(1, A), etape(2, A), etape(3, A),
        etape(4, A, '2026-08-19T11:00:00.000', 'RENDID'), etape(5, I)])],
    ['sans numero de step (repli position)', reponse('9M01407584834',
        [A,A,A,A,A].map((s) => ({ status: s }))
          .concat([{ status: A, date: '2026-08-20T10:00:00.000' }]))],
    // 031 (05/10/2026) : un colis POINT DE RETRAIT, d'apres CG037244638FR
    // (laposte.fr) : « vous attend dans votre point de retrait » 10:41,
    // retire (step 5, « livre ») 13:27. Les codes d'evenement sont
    // SUPPOSES (MD2 / DI1) : ici c'est le libelle qui doit suffire.
    ['CG037244638FR relais, pas retire', {
        ...reponse('CG037244638FR', [etape(0, A), etape(1, A, '2026-10-03T09:00:00.000'),
            etape(2, A), etape(3, A), etape(4, A, '2026-10-05T10:41:00.000'), etape(5, I)]),
        parcel: { parcelNumber: 'CG037244638FR',
            step: [etape(0, A), etape(1, A, '2026-10-03T09:00:00.000'), etape(2, A), etape(3, A),
                   etape(4, A, '2026-10-05T10:41:00.000'), etape(5, I)],
            event: [
                { code: 'PC1', date: '2026-10-03T09:00:00.000', label: 'Votre colis est pris en charge' },
                { code: 'ET1', date: '2026-10-04T06:12:00.000', label: 'Votre colis est en cours d’acheminement' },
                { code: 'XX9', date: '2026-10-05T10:41:00.000', label: 'Votre Colissimo vous attend dans votre point de retrait' },
            ] } }],
    ['CG037247308FR relais, RETIRE', {
        lang: 'fr_FR', status: [{ code: '0' }],
        parcel: { parcelNumber: 'CG037247308FR',
            step: [etape(0, A), etape(1, A, '2026-10-03T09:00:00.000'), etape(2, A), etape(3, A),
                   etape(4, A, '2026-10-05T14:19:00.000'), etape(5, A, '2026-10-05T15:16:00.000', 'DI1')],
            event: [
                { code: 'PC1', date: '2026-10-03T09:00:00.000', label: 'Votre colis est pris en charge' },
                { code: 'MD2', date: '2026-10-05T14:19:00.000', label: 'Votre Colissimo est mis à disposition dans votre point de retrait' },
                { code: 'DI1', date: '2026-10-05T15:16:00.000', label: 'Votre Colissimo a été retiré' },
            ] } }],
    ['erreur terminale 105', { lang:'fr_FR', status:[{code:'105'}], parcel:{} }],
    ['code inattendu 999', { lang:'fr_FR', status:[{code:'999'}], parcel:{} }],
    ['parcel ABSENT (le crash d avant)', { lang:'fr_FR', status:[{code:'0'}] }],
    ['reponse vide', {}],
];

const entrees = [
    { json: { commande_id: '451238', numero_suivi: '6C21166344180' } },
    { json: { commande_id: '450911', numero_suivi: '6C21165879348' } },
    { json: { commande_id: '450938', numero_suivi: '9M01407584834' } },
    { json: { commande_id: 'R1',     numero_suivi: 'CG037244638FR', colis_id: 71 } },
    { json: { commande_id: 'R2',     numero_suivi: 'CG037247308FR', colis_id: 72 } },
    { json: { commande_id: 'C104',   numero_suivi: 'X1' } },
    { json: { commande_id: 'C999',   numero_suivi: 'X2' } },
    { json: { commande_id: 'CVIDE',  numero_suivi: 'X3' } },
    { json: { commande_id: 'CNUL',   numero_suivi: 'X4' } },
];

const $input = { all: () => cas.map(([, r], i) => ({ json: r, pairedItem: { item: i } })) };
const $ = () => ({ all: () => entrees, itemMatching: (i) => entrees[i] });
const journal = [];
const console2 = { log: (m) => journal.push(m) };

const sortie = new Function('$input', '$', 'console', code)($input, $, console2);

console.log('--- JOURNAL ---');
journal.forEach((l) => console.log('  ' + l));
console.log('\n--- SORTIE : ' + sortie.length + ' items pour ' + cas.length + ' entrees ---');
sortie.forEach((o, i) => {
    console.log('  ' + cas[i][0].padEnd(38) + ' -> ' + JSON.stringify(o.json));
});
