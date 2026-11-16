// =====================================================================
// Banc d'essai : un FAUX CRM LUMECAV pour le pont « retours LUMECAV »
// =====================================================================
//
// CE QU'IL EST. Les cinq appels que le serveur du SAV fait au CRM LUMECAV
// (contrat : infra/retours-lumecav.md), rejoues en memoire avec les memes
// regles que les fonctions SQL de LUMECAV (migration 0957 du depot
// lumecav-crm) :
//     POST /rest/v1/rpc/sav_retours_a_prendre   les colis « reçu », 50 au plus
//     POST /rest/v1/rpc/sav_retour_pris         « ok » | « deja », 400 si inconnu
//     POST /rest/v1/rpc/sav_decision            « ok » | « deja », 400 si traite
//     POST /rest/v1/rpc/sav_retours_etat        statut, decision, resume
//     POST /rest/v1/rpc/sav_mouvement           une ligne de stock de Jay
//                                               (migration 0959 de LUMECAV) :
//                                               { ok, uuid, deja, etat }, 400
//                                               si uuid, type ou grammes illisibles
//     GET  /storage/v1/object/authenticated/fichiers/colis/...   la photo
// Il verifie les deux en-tetes (apikey, Authorization: Bearer) comme la
// passerelle de LUMECAV : 401 sans la bonne cle.
//
// CE QU'IL N'EST PAS. Le CRM LUMECAV. Les taches « Mon poste », Slack et
// l'ecriture du stock a l'ouverture du colis n'existent pas ici : `traiter()`
// pose directement « traité » et son resume.
//
// COMMENT IL SE BRANCHE. server.js exige une adresse https:// : le faux
// LUMECAV n'ecoute donc sur aucun port, il REMPLACE `fetch` pour son
// adresse (voir `fetch` ci-dessous). Les bancs le posent sur
// globalThis.fetch avant d'importer server.js.
//
// LES PANNES SE SIMULENT, c'est tout l'interet :
//     faux.pannes.reseau = true            tout appel echoue (injoignable)
//     faux.pannes.fonctions.add('sav_decision')   cette fonction repond 503
//     faux.pannes.accusePerdu = true       sav_retour_pris AGIT, mais la
//                                          reponse se perd en route
//     faux.pannes.cleRefusee = true        401 a tout appel
// =====================================================================

const STATUTS = { RECU: 'reçu', PRIS: 'envoyé au SAV', DECIDE: 'décidé', TRAITE: 'traité' };
const DECISIONS = new Set(['remise_en_stock', 'renvoi']);
const TYPES_MOUVEMENT = new Set(['annulation_export', 'echantillon', 'cadeau_ajout', 'echange_envoi',
                                 'renvoi_colis_perdu', 'retour_revendable', 'contre_passation']);
const FORME_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Un JPEG minimal (en-tete SOI + APP0 + EOI) suivi d'un corps propre a
// chaque photo : le banc compare les octets copies a ceux-ci.
function jpeg(marque) {
    return Buffer.concat([
        Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00]),
        Buffer.from(`photo-de-banc:${marque}`),
        Buffer.from([0xFF, 0xD9]),
    ]);
}

