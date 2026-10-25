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

// La reponse reelle du 25/10/2026, anonymisee (voir le cas « REEL »).
function reponseReelle(numero, inverse, { retire = true, sansDepot = false } = {}) {
    const ev = (code, date, labelLong) => ({ code, date, label: null, labelLong });
    const evenements = [
        ev('PCHMQT', '2026-10-03T11:02:00.000', 'Votre colis est en preparation chez l expediteur.'),
        ev('DEPSIO', '2026-10-03T19:40:00.000', 'Votre colis a ete depose.'),
        ev('PCHTRI', '2026-10-04T02:15:00.000', 'Votre colis est en cours d acheminement.'),
        ev('PCHIND', '2026-10-04T23:50:00.000', 'Votre colis est en cours d acheminement.'),
        ev('AARCFM', '2026-10-05T07:30:00.000', 'Votre colis est arrive sur son site de distribution.'),
        ev('PRELIV', '2026-10-05T09:10:00.000', 'Votre colis sera livre dans votre point de retrait.'),
        ...(sansDepot ? [] : [ev('AARREL', '2026-10-05T16:16:00.000',
            'Votre Colissimo vous attend dans votre point de retrait. Il y est conserve 10 jours.')]),
        ...(retire ? [ev('LIVCFM', '2026-10-07T18:28:00.000', 'Votre colis est livré.')] : []),
    ];
    const pas = (i, status, labelShort, date) => ({ status, labelShort, ...(date ? { date } : {}) });
    return {
        lang: 'fr_FR',
        status: [{ code: '0', message: 'OK' }],
        parcel: {
            parcelNumber: numero,
            removalPoint: { name: 'RELAIS ANONYME', zipCode: '00000' },
            step: [pas(0, A, 'Votre colis a ete pris en charge'), pas(1, A, 'Votre colis est en preparation', '2026-10-03T11:02:00.000'),
                   pas(2, A, 'Votre colis est en cours d acheminement'), pas(3, A, 'Votre colis est arrive'),
                   pas(4, A, 'Votre Colissimo vous attend dans votre point de retrait'),
                   retire ? pas(5, A, 'Votre Colissimo a ete retire', '2026-10-07T18:28:00.000') : pas(5, I, 'Votre Colissimo a ete retire')],
            event: inverse ? [...evenements].reverse() : evenements,
        },
    };
}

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
    // REPONSE REELLE (25/10/2026), ANONYMISEE : colis relais de la commande
    // 457916. REELS : les codes, AARREL (« vous attend dans votre point de
    // retrait », 2026-10-05T16:16) et LIVCFM (« Votre colis est livre. »,
    // 2026-10-07T18:28), le texte dans labelLong et label a null,
    // removalPoint objet, step[4] sans date et step[5] « retire » date.
    // INVENTES : le numero, le point de retrait, les dates et libelles des
    // autres evenements (PCHMQT, DEPSIO, PCHTRI, PCHIND, PRELIV, AARCFM),
    // et l'ORDRE du tableau — d'ou la meme reponse dans les deux ordres.
    ['REEL relais retire (ordre chrono)', reponseReelle('9M00000000016', false)],
    ['REEL relais retire (ordre inverse)', reponseReelle('9M00000000017', true)],
    ['REEL relais au point, pas retire', reponseReelle('9M00000000018', false, { retire: false })],
    ['removalPoint, step 4 actif, sans AARREL', reponseReelle('9M00000000019', false, { retire: false, sansDepot: true })],
    ['erreur terminale 105', { lang:'fr_FR', status:[{code:'105'}], parcel:{ parcelNumber: 'X1' } }],
    ['code inattendu 999', { lang:'fr_FR', status:[{code:'999'}], parcel:{ parcelNumber: 'X2' } }],
    ['parcel ABSENT (le crash d avant)', { lang:'fr_FR', status:[{code:'0'}] }],
    ['reponse vide', {}],
    // EXECUTION 365176 (25/10/2026), anonymisee : une reponse de TROP, pour
    // un numero que personne n'a demande (6C21248068652, commande 457925,
    // LIVCFM 02/10 09:50), arrivee a la position du colis 9M01443811482
    // (commande 457973). L'ancien repli par position lui a donne cette
    // livraison. Ici : meme forme, meme position.
    ['365176 : numero rendu NON demande', reponseLivree('6C00000000652', '457925', '2026-10-02T09:50:00.000')],
    ['365176 : la vraie reponse du colis R7', reponseEnRoute('9M00000000482', '457973')],
    ['reference commande DIFFERENTE', reponseLivree('9M00000000500', '999999', '2026-10-09T10:00:00.000')],
    ['reference commande egale', reponseLivree('9M00000000501', '458001', '2026-10-09T10:00:00.000')],
    ['105 SANS numero rendu', { lang:'fr_FR', status:[{code:'105'}], parcel:{} }],
];

