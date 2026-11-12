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
// UN AJOUT DEJA ENREGISTRE SE RETIRE (15/10/2026) : sous les lignes payees,
// chaque ajout vivant (`ajoutsEnregistres`, mouvements Stock SAV de la
// commande, details.ajouts du serveur) a son
// « Retirer ». Ce n'est PAS un « Enlever » : on n'ecrit pas « retirer » dans
// la note, on efface le segment de l'ajout et on contre-passe son mouvement
// (POST /api/commandes/:id/retirer-ajout).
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
import { modifierCommande, retirerAjout } from './api.js';
import { nomProduitAffiche } from './format.js';
import { ligneARetirer, redigerNoteModification } from '../composition-commande.js';
import { stockAutorise, messageNoteSeule } from '../statut-commande.js';
import ChoixProduits, { blocageLignes, lignesPretes, nouvelUuid } from './ChoixProduits.jsx';

// Les motifs d'un ajout, dans l'ordre des boutons. Les codes sont ceux de
// mouvements-stock.js ; le serveur refuse tout autre.
const MOTIFS_AJOUT = [
    { code: 'cadeau_ajout', texte: 'Ajout' },
    { code: 'echantillon', texte: 'Échantillon' },
    { code: 'echange_envoi', texte: 'Échange' },
];

/**
 * Les produits de la commande tels qu'on peut les ENLEVER : une ligne par
 * ligne de commande, variete et grammage lus dans le nom DE LA LIGNE
 * (ligneARetirer, la meme lecture que le serveur), quantite de la ligne.
 * Un cadeau est de la fleur, sans son paquet, au grammage de la commande
 * meme si la boutique ne le vend pas (12/11/2026). Sans grammage (grinder,
 * box) : la ligne se retire dans la note seulement. Le serveur recoit
 * l'id de la ligne (`ligne_id`) et relit tout de son cote.
 */
function produitsDeLaCommande(lignes) {
    return (lignes ?? []).map((l, i) => {
        const r = ligneARetirer(l.produit);
        const quantite = l.quantite || 1;
        const ligneId = Number.isInteger(l.ligne_id) ? l.ligne_id : null;
        const cle = String(l.ligne_id ?? l.id ?? i);
        if (r.grammage === null) return { cle, ligneId, variete: r.variete, grammage: null, quantite, libelle: nomProduitAffiche(l.produit) };
        return { cle, ligneId, variete: r.variete, grammage: r.grammage, quantite,
                 libelle: `${r.variete} ${r.grammage}g${quantite > 1 ? ` ×${quantite}` : ''}` };
    });
}

