// Onglet Retours — colis en retour, tableau SAISI ENTIEREMENT A LA MAIN.
//
// =====================================================================
// AUCUNE API TRANSPORTEUR, AUCUN WORKFLOW n8n, AUCUNE AUTOMATISATION.
//
// Le prototype affichait « statuts suivis via API transporteurs » : cette
// mention n'est PAS reprise, elle promettrait a Jay un suivi qui n'existe
// pas. Ici, tout est saisi et tenu a jour par lui, statuts compris.
//
// LA SUPPRESSION EST LA SEULE DE TOUTE L'APPLI — exception nommee a la
// regle « aucun DELETE », motivee dans db/grants.sql : ligne feuille saisie
// a la main, une erreur de frappe doit pouvoir etre effacee. Un clic seul
// n'efface JAMAIS : le bouton demande une confirmation explicite.
//
// Le rattachement est FACULTATIF aux deux niveaux : un retour peut exister
// sans fiche client, et avec fiche mais sans commande. Le client se choisit
// par RECHERCHE (trop de clients pour une liste), et ses commandes sont
// proposees ensuite — numero_affiche visible, id stocke : retours.commande_id
// est une vraie cle etrangere vers commandes(id), un numero tape a la main
// serait rejete par la base.
// =====================================================================

import { useCallback, useEffect, useState } from 'react';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { C, font, mono } from './palette.js';
import {
    lireRetours, creerRetour, changerStatutRetour, supprimerRetour,
    rechercherClients, lireFiche,
} from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire } from './composants.jsx';
import { dateCourte } from './format.js';

// MEMES LISTES QUE LE SERVEUR (STATUTS_RETOUR / TRANSPORTEURS_RETOUR dans
// server.js), au caractere pres — apostrophe DROITE dans « l'entrepôt ».
// Fermees : Jay choisit, rien ne met a jour automatiquement.
const STATUTS = [
    'Retour programmé',
    'En transit retour',
    'Reçu à l\'entrepôt',
    'Jamais reçu',
];

const TRANSPORTEURS = ['Chronopost', 'Colissimo', 'Mondial Relay', 'GLS'];

// Ton du badge par statut. Un statut inconnu s'affiche brut en neutre,
// meme regle que les statuts de commande : ne jamais casser l'ecran.
const TONS_STATUT = {
    'Retour programmé': 'blue',
    'En transit retour': 'amber',
    'Reçu à l\'entrepôt': 'sage',
    'Jamais reçu': 'red',
};

