// Les notes de commande, reliees au Stock SAV — lot D.
//
// LA SAISIE EST TOUJOURS OUVERTE (ce qui ajoute est toujours disponible).
// Une note s'ecrit cote CRM ET part vers customer_note WooCommerce par le
// mecanisme existant (crm-commande-modifier) ; si ce second pas echoue,
// la note est quand meme en base et une ligne ambre le dit.
//
// « MOUVEMENT STOCK » : Aucun (par defaut) / Annulation / Echantillon /
// Ajout / Echange / Renvoi colis perdu. Autre que Aucun : apres
// l'enregistrement, la saisie Stock SAV s'ouvre PREREMPLIE (type et n° de
// commande, mecanisme surOuvrirStock existant) — et c'est LA que Jay
// valide le mouvement. La note ne cree aucune ligne de stock elle-meme.
//
// ATTENTION AU DOUBLE COMPTAGE (brief D2) : le mouvement demande ici
// concerne ce que la note DEMANDE AUX PREPARATEURS de faire a la main
// (un echantillon glisse, un ajout hors commande). Un produit ajoute dans
// les LIGNES de la commande via « Modifier la commande » ne passe pas
// par ici.
//
// EN CAS D'ECHEC, LA SAISIE NE DISPARAIT JAMAIS.

import { useState } from 'react';
import { C, font } from './palette.js';
import { ajouterNoteCommande } from './api.js';
import { Badge } from './composants.jsx';
import { dateHeure } from './format.js';
import { TYPES_MOUVEMENT } from '../mouvements-stock.js';

/** Les choix de mouvement d'une note : « Aucun » puis les types
 *  concernes, dans l'ordre du brief (pas de « Retour revendable »). */
const CHOIX_MOUVEMENT = [
    { code: '', court: 'Aucun' },
    ...['annulation_export', 'echantillon', 'cadeau_ajout', 'echange_envoi', 'renvoi_colis_perdu']
        .map((code) => TYPES_MOUVEMENT.find((t) => t.code === code))
        .filter(Boolean),
];

