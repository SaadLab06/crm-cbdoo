// Onglet Transporteur — les colis NON LIVRES, tous transporteurs confondus,
// avec un STATUT calcule (lot E, 24/09/2026).
//
// =====================================================================
// CE QUE CET ECRAN FAIT, ET CE QU'IL NE FAIT PAS.
//
// 1. UN STATUT PAR COLIS, en pastille, calcule par le serveur
//    (statut-commande.js, calculerStatutColis) : Pas encore expedie /
//    En acheminement / Disponible au point relais / Livre / Retard
//    (expedition ou livraison) / Incident. Les seuils viennent de
//    config-metier.js : heure limite d'expedition, delai de grace, delais
//    de livraison en jours ouvres par transporteur et pays. Le code brut
//    du transporteur reste visible au survol de la pastille.
//
// 2. AUCUNE ECRITURE sur les colis. Les etats viennent des transporteurs
//    par les workflows n8n, et une modification a la main serait ecrasee
//    a l'interrogation suivante. « Barrer » ne touche que
//    commandes.suivi_ecarte_le (migration 014).
//
// 3. AUCUN TEXTE D'AIDE SUR LA PAGE : titre, compteur, pastilles de
//    filtre, tableau. Colissimo n'a pas le detail des scans (le plugin
//    LPC n'a pas d'API) : son statut vient de commandes.statut (lpc_*),
//    d'ou « En acheminement » de l'expedition a la livraison.
//
// 4. TOUS LES COLIS, AUCUN PLAFOND (25/10/2026). Le serveur rend tout ;
//    l'ecran affiche par tranches de TRANCHE lignes, avec « Afficher plus »
//    et « Tout afficher » : rien n'est cache sans moyen d'y aller.
//
// 5. LA RECHERCHE (25/10/2026) : numero de commande (avec ou sans
//    espaces), nom du client, numero de suivi. Cote serveur, sur TOUS les
//    colis — toutes dates, livres compris — en ignorant la bascule
//    « > 15 jours » et les pastilles, masquees tant qu'elle est active.
// =====================================================================

/** Lignes affichees d'un coup ; « Afficher plus » en ajoute autant. */
const TRANCHE = 100;
/** En dessous, pas de recherche : la liste normale (meme seuil que le serveur). */
const LONGUEUR_RECHERCHE_MIN = 2;

import { useCallback, useEffect, useState } from 'react';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { C, font, mono } from './palette.js';
import { lireColis, ecarterColis, retirerColis } from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire, Numero } from './composants.jsx';
import {
    dateHeure, ageDepuis, libelleTransporteur, libellePays, } from './format.js';
import { STATUTS_COLIS } from '../statut-commande.js';

/** Les pastilles de filtre, dans l'ordre du tri : « Livre » n'y est pas,
 *  la liste ne montre pas les colis livres. */
const FILTRES = STATUTS_COLIS.filter((s) => s.code !== 'livre');

/** « 24/09 » depuis 'AAAA-MM-JJ'. */
const jourCourt = (cle) => (cle ? `${cle.slice(8, 10)}/${cle.slice(5, 7)}` : '');

