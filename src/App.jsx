// Aiguillage : ecran de connexion ou page d'accueil.
//
// C'est le SEUL endroit qui decide de l'etat de la session, et le seul qui
// traite une SessionExpiree. Les ecrans de l'etape 1 n'auront pas a y penser.

import { useCallback, useEffect, useState } from 'react';
import { C, font } from './palette.js';
import { lireSession, lireSante, seDeconnecter, SessionExpiree } from './api.js';
import { effacerTousLesBrouillons } from './brouillon.js';
import Connexion from './Connexion.jsx';
import Accueil from './Accueil.jsx';

export default function App() {
    // null tant qu'on ne sait pas : evite d'afficher l'ecran de connexion une
    // fraction de seconde a quelqu'un qui est deja connecte.
    const [connecte, setConnecte] = useState(null);
    const [baseJoignable, setBaseJoignable] = useState(true);
    const [verificationEnCours, setVerificationEnCours] = useState(false);

    // Amorcage. On interroge /api/session et NON /api/sante : /api/session ne
    // touche pas a la base, il repond donc meme base a terre. Sonder avec
    // /api/sante confondrait « session expiree » et « base injoignable » —
    // Jay verrait l'ecran de connexion, entrerait son mot de passe, reussirait,
    // et se retrouverait renvoye au meme ecran. Panne incomprehensible.
    useEffect(() => {
        let vivant = true;
        lireSession()
            .then((r) => { if (vivant) setConnecte(r.ouvert === true); })
            .catch(() => { if (vivant) setConnecte(false); })
            .finally(() => { if (vivant) verifierBase(); });
        return () => { vivant = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Etat de la base. Un echec ici ne bloque rien : il allume le bandeau.
    const verifierBase = useCallback(async () => {
        setVerificationEnCours(true);
        try {
            const sante = await lireSante();
            setBaseJoignable(sante.base_joignable === true);
        } catch (err) {
            if (err instanceof SessionExpiree) {
                setConnecte(false);
                return;
            }
            // Le serveur lui-meme ne repond pas : de la ou est Jay, c'est la
            // meme chose qu'une base injoignable.
            setBaseJoignable(false);
        } finally {
            setVerificationEnCours(false);
        }
    }, []);

    async function deconnecter() {
        try {
            await seDeconnecter();
        } catch {
            // Meme si l'appel echoue, on renvoie a l'ecran de connexion : du
            // point de vue de Jay, cliquer « se deconnecter » doit toujours
            // deconnecter. Le cookie expirera de lui-meme.
        }
        // Les brouillons de note contiennent des donnees clients en clair sur
        // le poste. Ils survivent volontairement a un rechargement et a une
        // session expiree — c'est tout leur objet — mais PAS a une
        // deconnexion explicite : celle-la est un geste par lequel Jay dit
        // qu'il quitte le poste. Voir infra/crm-session.md, section 5.
        effacerTousLesBrouillons();
        setConnecte(false);
    }

    if (connecte === null) {
        return <div style={styles.attente}>Chargement…</div>;
    }

    if (!connecte) {
        return (
            <Connexion
                surSucces={() => {
                    setConnecte(true);
                    verifierBase();
                }}
            />
        );
    }

    return (
        <Accueil
            baseJoignable={baseJoignable}
            surReessayer={verifierBase}
            verificationEnCours={verificationEnCours}
            surDeconnexion={deconnecter}
            surSessionExpiree={() => setConnecte(false)}
        />
    );
}

const styles = {
    attente: {
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: C.paper,
        color: C.soft,
        font: `15px ${font}`,
    },
};
