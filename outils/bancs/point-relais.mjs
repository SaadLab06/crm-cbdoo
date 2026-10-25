// =====================================================================
// Banc d'essai — situerColis : qui dit « retire », et a quelle date
// =====================================================================
//
// LA REGLE GLS DU 25/10/2026 (Karol). On ne sait pas si DELIVEREDPS est le
// depot au relais ou le retrait par le client : on le tient pour le DEPOT.
// Le retrait GLS n'est connu QUE par le clic « Retiré » de Jay. L'appel de
// bienvenue d'une commande GLS relais part au clic, jamais a DELIVEREDPS.
// Chronopost inchange (AB = depot, RI = retrait), Colissimo inchange (031).
//
// La tache de livraison (n8n) lit vue_colis, le statut CRM lit
// situerColis : la meme regle ecrite deux fois (migration 032 et
// statut-commande.js). Ce banc tient la moitie JavaScript. La moitie SQL
// se controle en base avec le bloc de fin de la migration 032.
//
//     node outils/bancs/point-relais.mjs
// =====================================================================

import { situerColis } from '../../statut-commande.js';

const maintenant = new Date('2026-10-25T12:00:00+01:00');
const ilYa = (jours) => new Date(maintenant.getTime() - jours * 86400000).toISOString();
const colis = (transporteur, champs) => ({ transporteur, statut: 'en_cours', dernier_code: null,
    livre_le: null, dernier_evenement_le: null, maj_le: ilYa(30), retire_le: null, relais_depuis: null, ...champs });
const situer = (k) => situerColis(k, { modeRelais: true, maintenant });

// Le polling GLS pose statut 'livre' + livre_le a DELIVEREDPS et cesse
// d'interroger le colis (infra/n8n-colis-polling.md).
const glsDps = (jours, champs = {}) => colis('gls', { statut: 'livre', dernier_code: 'DELIVEREDPS', livre_le: ilYa(jours), ...champs });

const r = {
    gls2: situer(glsDps(2)),
    gls20: situer(glsDps(20)),
    glsClic: situer(glsDps(20, { retire_le: ilYa(0) })),
    glsDelivered: situer(colis('gls', { statut: 'livre', dernier_code: 'DELIVERED', livre_le: ilYa(1) })),
    ab20: situer(colis('chronopost', { dernier_code: 'AB', dernier_evenement_le: ilYa(20) })),
    ri: situer(colis('chronopost', { statut: 'livre', dernier_code: 'RI', livre_le: ilYa(1) })),
    coli20: situer(colis('colissimo', { relais_depuis: ilYa(20) })),
};
for (const [nom, s] of Object.entries(r)) console.log('  ' + nom.padEnd(14) + JSON.stringify(s));

console.log('\n--- ASSERTIONS ---');
const t = [
    ['GLS DELIVEREDPS 2 j : au relais, depuis le DELIVEREDPS, aucune date de livraison',
        r.gls2.etat === 'relais' && r.gls2.relais_depuis === ilYa(2) && r.gls2.livre_le === null && r.gls2.retire_le === null],
    ['GLS DELIVEREDPS 20 j sans clic : « non confirmé », TOUJOURS sans date de livraison (032)',
        r.gls20.etat === 'livre' && r.gls20.non_confirme === true && r.gls20.livre_le === null && r.gls20.retire_le === null],
    ['GLS DELIVEREDPS + clic « Retiré » : livre a la date du clic, et seulement la',
        r.glsClic.etat === 'livre' && r.glsClic.livre_le === ilYa(0) && r.glsClic.retire_le === ilYa(0)],
    ['GLS DELIVERED (domicile) : livre, inchange',
        r.glsDelivered.etat === 'livre' && r.glsDelivered.livre_le === ilYa(1)],
    ['Chronopost AB 20 j : inchange (« non confirmé », date du depot)',
        r.ab20.etat === 'livre' && r.ab20.non_confirme === true && r.ab20.livre_le === ilYa(20)],
    ['Chronopost RI : retire, inchange', r.ri.etat === 'livre' && r.ri.retire_le === ilYa(1)],
    ['Colissimo relais 20 j : inchange (« non confirmé », date du depot)',
        r.coli20.etat === 'livre' && r.coli20.non_confirme === true && r.coli20.livre_le === ilYa(20)],
];
let ok = true;
for (const [nom, vrai] of t) { if (!vrai) ok = false; console.log('  ' + (vrai ? 'OK  ' : 'ECHEC ') + nom); }
process.exit(ok ? 0 : 1);
