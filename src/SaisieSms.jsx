// Saisie d'un SMS — LA SAISIE SEULE, sans la liste.
//
// =====================================================================
// POURQUOI CE COMPOSANT EXISTE SEPAREMENT
//
// Il y a DEUX endroits pour ecrire un SMS, et ce ne sont pas deux fois la
// meme chose : ce sont deux POPULATIONS DISJOINTES.
//
//   - la fiche client : exige un client_id ;
//   - le fil de conversation : accepte n'importe quel numero.
//
// Or les 24 conversations relevees le 07/08/2026 n'ont AUCUNE fiche. Le champ
// de la fiche leur est donc inaccessible, et le fil est le SEUL chemin pour
// repondre a quelqu'un sans fiche. Ce n'est pas un doublon de confort.
//
// D'ou le decoupage : la fiche affiche saisie + liste, le fil affiche saisie
// seule — sa liste, c'est le fil lui-meme. Reutiliser le composant entier y
// afficherait les messages deux fois.
// =====================================================================
//
// LE SUJET N'EST PAS L'ENVOI, C'EST LA LATENCE. L'appli depose dans
// sms_sortants ; Tasker vient chercher la file toutes les 2 minutes. Un delai
// silencieux est intenable, un delai ANNONCE est supportable — le champ dit
// donc PENDANT la saisie quand le message partira.

import { useState } from 'react';
import { C, font } from './palette.js';
import { envoyerSms } from './api.js';
import { analyser, expliquer } from '../sms-segments.js';
import { Carte } from './composants.jsx';

/**
 * @param destinataire  { clientId } ou { numero } — POST /api/sms accepte les
 *                      deux, rien a changer cote serveur.
 * @param fenetreOuverte  false hors 8h-20h59 Paris : le message attendra.
 * @param surEnvoye     appele apres confirmation du serveur, jamais avant.
 *                      Recoit la REPONSE du serveur : elle porte le numero
 *                      normalise, seul moyen d'ouvrir la bonne conversation
 *                      apres un envoi a un numero tape a la main.
 * @param texteInitial  brouillon repris d'ailleurs. Le composant reste seul
 *                      proprietaire de son texte ; ceci n'est qu'une graine,
 *                      lue au montage. Voir NouveauMessage.jsx.
 * @param surTexte      miroir du texte vers le parent, quand il a besoin de
 *                      savoir s'il y a quelque chose a perdre avant de
 *                      demonter ce champ. Facultatif.
 */
export default function SaisieSms({
    destinataire, fenetreOuverte, surEnvoye, surErreurDonnees, compact,
    texteInitial = '', surTexte,
}) {
    const [texte, setTexte] = useState(texteInitial);

    function changer(valeur) {
        setTexte(valeur);
        surTexte?.(valeur);
    }
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    const analyse = analyser(texte);
    const explication = expliquer(analyse);
    const bloquant = analyse.contientSeparateur;

    async function envoyer(evenement) {
        evenement.preventDefault();
        if (enCours || texte.trim().length === 0 || bloquant) return;
        setEnCours(true);
        setErreur(null);
        try {
            const reponse = await envoyerSms({ ...destinataire, texte });
            // Le champ n'est vide qu'APRES confirmation. Un echec laisse le
            // texte en place : Jay ne doit jamais avoir a le retaper.
            changer('');
            await surEnvoye(reponse);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'Le message n’a pas pu être déposé.');
        } finally {
            setEnCours(false);
        }
    }

    return (
        <Carte style={compact ? styles.carteCompacte : styles.carte}>
            <form onSubmit={envoyer}>
                <textarea
                    value={texte}
                    onChange={(e) => changer(e.target.value)}
                    placeholder="Votre message"
                    rows={compact ? 2 : 3}
                    style={styles.saisie}
                    disabled={enCours}
                />

                <Compteur analyse={analyse} explication={explication} />

                {/* LE DELAI EST ANNONCE PENDANT LA SAISIE, pas apres l'envoi.
                    Un message ecrit a 21h ne partira que le lendemain matin :
                    Jay doit le savoir avant de l'ecrire. */}
                <div style={styles.delai}>
                    {fenetreOuverte === false
                        ? <span style={styles.delaiFerme}>
                            Le canal est fermé jusqu’à 8 h : ce message ne partira
                            que demain matin.
                          </span>
                        : <>Le message ne part pas immédiatement : le téléphone
                           vient chercher la file toutes les deux minutes.</>}
                </div>

                {erreur && <div style={styles.erreur}>{erreur}</div>}

                <div style={styles.actions}>
                    <button
                        type="submit"
                        disabled={enCours || texte.trim().length === 0 || bloquant}
                        style={{
                            ...styles.bouton,
                            ...(enCours || texte.trim().length === 0 || bloquant
                                ? styles.boutonInactif : null),
                        }}
                    >
                        {enCours ? 'Dépôt…' : 'Mettre en file d’envoi'}
                    </button>
                    {/* UN BOUTON DESACTIVE DIT POURQUOI. */}
                    {bloquant && (
                        <span style={styles.raison}>
                            Retirez le caractère « | » pour pouvoir envoyer.
                        </span>
                    )}
                </div>
            </form>
        </Carte>
    );
}

/**
 * Compteur de segments, EN DIRECT sous le champ.
 *
 * expliquer() NOMME le caractere fautif des que l'alphabet bascule, meme a un
 * seul segment : un « ç » fait tomber la capacite de 160 a 70 des la premiere
 * frappe, et c'est la qu'il faut le dire — au depassement, il est trop tard
 * pour reformuler.
 *
 * AVERTIR, PAS BLOQUER, sauf le « | ». La regle « 1 segment » du cahier des
 * charges vise les gabarits automatiques, envoyes des dizaines de fois ; un
 * SMS manuel part une fois. Voir CLAUDE.md, section 4.
 */
function Compteur({ analyse, explication }) {
    if (analyse.longueur === 0) return null;
    const alerte = analyse.contientSeparateur;
    const attention = !alerte && analyse.segments > 1;

    return (
        <div style={styles.compteur}>
            <span style={styles.chiffres}>
                {analyse.longueur} caractère{analyse.longueur > 1 ? 's' : ''}
                {' · '}<strong>{analyse.segments} SMS</strong>
                {analyse.segments === 1 && ` · ${analyse.restants} restants`}
            </span>
            {explication && (
                <span style={alerte ? styles.explicationAlerte
                    : attention ? styles.explicationAttention : styles.explication}>
                    {explication}
                </span>
            )}
        </div>
    );
}

const styles = {
    carte: { padding: '16px 18px' },
    carteCompacte: { padding: '12px 14px' },
    saisie: {
        width: '100%', font: `14px ${font}`, color: C.ink, padding: '10px 12px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.paper, outlineColor: C.forest, resize: 'vertical',
    },
    // En colonne : le compteur sur une ligne, l'explication sur la suivante.
    compteur: { display: 'flex', flexDirection: 'column', gap: 3, marginTop: 8 },
    chiffres: { fontSize: 12.5, color: C.soft },
    explication: { fontSize: 12.5, color: C.soft },
    explicationAttention: { fontSize: 12.5, color: C.amber },
    explicationAlerte: { fontSize: 12.5, color: C.red, fontWeight: 600 },
    delai: { fontSize: 12.5, color: C.soft, marginTop: 10 },
    delaiFerme: { color: C.amber },
    erreur: { color: C.red, fontSize: 13.5, marginTop: 10 },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 },
    bouton: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { fontSize: 13, color: C.red },
};