// Deux formes courtes pour les cas d'origine : livre (step 5 date) ou en
// route, avec la reference commande que Colissimo renvoie.
function reponseLivree(numero, reference, date) {
    return { lang: 'fr_FR', status: [{ code: '0' }], parcel: { parcelNumber: numero, customerParcelReference: reference,
        step: [etape(0, A), etape(1, A), etape(2, A), etape(3, A), etape(4, A), etape(5, A, date, 'LIVCFM')],
        event: [{ code: 'LIVCFM', date, label: null, labelLong: 'Votre colis est livré.' }] } };
}
function reponseEnRoute(numero, reference) {
    return { lang: 'fr_FR', status: [{ code: '0' }], parcel: { parcelNumber: numero, customerParcelReference: reference,
        step: [etape(0, A), etape(1, A), etape(2, A), etape(3, I), etape(4, I), etape(5, I)],
        event: [{ code: 'PCHTRI', date: '2026-10-09T02:15:00.000', label: null, labelLong: 'Votre colis est en cours d acheminement.' }] } };
}

const entrees = [
    { json: { commande_id: '451238', numero_suivi: '6C21166344180' } },
    { json: { commande_id: '450911', numero_suivi: '6C21165879348' } },
    { json: { commande_id: '450938', numero_suivi: '9M01407584834' } },
    { json: { commande_id: 'R1',     numero_suivi: 'CG037244638FR', colis_id: 71 } },
    { json: { commande_id: 'R2',     numero_suivi: 'CG037247308FR', colis_id: 72 } },
    { json: { commande_id: 'R3',     numero_suivi: '9M00000000016', colis_id: 73 } },
    { json: { commande_id: 'R4',     numero_suivi: '9M00000000017', colis_id: 74 } },
    { json: { commande_id: 'R5',     numero_suivi: '9M00000000018', colis_id: 75 } },
    { json: { commande_id: 'R6',     numero_suivi: '9M00000000019', colis_id: 76 } },
    { json: { commande_id: 'C104',   numero_suivi: 'X1' } },
    { json: { commande_id: 'C999',   numero_suivi: 'X2' } },
    { json: { commande_id: 'CVIDE',  numero_suivi: 'X3' } },
    { json: { commande_id: 'CNUL',   numero_suivi: 'X4' } },
    // 365176 : R7 est a la MEME POSITION que la reponse de trop.
    { json: { commande_id: '457973', numero_suivi: '9M00000000482', colis_id: 77 } },
    { json: { commande_id: '458000', numero_suivi: '9M00000000500', colis_id: 78 } },
    { json: { commande_id: '458001', numero_suivi: '9M00000000501', colis_id: 79 } },
    { json: { commande_id: 'C105N',  numero_suivi: 'X5', colis_id: 80 } },
];

const $input = { all: () => cas.map(([, r], i) => ({ json: r, pairedItem: { item: i } })) };
const $ = () => ({ all: () => entrees, itemMatching: (i) => entrees[i] });
const journal = [];
const console2 = { log: (m) => journal.push(m) };

const sortie = new Function('$input', '$', 'console', code)($input, $, console2);

console.log('--- JOURNAL ---');
journal.forEach((l) => console.log('  ' + l));
console.log('\n--- SORTIE : ' + sortie.length + ' items pour ' + cas.length + ' entrees ---');
sortie.forEach((o) => {
    console.log('  ' + String(o.json.commande_id).padEnd(8) + String(o.json.numero_suivi).padEnd(16) + ' -> ' + JSON.stringify(o.json));
});

