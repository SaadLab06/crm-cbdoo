// Mails — vue conversation, liste a gauche, fil a droite.
//
// =====================================================================
// TOUT EST ORGANISE PAR gmail_thread_id, JAMAIS PAR client_id.
//
// Meme raisonnement que les conversations SMS, ou la cle est le numero :
// client_id est rarement rempli sur les interactions mail, et le fil Gmail
// est la cle STABLE — c'est la que Gmail regroupe deja l'echange.
//
// LECTURE SEULE, et c'est voulu : l'envoi de mails n'est pas construit.
// Pas de zone de reponse, pas de champ desactive, RIEN — un champ mort
// laisserait croire a Jay que la reponse est possible et perdue.
// Le brouillon IA du prototype est hors perimetre (Lot 6).
// =====================================================================

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireMailsConversations, lireMailFil } from './api.js';
import { Badge, Carte, Vide } from './composants.jsx';
import { dateHeure } from './format.js';
import { CarteCommande } from './Fiche.jsx';

export default function Mails({ surOuvrirFiche, surErreurDonnees }) {
    const [liste, setListe] = useState(null);
    const [echec, setEchec] = useState(false);
    const [choisi, setChoisi] = useState(null);

    const chargerListe = useCallback(async () => {
        try {
            const d = await lireMailsConversations();
            setListe(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [surErreurDonnees]);

    useEffect(() => { chargerListe(); }, [chargerListe]);

    if (echec) {
        return (
            <Carte style={styles.alerte}>
                <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                Les mails ne peuvent pas être lus.
            </Carte>
        );
    }
    if (liste === null) return <div style={styles.attente}>Chargement…</div>;

    return (
        <div style={styles.grille}>
            <div style={styles.volet}>
                {liste.conversations.length === 0
                    ? <Carte><Vide>Aucune conversation mail.</Vide></Carte>
                    : liste.conversations.map((c) => (
                        <LigneMail
                            key={c.thread}
                            conversation={c}
                            actif={choisi === c.thread}
                            surChoisir={() => setChoisi(c.thread)}
                        />
                    ))}
                {liste.tronque && <div style={styles.etat}>Liste tronquée.</div>}
            </div>

            <div style={styles.fil}>
                {choisi
                    ? <Fil
                        thread={choisi}
                        surOuvrirFiche={surOuvrirFiche}
                        surErreurDonnees={surErreurDonnees}
                      />
                    : <Carte><Vide>
                        Choisissez une conversation pour lire le fil.
                      </Vide></Carte>}
            </div>
        </div>
    );
}

function LigneMail({ conversation, actif, surChoisir }) {
    return (
        <Carte
            style={{ ...styles.ligne, ...(actif ? styles.ligneActive : null) }}
            onClick={surChoisir}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); surChoisir(); }
            }}
        >
            <div style={styles.ligneHaut}>
                {/* SANS FICHE, L'ADRESSE EST LE TITRE, en chasse fixe — meme
                    convention que le numero dans les conversations SMS : Jay
                    lit deja la chasse fixe comme « quelqu'un sans fiche ». */}
                {conversation.client_nom
                    ? <span style={styles.nom}>{conversation.client_nom}</span>
                    : <span style={styles.adresseTitre}>
                        {conversation.correspondant ?? 'adresse inconnue'}
                      </span>}
                <Badge ton={conversation.traite ? 'sage' : 'amber'}>
                    {conversation.traite ? 'traité' : 'à traiter'}
                </Badge>
            </div>

            <div style={styles.sujet}>
                {conversation.sujet ?? <em>sans sujet</em>}
            </div>
            <div style={styles.ligneDate}>
                {dateHeure(conversation.derniere_date)} · {conversation.nb_messages} message
                {conversation.nb_messages > 1 ? 's' : ''}
            </div>
        </Carte>
    );
}

