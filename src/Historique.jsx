// Onglet Historique — le journal de TOUTES les actions de Jay sur les
// commandes (lot C5) : validation, remise a valider, signalement, note,
// mouvement de stock. Filtrable par jour, par action et par numero de
// commande. Lecture seule : un journal s'allonge, il ne se corrige pas.
//
// Le journal d'UNE commande vit aussi dans son panneau « Notes et
// historique » (onglet Commandes) ; ici, c'est la vue globale.

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireJournal } from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire } from './composants.jsx';
import { dateHeure, numeroCommandeLisible } from './format.js';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { tonAction } from './PanneauCommande.jsx';
import { ACTIONS_JOURNAL, libelleAction, libelleMotifProbleme } from '../statut-commande.js';

const FILTRES_VIDES = { date: '', action: '', numero: '' };

export default function Historique({ surOuvrirCommande, surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [filtres, setFiltres] = useState(() => filtresMemorises('historique', FILTRES_VIDES));
    useEffect(() => { memoriserFiltres('historique', filtres); }, [filtres]);

    const charger = useCallback(async () => {
        try {
            setDonnees(await lireJournal({ ...filtres, numero: filtres.numero.trim() }));
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [filtres, surErreurDonnees]);

    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(() => { if (vivant) charger(); },
            filtres.numero.trim().length === 0 ? 0 : 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [charger, filtres.numero]);

    const filtreActif = filtres.date !== '' || filtres.action !== '' || filtres.numero.trim() !== '';
    const actions = donnees?.actions ?? [];
    const aujourdhui = new Date().toLocaleDateString('fr-CA');

    return (
        <div style={styles.page}>
            <TitreSection
                titre="Historique des actions"
                droite={filtreActif && (
                    <BoutonSecondaire onClick={() => setFiltres({ ...FILTRES_VIDES })}>Effacer les filtres</BoutonSecondaire>
                )}
            />

            <div style={styles.filtres}>
                <input
                    type="date" value={filtres.date} max={aujourdhui}
                    onChange={(e) => setFiltres((f) => ({ ...f, date: e.target.value }))}
                    style={styles.champ} aria-label="Jour"
                />
                <select
                    value={filtres.action}
                    onChange={(e) => setFiltres((f) => ({ ...f, action: e.target.value }))}
                    style={styles.champ} aria-label="Action"
                >
                    <option value="">Toutes les actions</option>
                    {ACTIONS_JOURNAL.map((a) => <option key={a.valeur} value={a.valeur}>{a.texte}</option>)}
                </select>
                <input
                    value={filtres.numero}
                    onChange={(e) => setFiltres((f) => ({ ...f, numero: e.target.value }))}
                    placeholder="N° de commande"
                    style={{ ...styles.champ, fontFamily: mono, minWidth: 180 }}
                    aria-label="Numéro de commande"
                />
            </div>

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    L’historique ne peut pas être lu.
                </Carte>
            )}
            {!echec && donnees === null && <div style={styles.attente}>Chargement…</div>}
            {!echec && donnees !== null && (
                actions.length === 0
                    ? <Carte><Vide>{filtreActif ? 'Aucune action ne correspond à ces filtres.' : 'Aucune action enregistrée.'}</Vide></Carte>
                    : <Carte style={{ overflow: 'hidden' }}>
                        <div style={styles.defilement}>
                            <table style={styles.tableau}>
                                <thead>
                                    <tr>
                                        <Th>Quand</Th>
                                        <Th>Action</Th>
                                        <Th>Commande</Th>
                                        <Th>Client</Th>
                                        <Th>Détail</Th>
                                        <Th>Par</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {actions.map((a) => (
                                        <tr key={a.id}>
                                            <Td style={{ whiteSpace: 'nowrap', color: C.soft }}>{dateHeure(a.cree_le)}</Td>
                                            <Td><Badge ton={tonAction(a.action)}>{libelleAction(a.action)}</Badge></Td>
                                            <Td>
                                                {a.commande_id
                                                    ? <button type="button" style={styles.numero}
                                                        onClick={() => surOuvrirCommande({ id: a.commande_id, numero: a.commande_numero })}>
                                                        {numeroCommandeLisible(a.commande_numero ?? a.commande_id)}
                                                      </button>
                                                    : <span style={styles.numeroTexte}>{numeroCommandeLisible(a.commande_numero)}</span>}
                                            </Td>
                                            <Td>
                                                {a.client_id
                                                    ? <button type="button" style={styles.lienClient} onClick={() => surOuvrirFiche(a.client_id)}>{a.client_nom}</button>
                                                    : <span style={styles.absent}>—</span>}
                                            </Td>
                                            <Td style={{ lineHeight: 1.5 }}>
                                                {a.action === 'signalement' && a.motif && <strong>{libelleMotifProbleme(a.motif)}{a.detail ? ' — ' : ''}</strong>}
                                                {a.detail ?? (a.action !== 'signalement' && a.motif ? a.motif : '')}
                                            </Td>
                                            <Td style={{ color: C.soft }}>{a.utilisateur}</Td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                      </Carte>
            )}
            {donnees?.tronque && <div style={styles.etat}>Liste tronquée : affinez les filtres.</div>}
        </div>
    );
}

const styles = {
    page: { maxWidth: 1120, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    filtres: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
    champ: {
        font: `14px ${font}`, color: C.ink, padding: '8px 11px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9, background: C.card, outlineColor: C.forest,
    },
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    numero: {
        font: `700 15px ${mono}`, color: C.forest, background: 'transparent', border: 'none',
        padding: 0, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3,
    },
    numeroTexte: { font: `700 15px ${mono}`, color: C.ink },
    lienClient: {
        font: `700 13.5px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3,
    },
    absent: { color: C.soft },
};
