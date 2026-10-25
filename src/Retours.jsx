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
//
// RELIE AU STOCK (29/09/2026, partie 4) : le n° de commande tape remplit
// le client ET propose les produits de la commande (ChoixProduits :
// quantite ajustable, poids libre pour un retour partiel). AUCUN mouvement
// tant que le retour n'est pas recu ; au passage a « Reçu », Jay confirme
// par produit la quantite REVENDABLE — mouvement « Retour revendable » (+)
// pour celle-ci seulement, le reste va au journal. Une seule fois. Rien de
// retroactif : les retours existants (texte libre) ne bougent pas.
// =====================================================================

import { useCallback, useEffect, useState } from 'react';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { C, font, mono } from './palette.js';
import {
    lireRetours, creerRetour, changerStatutRetour, supprimerRetour, creerRenvoi,
    rechercherClients, lireFiche, lireClientDeCommande, lireProduits,
} from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire, Numero } from './composants.jsx';
import { dateCourte } from './format.js';
import ChoixProduits, { blocageLignes, lignesPretes, nouvelleLigne, nouvelUuid } from './ChoixProduits.jsx';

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
// Le statut qui fait rentrer la fleur : la reception confirmee (partie 4).
const STATUT_RECU = 'Reçu à l\'entrepôt';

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
    // Le catalogue (varietes, paliers) pour les produits de la commande.
    const [catalogue, setCatalogue] = useState(null);
    useEffect(() => {
        let vivant = true;
        lireProduits()
            .then((d) => { if (vivant) setCatalogue(d.produits ?? []); })
            .catch(() => { if (vivant) setCatalogue([]); });
        return () => { vivant = false; };
    }, []);
    // La reception a confirmer : { id, lignes } — un seul retour a la fois.
    const [reception, setReception] = useState(null);
    const [avertissementStock, setAvertissementStock] = useState(null);
    const stockEnEchec = (resultat) => (resultat?.mouvements ?? []).some((m) => m.envoi_statut !== 'envoye');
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

    async function changerStatut(retour, statut, confirmation = null) {
        setErreurAction(null);
        setAvertissementStock(null);
        // La reception d'un retour a produits structures : d'abord la
        // confirmation du revendable, ligne par ligne, dans le tableau.
        if (statut === STATUT_RECU && !confirmation && (retour.lignes?.length > 0) && !retour.recu_le) {
            setReception({ id: retour.id, lignes: retour.lignes, revendable: retour.lignes.map((l) => l.quantite), uuid: nouvelUuid() });
            return;
        }
        try {
            const r = await changerStatutRetour(retour.id, statut, confirmation ?? {});
            setReception(null);
            if (stockEnEchec(r)) setAvertissementStock('Mouvement(s) de stock non reçus par la base Stock : voir Stock SAV › Mouvements (bouton Renvoyer).');
            await chargerListe();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(err.message || 'Le statut n’a pas pu être enregistré — réessayez.');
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
    // RENVOYER UN RETOUR RECU (25/10/2026, Karol) : un clic, une
    // confirmation, et le renvoi est cree comme s'il avait ete saisi dans
    // l'onglet Renvois — meme client, meme commande, meme transporteur,
    // les produits du retour, la date du jour. UN SEUL renvoi par retour :
    // son uuid est derive de l'id du retour, un second clic retombe sur le
    // meme (le serveur repond « deja »), et la liste le montre (renvoi_id).
    const [aRenvoyer, setARenvoyer] = useState(null);
    const [renvoiEnCours, setRenvoiEnCours] = useState(false);
    const [infoRenvoi, setInfoRenvoi] = useState(null);

    async function renvoyer(retour) {
        if (renvoiEnCours) return;
        setRenvoiEnCours(true);
        setErreurAction(null);
        setInfoRenvoi(null);
        const uuid = `00000000-0000-4000-8000-${retour.id.toString(16).padStart(12, '0')}`;
        const lignes = Array.isArray(retour.lignes)
            ? retour.lignes.filter((l) => l.variete && l.grammage).map((l) => ({
                variete: l.variete, grammage: l.grammage, quantite: l.quantite ?? 1, libre: l.libre === true }))
            : [];
        const texte = retour.produit
            ?? lignes.map((l) => `${(l.quantite ?? 1) > 1 ? `${l.quantite} × ` : ''}${l.grammage} g ${l.variete}`).join(' ; ');
        const commun = {
            client_id: retour.client_id ?? null,
            client_nom: retour.client_id ? null : (retour.nom_libre ?? null),
            commande_numero: retour.commande_numero ?? retour.commande_id ?? null,
            transporteur: retour.transporteur ?? null,
            cause: `Retour : ${retour.motif}`.slice(0, 500),
            date_renvoi: aujourdhui(),
            uuid,
        };
        try {
            let r;
            if (lignes.length > 0 && commun.commande_numero) {
                try {
                    r = await creerRenvoi({ ...commun, lignes });
                } catch (err) {
                    // Commande inconnue du CRM ou sans stock (en attente, non
                    // validee) : le renvoi se note quand meme, en texte, sans
                    // mouvement — comme dans l'onglet Renvois.
                    if (err.statut !== 400 && err.statut !== 409) throw err;
                    r = await creerRenvoi({ ...commun, produits: texte });
                    r = { ...r, sansStock: true };
                }
            } else {
                r = await creerRenvoi({ ...commun, produits: texte });
                r = { ...r, sansStock: true };
            }
            setARenvoyer(null);
            setInfoRenvoi(`Renvoi n° ${r.id} ${r.deja ? 'déjà noté' : 'noté dans l’onglet Renvois'}`
                + (r.sansStock ? ' (sans mouvement de stock)' : '')
                + (r.sheet_ok === false ? ' — la ligne du Sheet n’a pas pu être écrite' : '') + '.');
            if ((r.mouvements ?? []).some((m) => m.envoi_statut !== 'envoye')) {
                setAvertissementStock('Mouvement(s) de stock du renvoi non reçus par la base Stock : voir Stock SAV › Mouvements (bouton Renvoyer).');
            }
            await chargerListe();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(err.message || 'Le renvoi n’a pas pu être noté — réessayez.');
        } finally {
            setRenvoiEnCours(false);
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
                    catalogue={catalogue}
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
                placeholder="Rechercher par nom ou n° de commande…"
                style={styles.champRecherche}
            />

            {erreurAction && <div style={styles.erreurAction}>{erreurAction}</div>}
            {infoRenvoi && <div style={styles.infoRenvoi} role="status">{infoRenvoi}</div>}
            {avertissementStock && <Carte style={styles.echec} role="status">{avertissementStock}</Carte>}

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
                                            reception={reception?.id === r.id ? reception : null}
                                            surReception={setReception}
                                            surConfirmerReception={() => changerStatut(r, STATUT_RECU, { revendable: reception.revendable, uuid: reception.uuid })}
                                            surChangerStatut={(statut) => changerStatut(r, statut)}
                                            surDemanderSuppression={() => setAConfirmer(r.id)}
                                            surAnnulerSuppression={() => setAConfirmer(null)}
                                            surConfirmerSuppression={() => supprimer(r.id)}
                                    renvoi={{
                                        confirmation: aRenvoyer === r.id,
                                        enCours: renvoiEnCours,
                                        demander: () => { setInfoRenvoi(null); setARenvoyer(r.id); },
                                        annuler: () => setARenvoyer(null),
                                        confirmer: () => renvoyer(r),
                                    }}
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
    retour, confirmation, reception, surReception, surConfirmerReception, surChangerStatut,
    surDemanderSuppression, surAnnulerSuppression, surConfirmerSuppression, renvoi,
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
            <Td style={styles.mono}>{retour.commande_id ? <Numero valeur={retour.commande_numero ?? retour.commande_id} /> : '—'}</Td>
            <Td>{retour.transporteur}</Td>
            <Td style={styles.mono}>{retour.tracking ?? '—'}</Td>
            <Td style={{ lineHeight: 1.5 }}>
                {retour.produit ?? '—'}
                {/* Recu : le revendable confirme, et les mouvements vivants. */}
                {retour.recu_le && retour.lignes && (
                    <div style={styles.revendable}>
                        revendable : {retour.lignes.map((l) => `${l.revendable ?? 0}/${l.quantite}`).join(', ')}
                        {retour.nb_mouvements > 0 && <> · <Badge ton="sage">stock +{retour.nb_mouvements}</Badge></>}
                    </div>
                )}
            </Td>
            <Td style={{ lineHeight: 1.5 }}>{retour.motif}</Td>
            <Td>
                {/* LE STATUT SE CHANGE ICI, dans la ligne : c'est Jay qui le
                    fait evoluer, rien d'automatique. Le badge colore double
                    le <select> pour la lecture en balayage. */}
                <div style={styles.celluleStatut}>
                    <Badge ton={TONS_STATUT[retour.statut] ?? 'ink'}>{retour.statut}</Badge>
                    <select
                        value={reception ? STATUT_RECU : retour.statut}
                        onChange={(e) => surChangerStatut(e.target.value)}
                        style={styles.selecteurStatut}
                        aria-label="Changer le statut"
                    >
                        {options.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    {/* LA RECEPTION (partie 4) : par produit, la quantite
                        revendable — c'est elle seule qui rentre en stock. */}
                    {reception && (
                        <div style={styles.reception}>
                            {reception.lignes.map((l, i) => (
                                <div key={i} style={styles.receptionLigne}>
                                    <input type="number" min="0" max={l.quantite} step="1"
                                        value={reception.revendable[i]}
                                        onChange={(e) => {
                                            const suite = [...reception.revendable];
                                            suite[i] = parseInt(e.target.value, 10);
                                            surReception({ ...reception, revendable: suite });
                                        }}
                                        style={styles.nombre} aria-label={`Revendable ${l.variete}`} />
                                    <span>/ {l.quantite} × {l.grammage} g {l.variete}</span>
                                </div>
                            ))}
                            <div style={styles.receptionActions}>
                                <button type="button" onClick={surConfirmerReception} style={styles.boutonRecu}
                                    disabled={reception.revendable.some((n, i) => !Number.isInteger(n) || n < 0 || n > reception.lignes[i].quantite)}>
                                    Reçu · revendable en stock
                                </button>
                                <BoutonSecondaire onClick={() => surReception(null)}>Annuler</BoutonSecondaire>
                            </div>
                        </div>
                    )}
                </div>
            </Td>
            <Td style={{ whiteSpace: 'nowrap', color: C.soft }}>
                {retour.date_retour ? dateCourte(retour.date_retour) : '—'}
            </Td>
            <Td>
                <div style={styles.actionsLigne}>
                {retour.renvoi_id
                    ? <Badge ton="sage">Renvoyé · n° {retour.renvoi_id}</Badge>
                    : retour.statut === STATUT_RECU && (renvoi.confirmation
                        ? <span style={styles.confirmationRenvoi}>
                            Renvoyer ?
                            <button type="button" onClick={renvoi.confirmer} disabled={renvoi.enCours} style={styles.boutonRenvoyer}>
                                {renvoi.enCours ? 'Renvoi…' : 'Oui'}
                            </button>
                            <BoutonSecondaire onClick={renvoi.annuler}>Non</BoutonSecondaire>
                          </span>
                        : <button type="button" onClick={renvoi.demander} disabled={renvoi.enCours} style={styles.boutonRenvoyer}>
                            Renvoyer
                          </button>)}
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
                      </div>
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

function FormulaireRetour({ catalogue, surCree, surErreurDonnees }) {
    // --- Rattachement client, par RECHERCHE --------------------------
    const [clientSaisie, setClientSaisie] = useState('');
    const [resultats, setResultats] = useState(null);
    const [client, setClient] = useState(null);        // { id, nom }
    // --- Commandes du client choisi ----------------------------------
    const [commandes, setCommandes] = useState([]);
    const [commandeId, setCommandeId] = useState('');
    // --- Le n° de commande tape (partie 4) : remplit le client, la
    //     commande, et propose ses produits. ---------------------------
    const [numeroSaisi, setNumeroSaisi] = useState('');
    const [commandeInfo, setCommandeInfo] = useState(null);   // { etat, nom }
    // Les produits structures : lignes ChoixProduits, depuis la commande.
    const [lignes, setLignes] = useState([]);
    const [modeTexte, setModeTexte] = useState(false);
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

    // Le n° de commande, apres 250 ms sans frappe : client + commande +
    // produits (lignes de fleur, un grammage hors palier passe en libre).
    useEffect(() => {
        const numero = numeroSaisi.trim();
        if (numero.length === 0) { setCommandeInfo(null); return undefined; }
        let vivant = true;
        setCommandeInfo({ etat: 'recherche' });
        const minuteur = setTimeout(async () => {
            try {
                const r = await lireClientDeCommande(numero);
                if (!vivant) return;
                if (!r.trouvee) { setCommandeInfo({ etat: 'introuvable' }); return; }
                if (!r.client_id) { setCommandeInfo({ etat: 'sans_fiche' }); return; }
                setClient({ id: r.client_id, nom: r.client_nom });
                setClientSaisie('');
                setResultats(null);
                setCommandes([{ id: r.commande_id, numero_affiche: r.numero_affiche, date_commande: r.date_commande }]);
                setCommandeId(r.commande_id);
                setLignes((r.lignes ?? []).map((l) => {
                    const paliers = (catalogue ?? []).find((p) => p.variete === l.variete)?.poids ?? [];
                    return nouvelleLigne({ ...l, libre: !paliers.includes(l.grammage) });
                }));
                setCommandeInfo({ etat: 'remplie', nom: r.client_nom });
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                setCommandeInfo(null);
            }
        }, 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [numeroSaisi, catalogue, surErreurDonnees]);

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
        setLignes([]);
        setNumeroSaisi('');
    }

    // Les produits au catalogue, quand une commande est rattachee et que
    // Jay n'a pas choisi le texte ; le texte libre sinon.
    const modeCatalogue = commandeId !== '' && !modeTexte && (catalogue?.length ?? 0) > 0;
    const raisonLignes = modeCatalogue ? blocageLignes(lignes) : null;
    const incomplet = (modeCatalogue ? (lignesPretes(lignes).length === 0 || raisonLignes !== null) : produit.trim().length === 0)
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
                // Au catalogue : les lignes (le texte est genere par le
                // serveur, aucun mouvement avant la reception).
                ...(modeCatalogue ? { lignes: lignesPretes(lignes) } : { produit: produit.trim() }),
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
                    {/* LE N° DE COMMANDE D'ABORD (partie 4) : il remplit le
                        client et propose les produits. Table locale, sans
                        webhook — meme aide que le formulaire Renvoi. */}
                    <label style={styles.etiquette}>N° de commande
                        <input value={numeroSaisi}
                            onChange={(e) => setNumeroSaisi(e.target.value)}
                            placeholder="Ex : 457380" style={{ ...styles.champ, fontFamily: mono }} />
                        {commandeInfo?.etat === 'recherche' && <span style={styles.indice}>Recherche…</span>}
                        {commandeInfo?.etat === 'introuvable' && <span style={styles.indiceAlerte}>Commande introuvable dans le CRM.</span>}
                        {commandeInfo?.etat === 'sans_fiche' && <span style={styles.indiceAlerte}>Commande sans fiche client.</span>}
                        {commandeInfo?.etat === 'remplie' && <span style={styles.indice}>Client : {commandeInfo.nom}.</span>}
                    </label>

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

                    {!modeCatalogue && (
                        <label style={styles.etiquette}>Produit
                            <input value={produit} onChange={(e) => setProduit(e.target.value)}
                                placeholder="Ex : 4g Greekush + 2g SRH" style={styles.champ} />
                            {commandeId !== '' && modeTexte && (
                                <button type="button" onClick={() => setModeTexte(false)} style={styles.lienMode}>
                                    → produits de la commande (stock)
                                </button>
                            )}
                        </label>
                    )}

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

                {/* Les produits de la commande (partie 4) : quantite
                    ajustable, poids libre pour un retour partiel, une ligne
                    se retire. Aucun mouvement avant la reception. */}
                {modeCatalogue && (
                    <div style={styles.produits}>
                        <ChoixProduits catalogue={catalogue} lignes={lignes} surChanger={setLignes}
                            desactive={enCours} boutonAjouter="+ Produit" />
                        <button type="button" onClick={() => setModeTexte(true)} disabled={enCours} style={styles.lienMode}>
                            Texte libre, sans stock
                        </button>
                    </div>
                )}

                {erreur && <div style={styles.erreur}>{erreur}</div>}

                <div style={styles.actions}>
                    <button type="submit" disabled={inactif}
                        style={{ ...styles.boutonEnregistrer, ...(inactif ? styles.boutonInactif : null) }}>
                        {enCours ? 'Enregistrement…' : 'Enregistrer le retour'}
                    </button>
                    {/* UN BOUTON DESACTIVE DIT POURQUOI. */}
                    {incomplet && !enCours && (
                        <span style={styles.raison}>
                            {raisonLignes ?? 'Produit, motif et date sont obligatoires.'}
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
    infoRenvoi: { color: C.forestDark, fontSize: 13.5, fontWeight: 600, margin: '0 0 10px' },
    actionsLigne: { display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' },
    confirmationRenvoi: { display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: C.ink, whiteSpace: 'nowrap' },
    boutonRenvoyer: {
        font: `600 12.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 7, padding: '5px 11px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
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
    indiceAlerte: { font: `12px ${font}`, color: C.amber },
    nomLibre: { fontWeight: 400, fontStyle: 'italic', color: C.ink },
    revendable: { font: `12px ${font}`, color: C.soft, marginTop: 3 },
    reception: { display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4, font: `12.5px ${font}`, color: C.ink },
    receptionLigne: { display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' },
    receptionActions: { display: 'flex', gap: 6, alignItems: 'center' },
    nombre: {
        width: 46, font: `13px ${mono}`, padding: '3px 6px', textAlign: 'right',
        border: `1px solid ${C.sageLine}`, borderRadius: 7, background: C.card,
    },
    boutonRecu: {
        font: `600 12.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 7, padding: '5px 11px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    produits: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 },
    lienMode: {
        font: `600 12.5px ${font}`, color: C.forest, background: 'transparent', border: 'none',
        padding: 0, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3, textAlign: 'left',
    },
    erreur: { color: C.red, fontSize: 13.5, marginTop: 10 },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 },
    boutonEnregistrer: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { fontSize: 13, color: C.soft },
};
