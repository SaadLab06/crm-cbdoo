// =====================================================================
// Banc d'essai : le pont « retours LUMECAV », de bout en bout, sur une
// vraie base (migration 034, 14/11/2026)
// =====================================================================
//
// CE QU'IL VERIFIE. Un colis retour photographie a LUMECAV arrive seul
// dans GET /api/retours (numero « SAV n », photo copiee, statut « Reçu à
// l'entrepôt », commande connue ou non, transporteur absent) ; le releve
// est REJOUABLE sans doublon, y compris quand l'accuse « pris » se perd ou
// est refuse ; la decision de Jay (remise en stock, renvoi) est ecrite
// PUIS envoyee, et retentee seule quand LUMECAV ne repond pas ; un refus
// definitif de LUMECAV s'affiche et n'est plus retente ; « traité » et son
// resume reviennent ; AUCUN mouvement de stock n'est ecrit pour ces
// retours ; un retour saisi a la main par Jay se comporte comme avant ;
// la cle de LUMECAV n'apparait dans aucun journal ni aucune reponse.
// Et, depuis la migration 035 : les lignes de stock de Jay (mouvements_sav)
// partent au CRM LUMECAV par le meme releve, sans toucher au flux n8n.
//
// COMMENT. Deux « processus » dans un seul : server.js (importe ici, comme
// dans stock-mouvements.mjs), sur une VRAIE base crm_cbdoo, et le faux CRM
// LUMECAV de outils/bancs/retours-faux-lumecav.mjs, branche sur `fetch`.
// Les webhooks n8n des renvois (Google Sheet) repondent { ok: true }.
//
// IL FAUT UNE BASE POSTGRESQL 16 LOCALE crm_cbdoo (db/schema.sql, les
// migrations 013 a 034, db/grants.sql, le mot de passe de crm_web pose).
// Sans les deux variables ci-dessous, le banc s'arrete en le disant, sans
// echouer : `npm run bancs` reste jouable sans base (il joue, lui,
// outils/bancs/retours-lumecav-liaison.mjs, qui n'en demande pas).
//
//     BANC_ADMIN_CRM_URL  postgres://postgres:...@127.0.0.1:5432/crm_cbdoo  (semis, verifs)
//     BANC_CRM_URL        postgres://crm_web:...@127.0.0.1:5432/crm_cbdoo   (le serveur)
//
// Une base jetable en trois commandes : infra/retours-lumecav.md, section
// « Rejouer les essais ».
//
// USAGE : npm run banc:retours
// =====================================================================

import pg from 'pg';
import { hash } from '@node-rs/argon2';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { creerFauxLumecav } from './retours-faux-lumecav.mjs';

const manquantes = ['BANC_ADMIN_CRM_URL', 'BANC_CRM_URL'].filter((v) => !process.env[v]);
if (manquantes.length > 0) {
    console.log(`[banc retours] non lance : il faut une base PostgreSQL locale (${manquantes.join(', ')} manquante(s)). Voir l'en-tete du fichier.`);
    process.exit(0);
}

const PORT = 3985;
const MOT_DE_PASSE = 'banc-essai-mot-de-passe';
const ADRESSE_LUMECAV = 'https://lumecav.banc.invalid';
const APIKEY = 'banc-apikey-lumecav-sans-valeur-reelle';
const JETON = 'banc-jeton-lumecav-sans-valeur-reelle.aaaa.bbbb';
const RACINE = path.dirname(path.dirname(import.meta.dirname));
const COMMANDE = 'banc-457380';
const NUMERO = '99457380';

// --- La base, cote banc ----------------------------------------------
const admin = new pg.Pool({ connectionString: process.env.BANC_ADMIN_CRM_URL, max: 2 });
const lire = async (texte, params) => (await admin.query(texte, params)).rows;

const REF_STOCK = 'banc-lu18';
// La mise en service de l'envoi des lignes de stock : il y a une heure.
const DEPUIS = new Date(Date.now() - 3600_000).toISOString();

async function nettoyer() {
    await admin.query(`DELETE FROM mouvements_sav WHERE reference = $1 AND annule_uuid IS NOT NULL`, [REF_STOCK]);
    await admin.query(`DELETE FROM mouvements_sav WHERE reference = $1`, [REF_STOCK]);
    await admin.query(`DELETE FROM retours_photos WHERE retour_id IN (SELECT id FROM retours WHERE lumecav_retour IS NOT NULL OR motif LIKE 'banc %')`);
    await admin.query(`DELETE FROM renvois WHERE cause LIKE 'Retour : %' AND produits LIKE 'Colis retour SAV %'`);
    await admin.query(`DELETE FROM retours WHERE lumecav_retour IS NOT NULL OR motif LIKE 'banc %'`);
    await admin.query(`DELETE FROM commandes WHERE id = $1`, [COMMANDE]);
    await admin.query(`DELETE FROM clients WHERE email = 'banc-retours@exemple.invalid'`);
}
await nettoyer();
const [{ id: CLIENT }] = await lire(
    `INSERT INTO clients (nom, email) VALUES ('Client Banc Retours', 'banc-retours@exemple.invalid') RETURNING id`);
await admin.query(
    `INSERT INTO commandes (id, numero_affiche, client_id, date_commande, statut, total_cts)
     VALUES ($1, $2, $3, now(), 'completed', 4990)`, [COMMANDE, NUMERO, CLIENT]);
const [{ n: mouvementsAvant }] = await lire(`SELECT count(*)::int AS n FROM mouvements_sav`);
// (pris AVANT le semis des lignes de stock du banc, section 2 bis : elles
// sont ecartees du compte final par leur reference.)