// --- ASSERTIONS (25/10/2026) -------------------------------------------
// Jusqu'ici ce banc AFFICHAIT sans rien verifier : il passait meme quand
// le code ne lisait pas le depot (label au lieu de labelLong, code AARREL
// inconnu). Desormais il echoue.
const par = (colisId) => sortie.find((o) => o.json.colis_id === colisId)?.json ?? {};
const parCommande = (id) => sortie.find((o) => o.json.commande_id === id)?.json ?? {};
const DEPOT = '2026-10-05T16:16:00.000', RETRAIT = '2026-10-07T18:28:00.000';
const t = [
    // Une sortie par reponse RATTACHEE A SON NUMERO : 13 cas d'avant moins
    // les deux sans numero (parcel absent, reponse vide), plus R7 et la
    // reference egale. Jamais la reponse de trop, la reference differente,
    // le 105 sans numero.
    ['une sortie par reponse rattachee a son numero, et rien d autre', sortie.length === 13],
    ['365176 : le numero non demande ne sort pas', !sortie.some((o) => o.json.numero_suivi === '6C00000000652')],
    ['365176 : R7 (meme position) ne recoit PAS la livraison du 02/10', par(77).livre_le === null
        && par(77).code === 'PCHTRI' && sortie.filter((o) => o.json.colis_id === 77).length === 1],
    ['365176 : le journal nomme la reponse ignoree',
        journal.some((l) => String(l).includes('ignoree : numero rendu 6C00000000652'))],
    ['reference commande differente : rien pour le colis, journalise', !sortie.some((o) => o.json.colis_id === 78)
        && journal.some((l) => String(l).includes('reference commande 999999'))],
    ['reference commande egale : rattache', par(79).livre_le === '2026-10-09T10:00:00.000'],
    ['105 sans numero rendu : rien, journalise', !sortie.some((o) => o.json.colis_id === 80)
        && journal.some((l) => String(l).includes('aucun parcel.parcelNumber (code 105)'))],
    ['aucun rattachement sans numero (parcel absent, reponse vide)',
        !sortie.some((o) => ['CVIDE', 'CNUL'].includes(o.json.commande_id))],
    ['451238 : livre le 18/08 15:03, pas de relais', parCommande('451238').livre_le === '2026-08-18T15:03:09.994'
        && parCommande('451238').relais_le === null],
    ['REEL retire : relais_le = AARREL (depot), meme si LIVCFM est le dernier', par(73).relais_le === DEPOT],
    ['REEL retire : livre_le = step 5 (retrait)', par(73).livre_le === RETRAIT],
    ['REEL retire : dernier evenement LIVCFM, libelle lu dans labelLong', par(73).code === 'LIVCFM'
        && par(73).label === 'Votre colis est livré.'],
    ['REEL retire : expedie_le = premier evenement', par(73).expedie_le === '2026-10-03T11:02:00.000'],
    ['REEL ordre inverse : memes depot, retrait, dernier evenement', par(74).relais_le === DEPOT
        && par(74).livre_le === RETRAIT && par(74).code === 'LIVCFM' && par(74).dernier_le === RETRAIT],
    ['REEL au point de retrait, pas retire : relais_le pose, pas de livre_le', par(75).relais_le === DEPOT
        && par(75).livre_le === null && par(75).code === 'AARREL'],
    ['PRELIV (« ... dans votre point de retrait ») n est jamais pris pour le depot', par(76).relais_le === null],
    ['removalPoint sans depot reconnu : signale dans le journal',
        journal.some((l) => String(l).includes('Point de retrait SANS depot reconnu pour 9M00000000019'))],
    ['removalPoint avec depot reconnu : rien a signaler',
        !journal.some((l) => /SANS depot reconnu pour 9M0000000001[678]/.test(String(l)))],
    ['ancien cas relais par libelle (sans code connu) : depot 10:41', parCommande('R1').relais_le === '2026-10-05T10:41:00.000'],
    ['ancien cas MD2 : depot 14:19, retrait 15:16', parCommande('R2').relais_le === '2026-10-05T14:19:00.000'
        && parCommande('R2').livre_le === '2026-10-05T15:16:00.000'],
    ['erreur 105 : erreur posee', parCommande('C104').erreur === '105'],
];
console.log('\n--- ASSERTIONS ---');
let ok = true;
for (const [nom, vrai] of t) { if (!vrai) ok = false; console.log('  ' + (vrai ? 'OK  ' : 'ECHEC ') + nom); }
if (ok) console.log('TOUT PASSE');
process.exit(ok ? 0 : 1);
