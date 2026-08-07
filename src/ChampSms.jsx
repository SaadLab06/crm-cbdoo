// Bloc SMS de la fiche client : la saisie, puis l'etat des messages.
//
// La SAISIE elle-meme vit dans SaisieSms.jsx, partagee avec le fil de
// conversation de l'onglet Telephone. Ici on ajoute ce que le fil n'a pas
// besoin d'afficher : la liste des messages avec leur etat d'envoi.
//
// =====================================================================
// LE SUJET DE CET ECRAN N'EST PAS L'ENVOI, C'EST LA LATENCE.
//
// L'appli n'envoie rien : elle depose dans sms_sortants, et Tasker vient
// chercher la file toutes les 2 minutes. Un SMS part donc AVEC DU RETARD, par
// conception. Un delai silencieux est intenable ; un delai ANNONCE est
// supportable. Tout ce fichier decoule de cette phrase.
//
// Trois consequences, dans l'ordre d'importance :
//
//  1. NE JAMAIS ECRIRE « ENVOYE » POUR CE QUI EST EN FILE. C'est le mensonge
//     que fait toute interface naive, et le plus couteux ici.
//  2. ANNONCER LE DELAI AVANT L'ENVOI. Le champ dit, pendant que Jay ecrit,
//     que le message partira dans les 2 minutes — ou demain 8 h si le canal
//     est ferme. Prevenir apres coup ne sert a rien.
//  3. « PARTI », JAMAIS « RECU ». envoye_le signifie que le message a quitte
//     le telephone. Aucun accuse de reception n'existe dans ce schema.
// =====================================================================
//
// POURQUOI UN SONDAGE ICI, ALORS QU'ON L'A REFUSE AILLEURS
// Le bandeau « base injoignable » a un bouton « Reessayer » et aucune
// minuterie : Jay n'y attend rien de precis, et la panne peut durer des
// heures. Ici c'est l'inverse — il vient d'envoyer, il attend UN changement
// d'etat identifie qui arrivera dans les deux minutes. Lui demander de
// cliquer pour savoir si son SMS est parti serait absurde.
// Le sondage est donc BORNE PAR LA DONNEE : il tourne tant qu'un message est
// en vol, et s'arrete tout seul quand plus rien ne l'est. Jamais de minuterie
// permanente.

import { useCallback, useEffect, useRef, useState } from 'react';
import { C, font } from './palette.js';
import { lireSms } from './api.js';
import SaisieSms from './SaisieSms.jsx';
import { Badge, Carte, TitreSection, Vide } from './composants.jsx';
import { dateHeure, etatSms } from './format.js';

const INTERVALLE_SONDAGE = 20_000;
const EN_VOL = ['en_file', 'en_cours'];

export default function ChampSms({ clientId, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const minuteur = useRef(null);

    const charger = useCallback(async () => {
        try {
            const d = await lireSms(clientId);
            setDonnees(d);
            setEchec(false);
            return d;
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return null; }
            setEchec(true);
            return null;
        }
    }, [clientId, surErreurDonnees]);

    useEffect(() => { charger(); }, [charger]);

    // Sondage borne : on programme le prochain passage UNIQUEMENT s'il reste
    // un message en vol. Des que tout est parti ou en echec, plus rien ne
    // tourne.
    useEffect(() => {
        clearTimeout(minuteur.current);
        const enVol = (donnees?.sms ?? []).some((m) => EN_VOL.includes(m.etat));
        if (!enVol) return undefined;
        minuteur.current = setTimeout(charger, INTERVALLE_SONDAGE);
        return () => clearTimeout(minuteur.current);
    }, [donnees, charger]);

    const possible = donnees?.envoi_possible !== false;

    return (
        <section style={styles.section}>
            <TitreSection titre="SMS" />

            {echec && (
                <Carte style={styles.alerte}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    L’état des messages ne peut pas être lu.
                </Carte>
            )}

            {!echec && donnees && !possible && (
                <Carte><Vide>
                    Cette fiche n’a pas de numéro exploitable : aucun SMS ne peut
                    lui être envoyé.
                </Vide></Carte>
            )}

            {!echec && possible && (
                <SaisieSms
                    destinataire={{ client_id: clientId }}
                    fenetreOuverte={donnees?.fenetre_ouverte}
                    surEnvoye={charger}
                    surErreurDonnees={surErreurDonnees}
                />
            )}

            {!echec && donnees?.sms?.length > 0 && (
                <div style={styles.liste}>
                    {donnees.sms.map((m) => <LigneSms key={m.id} sms={m} />)}
                </div>
            )}
            {!echec && donnees && donnees.sms.length === 0 && possible && (
                <Carte style={styles.vide}><Vide>
                    Aucun SMS envoyé à ce client depuis l’application.
                </Vide></Carte>
            )}
        </section>
    );
}

function LigneSms({ sms }) {
    const etat = etatSms(sms.etat);
    return (
        <Carte style={styles.ligne}>
            <div style={styles.ligneHaut}>
                <Badge ton={etat.ton}>{etat.texte}</Badge>
                <span style={styles.ligneDate}>
                    {sms.envoye_le
                        ? `parti le ${dateHeure(sms.envoye_le)}`
                        : `déposé le ${dateHeure(sms.cree_le)}`}
                </span>
                {sms.etat === 'echec' && (
                    <span style={styles.echecDetail}>
                        {/* prochain_sms_a_envoyer() abandonne apres 3 essais
                            SANS renseigner `erreur` : il n'y a rien de plus a
                            afficher, et le taire rendrait l'echec invisible. */}
                        {sms.erreur || 'aucune raison enregistrée par le canal'}
                    </span>
                )}
            </div>
            <div style={styles.ligneTexte}>{sms.texte}</div>
        </Carte>
    );
}

const styles = {
    section: { marginTop: 26 },
    alerte: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    saisie: {
        width: '100%', font: `14px ${font}`, color: C.ink, padding: '10px 12px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.paper, outlineColor: C.forest, resize: 'vertical',
    },
    // En colonne : le compteur sur une ligne, l'explication sur la suivante.
    // En ligne, l'explication se collait au bout des chiffres et se lisait
    // comme leur suite.
    bouton: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    liste: { marginTop: 12 },
    vide: { marginTop: 12 },
    ligne: { padding: '12px 16px', marginBottom: 8 },
    ligneHaut: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
    ligneDate: { fontSize: 13, color: C.soft },
    echecDetail: { fontSize: 12.5, color: C.red },
    ligneTexte: { marginTop: 6, fontSize: 14, color: C.ink, whiteSpace: 'pre-wrap' },
};