// --- Le faux reseau ---------------------------------------------------
const faux = creerFauxLumecav({ adresse: ADRESSE_LUMECAV, apikey: APIKEY, jeton: JETON });
const fetchReel = globalThis.fetch;
const webhooks = [];
globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    const lumecav = await faux.fetch(u, options);
    if (lumecav) return lumecav;
    if (u.startsWith('https://banc.invalid/')) {       // les webhooks n8n (Sheet des renvois)
        webhooks.push(u);
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.startsWith('http://127.0.0.1')) return fetchReel(u, options);
    throw new Error(`appel reseau imprevu : ${u}`);
};

// --- Le journal, capture : la cle ne doit jamais y passer ------------
const journal = [];
for (const niveau of ['log', 'warn', 'error']) {
    const original = console[niveau].bind(console);
    console[niveau] = (...args) => { journal.push(args.map(String).join(' ')); original(...args); };
}

// --- L'environnement et le serveur -----------------------------------
Object.assign(process.env, {
    CRM_DATABASE_URL: process.env.BANC_CRM_URL,
    CRM_SESSION_SECRET: 'banc-essai-secret-de-session-sans-valeur',
    CRM_PASSWORD_HASH: await hash(MOT_DE_PASSE),
    CRM_WEBHOOK_MAIL_ENVOI: 'https://banc.invalid/w1',
    CRM_WEBHOOK_MAIL_TRAITE: 'https://banc.invalid/w2',
    CRM_SECRET_WEBHOOK_MAIL: 'banc-secret-webhook-sans-valeur-reelle',
    CRM_WEBHOOK_RENVOI_CREER: 'https://banc.invalid/renvoi-creer',
    CRM_WEBHOOK_RENVOI_MODIFIER: 'https://banc.invalid/renvoi-modifier',
    CRM_WEBHOOK_RENVOI_SUPPRIMER: 'https://banc.invalid/renvoi-supprimer',
    CRM_WEBHOOK_COMMANDE_MODIFIER: 'https://banc.invalid/w6',
    CRM_WEBHOOK_COMMANDE_LIRE: 'https://banc.invalid/w7',
    CRM_WEBHOOK_STOCK_MOUVEMENT: 'https://banc.invalid/w8',
    CRM_STOCK_DATABASE_URL: 'postgres://banc@127.0.0.1:1/stock',
    CRM_BOUTIQUE_URL: 'https://boutique.invalid',
    CRM_AVIS_GARANTIS_CLE: 'cle-factice-de-banc',
    CRM_SECRET_INGESTION_AVIS: 'banc-ingestion-avis-sans-valeur-reelle',
    CRM_SECRET_EXPORT_POSTE: 'banc-export-poste-sans-valeur-reelle-32c',
    CRM_AVIS_TACHES_DEPUIS: '2026-01-01',
    CRM_LUMECAV_URL: `${ADRESSE_LUMECAV}/`,           // la barre finale est toleree
    CRM_LUMECAV_APIKEY: APIKEY,
    CRM_LUMECAV_JETON: JETON,
    CRM_LUMECAV_MOUVEMENTS_DEPUIS: DEPUIS,
    CRM_PORT: String(PORT),
});
await import(pathToFileURL(path.join(RACINE, 'server.js')).href);
await new Promise((r) => setTimeout(r, 400));

// --- Petit client HTTP -----------------------------------------------
const BASE = `http://127.0.0.1:${PORT}`;
let cookie = '';
async function appeler(chemin, { methode = 'GET', corps, session = true, brut = false } = {}) {
    const r = await fetchReel(`${BASE}${chemin}`, {
        method: methode,
        headers: { ...(corps !== undefined ? { 'content-type': 'application/json' } : {}),
                   ...(session && cookie ? { cookie } : {}) },
        body: corps !== undefined ? JSON.stringify(corps) : undefined,
    });
    if (brut) return { statut: r.status, type: r.headers.get('content-type'), octets: Buffer.from(await r.arrayBuffer()) };
    const texte = await r.text();
    let json = null;
    try { json = texte ? JSON.parse(texte) : null; } catch { json = null; }
    return { statut: r.status, corps: json, texte, cookies: r.headers.getSetCookie?.() ?? [] };
}
const relever = () => appeler('/api/retours/lumecav/relever', { methode: 'POST' });
const liste = async () => (await appeler('/api/retours')).corps;
const ligne = async (numero) => (await liste()).retours.find((r) => r.lumecav_retour === numero);
const decider = (id, decision) => appeler(`/api/retours/${id}/decision`, { methode: 'POST', corps: { decision } });
const appelsVers = (fonction) => faux.appels.filter((a) => a.chemin.endsWith(`/rpc/${fonction}`));

