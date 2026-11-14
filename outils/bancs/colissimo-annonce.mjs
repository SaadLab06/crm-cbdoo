// =====================================================================
// Banc d'essai — l'annonce Colissimo PCHMQT n'est pas un scan (14/11/2026)
// =====================================================================
//
// LE CAS REEL : commande 460849 (Colissimo avec signature, Belgique),
// payee le 03/11 a 20:19 (Paris). Etiquette creee et commande passee en
// completed le 04/11 a 09:21 ; La Poste pose aussitot l'evenement PCHMQT
// (« Votre Colissimo va bientot nous etre confie ! Il est en cours de
// preparation »). Le colis n'est depose au point postal que le 07/11 (le
// plugin passe la commande en lpc_transit a 11:47). Entre le 04 et le
// 07/11, le CRM l'affichait « En acheminement » : tout code Colissimo
// valait scan. Jay ne l'a pas vu.
//
// Attendu : completed + PCHMQT seul = pas encore parti, donc « Retard
// expedition » une fois la grace passee (lendemain du jour prevu, 12h) —
// dans l'onglet Transporteur (calculerStatutColis) ET au niveau de la
// commande (calculerRetardExpedition / File du jour / Commandes).
//
//     node outils/bancs/colissimo-annonce.mjs
// =====================================================================

import { calculerStatutColis, calculerRetardExpedition, meilleurColis, rangColis }
    from '../../statut-commande.js';

const commande = {
    date_commande: '2026-11-03T19:18:56Z',
    date_paiement: '2026-11-03T19:19:23Z',
    mode_livraison: 'Colissimo avec signature',
    pays: 'BE',
};
const colis = (statutWoo, dernierCode, champs = {}) => ({
    ...commande,
    transporteur: 'colissimo',
    etat: 'en_cours',
    statut: statutWoo,          // calculerStatutColis lit le statut WOO ici
    dernier_code: dernierCode,
    expedie_le: '2026-11-04T08:21:17Z',
    ...champs,
});
const auNiveauCommande = (statutWoo, dernierCode, etatColis = 'en_cours') => ({
    ...commande,
    statut: statutWoo,
    colis_transporteur: 'colissimo',
    colis_etat: etatColis,
    colis_dernier_code: dernierCode,
});

const jeudi5 = new Date('2026-11-05T15:00:00+01:00');      // grace passee
const mercredi4 = new Date('2026-11-04T12:00:00+01:00');   // jour prevu, pas encore en retard
const vendredi7 = new Date('2026-11-07T15:00:00+01:00');   // depose, lpc_transit

const r = {
    annonceJ1: calculerStatutColis(colis('completed', 'PCHMQT'), jeudi5),
    annonceJ0: calculerStatutColis(colis('completed', 'PCHMQT'), mercredi4),
    depose: calculerStatutColis(colis('lpc_transit', 'PCHMQT'), vendredi7),
    vraiScan: calculerStatutColis(colis('completed', 'PCHEXP'), jeudi5),
    livre: calculerStatutColis(colis('lpc_delivered', 'PCHEXP'), vendredi7),
    chronoDc: calculerStatutColis({ ...colis('completed', 'DC'), transporteur: 'chronopost',
        mode_livraison: 'Chronopost', pays: 'FR' }, jeudi5),
    commandeAnnonce: calculerRetardExpedition(auNiveauCommande('completed', 'PCHMQT'), jeudi5),
    commandeScan: calculerRetardExpedition(auNiveauCommande('completed', 'PCHEXP'), jeudi5),
    commandeTransit: calculerRetardExpedition(auNiveauCommande('lpc_transit', 'PCHMQT'), jeudi5),
};
for (const [nom, s] of Object.entries(r)) console.log('  ' + nom.padEnd(16) + JSON.stringify(s));

// Etiquette reimprimee (457890, 30/09) : une ligne PCHMQT fantome a cote
// d'une ligne qui a bouge. C'est la ligne qui bouge qui compte.
const fantome = { transporteur: 'colissimo', statut: 'en_cours', dernier_code: 'PCHMQT', maj_le: '2026-11-03T00:00:00Z' };
const bouge = { transporteur: 'colissimo', statut: 'en_cours', dernier_code: 'PCHEXP', maj_le: '2026-10-01T00:00:00Z' };
const livreK = { transporteur: 'colissimo', statut: 'livre', dernier_code: 'LIVCFM', maj_le: '2026-10-01T00:00:00Z' };

console.log('\n--- ASSERTIONS ---');
const t = [
    ['460849 le 05/11 : completed + PCHMQT seul = « Retard expedition », prevu le 04/11',
        r.annonceJ1.code === 'retard_expedition' && r.annonceJ1.detail?.prevu === '2026-11-04'],
    ['460849 le 04/11 a midi : « Pas encore expedie » (la grace court jusqu\'au 05/11 12h)',
        r.annonceJ0.code === 'pas_expedie'],
    ['Depose (lpc_transit), meme si la ligne colis dit encore PCHMQT : en acheminement',
        r.depose.code === 'acheminement'],
    ['Un vrai evenement La Poste (PCHEXP) reste un scan : jamais « Retard expedition »',
        r.vraiScan.code !== 'retard_expedition' && r.vraiScan.code !== 'pas_expedie'],
    ['lpc_delivered : livre, inchange', r.livre.code === 'livre'],
    ['Chronopost DC : toujours « pas parti », inchange',
        r.chronoDc.code === 'retard_expedition' || r.chronoDc.code === 'pas_expedie'],
    ['Niveau commande (File du jour, Commandes) : completed + PCHMQT = retard d\'expedition',
        r.commandeAnnonce !== null && r.commandeAnnonce.prevu === '2026-11-04'],
    ['Niveau commande : completed + PCHEXP = pas de retard', r.commandeScan === null],
    ['Niveau commande : lpc_transit = pas de retard', r.commandeTransit === null],
    ['Etiquette reimprimee : la ligne qui bouge passe devant le fantome PCHMQT',
        meilleurColis([fantome, bouge]) === bouge && rangColis(fantome) > rangColis(bouge)],
    ['Etiquette reimprimee : la ligne livree passe devant le fantome PCHMQT',
        meilleurColis([fantome, livreK]) === livreK],
];
let ok = true;
for (const [nom, vrai] of t) { if (!vrai) ok = false; console.log('  ' + (vrai ? 'OK  ' : 'ECHEC ') + nom); }
process.exit(ok ? 0 : 1);