function Fil({ thread, surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);

    const charger = useCallback(async () => {
        try {
            const d = await lireMailFil(thread);
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [thread, surErreurDonnees]);

    useEffect(() => { setDonnees(null); charger(); }, [charger]);

    if (echec) {
        return <Carte style={styles.alerte}>
            <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
            Ce fil ne peut pas être lu.
        </Carte>;
    }
    if (donnees === null) return <div style={styles.attente}>Chargement…</div>;

    return (
        <>
            <Carte style={styles.enteteFil}>
                <div style={styles.enteteHaut}>
                    {donnees.client
                        ? <button
                            type="button"
                            onClick={() => surOuvrirFiche(donnees.client.id)}
                            style={styles.lienClient}
                          >{donnees.client.nom}</button>
                        : <>
                            {/* PAS DE RATTACHEMENT MANUEL POUR L'INSTANT :
                                aucun bouton, aucune recherche. On constate,
                                c'est tout. */}
                            <span style={styles.introuvable}>Client introuvable</span>
                            <span style={styles.adresseSecondaire}>
                                {donnees.correspondant ?? 'adresse inconnue'}
                            </span>
                          </>}
                </div>
                {donnees.sujet && <div style={styles.sujetFil}>{donnees.sujet}</div>}

                {/* Les commandes COMPACTES de la fiche : numero, statut, date,
                    montant — sans les lignes produits (complete absent). Le
                    nom cliquable au-dessus donne acces au reste. */}
                {donnees.client && donnees.client.commandes.length > 0 && (
                    <div style={styles.commandes}>
                        {donnees.client.commandes.map((o) => (
                            <CarteCommande key={o.id} commande={o} />
                        ))}
                    </div>
                )}
            </Carte>

            <div style={styles.messages}>
                {donnees.messages.length === 0
                    ? <Vide>Aucun message dans ce fil.</Vide>
                    : donnees.messages.map((m, i) => <Bulle key={i} message={m} />)}
            </div>
        </>
    );
}

/**
 * Verte a droite pour les mails envoyes, grise a gauche pour les recus —
 * exactement la lecture des conversations SMS, pour que le meme code visuel
 * dise la meme chose partout.
 */
function Bulle({ message }) {
    const sortant = message.type === 'mail_envoye';

    return (
        <div style={sortant ? styles.rangeeSortant : styles.rangeeEntrant}>
            <div style={sortant ? styles.bulleSortant : styles.bulleEntrant}>
                {message.contenu ?? <em>message sans texte</em>}
            </div>
            <div style={sortant ? styles.piedSortant : styles.piedEntrant}>
                <span>{dateHeure(message.date_interaction)}</span>
                {/* Le transfert se mentionne discretement, sous le message :
                    c'est une information de provenance, pas un evenement. */}
                {message.transfere_par && (
                    <span style={styles.transfert}>
                        transféré par {message.transfere_par}
                    </span>
                )}
            </div>
        </div>
    );
}

const styles = {
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    alerte: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    grille: { display: 'grid', gridTemplateColumns: 'minmax(240px, 1fr) minmax(300px, 1.8fr)', gap: 16, alignItems: 'start' },
    volet: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '70vh', overflowY: 'auto' },
    fil: { display: 'flex', flexDirection: 'column', gap: 10 },
    ligne: { padding: '11px 13px', cursor: 'pointer' },
    ligneActive: { borderColor: C.forest, background: C.sage },
    ligneHaut: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    nom: { fontWeight: 700, fontSize: 14.5, color: C.ink },
    adresseTitre: {
        fontFamily: mono, fontWeight: 700, fontSize: 13, color: C.ink,
        overflowWrap: 'anywhere',
    },
    adresseSecondaire: { fontFamily: mono, fontSize: 12, color: C.soft, overflowWrap: 'anywhere' },
    sujet: { fontSize: 13, color: C.ink, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    ligneDate: { fontSize: 11.5, color: C.soft, marginTop: 4 },
    enteteFil: { padding: '12px 14px' },
    enteteHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    lienClient: {
        font: `700 15px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    introuvable: { fontWeight: 700, fontSize: 15, color: C.soft },
    sujetFil: { fontSize: 13.5, color: C.ink, marginTop: 6, fontWeight: 600 },
    // La fiche peut porter beaucoup de commandes : le bloc defile plutot que
    // de pousser le fil hors de l'ecran.
    commandes: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10, maxHeight: '28vh', overflowY: 'auto' },
    messages: { display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '55vh', overflowY: 'auto', padding: '4px 2px' },
    rangeeEntrant: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' },
    rangeeSortant: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end' },
    // VERT PLEIN A DROITE, GRIS A GAUCHE — voir Conversations.jsx : le fond
    // porte la difference, l'alignement seul se lit mal sur un message court.
    bulleEntrant: {
        background: C.line, color: C.ink, borderRadius: '14px 14px 14px 4px',
        padding: '9px 13px', maxWidth: '78%', fontSize: 14, whiteSpace: 'pre-wrap',
    },
    bulleSortant: {
        background: C.forest, color: '#FFFFFF',
        borderRadius: '14px 14px 4px 14px',
        padding: '9px 13px', maxWidth: '78%', fontSize: 14, whiteSpace: 'pre-wrap',
    },
    piedEntrant: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5, color: C.soft, marginTop: 3, flexWrap: 'wrap' },
    piedSortant: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5, color: C.soft, marginTop: 3, justifyContent: 'flex-end', flexWrap: 'wrap' },
    transfert: { fontStyle: 'italic' },
};