export default function Transporteur({ surOuvrirFiche, surOuvrirCommande, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [filtres, setFiltres] = useState(() => filtresMemorises('transporteur', { avecAnciens: false, statut: '', q: '' }));
    const [erreurAction, setErreurAction] = useState(null);
    // Combien de lignes sont affichees (« Afficher plus »).
    const [affiches, setAffiches] = useState(TRANCHE);
    const q = filtres.q.trim();
    const qEffective = q.length >= LONGUEUR_RECHERCHE_MIN ? q : '';

    useEffect(() => { memoriserFiltres('transporteur', filtres); }, [filtres]);

    const charger = useCallback(async () => {
        try {
            const d = await lireColis({ avecAnciens: filtres.avecAnciens, q: qEffective });
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [filtres.avecAnciens, qEffective, surErreurDonnees]);

    /**
     * Barrer ou reactiver. PAS D'OPTIMISME — meme regle que la case
     * « traite » des Renvois : on recharge apres la reponse, y compris en
     * cas d'echec, pour que l'ecran revienne a l'etat REEL de la base.
     */
    async function basculerEcarte(commandeId, ecarte) {
        setErreurAction(null);
        try {
            await ecarterColis(commandeId, ecarte);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction('La ligne n’a pas pu être modifiée — réessayez.');
        }
        await charger();
    }

    /** « Retiré » (partie B) : GLS / Colissimo au point relais. Meme regle,
     *  on recharge apres la reponse. */
    async function retirer(commandeId, numeroSuivi) {
        setErreurAction(null);
        try {
            await retirerColis(commandeId, numeroSuivi);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(err.message || 'Le retrait n’a pas pu être enregistré — réessayez.');
        }
        await charger();
    }

    // Recherche differee de 250 ms sur la frappe, immediate sinon — meme
    // forme que Commandes. Le drapeau `vivant` ecarte une reponse arrivee
    // apres une frappe plus recente.
    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(() => { if (vivant) charger(); }, qEffective ? 250 : 0);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [charger, qEffective]);

    const tous = donnees?.colis ?? [];
    // En recherche, les pastilles ne filtrent pas : tout ce qui est trouve.
    const enRecherche = Boolean(donnees?.recherche);
    const colis = !enRecherche && filtres.statut ? tous.filter((k) => k.statut_colis.code === filtres.statut) : tous;
    const actifs = tous.filter((k) => !k.suivi_ecarte_le).length;
    // Un autre filtre ou une autre recherche : on repart de la premiere
    // tranche. PAS au simple rechargement (apres « Barrer », « Retiré ») :
    // Jay garde sa place dans la liste.
    useEffect(() => { setAffiches(TRANCHE); }, [filtres.statut, filtres.avecAnciens, qEffective]);
    const visibles = colis.slice(0, affiches);
    const restants = colis.length - visibles.length;

    return (
        <div style={styles.page}>
        <Carte style={styles.carte}>
            <div style={{ padding: '0 14px' }}>
                <TitreSection
                    titre="Colis en cours"
                    droite={
                        <span style={styles.compte}>
                            {donnees
                                ? (enRecherche
                                    ? `${tous.length} résultat${tous.length > 1 ? 's' : ''}`
                                    : `${actifs} colis non livré${actifs > 1 ? 's' : ''}`)
                                : null}
                        </span>
                    }
                />
            </div>

            {/* LA RECHERCHE : tous les colis, toutes dates, livres compris. */}
            <div style={styles.recherche}>
                <input
                    value={filtres.q}
                    onChange={(e) => setFiltres((f) => ({ ...f, q: e.target.value }))}
                    placeholder="N° de commande, nom du client ou n° de suivi…"
                    style={styles.champRecherche}
                    aria-label="Rechercher un colis"
                />
                {filtres.q && (
                    <BoutonSecondaire onClick={() => setFiltres((f) => ({ ...f, q: '' }))}>Effacer</BoutonSecondaire>
                )}
            </div>

            {/* LES PASTILLES DE STATUT (E4), avec compteur ; les retards et
                les incidents en rouge des qu'il y en a. Un clic filtre, un
                second clic sur la meme pastille ramene tout. Masquees pendant
                une recherche, qui les ignore. */}
            {donnees && !enRecherche && (
                <div style={styles.pastilles} role="tablist" aria-label="Statut du colis">
                    <button
                        type="button" role="tab" aria-selected={filtres.statut === ''}
                        onClick={() => setFiltres((f) => ({ ...f, statut: '' }))}
                        style={{ ...styles.pastille, ...(filtres.statut === '' ? styles.pastilleActive : null) }}
                    >Tous ({actifs})</button>
                    {FILTRES.map((s) => {
                        const n = donnees.compteurs?.[s.code] ?? 0;
                        // « Au point relais » passe en rouge des qu'un colis y est
                        // depuis plus de JOURS_RELAIS_ALERTE jours.
                        const rouge = ((s.code === 'retard_expedition' || s.code === 'retard_livraison' || s.code === 'incident') && n > 0)
                            || (s.code === 'relais' && (donnees.compteurs?.relais_alerte ?? 0) > 0);
                        const actif = filtres.statut === s.code;
                        return (
                            <button
                                key={s.code} type="button" role="tab" aria-selected={actif}
                                onClick={() => setFiltres((f) => ({ ...f, statut: actif ? '' : s.code }))}
                                style={{
                                    ...styles.pastille,
                                    ...(rouge ? styles.pastilleRouge : null),
                                    ...(actif ? (rouge ? styles.pastilleRougeActive : styles.pastilleActive) : null),
                                }}
                            >{s.texte} ({n})</button>
                        );
                    })}
                </div>
            )}

            {/* LA BASCULE DE L'AGE. Elle ne concerne PAS les lignes barrees,
                qui restent visibles en permanence, en bas de liste. */}
            {donnees && !enRecherche && (donnees.anciens_masques > 0 || filtres.avecAnciens) && (
                <div style={styles.bascule}>
                    <BoutonSecondaire onClick={() => setFiltres((f) => ({ ...f, avecAnciens: !f.avecAnciens }))}>
                        {filtres.avecAnciens
                            ? 'Masquer > 15 jours'
                            : `Voir aussi > 15 jours (${donnees.anciens_masques})`}
                    </BoutonSecondaire>
                </div>
            )}

            {erreurAction && <Vide>{erreurAction}</Vide>}

            {echec && (
                <Vide>Colis inaccessibles — réessayez.</Vide>
            )}

            {!echec && donnees === null && <Vide>Chargement…</Vide>}

            {!echec && donnees !== null && colis.length === 0 && (
                <Vide>{enRecherche ? `Aucun colis ni commande pour « ${donnees.recherche} ».` : 'Aucun colis.'}</Vide>
            )}

            {!echec && colis.length > 0 && (
                <div style={styles.debordement}>
                    <table style={styles.tableau}>
                        <thead>
                            <tr>
                                <Th>Statut</Th>
                                <Th>Commande</Th>
                                <Th>Client</Th>
                                <Th>Pays</Th>
                                <Th>Transporteur</Th>
                                <Th>N° suivi</Th>
                                <Th>Expédié le</Th>
                                <Th>Depuis</Th>
                                <Th>Au relais</Th>
                                <Th> </Th>
                            </tr>
                        </thead>
                        <tbody>
                            {visibles.map((k) => (
                                <Ligne
                                    key={`${k.commande_id}-${k.transporteur}-${k.numero_suivi ?? ''}`}
                                    colis={k}
                                    surOuvrirFiche={surOuvrirFiche}
                                    surOuvrirCommande={surOuvrirCommande}
                                    surBasculerEcarte={basculerEcarte}
                                    surRetirer={retirer}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* PAR TRANCHES, JAMAIS TRONQUE : la suite est toujours a un clic. */}
            {!echec && restants > 0 && (
                <div style={styles.suite}>
                    <span style={styles.compte}>{visibles.length} sur {colis.length}</span>
                    <BoutonSecondaire onClick={() => setAffiches((n) => n + TRANCHE)}>
                        Afficher les {Math.min(TRANCHE, restants)} suivants
                    </BoutonSecondaire>
                    <BoutonSecondaire onClick={() => setAffiches(colis.length)}>Tout afficher</BoutonSecondaire>
                </div>
            )}
        </Carte>
        </div>
    );
}

/** Le texte de la pastille : le statut, et sa precision (jour prevu,
 *  delai depasse). */
function texteStatut(st) {
    const d = st.detail;
    // Le minimum de mots (partie 2) : « Retard · 10 j », « Retard · prévu
    // 23/09 », « En acheminement · 2 j / 3 ». Le survol garde le detail.
    if (st.code === 'retard_expedition') return `Retard · prévu ${jourCourt(d?.prevu)}`;
    if (st.code === 'pas_expedie' && d?.prevu) return `${st.texte} · prévu ${jourCourt(d.prevu)}`;
    if (st.code === 'retard_livraison') return `Retard · ${d.ouvres} j`;
    if (st.code === 'acheminement' && d) return `${st.texte} · ${d.ouvres} j / ${d.delai}`;
    if (st.code === 'relais' && d) return `${st.texte} · ${d.jours} j`;
    return st.texte;
}

function Ligne({ colis, surOuvrirFiche, surOuvrirCommande, surBasculerEcarte, surRetirer }) {
    const ecarte = colis.suivi_ecarte_le !== null && colis.suivi_ecarte_le !== undefined;
    const st = colis.statut_colis;
    // Au point relais depuis trop longtemps (partie B) : rouge aussi.
    const relaisAlerte = st.code === 'relais' && st.detail?.alerte === true;
    const rouge = st.code === 'retard_expedition' || st.code === 'retard_livraison' || st.code === 'incident' || relaisAlerte;
    const age = ageDepuis(colis.expedie_le);
    // Le code brut du transporteur (ou le statut Woo cote Colissimo), au
    // survol : la pastille traduit, le survol montre la matiere.
    const survol = [
        st.code_brut ? `Code transporteur : ${st.code_brut}` : null,
        colis.dernier_label ? colis.dernier_label : null,
        colis.dernier_evenement_le ? `le ${dateHeure(colis.dernier_evenement_le)}` : null,
        // Le dernier incident vu par le transporteur (migration 024), meme
        // si un evenement normal l'a suivi.
        colis.incident_code
            ? `Incident ${colis.incident_code}${colis.incident_label ? ` (${colis.incident_label})` : ''}${colis.incident_le ? ` le ${dateHeure(colis.incident_le)}` : ''}`
            : null,
        colis.statut_woo ? `Statut WooCommerce : ${colis.statut_woo}` : null,
    ].filter(Boolean).join(' · ') || undefined;

    return (
        /* BARRE, PAS MASQUE. La ligne reste lisible : si le colis rebouge,
           Jay le voit encore. L'ordre du serveur les met en bas. */
        <tr style={{ ...(rouge && !ecarte ? styles.ligneRouge : null), ...(ecarte ? styles.ligneEcartee : null) }}>
            <Td style={styles.celluleStatut}>
                <Badge ton={st.ton} title={survol}
                    style={{ whiteSpace: 'normal', display: 'inline-block', lineHeight: 1.35 }}>
                    {texteStatut(st)}
                </Badge>
            </Td>

            <Td>
                <button
                    type="button"
                    style={styles.numero}
                    title="Ouvrir dans l’onglet Commandes"
                    onClick={() => surOuvrirCommande({ id: colis.commande_id, numero: colis.numero_affiche })}
                >
                    <Numero valeur={colis.numero_affiche ?? colis.commande_id} />
                </button>
            </Td>

            <Td>
                {colis.client_id
                    ? <button type="button" style={styles.lien} onClick={() => surOuvrirFiche(colis.client_id)}>
                        {colis.client_nom}
                      </button>
                    /* Une commande peut avoir perdu son client (FK en
                       ON DELETE SET NULL). Le colis reste a suivre. */
                    : <span style={styles.absent}>Sans fiche</span>}
            </Td>

            <Td>
                {libellePays(colis.pays) ?? <span style={styles.absent}>—</span>}
            </Td>

            <Td>
                <Badge>{libelleTransporteur(colis.transporteur)}</Badge>
                {colis.livraison_court && <div style={styles.livraison}>{colis.livraison_court}</div>}
            </Td>

            <Td style={styles.mono}>
                {colis.numero_suivi ?? <span style={styles.absent}>—</span>}
                {/* Plusieurs numeros (etiquette reimprimee, partie 5) : la
                    ligne suit le meilleur, les autres restent lisibles. */}
                {(colis.numeros_suivi ?? []).filter((n) => n !== colis.numero_suivi).map((n) => (
                    <div key={n} style={styles.autreNumero}>{n}</div>
                ))}
            </Td>

            <Td>
                {colis.expedie_le
                    ? dateHeure(colis.expedie_le)
                    : colis.source === 'commande'
                        ? <span style={styles.absent}>—</span>
                        /* evenements_woo est purge a 30 jours : la date de
                           depart d'un colis parti il y a plus d'un mois
                           n'existe plus. */
                        : <span style={styles.absent}>&gt; 30 j</span>}
            </Td>

            <Td style={styles.age}>{age ?? '—'}</Td>

            {/* « depuis X j » au point relais (partie B), rouge au-dela du seuil. */}
            <Td style={{ ...styles.age, ...(relaisAlerte ? styles.relaisAlerte : null) }}>
                {st.code === 'relais' && st.detail ? `${st.detail.jours} j` : '—'}
            </Td>

            {/* UN CLIC, SANS CONFIRMATION : barrer ne detruit rien. Au point
                relais (GLS, Colissimo), le bouton devient « Retiré » : Jay a
                verifie, la ligne sort, le journal le dit. Chronopost sort
                tout seul (RI). */}
            {/* Livre ou sans colis (trouves par la recherche) : rien a faire ici. */}
            <Td>
                {st.code === 'livre' || st.code === 'sans_colis' ? null : colis.retirable && !ecarte
                    ? <BoutonSecondaire
                        onClick={() => surRetirer(colis.commande_id, colis.numero_suivi)}
                        title="Le client a retiré son colis au point relais"
                      >Retiré</BoutonSecondaire>
                    : <BoutonSecondaire
                        onClick={() => surBasculerEcarte(colis.commande_id, !ecarte)}
                        title={ecarte
                            ? 'Remettre cette ligne dans les colis à suivre'
                            : 'Barrer : plus rien à faire sur ce colis'}
                      >
                        {ecarte ? 'Réactiver' : 'Barrer'}
                      </BoutonSecondaire>}
            </Td>
        </tr>
    );
}

const styles = {
    page: { maxWidth: 1320, margin: '0 auto', padding: '28px 24px 48px' },
    carte: { padding: '18px 0 8px', overflow: 'hidden' },
    ligneEcartee: { textDecoration: 'line-through', opacity: 0.5 },
    ligneRouge: { background: C.redVifBg },
    relaisAlerte: { color: C.redVif, fontWeight: 700 },
    compte: { font: `600 13px ${font}`, color: C.soft },
    pastilles: { display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0 14px 12px' },
    pastille: {
        font: `600 13px ${font}`, color: C.ink, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 999,
        padding: '7px 12px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    pastilleActive: { background: C.forest, borderColor: C.forest, color: '#FFFFFF' },
    pastilleRouge: { color: C.redVif, borderColor: C.redVif, fontWeight: 700 },
    pastilleRougeActive: { background: C.redVif, borderColor: C.redVif, color: '#FFFFFF' },
    bascule: { margin: '0 14px 12px' },
    debordement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    celluleStatut: { minWidth: 170, maxWidth: 230 },
    mono: { font: `500 13px ${mono}` },
    numero: {
        font: `700 16px ${mono}`, letterSpacing: '0.02em', color: C.ink,
        background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 4, textDecorationColor: C.sageLine,
        whiteSpace: 'nowrap',
    },
    livraison: { font: `12px ${font}`, color: C.soft, marginTop: 4 },
    // L'age est la colonne que Jay balaie du regard : un peu plus lisible
    // que le reste, sans etre une alerte.
    age: { font: `600 14px ${font}`, whiteSpace: 'nowrap' },
    absent: { font: `400 13px ${font}`, color: C.soft, fontStyle: 'italic' },
    autreNumero: { font: `11.5px ${mono}`, color: C.soft, textDecoration: 'line-through' },
    lien: {
        background: 'none', border: 0, padding: 0, cursor: 'pointer',
        font: `600 14px ${font}`, color: C.forest, textAlign: 'left',
    },
    recherche: { display: 'flex', gap: 10, alignItems: 'center', margin: '0 14px 12px' },
    champRecherche: {
        font: `14px ${font}`, color: C.ink, padding: '9px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9,
        background: C.card, outlineColor: C.forest, minWidth: 300, flex: '1 1 300px',
    },
    suite: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '14px 14px 0' },
};
