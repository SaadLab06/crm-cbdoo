// La saisie du panneau « Modifier » (27/09/2026).
//
// LE CRM NE MODIFIE JAMAIS LES PRODUITS NI LE TOTAL D'UNE COMMANDE
// WOOCOMMERCE. Ici, Jay dit ce qu'il faut AJOUTER (ajout, echantillon,
// echange) ou ENLEVER (annulation) dans le colis, produit par produit ;
// Enregistrer ecrit, en une fois, la note dans customer_note WooCommerce
// (le preparateur la lit) et les mouvements Stock SAV — directement, plus
// d'ecran a valider dans l'onglet Stock. Rien ne bouge dans les lignes de
// la commande : la liste au-dessus reste celle qui a ete payee.
//
// UN UUID PAR SAISIE, garde jusqu'au succes complet : « Réessayer » apres
// un echec (Woo ou stock) repart avec le meme uuid, le serveur ne recree
// rien et ne refait que ce qui a echoue. Pas de doublon, rien de
// silencieux : chaque echec est ecrit a l'ecran, avec sa raison.
//
// Le minimum de texte (regle de la direction) : pas de titre, pas de
// phrase d'explication, la note generee sert d'apercu.

import { useState } from 'react';
import { C, font, mono } from './palette.js';
import { modifierCommande } from './api.js';
import { nomProduitAffiche } from './format.js';
import { decouperProduit, redigerNoteModification } from '../composition-commande.js';
import { sansMarqueCadeau } from '../mouvements-stock.js';
import { stockAutorise, messageNoteSeule } from '../statut-commande.js';

// Les motifs d'un ajout, dans l'ordre des boutons. Les codes sont ceux de
// mouvements-stock.js ; le serveur refuse tout autre.
const MOTIFS_AJOUT = [
    { code: 'cadeau_ajout', texte: 'Ajout' },
    { code: 'echantillon', texte: 'Échantillon' },
    { code: 'echange_envoi', texte: 'Échange' },
];
const QUANTITE_MAX = 20;
const GRAMMES_LIBRES_MAX = 500;   // meme garde-fou que le serveur
// La valeur du <select> de poids qui ouvre la saisie en grammes (partie 1.1).
const POIDS_LIBRE = 'libre';
const nouvelUuid = () => (globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    }));

/**
 * Les produits de la commande tels qu'on peut les ENLEVER : une ligne par
 * ligne de commande, variete et grammage lus dans le nom (un cadeau est
 * de la fleur, sans son paquet), quantite de la ligne. Sans grammage
 * (grinder, box) : la ligne se retire dans la note seulement.
 */
function produitsDeLaCommande(lignes) {
    return (lignes ?? []).map((l, i) => {
        const d = decouperProduit(l.produit);
        const cle = String(l.ligne_id ?? l.id ?? i);
        if (!d) return { cle, variete: nomProduitAffiche(l.produit), grammage: null, quantite: l.quantite || 1, libelle: nomProduitAffiche(l.produit) };
        const { nom } = sansMarqueCadeau(d.variete);
        return { cle, variete: nom, grammage: d.grammes, quantite: l.quantite || 1,
                 libelle: `${nom} ${d.grammes}g${(l.quantite || 1) > 1 ? ` ×${l.quantite}` : ''}` };
    });
}

