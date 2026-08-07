// Creation d'une fiche client, seule.
//
// Extrait du mode « nouvelle fiche » de FormulaireTache.jsx : la meme saisie
// sert desormais a deux endroits, et une seconde implementation aurait
// diverge. Ici il n'y a PAS de tache creee dans la foulee — on nomme
// quelqu'un, c'est tout.
//
// POURQUOI DEPUIS LE FIL DE CONVERSATION. Les 24 numeros releves le
// 07/08/2026 n'ont aucune fiche, et le fil est l'endroit ou Jay lit le message
// qui lui apprend le nom. Le gain sort de l'appli : identifier_appelant()
// cherche `clients WHERE telephone = ...`, donc des cette fiche creee, le NOM
// APPARAIT DANS LA NOTIFICATION TASKER au prochain appel.
//
// Le NOM seul est obligatoire — seule colonne NOT NULL de `clients`, et raison
// d'etre de la fiche. L'e-mail est facultatif depuis la migration 001 : Jay ne
// l'aura pas au telephone.

import { useEffect, useRef, useState } from 'react';
import { C, font, mono } from './palette.js';
import { creerClient } from './api.js';
import { BoutonSecondaire } from './composants.jsx';
import { telephoneLisible } from './format.js';

export default function FormulaireFiche({
    numero, surCreee, surAnnuler, surOuvrirFiche, surErreurDonnees,
}) {
    const [champs, setChamps] = useState({ nom: '', email: '', ville: '' });
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    const [conflit, setConflit] = useState(null);
    const premier = useRef(null);

    useEffect(() => { premier.current?.focus(); }, []);

    const pret = champs.nom.trim().length > 0;

    async function envoyer(evenement) {
        evenement.preventDefault();
        if (enCours || !pret) return;
        setEnCours(true);
        setErreur(null);
        setConflit(null);
        try {
            const { client } = await creerClient({ ...champs, telephone: numero });
            await surCreee(client);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            // Sur un conflit d'unicite, le serveur NOMME la fiche qui detient
            // deja l'adresse : savoir qu'elle est prise n'apprend rien, savoir
            // QUI la detient apprend qu'on a affaire a un doublon.
            setErreur(err.message || 'La fiche n’a pas pu être créée.');
            setConflit(err.donnees?.conflit ?? null);
        } finally {
            setEnCours(false);
        }
    }

    return (
        <form onSubmit={envoyer} style={styles.bloc}>
            <div style={styles.pour}>
                Nouvelle fiche pour le <span style={styles.numero}>{telephoneLisible(numero)}</span>
            </div>

            <input
                ref={premier}
                value={champs.nom}
                onChange={(e) => setChamps({ ...champs, nom: e.target.value })}
                placeholder="Nom (obligatoire)"
                style={styles.saisie}
                disabled={enCours}
            />
            <input
                type="email"
                value={champs.email}
                onChange={(e) => setChamps({ ...champs, email: e.target.value })}
                placeholder="E-mail (facultatif)"
                style={styles.saisie}
                disabled={enCours}
            />
            <input
                value={champs.ville}
                onChange={(e) => setChamps({ ...champs, ville: e.target.value })}
                placeholder="Ville (facultatif)"
                style={styles.saisie}
                disabled={enCours}
            />

            {erreur && (
                <div style={styles.erreur}>
                    {erreur}
                    {conflit?.client_id && surOuvrirFiche && (
                        <>
                            {' '}
                            <button
                                type="button"
                                onClick={() => surOuvrirFiche(conflit.client_id)}
                                style={styles.lienConflit}
                            >Ouvrir la fiche « {conflit.nom} »</button>
                        </>
                    )}
                </div>
            )}

            <div style={styles.actions}>
                <button
                    type="submit"
                    disabled={enCours || !pret}
                    style={{ ...styles.bouton, ...(enCours || !pret ? styles.boutonInactif : null) }}
                >
                    {enCours ? 'Création…' : 'Créer la fiche'}
                </button>
                <BoutonSecondaire onClick={surAnnuler} disabled={enCours}>Annuler</BoutonSecondaire>
                {/* UN BOUTON DESACTIVE DIT POURQUOI. */}
                {!pret && !enCours && <span style={styles.raison}>Indiquez au moins un nom.</span>}
            </div>
        </form>
    );
}

const styles = {
    bloc: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 },
    pour: { fontSize: 12.5, color: C.soft },
    numero: { fontFamily: mono, color: C.ink, fontWeight: 600 },
    saisie: {
        font: `14px ${font}`, color: C.ink, padding: '9px 11px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.card, outlineColor: C.forest,
    },
    erreur: { color: C.red, fontSize: 13.5 },
    lienConflit: {
        font: `600 13.5px ${font}`, color: C.red, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 },
    bouton: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { fontSize: 13, color: C.amber },
};
