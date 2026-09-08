// Onglet Commandes — les dernieres commandes, en tableau.
//
// Forme reprise de reference/crm_sav_cbdoo_prototype.jsx. Lecture seule :
// crm_web n'a ni INSERT ni UPDATE sur `commandes`, cette table est alimentee
// par n8n depuis WooCommerce.
//
// Le nom du client mene a sa fiche. Une commande sans client_id s'affiche
// quand meme, sans lien — commandes.client_id est en ON DELETE SET NULL, ces
// lignes existent, et montrer ce que la base sait vaut mieux que rien.

import { useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireCommandes } from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide } from './composants.jsx';
import { dateCourte, euros, statutCommande } from './format.js';
import { ancrage, memoriserDepart, useRetourEnPlace } from './navigation.js';

export default function Commandes({ surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);

    useEffect(() => {
        let vivant = true;
        lireCommandes()
            .then((d) => { if (vivant) { setDonnees(d); setEchec(false); } })
            .catch((err) => {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                setEchec(true);
            });
        return () => { vivant = false; };
    }, [surErreurDonnees]);

    const commandes = donnees?.commandes ?? [];

    useRetourEnPlace('commandes', donnees ? commandes.map((o) => o.id) : null);

    return (
        <div style={styles.page}>
            <TitreSection
                titre={donnees && !echec
                    ? `Dernières commandes — ${commandes.length}`
                    : 'Dernières commandes'}
            />

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Les commandes ne peuvent pas être lues. Ce n’est pas une liste
                    vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && donnees === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && donnees !== null && (
                commandes.length === 0
                    ? <Carte><Vide>Aucune commande dans la base.</Vide></Carte>
                    : <Carte style={{ overflow: 'hidden' }}>
                        {/* Huit colonnes : le tableau defile dans sa carte
                            plutot que de faire deborder la page. */}
                        <div style={styles.defilement}>
                            <table style={styles.tableau}>
                                <thead>
                                    <tr>
                                        <Th>N°</Th>
                                        <Th>Date</Th>
                                        <Th>Client</Th>
                                        <Th>Produits</Th>
                                        <Th>Total</Th>
                                        <Th>Paiement</Th>
                                        <Th>Transporteur</Th>
                                        <Th>Statut</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {commandes.map((o, rang) => (
                                        <LigneCommande
                                            key={o.id}
                                            commande={o}
                                            rang={rang}
                                            surOuvrirFiche={surOuvrirFiche}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                      </Carte>
            )}

            {donnees?.tronque && <div style={styles.etat}>Liste tronquée.</div>}
        </div>
    );
}

function LigneCommande({ commande, surOuvrirFiche, rang }) {
    // Un statut inconnu s'affiche BRUT en ton neutre. Les statuts du prototype
    // « Retour transporteur » et « En attente relais » viennent du Lot 5, non
    // livre : on n'invente aucune valeur absente de la base.
    const statut = statutCommande(commande.statut);
    const lignes = commande.lignes ?? [];

    return (
        <tr {...ancrage('commandes', commande.id)}>
            <Td style={{ fontFamily: mono, fontSize: 12.5, fontWeight: 600 }}>
                {commande.numero_affiche ?? commande.id}
                {commande.primo && <div style={styles.primo}>1<sup>re</sup> commande</div>}
            </Td>

            <Td style={{ whiteSpace: 'nowrap' }}>{dateCourte(commande.date_commande)}</Td>

            <Td>
                {commande.client_id
                    ? <button
                        type="button"
                        onClick={() => {
                            memoriserDepart('commandes', commande.id, rang);
                            surOuvrirFiche(commande.client_id);
                        }}
                        style={styles.lienClient}
                      >{commande.client_nom}</button>
                    : <span style={styles.sansFiche}>Aucune fiche client</span>}
            </Td>

            <Td>
                {lignes.length === 0
                    ? <span style={styles.absent}>—</span>
                    : lignes.map((l, i) => (
                        <div key={i} style={styles.produit}>
                            {l.quantite} × {l.produit}
                        </div>
                    ))}
            </Td>

            <Td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                {commande.total_cts !== null
                    ? euros(commande.total_cts)
                    : <span style={styles.absent}>—</span>}
            </Td>

            <Td>{commande.paiement || <span style={styles.absent}>—</span>}</Td>

            <Td>
                {commande.transporteur || <span style={styles.absent}>—</span>}
                {commande.tracking && (
                    <div style={styles.tracking}>{commande.tracking}</div>
                )}
            </Td>

            <Td><Badge ton={statut.ton}>{statut.texte}</Badge></Td>
        </tr>
    );
}

const styles = {
    page: { maxWidth: 1120, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    // Un vrai <button> plutot qu'un <span> cliquable : clavier et focus
    // gratuits, et l'element annonce ce qu'il fait.
    lienClient: {
        font: `700 13.5px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    sansFiche: { color: C.amber, fontSize: 12.5 },
    produit: { fontSize: 13, lineHeight: 1.5 },
    primo: { fontSize: 11, color: C.blue, fontWeight: 600, marginTop: 3 },
    tracking: { fontFamily: mono, fontSize: 11.5, color: C.soft, marginTop: 3 },
    absent: { color: C.soft, fontSize: 12.5 },
};