let ko = 0;
const dit = (label, ok, detail) => {
    console.log((ok ? '  ok    ' : '  ECHEC ') + label + (!ok && detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
    if (!ok) ko += 1;
};
const titre = (t) => console.log(`\n${t}`);

const login = await appeler('/api/login', { methode: 'POST', corps: { motDePasse: MOT_DE_PASSE }, session: false });
cookie = login.cookies.map((c) => c.split(';')[0]).join('; ');
dit('la session s ouvre', login.statut === 200 && cookie.length > 0, login.statut);

// =====================================================================
titre('1. Sans session, rien ne repond');
for (const [methode, chemin] of [['POST', '/api/retours/lumecav/relever'], ['POST', '/api/retours/1/decision'], ['GET', '/api/retours/1/photos/1']]) {
    const r = await appeler(chemin, { methode, corps: methode === 'POST' ? {} : undefined, session: false });
    dit(`${methode} ${chemin} sans session : 401`, r.statut === 401, r.statut);
}

// =====================================================================
titre('2. Aucun colis a LUMECAV : le releve passe, rien n arrive');
const vide = await relever();
dit('releve : 200, liaison active, sans erreur', vide.statut === 200 && vide.corps?.actif === true && vide.corps?.erreur === null, vide.corps);
dit('aucun retour LUMECAV dans la liste', (await liste()).retours.every((r) => !r.lumecav_retour));
const premier = faux.appels[0];
dit('le premier appel est sav_retours_a_prendre, avec {}', premier?.chemin === '/rest/v1/rpc/sav_retours_a_prendre'
    && JSON.stringify(premier.corps) === '{}', premier);

// =====================================================================
titre('2 bis. Les lignes de stock de Jay partent au CRM LUMECAV (migration 035)');
const semer = async (type, { age = '10 minutes', annule = null, grammes = 10 } = {}) => (await lire(
    `INSERT INTO mouvements_sav (type, variete, produit, product_id, variation_id, grammage, quantite, grammes,
                                 reference, commande_id, saisi_par, cree_le, annule_uuid, commentaire)
     VALUES ($1, 'LIFTER USA', 'LIFTER USA - 10 grammes', 45380, 48427, 10, 1, $2, $3, $4, 'Jay',
             now() - $5::interval, $6, NULL)
     RETURNING id, uuid, cree_le`, [type, grammes, REF_STOCK, COMMANDE, age, annule]))[0];
const etatStock = async (id) => (await lire(
    `SELECT lumecav_le, lumecav_erreur, envoi_statut, envoi_tentatives, envoye_le FROM mouvements_sav WHERE id = $1`, [id]))[0];
const ancienne = await semer('echange_envoi', { age: '2 hours' });      // avant la mise en service
const enlever = await semer('annulation_export', { age: '9 minutes' });
const echange = await semer('echange_envoi', { age: '8 minutes' });
const inconnue = await semer('promo', { age: '7 minutes' });            // type que LUMECAV refuse
const dejaRecue = await semer('echantillon', { age: '6 minutes' });
faux.mouvements.set(dejaRecue.uuid, { uuid: dejaRecue.uuid });          // LUMECAV l'a deja (reponse perdue)
const contre = await semer('contre_passation', { age: '5 minutes', annule: echange.uuid });
const s1 = await relever();
dit('releve : sans erreur, 4 lignes de stock envoyees', s1.corps?.erreur === null && s1.corps?.bilan?.mouvements === 4, s1.corps);
const recues = appelsVers('sav_mouvement').map((a) => a.corps?.p_ligne);
dit('de la plus ancienne a la plus recente, sans tri de type',
    recues.map((l) => l?.uuid).join() === [enlever, echange, inconnue, dejaRecue, contre].map((l) => l.uuid).join(), recues.map((l) => l?.type));
const charge = recues[1] ?? {};
dit('la charge est celle du contrat (16 champs, source « sav », saisi_le = cree_le)',
    Object.keys(charge).join() === 'uuid,source,type,variete,produit,product_id,variation_id,grammage,quantite,grammes,reference,commande_id,saisi_par,saisi_le,annule_uuid,commentaire'
    && charge.source === 'sav' && charge.type === 'echange_envoi' && charge.product_id === 45380 && charge.grammes === 10
    && charge.reference === REF_STOCK && charge.commande_id === COMMANDE && charge.saisi_par === 'Jay'
    && new Date(charge.saisi_le).getTime() === new Date(echange.cree_le).getTime() && charge.annule_uuid === null, charge);
dit('la contre-passation part avec son annule_uuid', recues[4]?.annule_uuid === echange.uuid && recues[4]?.type === 'contre_passation', recues[4]);
dit('200 : lumecav_le pose', (await etatStock(echange.id)).lumecav_le !== null && (await etatStock(enlever.id)).lumecav_le !== null);
dit('200 « deja » : lumecav_le pose aussi, rien range deux fois', (await etatStock(dejaRecue.id)).lumecav_le !== null && faux.mouvements.size === 4, faux.mouvements.size);
const eInconnue = await etatStock(inconnue.id);
dit('400 : lumecav_erreur en clair, pas de lumecav_le', eInconnue.lumecav_le === null && /Type de mouvement SAV inconnu/.test(eInconnue.lumecav_erreur ?? ''), eInconnue);
const eAncienne = await etatStock(ancienne.id);
dit('une ligne d avant la mise en service ne part pas (pas d historique)',
    eAncienne.lumecav_le === null && eAncienne.lumecav_erreur === null && !recues.some((l) => l?.uuid === ancienne.uuid), eAncienne);
const nbStock = appelsVers('sav_mouvement').length;
const s2 = await relever();
dit('au tour suivant : rien ne repart, ni la refusee, ni l ancienne', appelsVers('sav_mouvement').length === nbStock && s2.corps?.bilan?.mouvements === 0, s2.corps?.bilan);
faux.pannes.fonctions.add('sav_mouvement');
const a1 = await semer('cadeau_ajout', { age: '2 minutes' });
const a2 = await semer('echantillon', { age: '1 minute' });
const s3 = await relever();
dit('5xx : dit dans l etat de la liaison, rien n est note sur la ligne', /stock : ligne de stock en attente/.test(s3.corps?.erreur ?? '')
    && (await etatStock(a1.id)).lumecav_le === null && (await etatStock(a1.id)).lumecav_erreur === null, s3.corps?.erreur);
dit('...et on s arrete a la premiere (l ordre est garde) : un seul appel', appelsVers('sav_mouvement').length === nbStock + 1, appelsVers('sav_mouvement').length - nbStock);
faux.pannes.fonctions.clear();
const s4 = await relever();
dit('reprise au tour suivant : les deux partent, dans l ordre', s4.corps?.erreur === null && s4.corps?.bilan?.mouvements === 2
    && appelsVers('sav_mouvement').slice(-2).map((a) => a.corps.p_ligne.uuid).join() === [a1.uuid, a2.uuid].join(), s4.corps);
faux.pannes.cleRefusee = true;
const a3 = await semer('echange_envoi', { age: '30 seconds' });
await relever();
dit('401 : rien n est note, la ligne attend', (await etatStock(a3.id)).lumecav_le === null && (await etatStock(a3.id)).lumecav_erreur === null);
faux.pannes.cleRefusee = false;
await relever();
dit('...puis part quand la cle repasse', (await etatStock(a3.id)).lumecav_le !== null);
const flux = await lire(`SELECT count(*)::int AS n FROM mouvements_sav WHERE reference = $1
                          AND (envoi_statut <> 'en_attente' OR envoi_tentatives <> 0 OR envoye_le IS NOT NULL)`, [REF_STOCK]);
dit('le flux n8n vers la base Stock n est pas touche (envoi_statut, tentatives, envoye_le intacts)', flux[0].n === 0, flux);
dit('...et aucun appel au webhook crm-stock-mouvement', !webhooks.some((u) => u.endsWith('/w8')));

// =====================================================================
titre('3. Trois colis photographies a LUMECAV arrivent seuls');
faux.ajouterColis({ n: 12, commande: NUMERO, type: 'retour_client', date: '2026-11-13' });
faux.ajouterColis({ n: 13, commande: null, type: 'non_livre', commentaire: 'étiquette arrachée' });
faux.ajouterColis({ n: 14, commande: '99000001', type: 'retour_client', photos: 1, photosAbsentes: 1 });
const r3 = await relever();
dit('releve : sans erreur, 3 colis pris, 3 photos copiees', r3.corps?.erreur === null && r3.corps?.bilan?.pris === 3 && r3.corps?.bilan?.photos === 3, r3.corps);
const l12 = await ligne('SAV 12'); const l13 = await ligne('SAV 13'); const l14 = await ligne('SAV 14');
dit('les trois lignes existent', Boolean(l12 && l13 && l14));
dit('statut « Reçu à l\'entrepôt », date de reception de LUMECAV', l12?.statut === 'Reçu à l\'entrepôt'
    && String(l12?.date_retour).startsWith('2026-11-1'), { statut: l12?.statut, date: l12?.date_retour });
dit('transporteur absent (LUMECAV ne le saisit pas), produit « Colis fermé »', l12?.transporteur === null && l12?.produit === 'Colis fermé', l12);
dit('SAV 12 : commande connue du CRM, rattachee avec sa fiche', l12?.commande_id === COMMANDE && l12?.commande_numero === NUMERO
    && l12?.client_id === CLIENT && l12?.client_nom === 'Client Banc Retours', l12);
dit('SAV 12 : motif « Le client renvoie le produit »', l12?.motif === 'Le client renvoie le produit', l12?.motif);
dit('SAV 13 : sans commande, motif « Colis non livré » et le commentaire', l13?.commande_id === null && l13?.lumecav_commande === null
    && l13?.motif === 'Colis non livré · étiquette arrachée', l13);
dit('SAV 14 : commande inconnue du CRM, numero garde tel quel, sans rattachement',
    l14?.commande_id === null && l14?.lumecav_commande === '99000001' && l14?.client_id === null, l14);
dit('aucune decision, aucun produit structure (donc aucun stock possible)',
    [l12, l13, l14].every((l) => l.lumecav_decision === null && l.lignes === null && l.recu_le === null));
dit('LUMECAV a recu les trois accuses : « envoyé au SAV »',
    ['SAV 12', 'SAV 13', 'SAV 14'].every((n) => faux.colis.get(n).statut === faux.STATUTS.PRIS));
dit('chez nous aussi : lumecav_statut « envoyé au SAV »', [l12, l13, l14].every((l) => l.lumecav_statut === 'envoyé au SAV'), [l12, l13, l14].map((l) => l?.lumecav_statut));
dit('SAV 12 : une photo, prete', l12?.photos?.length === 1 && l12.photos[0].pret === true, l12?.photos);
dit('SAV 14 : deux photos, une prete, une absente du stockage de LUMECAV',
    l14?.photos?.length === 2 && l14.photos.filter((p) => p.pret).length === 1, l14?.photos);
const photo = await appeler(`/api/retours/${l12.id}/photos/${l12.photos[0].id}`, { brut: true });
const origine = faux.fichiers.get(faux.colis.get('SAV 12').photos[0]).octets;
dit('la photo se lit : 200, image/jpeg, octets identiques a ceux de LUMECAV',
    photo.statut === 200 && photo.type === 'image/jpeg' && photo.octets.equals(origine), { statut: photo.statut, type: photo.type });
const photoAilleurs = await appeler(`/api/retours/${l13.id}/photos/${l12.photos[0].id}`);
dit('une photo demandee sous un autre retour : 404', photoAilleurs.statut === 404, photoAilleurs.statut);
const [absente] = await lire(`SELECT essais, erreur, octets IS NULL AS vide FROM retours_photos WHERE retour_id = $1 AND octets IS NULL`, [l14.id]);
dit('la photo absente est notee une fois pour toutes, avec sa raison', absente?.vide === true && absente.essais >= 20 && /refusée/.test(absente.erreur ?? ''), absente);
dit('la recherche trouve un retour par son numero « SAV 13 »',
    (await appeler('/api/retours?q=SAV%2013')).corps?.retours?.map((r) => r.lumecav_retour).join() === 'SAV 13');

// =====================================================================
titre('4. Rejouable : un second releve ne cree rien');
const avantRejeu = faux.appels.length;
const r4 = await relever();
const [{ n: lignesLumecav }] = await lire(`SELECT count(*)::int AS n FROM retours WHERE lumecav_retour IS NOT NULL`);
dit('toujours 3 lignes, 0 colis pris', lignesLumecav === 3 && r4.corps?.bilan?.pris === 0, { lignesLumecav, bilan: r4.corps?.bilan });
dit('la photo absente n est pas redemandee', !faux.appels.slice(avantRejeu).some((a) => a.chemin.includes('/storage/')));

titre('4 bis. L accuse « pris » se perd en route : pas de doublon');
faux.ajouterColis({ n: 15, commande: NUMERO });
faux.pannes.accusePerdu = true;
const r4b = await relever();
faux.pannes.accusePerdu = false;
dit('le releve dit l echec de l accuse', /SAV 15/.test(r4b.corps?.erreur ?? ''), r4b.corps?.erreur);
dit('la ligne SAV 15 existe quand meme (la ligne d abord, l accuse ensuite)', Boolean(await ligne('SAV 15')));
const r4c = await relever();
const [{ n: nb15 }] = await lire(`SELECT count(*)::int AS n FROM retours WHERE lumecav_retour = 'SAV 15'`);
const l15 = await ligne('SAV 15');
dit('au tour suivant : une seule ligne SAV 15, liaison retablie', nb15 === 1 && r4c.corps?.erreur === null, { nb15, erreur: r4c.corps?.erreur });
dit('...et son etat suit LUMECAV (« envoyé au SAV »), photo copiee', l15?.lumecav_statut === 'envoyé au SAV' && l15?.photos?.[0]?.pret === true, l15);

titre('4 ter. L accuse « pris » est refuse (503) : le colis revient, sans doublon');
faux.ajouterColis({ n: 16, commande: null, type: 'non_livre' });
faux.pannes.fonctions.add('sav_retour_pris');
await relever();
dit('LUMECAV le garde « reçu »', faux.colis.get('SAV 16').statut === faux.STATUTS.RECU);
faux.pannes.fonctions.clear();
const r4e = await relever();
const [{ n: nb16 }] = await lire(`SELECT count(*)::int AS n FROM retours WHERE lumecav_retour = 'SAV 16'`);
dit('au tour suivant : une seule ligne SAV 16, accuse passe, 0 « nouveau » colis',
    nb16 === 1 && faux.colis.get('SAV 16').statut === faux.STATUTS.PRIS && r4e.corps?.bilan?.pris === 0, { nb16, bilan: r4e.corps?.bilan });

// =====================================================================
titre('5. Un retour LUMECAV ne change pas de statut et ne se supprime pas');
const patch = await appeler(`/api/retours/${l12.id}`, { methode: 'PATCH', corps: { statut: 'Jamais reçu' } });
dit('PATCH statut : 409, message parlant', patch.statut === 409 && /SAV 12/.test(patch.corps?.erreur ?? ''), patch);
const patchRecu = await appeler(`/api/retours/${l12.id}`, { methode: 'PATCH', corps: { statut: 'Reçu à l\'entrepôt', revendable: [1], uuid: '11111111-1111-4111-8111-111111111111' } });
dit('PATCH « Reçu » avec revendable : 409 aussi (aucune reception de stock possible)', patchRecu.statut === 409, patchRecu.statut);
const suppr = await appeler(`/api/retours/${l12.id}`, { methode: 'DELETE' });
dit('DELETE : 409, la ligne reste', suppr.statut === 409 && Boolean(await ligne('SAV 12')), suppr);

// =====================================================================
titre('6. « Remettre en stock » : ecrite, envoyee, rejouable');
const d12 = await decider(l12.id, 'remise_en_stock');
dit('decision : 200, envoi « envoyee »', d12.statut === 200 && d12.corps?.ok === true && d12.corps?.envoi === 'envoyee', d12.corps);
dit('LUMECAV : SAV 12 « décidé », remise_en_stock', faux.colis.get('SAV 12').statut === faux.STATUTS.DECIDE && faux.colis.get('SAV 12').decision === 'remise_en_stock');
const l12b = await ligne('SAV 12');
dit('la liste porte la decision, sa date d envoi, le statut « décidé »', l12b?.lumecav_decision === 'remise_en_stock'
    && l12b?.lumecav_decision_envoyee_le !== null && l12b?.lumecav_statut === 'décidé' && l12b?.lumecav_decision_erreur === null, l12b);
const nbDecisions = appelsVers('sav_decision').length;
const d12bis = await decider(l12.id, 'remise_en_stock');
dit('la meme decision renvoyee : 200, rien ne repart', d12bis.statut === 200 && d12bis.corps?.envoi === 'envoyee' && appelsVers('sav_decision').length === nbDecisions, d12bis.corps);
const d12autre = await decider(l12.id, 'renvoi');
dit('une decision differente : 409, rien ne change', d12autre.statut === 409 && (await ligne('SAV 12')).lumecav_decision === 'remise_en_stock', d12autre);
dit('decision inconnue : 400', (await decider(l13.id, 'jeter')).statut === 400);
dit('retour inexistant : 404', (await decider(987654321, 'renvoi')).statut === 404);

// =====================================================================
titre('7. LUMECAV ne repond pas : le geste de Jay n est pas perdu');
faux.pannes.reseau = true;
const d13 = await decider(l13.id, 'remise_en_stock');
dit('decision : 200 quand meme, envoi « en_attente »', d13.statut === 200 && d13.corps?.ok === true && d13.corps?.envoi === 'en_attente', d13.corps);
const l13b = await ligne('SAV 13');
dit('la decision est en base, pas encore partie', l13b?.lumecav_decision === 'remise_en_stock' && l13b?.lumecav_decision_envoyee_le === null, l13b);
dit('LUMECAV n a rien recu', faux.colis.get('SAV 13').decision === null);
const r7 = await relever();
dit('le releve dit la panne, sans lever', r7.statut === 200 && /injoignable/.test(r7.corps?.erreur ?? ''), r7.corps);
dit('l ecran recoit l etat de la liaison (erreur visible)', /injoignable/.test((await liste()).lumecav?.erreur ?? ''));
faux.pannes.reseau = false;
const r7b = await relever();
const l13c = await ligne('SAV 13');
dit('LUMECAV revient : la decision part seule au releve suivant', r7b.corps?.erreur === null && r7b.corps?.bilan?.decisions === 1
    && faux.colis.get('SAV 13').decision === 'remise_en_stock' && l13c?.lumecav_decision_envoyee_le !== null, { bilan: r7b.corps?.bilan, l13c });
dit('la liaison est de nouveau sans erreur a l ecran', (await liste()).lumecav?.erreur === null);

titre('7 bis. sav_decision seule en panne (503) : en attente, puis retentee');
faux.pannes.fonctions.add('sav_decision');
const d15 = await decider(l15.id, 'remise_en_stock');
dit('decision : envoi « en_attente »', d15.corps?.envoi === 'en_attente', d15.corps);
faux.pannes.fonctions.clear();
await relever();
dit('retentee et partie', faux.colis.get('SAV 15').decision === 'remise_en_stock' && (await ligne('SAV 15')).lumecav_decision_envoyee_le !== null);

// =====================================================================
titre('8. « Renvoyer » : le renvoi d abord, la decision ensuite');
// Ce que fait l'ecran : POST /api/renvois (texte, sans stock, uuid derive
// de l'id du retour), puis POST decision. Ici le SECOND appel n'arrive pas
// (navigateur ferme) : le releve doit deduire la decision du renvoi.
const uuid14 = `00000000-0000-4000-8000-${l14.id.toString(16).padStart(12, '0')}`;
const renvoi = await appeler('/api/renvois', { methode: 'POST', corps: {
    client_id: null, client_nom: null, commande_numero: l14.lumecav_commande, transporteur: null,
    cause: `Retour : ${l14.motif}`, date_renvoi: '2026-11-14', uuid: uuid14, produits: 'Colis retour SAV 14 (colis fermé)' } });
dit('le renvoi se note en texte : 201, aucun mouvement de stock', renvoi.statut === 201 && renvoi.corps?.mouvements?.length === 0, renvoi.corps);
dit('le Sheet des renvois est prevenu (webhook existant)', webhooks.some((u) => u.endsWith('/renvoi-creer')));
dit('la liste montre « Renvoyé · n° … » sur SAV 14', (await ligne('SAV 14')).renvoi_id === renvoi.corps?.id);
const r8 = await relever();
const l14b = await ligne('SAV 14');
dit('le releve deduit la decision « renvoi » du renvoi et l envoie', r8.corps?.bilan?.decisions === 1
    && l14b?.lumecav_decision === 'renvoi' && l14b?.lumecav_decision_envoyee_le !== null
    && faux.colis.get('SAV 14').decision === 'renvoi', { bilan: r8.corps?.bilan, l14b });
const remiseApres = await decider(l14.id, 'remise_en_stock');
dit('« Remettre en stock » apres un renvoi : 409', remiseApres.statut === 409, remiseApres);
const l16 = await ligne('SAV 16');
const d16 = await decider(l16.id, 'renvoi');
dit('la route accepte aussi « renvoi » directement (le chemin normal de l ecran)',
    d16.corps?.envoi === 'envoyee' && faux.colis.get('SAV 16').decision === 'renvoi', d16.corps);

// =====================================================================
titre('9. LUMECAV traite le colis : « traité » et son resume reviennent');
faux.traiter('SAV 12', 'Remis en stock : 10 g AK 47');
const r9 = await relever();
const l12c = await ligne('SAV 12');
dit('le statut « traité », la date et le resume arrivent', r9.corps?.bilan?.etats >= 1 && l12c?.lumecav_statut === 'traité'
    && l12c?.lumecav_resume === 'Remis en stock : 10 g AK 47' && l12c?.lumecav_traite_le !== null, l12c);
const etatsAvant = appelsVers('sav_retours_etat').at(-1)?.corps?.p_retours ?? [];
await relever();
const etatsApres = appelsVers('sav_retours_etat').at(-1)?.corps?.p_retours ?? [];
dit('un retour traite n est plus redemande a LUMECAV', etatsAvant.includes('SAV 12') && !etatsApres.includes('SAV 12'), { etatsAvant, etatsApres });

titre('9 bis. Refus definitif de LUMECAV : dit a l ecran, plus jamais retente');
faux.ajouterColis({ n: 17, commande: null });
await relever();
const l17 = await ligne('SAV 17');
faux.traiter('SAV 17', 'Traité sans décision (cas de banc)');
const d17 = await decider(l17.id, 'renvoi');
dit('decision : 200, envoi « refusee », avec le message de LUMECAV', d17.statut === 200 && d17.corps?.envoi === 'refusee'
    && /déjà traité/.test(d17.corps?.message ?? ''), d17.corps);
dit('la liste porte le refus en clair', /déjà traité/.test((await ligne('SAV 17')).lumecav_decision_erreur ?? ''));
const nbAvantRefus = appelsVers('sav_decision').length;
const r9b = await relever();
dit('le releve ne la renvoie plus, et ne la compte pas comme une panne',
    appelsVers('sav_decision').length === nbAvantRefus && r9b.corps?.erreur === null, r9b.corps);
dit('la meme decision recliquee : « refusee », sans nouvel appel',
    (await decider(l17.id, 'renvoi')).corps?.envoi === 'refusee' && appelsVers('sav_decision').length === nbAvantRefus);

// =====================================================================
titre('10. La cle refusee par LUMECAV (401) : une panne dite, rien de casse');
faux.pannes.cleRefusee = true;
const r10 = await relever();
dit('releve : erreur « clé refusée »', /clé refusée par LUMECAV \(401\)/.test(r10.corps?.erreur ?? ''), r10.corps?.erreur);
faux.pannes.cleRefusee = false;
dit('retablie au tour suivant', (await relever()).corps?.erreur === null);

// =====================================================================
titre('11. Les retours saisis a la main par Jay ne changent pas');
const cree = await appeler('/api/retours', { methode: 'POST', corps: {
    client_id: null, client_nom: 'Banc Manuel', commande_id: null, transporteur: 'Colissimo', tracking: null,
    produit: '4g test', motif: 'banc manuel', statut: 'En transit retour', date_retour: '2026-11-14' } });
dit('creation : 201', cree.statut === 201, cree);
const sansTransporteur = await appeler('/api/retours', { methode: 'POST', corps: {
    transporteur: '', produit: 'x', motif: 'banc manuel', statut: 'En transit retour', date_retour: '2026-11-14' } });
dit('le transporteur reste obligatoire pour une saisie a la main : 400', sansTransporteur.statut === 400, sansTransporteur.statut);
const manuel = (await liste()).retours.find((r) => r.id === cree.corps?.id);
dit('ni pastille, ni photo, ni decision sur un retour a la main', manuel?.lumecav_retour === null && manuel?.photos === null && manuel?.lumecav_decision === null, manuel);
const patchManuel = await appeler(`/api/retours/${cree.corps.id}`, { methode: 'PATCH', corps: { statut: 'Reçu à l\'entrepôt' } });
dit('son statut se change comme avant : 200', patchManuel.statut === 200 && patchManuel.corps?.statut === 'Reçu à l\'entrepôt', patchManuel);
dit('une decision LUMECAV sur un retour a la main : 400', (await decider(cree.corps.id, 'remise_en_stock')).statut === 400);
const supprManuel = await appeler(`/api/retours/${cree.corps.id}`, { methode: 'DELETE' });
dit('il se supprime comme avant : 200', supprManuel.statut === 200, supprManuel);

// =====================================================================
titre('12. Aucun mouvement de stock, et la cle ne sort jamais');
const [{ n: mouvementsApres }] = await lire(`SELECT count(*)::int AS n FROM mouvements_sav WHERE reference <> $1`, [REF_STOCK]);
dit('aucun mouvement de stock ecrit par les retours LUMECAV (hors lignes semees en 2 bis)', mouvementsApres === mouvementsAvant, { mouvementsAvant, mouvementsApres });
const [{ n: recus }] = await lire(`SELECT count(*)::int AS n FROM retours WHERE lumecav_retour IS NOT NULL AND (recu_le IS NOT NULL OR lignes IS NOT NULL)`);
dit('aucun retour LUMECAV n a de reception de stock (recu_le, lignes)', recus === 0, recus);
dit('le jeton et l apikey n apparaissent dans aucune ligne de journal', !journal.some((l) => l.includes(JETON) || l.includes(APIKEY)));
const tout = (await appeler('/api/retours')).texte + JSON.stringify((await relever()).corps);
dit('...ni dans aucune reponse de l API', !tout.includes(JETON) && !tout.includes(APIKEY));
dit('une panne qui dure n a ecrit qu une ligne « en echec » par changement, pas une par tour',
    journal.filter((l) => l.includes('[lumecav] releve en echec')).length <= 6, journal.filter((l) => l.includes('[lumecav]')).length);

// =====================================================================
titre('13. Annuler la decision, completer le colis (migration 036)');
const annuler = (id) => appeler(`/api/retours/${id}/decision/annuler`, { methode: 'POST' });
const completer = (id, corps) => appeler(`/api/retours/${id}/complement`, { methode: 'PATCH', corps });
faux.ajouterColis({ n: 31, commande: NUMERO, type: 'non_livre' });
faux.ajouterColis({ n: 32, commande: null, type: 'retour_client' });
await relever();
const l31 = await ligne('SAV 31');
const l32 = await ligne('SAV 32');
dit('les deux colis sont arrives', Boolean(l31?.id) && Boolean(l32?.id));

// Renvoyer par erreur, comme l'ecran : le renvoi (uuid derive de l'id), puis la decision.
const uuid31 = `00000000-0000-4000-8000-${l31.id.toString(16).padStart(12, '0')}`;
const rv31 = await appeler('/api/renvois', { methode: 'POST', corps: {
    client_nom: 'Banc Annulation', commande_numero: NUMERO, cause: 'Retour : Colis non livré',
    date_renvoi: new Date().toISOString().slice(0, 10), produits: 'Colis retour SAV 31 (colis fermé)', uuid: uuid31 } });
dit('le renvoi se note : 200 ou 201', rv31.statut === 200 || rv31.statut === 201, rv31);
dit('la decision « renvoi » part', (await decider(l31.id, 'renvoi')).corps?.envoi === 'envoyee');
dit('LUMECAV la porte', faux.colis.get('SAV 31').decision === 'renvoi');
dit('la ligne dit le renvoi', (await ligne('SAV 31')).renvoi_id === rv31.corps?.id, (await ligne('SAV 31')).renvoi_id);

faux.pannes.fonctions.add('sav_decision_annuler');
const a31ko = await annuler(l31.id);
dit('LUMECAV en panne : 503, rien n est annule', a31ko.statut === 503
    && (await ligne('SAV 31')).lumecav_decision === 'renvoi' && (await ligne('SAV 31')).renvoi_id === rv31.corps?.id, a31ko);
faux.pannes.fonctions.clear();

const a31 = await annuler(l31.id);
const apres31 = await ligne('SAV 31');
dit('annulation : 200, le renvoi est supprime, le Sheet est prevenu', a31.statut === 200 && a31.corps?.renvoi_supprime === rv31.corps?.id && a31.corps?.sheet_ok === true, a31);
dit('la ligne revient « a decider » : plus de decision, plus de renvoi, statut « envoyé au SAV »',
    apres31.lumecav_decision === null && apres31.renvoi_id === null && apres31.lumecav_statut === 'envoyé au SAV'
    && apres31.lumecav_decision_envoyee_le === null, apres31);
dit('LUMECAV n a plus de decision', faux.colis.get('SAV 31').decision === null && faux.colis.get('SAV 31').statut === faux.STATUTS.PRIS);
const [{ n: renvois31 }] = await lire(`SELECT count(*)::int AS n FROM renvois WHERE uuid = $1::uuid`, [uuid31]);
dit('le renvoi n existe plus en base', renvois31 === 0, renvois31);
await relever();
dit('le releve suivant ne redecide pas a la place de Jay', (await ligne('SAV 31')).lumecav_decision === null);
dit('rejouee : 200, deja', (await annuler(l31.id)).corps?.deja === true);
dit('Jay peut decider autre chose : remise en stock part', (await decider(l31.id, 'remise_en_stock')).corps?.envoi === 'envoyee'
    && faux.colis.get('SAV 31').decision === 'remise_en_stock');
dit('une remise en stock s annule aussi (aucun renvoi a supprimer)', (await annuler(l31.id)).corps?.renvoi_supprime === null
    && (await ligne('SAV 31')).lumecav_decision === null);

await decider(l32.id, 'remise_en_stock');
faux.traiter('SAV 32', 'Colis ouvert');
const a32 = await annuler(l32.id);
dit('colis deja traite par LUMECAV : 409, le refus est dit', a32.statut === 409 && /traité/.test(a32.corps?.erreur ?? ''), a32);
dit('...et la decision reste', (await ligne('SAV 32')).lumecav_decision === 'remise_en_stock');
dit('annuler sur un retour inconnu : 404', (await annuler(99999999)).statut === 404);

const c31 = await completer(l31.id, { motif: 'Non retiré au point relais', transporteur: 'Chronopost', tracking: 'XT1', note: 'client prévenu' });
dit('completer : 200, envoye', c31.statut === 200 && c31.corps?.envoi === 'envoye', c31);
const compl31 = await ligne('SAV 31');
dit('la ligne porte motif, transporteur, suivi, note', compl31.motif === 'Non retiré au point relais' && compl31.transporteur === 'Chronopost'
    && compl31.tracking === 'XT1' && compl31.lumecav_note === 'client prévenu', compl31);
dit('LUMECAV a recu le complement', faux.colis.get('SAV 31').complement?.motif === 'Non retiré au point relais'
    && faux.colis.get('SAV 31').complement?.note === 'client prévenu', faux.colis.get('SAV 31').complement);
dit('sans motif : 400', (await completer(l31.id, { motif: '  ' })).statut === 400);
faux.pannes.fonctions.add('sav_retour_complement');
const c31b = await completer(l31.id, { motif: 'Refusé à la livraison', note: null });
dit('LUMECAV en panne : ecrit quand meme, envoi en attente', c31b.statut === 200 && c31b.corps?.envoi === 'en_attente'
    && (await ligne('SAV 31')).motif === 'Refusé à la livraison', c31b);
faux.pannes.fonctions.clear();
await relever();
dit('le releve suivant l envoie seul', faux.colis.get('SAV 31').complement?.motif === 'Refusé à la livraison');
const nbCompl = appelsVers('sav_retour_complement').length;
await relever();
dit('...une seule fois', appelsVers('sav_retour_complement').length === nbCompl);
dit('completer un retour saisi a la main : 404', (await completer(cree.corps.id, { motif: 'x' })).statut === 404);

await nettoyer();
await admin.end();
console.log(ko === 0 ? '\nTOUT PASSE' : `\n${ko} ECHEC(S)`);
process.exit(ko === 0 ? 0 : 1);