export default function ModificationCommande({ commande, catalogue, ajoutsEnregistres = [], surEnregistre,
                                               surAjoutRetire, surErreurDonnees }) {
    // Partie 0 : non validee ou en attente = la note seule. Aucune ligne
    // de produit a l'ecran, le message court a la place ; le serveur
    // refuse de toute facon.
    const noteSeule = !stockAutorise(commande.crm?.code);
    // 25/10/2026 (Karol) : en attente aussi, Jay ajoute / enleve des
    // produits — dans la note seulement, le serveur n'ecrit aucun
    // mouvement de stock.
    const produits = produitsDeLaCommande(commande.lignes);
    // { [cle]: quantite a enlever } — absent = pas enleve.
    const [retraits, setRetraits] = useState({});
    // Les ajouts : { id, variete, grammage, quantite (toujours 1 ici),
    // motif, recherche, libre } — voir ChoixProduits, grammesLibres.
    const [ajouts, setAjouts] = useState([]);
    const [commentaire, setCommentaire] = useState('');
    const [uuid, setUuid] = useState(nouvelUuid);
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    // Le resultat du dernier enregistrement : { note, mouvements, deja }.
    const [resultat, setResultat] = useState(null);
    // Les ajouts deja enregistres (15/10/2026) : l'id du mouvement en
    // confirmation, ce que le dernier retrait a donne ({ ok, texte }), et
    // les ids deja retires, caches tout de suite sans attendre le
    // rechargement du parent (un second clic ferait un 409).
    const [aRetirer, setARetirer] = useState(null);
    const [retraitEnCours, setRetraitEnCours] = useState(false);
    const [retrait, setRetrait] = useState(null);
    const [retires, setRetires] = useState([]);
    const ajoutsVisibles = ajoutsEnregistres.filter((a) => !retires.includes(a.id));

    // --- Ce qui part au serveur, et la note qu'il redigera ----------------
    const lignes = [];
    for (const p of produits) {
        const q = retraits[p.cle];
        if (q === undefined) continue;
        // variete / grammage : pour l'apercu de la note ; le serveur les
        // relit dans la ligne `ligne_id`.
        lignes.push({ action: 'enlever', motif: 'annulation_export', variete: p.variete,
                      grammage: p.grammage, quantite: q,
                      ...(p.ligneId !== null ? { ligne_id: p.ligneId } : {}) });
    }
    for (const a of lignesPretes(ajouts)) lignes.push({ action: 'ajouter', ...a });
    const note = redigerNoteModification(lignes, commentaire);

    function blocage() {
        for (const p of produits) {
            const q = retraits[p.cle];
            if (q === undefined) continue;
            if (!Number.isInteger(q) || q < 1 || q > p.quantite) return `${p.variete} : 1 à ${p.quantite}`;
        }
        return blocageLignes(ajouts);   // rien a dire = null : le bouton reste gris, sans phrase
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
            if (err.donnees?.saisie_close) {
                // Une ligne de cette saisie a ete retiree ailleurs (autre
                // onglet, « Annuler » dans Stock SAV) : elle ne repartira
                // plus. Formulaire vide, nouvel uuid, sinon chaque essai
                // retomberait sur le meme refus.
                setResultat(null);
                setRetraits({}); setAjouts([]); setCommentaire(''); setUuid(nouvelUuid());
            }
            setErreur(err.message || 'Non enregistré. Votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    // RETIRER UN AJOUT (15/10/2026) : le segment part de la note client, le
    // mouvement est contre-passe. Le parent recharge : la ligne disparait.
    async function retirer(a) {
        if (retraitEnCours) return;
        setRetraitEnCours(true);
        setRetrait(null);
        try {
            const r = await retirerAjout(commande.id, a.id);
            const cp = r.mouvements?.[0];
            const produit = `${a.variete} ${a.grammes} g`;
            setRetires((d) => [...d, a.id]);
            if (r.stock_a_verifier) {
                setRetrait({ ok: false, texte: `Retiré : ${produit}, mais l’envoi au stock n’est pas confirmé (voir Stock SAV)` });
            } else if (cp && cp.envoi_statut !== 'envoye') {
                // Sans erreur : l'ajout lui-meme n'est jamais arrive au stock,
                // sa contre-passation attend derriere lui.
                setRetrait({ ok: false, texte: cp.envoi_erreur
                    ? `Stock : ${produit}, ${cp.envoi_erreur} (Renvoyer dans Stock SAV)`
                    : `Stock : ${produit}, l’ajout n’est jamais arrivé au stock. Dans Stock SAV : Renvoyer l’ajout, puis sa contre-passation` });
            } else {
                setRetrait({ ok: true, texte: `Retiré : ${produit}${r.note?.modifiee ? '' : ' · déjà absent de la note client'}` });
            }
            surAjoutRetire?.(r);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setRetrait({ ok: false, texte: err.message || 'Non retiré. Réessayez.' });
        } finally {
            setRetraitEnCours(false);
            setARetirer(null);
        }
    }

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

            {/* LES AJOUTS DEJA ENREGISTRES (15/10/2026, Jay sur 459149) : ce
                que le CRM a mis dans le colis en plus des lignes payees.
                « Retirer » enleve leur segment de la note client et
                contre-passe leur mouvement. Deux temps, comme « Annuler »
                dans Stock SAV : le geste corrige le stock. Affiches meme en
                note seule : une commande annulee apres coup doit pouvoir
                rendre ses grammes. */}
            {ajoutsVisibles.map((a) => {
                // Un ajout de la saisie restee en echec juste au-dessus : sa
                // note n'est peut-etre pas chez Woo, et la retirer fermerait
                // la saisie pour ses autres lignes. « Réessayer » d'abord.
                const enSuspens = echecs.length > 0 && (resultat?.mouvements ?? []).some((m) => m.id === a.id);
                return (
                    <div key={a.id} style={styles.ligne}>
                        <span style={styles.produit}>
                            {a.variete} {a.grammes}g <span style={styles.ajoute}>{a.type_libelle}</span>
                        </span>
                        {aRetirer === a.id
                            ? <span style={styles.confirmation}>
                                Retirer ?
                                <button type="button" disabled={retraitEnCours || enCours} onClick={() => retirer(a)}
                                    style={{ ...styles.pastille, ...styles.pastilleRouge }}>
                                    {retraitEnCours ? 'Retrait…' : 'Oui'}
                                </button>
                                <button type="button" disabled={retraitEnCours} onClick={() => setARetirer(null)}
                                    style={styles.pastille}>Non</button>
                              </span>
                            : <button type="button" disabled={enCours || retraitEnCours || enSuspens}
                                onClick={() => { setRetrait(null); setARetirer(a.id); }}
                                style={styles.pastille}>Retirer</button>}
                        {enSuspens && <span style={styles.raison}>Réessayer d’abord</span>}
                    </div>
                );
            })}
            {retrait && <div style={retrait.ok ? styles.ok : styles.erreur}>{retrait.texte}</div>}

            {/* Les ajouts, depuis le catalogue (ChoixProduits : le meme
                composant que Renvoi et Retour), en GRAMMES LIBRES
                (07/10/2026) : un produit, un nombre de grammes, un motif.
                « Ajouter 20 g SNOW WHITE », jamais « 15 × 1 g ». */}
            {(
                <ChoixProduits catalogue={catalogue} lignes={ajouts} surChanger={setAjouts}
                    motifs={MOTIFS_AJOUT} motifDefaut="cadeau_ajout" desactive={enCours} grammesLibres />
            )}

            <textarea value={commentaire} rows={1} maxLength={1000} disabled={enCours}
                placeholder="Commentaire"
                onChange={(e) => setCommentaire(e.target.value)}
                style={styles.commentaire} />

            {note && <div style={styles.note}>{note}</div>}

            <div style={styles.actions}>
                <button type="submit" disabled={!pret || enCours || retraitEnCours}
                    style={{ ...styles.bouton, ...(!pret || enCours || retraitEnCours ? styles.boutonInactif : null) }}>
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
    pastilleRouge: { background: C.red, borderColor: C.red, color: '#FFFFFF' },
    ajoute: { font: `600 11.5px ${font}`, color: C.amber, background: C.amberBg, borderRadius: 999, padding: '2px 8px', marginLeft: 6 },
    confirmation: { display: 'inline-flex', gap: 6, alignItems: 'center', font: `600 13px ${font}`, color: C.ink },
    nombre: {
        width: 56, font: `14px ${mono}`, padding: '5px 8px', textAlign: 'right',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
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