export function creerFauxLumecav({ adresse, apikey, jeton }) {
    const colis = new Map();       // 'SAV 12' -> le colis
    const fichiers = new Map();    // 'colis/…/x.jpg' -> { type, octets }
    const appels = [];             // { chemin, corps } de chaque appel recu
    const mouvements = new Map();  // uuid -> la ligne de stock recue (sav_mouvement)
    const pannes = { reseau: false, fonctions: new Set(), accusePerdu: false, cleRefusee: false };

    const json = (statut, corps) => new Response(JSON.stringify(corps), {
        status: statut, headers: { 'content-type': 'application/json; charset=utf-8' },
    });
    const refus = (message) => json(400, { code: '22023', message, details: null, hint: null });

    function ajouterColis({ n, commande = null, type = 'retour_client', date = '2026-11-14', heure = '10:42',
                            commentaire = null, photos = 1, photosAbsentes = 0 }) {
        const numero = `SAV ${n}`;
        const chemins = [];
        for (let i = 0; i < photos + photosAbsentes; i += 1) {
            const chemin = `colis/00000000-0000-4000-8000-${String(n).padStart(12, '0')}/photo/colis-${n}-${i + 1}.jpg`;
            chemins.push(chemin);
            if (i < photos) fichiers.set(chemin, { type: 'image/jpeg', octets: jpeg(chemin) });
        }
        colis.set(numero, { retour: numero, n, commande, type, date_reception: date, heure, commentaire,
                            photos: chemins, statut: STATUTS.RECU, decision: null, traite_le: null, resume: null });
        return numero;
    }

    /** LUMECAV a ouvert le colis (ou l'a porte au poste) : « traité ». */
    function traiter(numero, resume) {
        const c = colis.get(numero);
        if (!c) throw new Error(`faux LUMECAV : ${numero} inconnu`);
        Object.assign(c, { statut: STATUTS.TRAITE, traite_le: new Date().toISOString(), resume });
    }

    function rpc(fonction, corps) {
        if (fonction === 'sav_retours_a_prendre') {
            const liste = [...colis.values()].filter((c) => c.statut === STATUTS.RECU)
                .sort((a, b) => a.n - b.n).slice(0, 50)
                .map(({ retour, n, commande, type, date_reception, heure, commentaire, photos }) =>
                    ({ retour, n, commande, type, date_reception, heure, commentaire, photos }));
            return json(200, liste);
        }
        if (fonction === 'sav_retour_pris') {
            const c = colis.get(String(corps?.p_retour ?? '').trim());
            if (!c) return refus(`Retour inconnu : ${corps?.p_retour ?? ''}`);
            if (c.statut !== STATUTS.RECU) return json(200, 'deja');
            c.statut = STATUTS.PRIS;
            return json(200, 'ok');
        }
        if (fonction === 'sav_decision') {
            if (!DECISIONS.has(corps?.p_decision)) return refus('Décision attendue : remise_en_stock ou renvoi');
            const c = colis.get(String(corps?.p_retour ?? '').trim());
            if (!c) return refus(`Retour inconnu : ${corps?.p_retour ?? ''}`);
            if (c.decision === corps.p_decision) return json(200, 'deja');
            if (c.statut === STATUTS.TRAITE) {
                return refus(`${c.retour} est déjà traité par LUMECAV : la décision ne peut plus changer`);
            }
            Object.assign(c, { statut: STATUTS.DECIDE, decision: corps.p_decision });
            return json(200, 'ok');
        }
        if (fonction === 'sav_decision_annuler') {
            const c = colis.get(String(corps?.p_retour ?? '').trim());
            if (!c) return refus(`Retour inconnu : ${corps?.p_retour ?? ''}`);
            if (c.statut === STATUTS.TRAITE) {
                return refus(`${c.retour} est déjà traité par LUMECAV : la décision ne peut plus être annulée`);
            }
            if (!c.decision) return json(200, 'deja');
            Object.assign(c, { statut: STATUTS.PRIS, decision: null });
            return json(200, 'ok');
        }
        if (fonction === 'sav_retour_complement') {
            const c = colis.get(String(corps?.p_retour ?? '').trim());
            if (!c) return refus(`Retour inconnu : ${corps?.p_retour ?? ''}`);
            c.complement = { motif: corps.p_motif ?? null, transporteur: corps.p_transporteur ?? null,
                             suivi: corps.p_suivi ?? null, note: corps.p_note ?? null };
            return json(200, 'ok');
        }
        if (fonction === 'sav_retours_etat') {
            const demandes = Array.isArray(corps?.p_retours) ? corps.p_retours : [];
            return json(200, demandes.map((numero) => colis.get(numero)).filter(Boolean)
                .sort((a, b) => a.n - b.n)
                .map((c) => ({ retour: c.retour, statut: c.statut, decision: c.decision,
                               traite_le: c.traite_le, resume: c.resume })));
        }
        if (fonction === 'sav_mouvement') {
            const l = corps?.p_ligne;
            if (!l || typeof l !== 'object' || !FORME_UUID.test(String(l.uuid ?? ''))) return refus('Ligne SAV illisible : uuid attendu');
            if (!TYPES_MOUVEMENT.has(l.type)) return refus(`Type de mouvement SAV inconnu : ${l.type ?? ''}`);
            if (!Number.isInteger(l.grammes) || l.grammes <= 0) return refus('Ligne SAV illisible : grammes attendus');
            const deja = mouvements.has(l.uuid);
            if (!deja) mouvements.set(l.uuid, l);
            return json(200, { ok: true, uuid: l.uuid, deja, etat: 'en attente' });
        }
        return json(404, { message: `fonction inconnue : ${fonction}` });
    }

    /** Le `fetch` du faux LUMECAV. Rend null pour une adresse qui n'est pas la sienne. */
    async function fetch(url, options = {}) {
        const u = String(url);
        if (!u.startsWith(`${adresse}/`)) return null;
        const chemin = u.slice(adresse.length);
        const entetes = new Headers(options.headers ?? {});
        let corps = null;
        try { corps = options.body ? JSON.parse(options.body) : null; } catch { corps = null; }
        appels.push({ chemin, corps });
        if (pannes.reseau) throw new TypeError('fetch failed');
        if (pannes.cleRefusee || entetes.get('apikey') !== apikey || entetes.get('authorization') !== `Bearer ${jeton}`) {
            return json(401, { message: 'JWT invalide' });
        }
        const fonction = chemin.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)?.[1];
        if (fonction) {
            if ((options.method ?? 'GET') !== 'POST') return json(405, { message: 'POST attendu' });
            if (pannes.fonctions.has(fonction)) return json(503, { message: 'service indisponible (simule)' });
            const reponse = rpc(fonction, corps);
            if (fonction === 'sav_retour_pris' && pannes.accusePerdu) throw new TypeError('fetch failed');
            return reponse;
        }
        const fichier = chemin.match(/^\/storage\/v1\/object\/authenticated\/fichiers\/(.+)$/)?.[1];
        if (fichier !== undefined) {
            const nom = decodeURIComponent(fichier);
            // La cle du SAV ne lit que colis/... ; ailleurs, et pour un
            // fichier absent, le stockage repond 400 (not_found).
            const f = nom.startsWith('colis/') ? fichiers.get(nom) : null;
            if (!f) return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
            return new Response(f.octets, { status: 200, headers: { 'content-type': f.type, 'content-length': String(f.octets.length) } });
        }
        return json(404, { message: 'chemin inconnu' });
    }

    return { fetch, colis, fichiers, appels, mouvements, pannes, ajouterColis, traiter, STATUTS };
}