export default function ModificationCommande({ commande, catalogue, surEnregistre, surErreurDonnees }) {
    // Partie 0 : non validee ou en attente = la note seule. Aucune ligne
    // de produit a l'ecran, le message court a la place ; le serveur
    // refuse de toute facon.
    const noteSeule = !stockAutorise(commande.crm?.code);
    const produits = noteSeule ? [] : produitsDeLaCommande(commande.lignes);
    // { [cle]: quantite a enlever } — absent = pas enleve.
    const [retraits, setRetraits] = useState({});
    // Les ajouts : { id, variete, grammage, quantite, motif, recherche }.
    const [ajouts, setAjouts] = useState([]);
    const [commentaire, setCommentaire] = useState('');
    const [uuid, setUuid] = useState(nouvelUuid);
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    // Le resultat du dernier enregistrement : { note, mouvements, deja }.
    const [resultat, setResultat] = useState(null);

    const entreeDe = (nom) => (catalogue ?? []).find((p) => p.variete === nom) ?? null;
    const resultats = (q) => {
        const t = q.trim().toUpperCase();
        if (t.length === 0) return [];
        return (catalogue ?? []).filter((p) => p.variete.toUpperCase().includes(t)).slice(0, 20);
    };

    // --- Ce qui part au serveur, et la note qu'il redigera ----------------
    const lignes = [];
    for (const p of produits) {
        const q = retraits[p.cle];
        if (q === undefined) continue;
        lignes.push({ action: 'enlever', motif: 'annulation_export', variete: p.variete,
                      grammage: p.grammage, quantite: q });
    }
    for (const a of ajouts) {
        if (!a.variete || !a.grammage) continue;
        lignes.push({ action: 'ajouter', motif: a.motif, variete: a.variete,
                      grammage: a.grammage, quantite: a.quantite, libre: a.libre === true });
    }
    const note = redigerNoteModification(lignes, commentaire);

    function blocage() {
        for (const p of produits) {
            const q = retraits[p.cle];
            if (q === undefined) continue;
            if (!Number.isInteger(q) || q < 1 || q > p.quantite) return `${p.variete} : 1 à ${p.quantite}`;
        }
        for (const a of ajouts) {
            if (!a.variete) return 'Choisissez un produit.';
            if (!a.grammage) return `${a.variete} : ${a.libre ? 'poids en g' : 'choisissez un poids'}.`;
            if (a.libre && a.grammage > GRAMMES_LIBRES_MAX) return `${a.variete} : au plus ${GRAMMES_LIBRES_MAX} g`;
            if (!Number.isInteger(a.quantite) || a.quantite < 1 || a.quantite > QUANTITE_MAX) return `${a.variete} : 1 à ${QUANTITE_MAX}`;
        }
        if (note === null) return null;   // rien : le bouton reste gris, sans phrase
        return null;
    }
    const raison = blocage();
    const pret = raison === null && note !== null;

    // Ce qui a echoue au dernier essai, pour le dire et pour « Réessayer ».
    const echecs = resultat ? [
        resultat.note && resultat.note.woo_ok === false
            ? `Note pas dans WooCommerce${resultat.note.woo_erreur ? ` (${resultat.note.woo_erreur})` : ''}` : null,
        ...resultat.mouvements.filter((m) => m.envoi_statut !== 'envoye')
            .map((m) => `Stock : ${m.produit} — ${m.envoi_erreur ?? 'non envoyé'}`),
    ].filter(Boolean) : [];

    async function enregistrer(evenement) {
        evenement.preventDefault();
        if (!pret || enCours) return;
        setEnCours(true);
        setErreur(null);
        try {
            const r = await modifierCommande(commande.id, { uuid, lignes, commentaire });
            setResultat(r);
            surEnregistre?.(r);
            const complet = (!r.note || r.note.woo_ok === true)
                && r.mouvements.every((m) => m.envoi_statut === 'envoye');
            if (complet) {
                // Saisie terminee : formulaire vide, nouvel uuid pour la
                // prochaine. Le resultat reste affiche jusqu'a la prochaine
                // saisie.
                setRetraits({}); setAjouts([]); setCommentaire(''); setUuid(nouvelUuid());
            }
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'Non enregistré. Votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    const majAjout = (id, patch) => setAjouts(ajouts.map((a) => (a.id === id ? { ...a, ...patch } : a)));

    return (
        <form onSubmit={enregistrer} style={styles.bloc}>
            {noteSeule && <div style={styles.noteSeule}>{messageNoteSeule(commande.crm?.code)}</div>}

            {/* Les produits de la commande : un clic sur « Enlever », la
                quantite apparait. */}
            {produits.map((p) => {
                const q = retraits[p.cle];
                const actif = q !== undefined;
                return (
                    <div key={p.cle} style={styles.ligne}>
                        <span style={{ ...styles.produit, ...(actif ? styles.produitBarre : null) }}>{p.libelle}</span>
                        <button type="button" disabled={enCours}
                            onClick={() => {
                                const suite = { ...retraits };
                                if (actif) delete suite[p.cle]; else suite[p.cle] = p.quantite;
                                setRetraits(suite);
                            }}
                            style={{ ...styles.pastille, ...(actif ? styles.pastilleRouge : null) }}
                        >Enlever</button>
                        {actif && p.quantite > 1 && (
                            <input type="number" min="1" max={p.quantite} step="1" value={q}
                                disabled={enCours}
                                onChange={(e) => setRetraits({ ...retraits, [p.cle]: parseInt(e.target.value, 10) })}
                                style={styles.nombre} aria-label="Quantité" />
                        )}
                    </div>
                );
            })}

            {/* Les ajouts, depuis le catalogue. */}
            {ajouts.map((a) => (
                <div key={a.id} style={styles.ligne}>
                    {!a.variete ? (
                        <div style={styles.recherche}>
                            <input type="text" value={a.recherche} disabled={enCours} autoFocus
                                placeholder="Produit"
                                onChange={(e) => majAjout(a.id, { recherche: e.target.value })}
                                style={styles.texte} />
                            {a.recherche.trim() !== '' && (
                                <div style={styles.resultats}>
                                    {resultats(a.recherche).length === 0
                                        ? <div style={styles.aucun}>—</div>
                                        : resultats(a.recherche).map((p) => (
                                            <button key={p.variete} type="button" style={styles.resultat}
                                                onClick={() => majAjout(a.id, {
                                                    variete: p.variete, recherche: p.variete,
                                                    grammage: p.poids.length === 1 ? p.poids[0] : null,
                                                })}>
                                                {p.variete}
                                            </button>
                                        ))}
                                </div>
                            )}
                        </div>
                    ) : (
                        <>
                            <span style={styles.produit}>{a.variete}</span>
                            {/* Un palier du site, ou « libre » : les grammes
                                tapes a la main (3 g de GELATO). */}
                            <select value={a.libre ? POIDS_LIBRE : (a.grammage ?? '')} disabled={enCours}
                                onChange={(e) => (e.target.value === POIDS_LIBRE
                                    ? majAjout(a.id, { libre: true, grammage: null })
                                    : majAjout(a.id, { libre: false, grammage: parseInt(e.target.value, 10) || null }))}
                                style={styles.liste} aria-label="Poids">
                                <option value="">g</option>
                                {(entreeDe(a.variete)?.poids ?? []).map((g) => <option key={g} value={g}>{g} g</option>)}
                                <option value={POIDS_LIBRE}>libre</option>
                            </select>
                            {a.libre && (
                                <input type="number" min="1" max={GRAMMES_LIBRES_MAX} step="1" value={a.grammage ?? ''}
                                    disabled={enCours} autoFocus placeholder="g"
                                    onChange={(e) => majAjout(a.id, { grammage: parseInt(e.target.value, 10) || null })}
                                    style={styles.nombre} aria-label="Grammes" />
                            )}
                            <input type="number" min="1" max={QUANTITE_MAX} step="1" value={a.quantite}
                                disabled={enCours}
                                onChange={(e) => majAjout(a.id, { quantite: parseInt(e.target.value, 10) })}
                                style={styles.nombre} aria-label="Quantité" />
                            <span style={styles.motifs} role="radiogroup">
                                {MOTIFS_AJOUT.map((m) => (
                                    <button key={m.code} type="button" role="radio" disabled={enCours}
                                        aria-checked={a.motif === m.code}
                                        onClick={() => majAjout(a.id, { motif: m.code })}
                                        style={{ ...styles.pastille, ...(a.motif === m.code ? styles.pastilleActive : null) }}
                                    >{m.texte}</button>
                                ))}
                            </span>
                        </>
                    )}
                    <button type="button" disabled={enCours} aria-label="Retirer"
                        onClick={() => setAjouts(ajouts.filter((x) => x.id !== a.id))}
                        style={styles.croix}>×</button>
                </div>
            ))}

            {!noteSeule && (
                <div style={styles.ligne}>
                    <button type="button" disabled={enCours || !catalogue || catalogue.length === 0}
                        onClick={() => setAjouts([...ajouts, {
                            id: nouvelUuid(), variete: '', recherche: '', grammage: null, quantite: 1, motif: 'cadeau_ajout', libre: false,
                        }])}
                        style={styles.pastille}
                    >+ Ajouter</button>
                    {catalogue !== null && catalogue.length === 0 && <span style={styles.gris}>catalogue illisible</span>}
                </div>
            )}

            <textarea value={commentaire} rows={1} maxLength={1000} disabled={enCours}
                placeholder="Commentaire"
                onChange={(e) => setCommentaire(e.target.value)}
                style={styles.commentaire} />

            {note && <div style={styles.note}>{note}</div>}

            <div style={styles.actions}>
                <button type="submit" disabled={!pret || enCours}
                    style={{ ...styles.bouton, ...(!pret || enCours ? styles.boutonInactif : null) }}>
                    {enCours ? 'Enregistrement…' : (erreur || echecs.length) ? 'Réessayer' : 'Enregistrer'}
                </button>
                {raison && !enCours && <span style={styles.raison}>{raison}</span>}
                {erreur && <span style={styles.erreur}>{erreur}</span>}
            </div>

            {resultat && !erreur && (
                <div style={styles.resultat_}>
                    {echecs.length === 0
                        ? <span style={styles.ok}>Enregistré{resultat.deja ? ' (déjà fait)' : ''}
                            {resultat.mouvements.length > 0 && ` · stock ${resultat.mouvements.length}`}</span>
                        : echecs.map((e, i) => <div key={i} style={styles.erreur}>{e}</div>)}
                </div>
            )}
        </form>
    );
}

const styles = {
    bloc: { display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 },
    ligne: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    produit: { font: `600 13.5px ${font}`, color: C.ink, minWidth: 180 },
    produitBarre: { textDecoration: 'line-through', color: C.soft },
    pastille: {
        font: `600 12.5px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 999, padding: '4px 11px', cursor: 'pointer',
    },
    pastilleActive: { background: C.forest, borderColor: C.forest, color: '#FFFFFF' },
    pastilleRouge: { background: C.red, borderColor: C.red, color: '#FFFFFF' },
    motifs: { display: 'inline-flex', gap: 6 },
    nombre: {
        width: 56, font: `14px ${mono}`, padding: '5px 8px', textAlign: 'right',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
    liste: {
        font: `13.5px ${font}`, padding: '5px 8px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
    recherche: { position: 'relative', flex: '1 1 260px', maxWidth: 360 },
    texte: {
        width: '100%', boxSizing: 'border-box', font: `14px ${font}`, padding: '7px 10px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
    resultats: {
        position: 'absolute', zIndex: 5, left: 0, right: 0, marginTop: 4, maxHeight: 240, overflowY: 'auto',
        background: C.card, border: `1px solid ${C.sageLine}`, borderRadius: 8, boxShadow: '0 6px 18px rgba(0,0,0,0.08)',
    },
    resultat: {
        display: 'block', width: '100%', textAlign: 'left', font: `13.5px ${font}`, color: C.ink,
        background: 'transparent', border: 'none', padding: '7px 10px', cursor: 'pointer',
    },
    aucun: { font: `13px ${font}`, color: C.soft, padding: '7px 10px' },
    croix: {
        font: `700 16px ${font}`, color: C.soft, background: 'transparent', border: 'none',
        cursor: 'pointer', padding: '0 6px',
    },
    gris: { font: `13px ${font}`, color: C.soft },
    commentaire: {
        font: `14px ${font}`, padding: '7px 10px', maxWidth: 520, resize: 'vertical',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
    note: { font: `13.5px/1.45 ${font}`, color: C.amber, background: C.amberBg, borderRadius: 8, padding: '8px 12px', maxWidth: 640 },
    noteSeule: { font: `600 13px ${font}`, color: C.soft },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
    bouton: {
        font: `700 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 10, padding: '9px 18px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { font: `13px ${font}`, color: C.soft },
    erreur: { font: `600 13px ${font}`, color: C.red },
    ok: { font: `600 13px ${font}`, color: C.forestDark },
    resultat_: { display: 'flex', flexDirection: 'column', gap: 4 },
};