export default function NotesCommande({ commande, notes, surChangement, surMiseAJour, surOuvrirStock, surErreurDonnees }) {
    const [texte, setTexte] = useState('');
    const [mouvement, setMouvement] = useState('');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    const [avertissement, setAvertissement] = useState(null);

    const pret = texte.trim().length > 0;
    const typeChoisi = mouvement ? TYPES_MOUVEMENT.find((t) => t.code === mouvement) : null;

    async function enregistrer(ev) {
        ev.preventDefault();
        if (!pret || enCours) return;
        setEnCours(true);
        setErreur(null);
        setAvertissement(null);
        try {
            const r = await ajouterNoteCommande(commande.id, { texte: texte.trim(), mouvement: mouvement || null });
            if (r.woo_ok === false) {
                setAvertissement('Note enregistrée dans le CRM, mais pas ajoutée à la commande '
                    + 'WooCommerce — à reporter dans WordPress à la main.');
            }
            const codeMouvement = mouvement;
            setTexte('');
            setMouvement('');
            if (r.commande) surMiseAJour?.(r.commande);
            await surChangement?.();
            // Le mouvement de stock : la saisie Stock SAV s'ouvre
            // preremplie, Jay la valide la-bas.
            if (codeMouvement) {
                surOuvrirStock?.({
                    type: codeMouvement,
                    numero_commande: commande.numero_affiche ?? commande.id,
                });
            }
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'La note n’a pas pu être enregistrée. Votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    return (
        <div style={styles.bloc}>
            <div style={styles.sousTitre}>Notes de commande</div>

            <form onSubmit={enregistrer} style={styles.formulaire}>
                <textarea
                    value={texte}
                    onChange={(e) => setTexte(e.target.value)}
                    rows={2}
                    maxLength={2000}
                    disabled={enCours}
                    placeholder="Ajouter une note (elle est aussi ajoutée à la commande WooCommerce)…"
                    style={styles.saisie}
                />
                <div style={styles.etiquette}>Mouvement stock</div>
                <div style={styles.groupeChoix} role="radiogroup">
                    {CHOIX_MOUVEMENT.map((c) => (
                        <button
                            key={c.code}
                            type="button"
                            role="radio"
                            aria-checked={mouvement === c.code}
                            disabled={enCours}
                            onClick={() => setMouvement(c.code)}
                            style={mouvement === c.code ? styles.choixActif : styles.choix}
                        >
                            {c.sens !== undefined && (
                                <span style={{ ...styles.sens, color: c.sens === 1 ? C.forest : C.red }}>
                                    {c.sens === 1 ? '+' : '−'}
                                </span>
                            )}
                            {c.court}
                        </button>
                    ))}
                </div>
                {typeChoisi && (
                    <div style={styles.rappel}>
                        Après l’enregistrement, la saisie Stock SAV « {typeChoisi.court} » s’ouvrira
                        préremplie avec cette commande : c’est vous qui la validez.
                    </div>
                )}
                {erreur && <div style={styles.erreur}>{erreur}</div>}
                {avertissement && <div style={styles.avertissement}>{avertissement}</div>}
                <div style={styles.actions}>
                    <button
                        type="submit"
                        disabled={!pret || enCours}
                        style={{ ...styles.bouton, ...(!pret || enCours ? styles.boutonInactif : null) }}
                    >
                        {enCours ? 'Enregistrement…' : erreur ? 'Réessayer' : 'Enregistrer la note'}
                    </button>
                    {!pret && !enCours && <span style={styles.raison}>Écrivez la note.</span>}
                </div>
            </form>

            {notes.length === 0
                ? <div style={styles.vide}>Aucune note de commande.</div>
                : <ul style={styles.liste}>
                    {notes.map((n) => (
                        <li key={n.id} style={styles.note}>
                            <div style={styles.noteHaut}>
                                <span style={styles.quand}>{dateHeure(n.cree_le)}</span>
                                <span style={styles.qui}>{n.auteur}</span>
                                {n.mouvement && <Badge ton="blue">{n.mouvement_libelle ?? n.mouvement}</Badge>}
                                {n.woo_ok === false && (
                                    <Badge ton="amber" title={n.woo_erreur ?? undefined}>non ajoutée à WooCommerce</Badge>
                                )}
                            </div>
                            <div style={styles.noteTexte}>{n.texte}</div>
                        </li>
                    ))}
                  </ul>}
        </div>
    );
}

const styles = {
    bloc: { marginTop: 4 },
    sousTitre: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700, margin: '14px 0 8px',
    },
    formulaire: {
        padding: '12px 14px', background: C.card, border: `1px solid ${C.sageLine}`,
        borderRadius: 10, marginBottom: 12,
    },
    saisie: {
        font: `14px/1.5 ${font}`, color: C.ink, padding: '9px 11px', width: '100%',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.paper,
        outlineColor: C.forest, resize: 'vertical', display: 'block',
    },
    etiquette: { font: `700 12.5px ${font}`, color: C.soft, margin: '10px 0 6px' },
    groupeChoix: { display: 'flex', gap: 8, flexWrap: 'wrap' },
    choix: {
        font: `600 13px ${font}`, color: C.ink, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 9, padding: '7px 12px', cursor: 'pointer',
        display: 'inline-flex', gap: 6, alignItems: 'center',
    },
    choixActif: {
        font: `700 13px ${font}`, color: C.forestDark, background: C.sage,
        border: `1px solid ${C.forest}`, borderRadius: 9, padding: '7px 12px', cursor: 'pointer',
        display: 'inline-flex', gap: 6, alignItems: 'center',
    },
    sens: { fontWeight: 700 },
    rappel: { font: `13px ${font}`, color: C.soft, marginTop: 8 },
    erreur: { font: `13.5px ${font}`, color: C.red, marginTop: 8 },
    avertissement: {
        font: `13.5px ${font}`, color: C.amber, background: C.amberBg,
        border: '1px solid #E8D3AE', borderRadius: 8, padding: '8px 10px', marginTop: 8,
    },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 },
    bouton: {
        font: `700 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 9, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { font: `13px ${font}`, color: C.soft },
    vide: { font: `italic 13px ${font}`, color: C.soft },
    liste: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 },
    note: { padding: '8px 12px', borderLeft: `3px solid ${C.blue}`, background: C.card, borderRadius: 6 },
    noteHaut: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', font: `12.5px ${font}`, color: C.soft },
    quand: { whiteSpace: 'nowrap' },
    qui: {},
    noteTexte: { font: `14px/1.5 ${font}`, color: C.ink, whiteSpace: 'pre-wrap', marginTop: 3 },
};