export default function Retours({ surErreurDonnees }) {
    const [liste, setListe] = useState(null);
    const [echec, setEchec] = useState(false);
    const [saisie, setSaisie] = useState(() => filtresMemorises('retours', { saisie: '' }).saisie);
    const [formOuvert, setFormOuvert] = useState(false);
    // L'identifiant en attente de confirmation de suppression. UN SEUL a la
    // fois : ouvrir une confirmation ferme la precedente.
    const [aConfirmer, setAConfirmer] = useState(null);
    const [erreurAction, setErreurAction] = useState(null);

    useEffect(() => { memoriserFiltres('retours', { saisie }); }, [saisie]);

    const chargerListe = useCallback(async () => {
        try {
            const d = await lireRetours(saisie.trim());
            setListe(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [saisie, surErreurDonnees]);

    // Recherche differee, meme forme que Clients et Mails.
    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(async () => {
            if (vivant) await chargerListe();
        }, saisie.trim().length === 0 ? 0 : 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [chargerListe, saisie]);

    async function changerStatut(id, statut) {
        setErreurAction(null);
        try {
            await changerStatutRetour(id, statut);
            await chargerListe();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction('Le statut n’a pas pu être enregistré — réessayez.');
            // La liste recharge pour que l'ecran revienne a l'etat REEL de la
            // base plutot que d'afficher un statut qui n'a pas ete pris.
            await chargerListe();
        }
    }

    async function supprimer(id) {
        setErreurAction(null);
        try {
            await supprimerRetour(id);
            setAConfirmer(null);
            await chargerListe();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction('La suppression n’a pas pu être confirmée — réessayez.');
            setAConfirmer(null);
            await chargerListe();
        }
    }

    const retours = liste?.retours ?? [];

    return (
        <div style={styles.page}>
            <TitreSection
                titre="Colis en retour"
                droite={
                    <button
                        type="button"
                        onClick={() => setFormOuvert(!formOuvert)}
                        style={formOuvert ? styles.boutonAjoutActif : styles.boutonAjout}
                    >
                        {formOuvert ? 'Annuler' : '+ Noter un retour'}
                    </button>
                }
            />

            {formOuvert && (
                <FormulaireRetour
                    surCree={async () => {
                        setFormOuvert(false);
                        await chargerListe();
                    }}
                    surErreurDonnees={surErreurDonnees}
                />
            )}

            <input
                value={saisie}
                onChange={(e) => setSaisie(e.target.value)}
                placeholder="Rechercher par nom de client…"
                style={styles.champRecherche}
            />

            {erreurAction && <div style={styles.erreurAction}>{erreurAction}</div>}

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Les retours ne peuvent pas être lus. Ce n’est pas une liste
                    vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && liste === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && liste !== null && (
                retours.length === 0
                    ? <Carte><Vide>
                        {saisie.trim().length > 0
                            ? 'Aucun retour ne correspond à cette recherche.'
                            : 'Aucun colis en retour.'}
                      </Vide></Carte>
                    : <Carte style={{ overflow: 'hidden' }}>
                        <div style={styles.defilement}>
                            <table style={styles.tableau}>
                                <thead>
                                    <tr>
                                        <Th>Client</Th>
                                        <Th>Commande</Th>
                                        <Th>Transporteur</Th>
                                        <Th>N° suivi</Th>
                                        <Th>Produit</Th>
                                        <Th>Motif</Th>
                                        <Th>Statut</Th>
                                        <Th>Date retour</Th>
                                        <Th> </Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {retours.map((r) => (
                                        <LigneRetour
                                            key={r.id}
                                            retour={r}
                                            confirmation={aConfirmer === r.id}
                                            surChangerStatut={(statut) => changerStatut(r.id, statut)}
                                            surDemanderSuppression={() => setAConfirmer(r.id)}
                                            surAnnulerSuppression={() => setAConfirmer(null)}
                                            surConfirmerSuppression={() => supprimer(r.id)}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                      </Carte>
            )}
            {liste?.tronque && <div style={styles.etat}>Liste tronquée.</div>}
        </div>
    );
}

function LigneRetour({
    retour, confirmation, surChangerStatut,
    surDemanderSuppression, surAnnulerSuppression, surConfirmerSuppression,
}) {
    // Un statut inconnu en base reste choisissable tel quel : sans cette
    // option, le <select> afficherait du vide — l'ecran ne casse jamais.
    const options = STATUTS.includes(retour.statut)
        ? STATUTS : [retour.statut, ...STATUTS];

    return (
        <tr>
            {/* Nom de FICHE en gras, nom LIBRE en italique maigre : Jay voit
                d'un coup d'oeil si le retour est rattache a une fiche ou si
                c'est du texte tape tel quel — la plupart des retours n'ont
                pas de fiche. */}
            <Td style={{ fontWeight: 700 }}>
                {retour.client_nom
                    ?? (retour.nom_libre
                        ? <span style={styles.nomLibre}>{retour.nom_libre}</span>
                        : '—')}
            </Td>
            <Td style={styles.mono}>{retour.commande_numero ?? retour.commande_id ?? '—'}</Td>
            <Td>{retour.transporteur}</Td>
            <Td style={styles.mono}>{retour.tracking ?? '—'}</Td>
            <Td style={{ lineHeight: 1.5 }}>{retour.produit ?? '—'}</Td>
            <Td style={{ lineHeight: 1.5 }}>{retour.motif}</Td>
            <Td>
                {/* LE STATUT SE CHANGE ICI, dans la ligne : c'est Jay qui le
                    fait evoluer, rien d'automatique. Le badge colore double
                    le <select> pour la lecture en balayage. */}
                <div style={styles.celluleStatut}>
                    <Badge ton={TONS_STATUT[retour.statut] ?? 'ink'}>{retour.statut}</Badge>
                    <select
                        value={retour.statut}
                        onChange={(e) => surChangerStatut(e.target.value)}
                        style={styles.selecteurStatut}
                        aria-label="Changer le statut"
                    >
                        {options.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                </div>
            </Td>
            <Td style={{ whiteSpace: 'nowrap', color: C.soft }}>
                {retour.date_retour ? dateCourte(retour.date_retour) : '—'}
            </Td>
            <Td>
                {/* UN CLIC SEUL N'EFFACE JAMAIS. Le premier bouton ne fait
                    qu'ouvrir la confirmation ; seul « Confirmer » appelle la
                    route DELETE. */}
                {confirmation
                    ? <span style={styles.confirmation}>
                        Effacer ce retour ?
                        <button type="button" onClick={surConfirmerSuppression} style={styles.boutonDanger}>
                            Confirmer
                        </button>
                        <BoutonSecondaire onClick={surAnnulerSuppression}>Annuler</BoutonSecondaire>
                      </span>
                    : <button type="button" onClick={surDemanderSuppression} style={styles.boutonSupprimer}>
                        Supprimer
                      </button>}
            </Td>
        </tr>
    );
}

/** La date du jour en heure LOCALE. toISOString() rendrait la veille en UTC
 *  avant 1h ou 2h du matin heure de Paris — meme piege que la journee UTC de
 *  l'index SMS, documente dans CLAUDE.md. */
function aujourdhui() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function FormulaireRetour({ surCree, surErreurDonnees }) {
    // --- Rattachement client, par RECHERCHE --------------------------
    const [clientSaisie, setClientSaisie] = useState('');
    const [resultats, setResultats] = useState(null);
    const [client, setClient] = useState(null);        // { id, nom }
    // --- Commandes du client choisi ----------------------------------
    const [commandes, setCommandes] = useState([]);
    const [commandeId, setCommandeId] = useState('');
    // --- Les champs du retour ----------------------------------------
    const [transporteur, setTransporteur] = useState(TRANSPORTEURS[0]);
    const [tracking, setTracking] = useState('');
    const [produit, setProduit] = useState('');
    const [motif, setMotif] = useState('');
    const [statut, setStatut] = useState(STATUTS[0]);
    const [dateRetour, setDateRetour] = useState(aujourdhui());
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    // Recherche de fiche differee, meme forme que partout. Elle ne part que
    // si aucun client n'est deja choisi : le choix fige la recherche.
    useEffect(() => {
        if (client !== null || clientSaisie.trim().length === 0) {
            setResultats(null);
            return undefined;
        }
        let vivant = true;
        const minuteur = setTimeout(async () => {
            try {
                const r = await rechercherClients(clientSaisie.trim());
                if (vivant) setResultats(r.resultats ?? []);
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                if (vivant) setResultats([]);
            }
        }, 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [clientSaisie, client, surErreurDonnees]);

    async function choisirClient(c) {
        setClient({ id: c.id, nom: c.nom });
        setClientSaisie('');
        setResultats(null);
        setCommandeId('');
        // Ses commandes, proposees avec le numero_affiche VISIBLE et l'id
        // STOCKE — retours.commande_id est une cle etrangere, un numero tape
        // a la main serait rejete. La fiche les porte deja, on la reutilise.
        try {
            const fiche = await lireFiche(c.id);
            setCommandes(fiche.commandes ?? []);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            // Sans les commandes, le retour reste saisissable — le
            // rattachement commande est facultatif.
            setCommandes([]);
        }
    }

    function retirerClient() {
        setClient(null);
        setCommandes([]);
        setCommandeId('');
    }

    const incomplet = produit.trim().length === 0
        || motif.trim().length === 0
        || dateRetour.length === 0;
    const inactif = enCours || incomplet;

    async function enregistrer(evenement) {
        evenement.preventDefault();
        if (inactif) return;
        setEnCours(true);
        setErreur(null);
        try {
            await creerRetour({
                client_id: client?.id ?? null,
                // Pas de fiche choisie -> le texte tape EST le nom, enregistre
                // tel quel. Le serveur normalise l'exclusivite (la fiche
                // gagne), les deux nuls restent legaux.
                client_nom: client ? null : (clientSaisie.trim() || null),
                commande_id: commandeId || null,
                transporteur,
                tracking: tracking.trim() || null,
                produit: produit.trim(),
                motif: motif.trim(),
                statut,
                date_retour: dateRetour,
            });
            // La saisie ne se vide qu'APRES confirmation ; un echec laisse
            // tout en place, Jay ne retape rien.
            await surCree();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'Le retour n’a pas pu être enregistré — votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    return (
        <Carte style={styles.formulaire}>
            <form onSubmit={enregistrer}>
                <div style={styles.grilleChamps}>
                    <label style={styles.etiquette}>Client (facultatif)
                        {client
                            ? <span style={styles.clientChoisi}>
                                <Badge ton="sage">{client.nom}</Badge>
                                <button type="button" onClick={retirerClient}
                                    style={styles.retirer} title="Retirer le rattachement">×</button>
                              </span>
                            : <>
                                <input
                                    value={clientSaisie}
                                    onChange={(e) => setClientSaisie(e.target.value)}
                                    placeholder="Nom du client — une fiche, ou tel quel"
                                    style={styles.champ}
                                />
                                {resultats !== null && (
                                    <div style={styles.resultats}>
                                        {/* SANS FICHE, CE N'EST PAS UNE ERREUR :
                                            le texte tape sera enregistre tel
                                            quel — c'est le cas le plus
                                            frequent (~6 % de rattachement
                                            mesure sur les mails). */}
                                        {resultats.length === 0
                                            ? <span style={styles.aucun}>
                                                Aucune fiche à ce nom — il sera
                                                enregistré tel quel.
                                              </span>
                                            : resultats.slice(0, 8).map((c) => (
                                                <button key={c.id} type="button"
                                                    onClick={() => choisirClient(c)}
                                                    style={styles.resultat}>
                                                    {c.nom}
                                                    {c.email && <span style={styles.resultatEmail}> · {c.email}</span>}
                                                </button>
                                            ))}
                                    </div>
                                )}
                                {clientSaisie.trim().length > 0 && (
                                    <span style={styles.indice}>
                                        Sans fiche choisie, « {clientSaisie.trim()} »
                                        sera enregistré tel quel.
                                    </span>
                                )}
                              </>}
                    </label>

                    <label style={styles.etiquette}>Commande (facultatif)
                        <select
                            value={commandeId}
                            onChange={(e) => setCommandeId(e.target.value)}
                            style={styles.champ}
                            disabled={!client || commandes.length === 0}
                        >
                            <option value="">
                                {!client
                                    ? 'Choisir d’abord un client'
                                    : commandes.length === 0
                                    ? 'Aucune commande sur cette fiche'
                                    : 'Aucune commande rattachée'}
                            </option>
                            {commandes.map((o) => (
                                <option key={o.id} value={o.id}>
                                    {o.numero_affiche ?? o.id} · {dateCourte(o.date_commande)}
                                </option>
                            ))}
                        </select>
                    </label>

                    <label style={styles.etiquette}>Transporteur
                        <select value={transporteur} onChange={(e) => setTransporteur(e.target.value)} style={styles.champ}>
                            {TRANSPORTEURS.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                    </label>

                    <label style={styles.etiquette}>N° de suivi (facultatif)
                        <input value={tracking} onChange={(e) => setTracking(e.target.value)}
                            placeholder="Ex : XT884201456FR" style={styles.champ} />
                    </label>

                    <label style={styles.etiquette}>Produit
                        <input value={produit} onChange={(e) => setProduit(e.target.value)}
                            placeholder="Ex : 4g Greekush + 2g SRH" style={styles.champ} />
                    </label>

                    <label style={styles.etiquette}>Motif du retour
                        <input value={motif} onChange={(e) => setMotif(e.target.value)}
                            placeholder="Ex : non retiré en point relais" style={styles.champ} />
                    </label>

                    <label style={styles.etiquette}>Statut
                        <select value={statut} onChange={(e) => setStatut(e.target.value)} style={styles.champ}>
                            {STATUTS.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                    </label>

                    <label style={styles.etiquette}>Date de retour
                        <input type="date" value={dateRetour}
                            onChange={(e) => setDateRetour(e.target.value)} style={styles.champ} />
                    </label>
                </div>

                {erreur && <div style={styles.erreur}>{erreur}</div>}

                <div style={styles.actions}>
                    <button type="submit" disabled={inactif}
                        style={{ ...styles.boutonEnregistrer, ...(inactif ? styles.boutonInactif : null) }}>
                        {enCours ? 'Enregistrement…' : 'Enregistrer le retour'}
                    </button>
                    {/* UN BOUTON DESACTIVE DIT POURQUOI. */}
                    {incomplet && !enCours && (
                        <span style={styles.raison}>
                            Produit, motif et date sont obligatoires.
                        </span>
                    )}
                </div>
            </form>
        </Carte>
    );
}

const styles = {
    page: { maxWidth: 1120, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    erreurAction: { color: C.red, fontSize: 13.5, margin: '0 0 10px' },
    boutonAjout: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonAjoutActif: {
        font: `600 14px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        padding: '9px 16px', cursor: 'pointer',
    },
    champRecherche: {
        font: `14px ${font}`, color: C.ink, padding: '9px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9,
        background: C.card, outlineColor: C.forest, minWidth: 300,
        margin: '0 0 12px', display: 'block',
    },
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    mono: { fontFamily: mono, fontSize: 12.5 },
    celluleStatut: { display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-start' },
    selecteurStatut: {
        font: `12.5px ${font}`, color: C.soft, padding: '3px 6px',
        border: `1px solid ${C.line}`, borderRadius: 7,
        background: C.card, outlineColor: C.forest, maxWidth: 170,
    },
    confirmation: { display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: C.red, whiteSpace: 'nowrap' },
    boutonDanger: {
        font: `600 12.5px ${font}`, color: '#FFFFFF', background: C.red,
        border: 'none', borderRadius: 7, padding: '5px 11px', cursor: 'pointer',
    },
    boutonSupprimer: {
        font: `600 12.5px ${font}`, color: C.red, background: 'transparent',
        border: `1px solid #EBC7C1`, borderRadius: 7,
        padding: '5px 11px', cursor: 'pointer',
    },
    formulaire: { padding: 16, marginBottom: 14 },
    grilleChamps: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 },
    etiquette: { display: 'flex', flexDirection: 'column', gap: 5, font: `600 12.5px ${font}`, color: C.soft },
    champ: {
        font: `14px ${font}`, color: C.ink, padding: '8px 11px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.paper, outlineColor: C.forest,
    },
    clientChoisi: { display: 'flex', gap: 6, alignItems: 'center' },
    retirer: {
        font: `700 14px ${font}`, color: C.soft, background: 'transparent',
        border: 'none', cursor: 'pointer', padding: '0 4px',
    },
    resultats: {
        display: 'flex', flexDirection: 'column', gap: 2,
        border: `1px solid ${C.line}`, borderRadius: 8, background: C.card,
        maxHeight: 180, overflowY: 'auto',
    },
    resultat: {
        font: `13.5px ${font}`, color: C.ink, background: 'transparent',
        border: 'none', textAlign: 'left', padding: '7px 10px', cursor: 'pointer',
    },
    resultatEmail: { color: C.soft, fontSize: 12.5 },
    aucun: { font: `12.5px ${font}`, color: C.soft, padding: '7px 10px' },
    indice: { font: `12px ${font}`, color: C.soft, fontStyle: 'italic' },
    nomLibre: { fontWeight: 400, fontStyle: 'italic', color: C.ink },
    erreur: { color: C.red, fontSize: 13.5, marginTop: 10 },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 },
    boutonEnregistrer: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { fontSize: 13, color: C.soft },
};
