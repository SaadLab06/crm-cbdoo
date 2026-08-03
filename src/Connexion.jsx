// Ecran de connexion.
//
// Un seul champ : le mot de passe. Il n'y a pas d'identifiant, pas
// d'inscription, pas de « mot de passe oublie » — un seul utilisateur, et la
// recuperation se fait en regenerant l'empreinte (infra/crm-session.md).
//
// Cible PC en priorite. Le formulaire reste utilisable sur mobile, mais rien
// n'est optimise pour lui a ce stade.

import { useState } from 'react';
import { C, font } from './palette.js';
import { seConnecter } from './api.js';

export default function Connexion({ surSucces }) {
    const [motDePasse, setMotDePasse] = useState('');
    const [erreur, setErreur] = useState(null);
    const [enCours, setEnCours] = useState(false);

    async function envoyer(evenement) {
        // Sans ca, le navigateur rechargerait la page et le mot de passe
        // passerait dans l'URL.
        evenement.preventDefault();
        if (enCours || motDePasse.length === 0) return;

        setEnCours(true);
        setErreur(null);
        try {
            await seConnecter(motDePasse);
            setMotDePasse('');
            surSucces();
        } catch (err) {
            // Le serveur distingue « mot de passe manquant » de « mot de passe
            // incorrect ». Ici on ne montre qu'une chose : c'est le seul
            // renseignement utile, et Jay n'a pas d'identifiant a verifier.
            setErreur(
                err.name === 'SessionExpiree' || err.message === 'mot de passe incorrect'
                    ? 'Mot de passe incorrect.'
                    : 'Connexion impossible. Reessayez dans un instant.'
            );
            setMotDePasse('');
        } finally {
            setEnCours(false);
        }
    }

    return (
        <div style={styles.page}>
            <form style={styles.carte} onSubmit={envoyer}>
                <div style={styles.titre}>CRM SAV CBDOO</div>
                <div style={styles.sousTitre}>Accès réservé</div>

                <label style={styles.etiquette} htmlFor="motDePasse">
                    Mot de passe
                </label>
                <input
                    id="motDePasse"
                    type="password"
                    value={motDePasse}
                    onChange={(e) => setMotDePasse(e.target.value)}
                    style={styles.champ}
                    autoFocus
                    autoComplete="current-password"
                    disabled={enCours}
                />

                {/* La place de l'erreur est reservee en permanence : sans ca,
                    son apparition ferait sauter le bouton vers le bas. */}
                <div style={styles.zoneErreur}>
                    {erreur && <span style={styles.erreur}>{erreur}</span>}
                </div>

                <button
                    type="submit"
                    style={{
                        ...styles.bouton,
                        ...(enCours || motDePasse.length === 0 ? styles.boutonInactif : null),
                    }}
                    disabled={enCours || motDePasse.length === 0}
                >
                    {enCours ? 'Vérification…' : 'Se connecter'}
                </button>
            </form>
        </div>
    );
}

const styles = {
    page: {
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: C.paper,
        font: `16px/1.5 ${font}`,
        color: C.ink,
        padding: 24,
    },
    carte: {
        background: C.card,
        border: `1px solid ${C.line}`,
        borderRadius: 12,
        padding: '32px 36px',
        width: 'min(380px, 100%)',
        display: 'flex',
        flexDirection: 'column',
    },
    titre: {
        color: C.forest,
        fontWeight: 600,
        fontSize: 18,
        letterSpacing: '0.04em',
    },
    sousTitre: {
        color: C.soft,
        fontSize: 14,
        marginTop: 4,
        marginBottom: 28,
    },
    etiquette: {
        fontSize: 13,
        color: C.soft,
        marginBottom: 6,
    },
    champ: {
        font: `16px ${font}`,
        color: C.ink,
        padding: '10px 12px',
        border: `1px solid ${C.sageLine}`,
        borderRadius: 8,
        background: C.paper,
        outlineColor: C.forest,
    },
    zoneErreur: {
        minHeight: 22,
        marginTop: 10,
        fontSize: 13,
    },
    erreur: { color: C.red },
    bouton: {
        font: `600 15px ${font}`,
        color: '#FFFFFF',
        background: C.forest,
        border: 'none',
        borderRadius: 8,
        padding: '11px 16px',
        marginTop: 6,
        cursor: 'pointer',
    },
    boutonInactif: {
        background: C.sageLine,
        color: C.soft,
        cursor: 'default',
    },
};
