// Le bloc « commande a valider » — lot C3, partage entre l'onglet
// Commandes et la file du jour (C4). UN SEUL COMPOSANT : les deux ecrans
// montrent la meme chose et proposent les memes gestes.
//
// CE QUE JAY VOIT SANS CLIC SUPPLEMENTAIRE : l'adresse de livraison
// complete, le telephone, la note client (mise en avant si non vide), les
// produits en puces, et les badges « A valider avant 14h » / « Probleme ».
//
// DEUX GESTES :
//   - « Valider » (vert) -> Prete a expedier. Un bandeau « Annuler » reste
//     quelques secondes ; ensuite, « Remettre a valider » vit dans le
//     panneau de la commande (historique).
//   - « Signaler un probleme » -> motifs en boutons + texte libre. La
//     commande RESTE a valider, avec un badge orange et le motif lisible,
//     jusqu'a ce que Jay valide.
// RIEN N'EST ECRIT DANS LE STATUT WOOCOMMERCE.
//
// EN CAS D'ECHEC, LA SAISIE NE DISPARAIT JAMAIS : le motif et le texte
// restent, avec un bouton « Reessayer ».

import { useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { validerCommande, remettreAValider, signalerProbleme } from './api.js';
import { Badge, BoutonSecondaire } from './composants.jsx';
import { telephoneBrutLisible, libellePays, dateHeure } from './format.js';
import { MOTIFS_PROBLEME } from '../statut-commande.js';

/** Le bandeau « Annuler » reste visible ce temps-la apres « Valider ». */
export const DELAI_ANNULATION_MS = 8_000;

/** Validee il y a moins de DELAI_ANNULATION_MS : le bandeau s'affiche encore. */
export function recemmentValidee(commande) {
    const le = commande?.crm?.validee_le;
    if (!le) return false;
    return Date.now() - new Date(le).getTime() < DELAI_ANNULATION_MS;
}

/**
 * L'adresse de livraison, en lignes. `livraison` vient du dernier webhook
 * WooCommerce ; null quand il est purge (30 jours) — on le DIT, on
 * n'invente pas une adresse.
 */
export function AdresseLivraison({ livraison, telephoneFiche }) {
    if (!livraison) {
        return (
            <div style={styles.adresseAbsente}>
                Adresse indisponible : le webhook WooCommerce de cette commande n’est
                plus en base (purge à 30 jours). À lire dans WooCommerce.
            </div>
        );
    }
    const a = livraison.adresse;
    const tel = livraison.telephone ?? telephoneFiche ?? null;
    if (!a) {
        return (
            <div style={styles.adresseAbsente}>
                Le dernier webhook WooCommerce de cette commande ne porte pas d’adresse.
                À lire dans WooCommerce.
                {tel && <div style={{ ...styles.telephone, color: C.ink }}>📞 {telephoneBrutLisible(tel)}</div>}
            </div>
        );
    }
    return (
        <div style={styles.adresse}>
            <div style={styles.adresseTitre}>
                Adresse de livraison
                {a.depuis_facturation && <span style={styles.adresseNote}> (identique à la facturation)</span>}
            </div>
            {a.nom && <div style={styles.adresseNom}>{a.nom}</div>}
            {a.societe && <div>{a.societe}</div>}
            {a.ligne1 && <div>{a.ligne1}</div>}
            {a.ligne2 && <div>{a.ligne2}</div>}
            {(a.code_postal || a.ville) && (
                <div>{[a.code_postal, a.ville].filter(Boolean).join(' ')}</div>
            )}
            {a.pays && <div>{libellePays(a.pays)}</div>}
            <div style={styles.telephone}>
                <span aria-hidden="true">📞</span>{' '}
                {tel ? telephoneBrutLisible(tel) : <span style={styles.absent}>aucun téléphone</span>}
            </div>
        </div>
    );
}

/** La note client WooCommerce, MISE EN AVANT si non vide. */
export function NoteClient({ texte }) {
    if (!texte) return <div style={styles.noteVide}>Aucune note client.</div>;
    return (
        <div style={styles.noteClient}>
            <div style={styles.noteTitre}>Note du client</div>
            <div style={styles.noteTexte}>{texte}</div>
        </div>
    );
}

/** Les produits, une puce par ligne, quantite en gras (regle du lot A). */
export function ProduitsCommande({ lignes }) {
    const l = lignes ?? [];
    if (l.length === 0) return <span style={styles.absent}>Aucun produit.</span>;
    return (
        <ul style={styles.produits}>
            {l.map((x, i) => (
                <li key={x.ligne_id ?? i} style={styles.produit}>
                    <strong>{x.quantite} ×</strong> {x.produit}
                </li>
            ))}
        </ul>
    );
}

/**
 * Le bloc complet. `commande` est une ligne enrichie (crm + livraison +
 * lignes). `surMiseAJour(commande)` recoit la commande rendue par le
 * serveur apres chaque geste ; `surTermine()` est appele quand le bandeau
 * d'annulation expire — le parent retire alors la ligne s'il le veut.
 */
export default function ValidationCommande({ commande, surMiseAJour, surTermine, surErreurDonnees,
                                             surAjouterNote, sansProduits = false }) {
    const [signalement, setSignalement] = useState(false);
    const [motif, setMotif] = useState('');
    const [detail, setDetail] = useState('');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    const crm = commande.crm;
    const aValider = crm.code === 'a_valider';
    const bandeau = !aValider && recemmentValidee(commande);

    // L'expiration du bandeau : un seul minuteur, cale sur validee_le.
    useEffect(() => {
        if (!bandeau) return undefined;
        const reste = DELAI_ANNULATION_MS - (Date.now() - new Date(crm.validee_le).getTime());
        const minuteur = setTimeout(() => surTermine?.(), Math.max(0, reste));
        return () => clearTimeout(minuteur);
    }, [bandeau, crm.validee_le, surTermine]);

    async function valider() {
        setEnCours(true);
        setErreur(null);
        try {
            const r = await validerCommande(commande.id);
            surMiseAJour(r.commande);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'La validation n’a pas pu être enregistrée.');
        } finally {
            setEnCours(false);
        }
    }

    async function annuler() {
        setEnCours(true);
        setErreur(null);
        try {
            const r = await remettreAValider(commande.id);
            surMiseAJour(r.commande);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'La commande n’a pas pu être remise à valider.');
        } finally {
            setEnCours(false);
        }
    }

    async function signaler(ev) {
        ev.preventDefault();
        if (!motif || enCours) return;
        setEnCours(true);
        setErreur(null);
        try {
            const r = await signalerProbleme(commande.id, { motif, detail: detail.trim() });
            surMiseAJour(r.commande);
            setSignalement(false);
            setMotif('');
            setDetail('');
            // « Note a ajouter » ouvre directement la saisie de note (lot D).
            if (motif === 'note_a_ajouter') surAjouterNote?.(r.commande);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'Le signalement n’a pas pu être enregistré. Votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    if (bandeau) {
        return (
            <div style={styles.bandeau} role="status">
                <span>
                    <strong>Commande validée</strong> — prête à expédier.
                </span>
                <BoutonSecondaire onClick={annuler} disabled={enCours}>
                    {enCours ? 'Annulation…' : 'Annuler'}
                </BoutonSecondaire>
                {erreur && <span style={styles.erreur}>{erreur}</span>}
            </div>
        );
    }
    if (!aValider) return null;

    return (
        <div style={styles.bloc} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <div style={styles.enTete}>
                {crm.avant_heure_limite && <Badge ton="jaune">{crm.avant_heure_limite}</Badge>}
                {crm.probleme && (
                    <span style={styles.probleme}>
                        <Badge ton="amber">Problème</Badge>
                        <span style={styles.problemeTexte}>
                            {crm.probleme.texte}
                            {crm.probleme.detail && <> — {crm.probleme.detail}</>}
                            {crm.probleme.le && <span style={styles.problemeQuand}> · {dateHeure(crm.probleme.le)}</span>}
                        </span>
                    </span>
                )}
                {crm.expedition_prevue && !crm.retard_expedition && (
                    <span style={styles.prevu}>expédition prévue le {crm.expedition_prevue.slice(8, 10)}/{crm.expedition_prevue.slice(5, 7)}</span>
                )}
            </div>

            <div style={styles.colonnes}>
                <AdresseLivraison livraison={commande.livraison} telephoneFiche={commande.client_telephone} />
                <div style={styles.colonneDroite}>
                    <NoteClient texte={commande.livraison?.note_client ?? null} />
                    {/* `sansProduits` : la ligne du tableau les montre deja
                        (onglet Commandes) — pas de seconde liste. */}
                    {!sansProduits && (
                        <>
                            <div style={styles.produitsTitre}>Produits</div>
                            <ProduitsCommande lignes={commande.lignes} />
                        </>
                    )}
                </div>
            </div>

            {!signalement && (
                <div style={styles.actions}>
                    <button type="button" onClick={valider} disabled={enCours} style={styles.boutonValider}>
                        {enCours ? 'Enregistrement…' : 'Valider'}
                    </button>
                    <BoutonSecondaire onClick={() => { setSignalement(true); setErreur(null); }} disabled={enCours}>
                        Signaler un problème
                    </BoutonSecondaire>
                    {erreur && <span style={styles.erreur}>{erreur}</span>}
                </div>
            )}

            {signalement && (
                <form onSubmit={signaler} style={styles.formulaire}>
                    <div style={styles.etiquette}>Motif</div>
                    <div style={styles.groupeChoix} role="radiogroup">
                        {MOTIFS_PROBLEME.map((m) => (
                            <button
                                key={m.valeur}
                                type="button"
                                role="radio"
                                aria-checked={motif === m.valeur}
                                onClick={() => setMotif(m.valeur)}
                                disabled={enCours}
                                style={motif === m.valeur ? styles.choixActif : styles.choix}
                            >{m.texte}</button>
                        ))}
                    </div>
                    <label style={styles.etiquette}>
                        Précision (facultatif)
                        <textarea
                            value={detail}
                            onChange={(e) => setDetail(e.target.value)}
                            rows={2}
                            maxLength={2000}
                            disabled={enCours}
                            style={styles.saisie}
                        />
                    </label>
                    {erreur && <div style={styles.erreur}>{erreur}</div>}
                    <div style={styles.actions}>
                        <button
                            type="submit"
                            disabled={enCours || !motif}
                            style={{ ...styles.boutonSignaler, ...(enCours || !motif ? styles.boutonInactif : null) }}
                        >
                            {enCours ? 'Enregistrement…' : erreur ? 'Réessayer' : 'Enregistrer le problème'}
                        </button>
                        <BoutonSecondaire onClick={() => setSignalement(false)} disabled={enCours}>Annuler</BoutonSecondaire>
                        {!motif && !enCours && <span style={styles.raison}>Choisissez un motif.</span>}
                    </div>
                </form>
            )}
        </div>
    );
}

const styles = {
    bloc: {
        marginTop: 10, padding: '14px 16px', background: '#FFFDF2',
        border: `1px solid ${C.jauneLigne}`, borderRadius: 10, cursor: 'default',
    },
    enTete: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 },
    probleme: { display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    problemeTexte: { font: `600 13.5px ${font}`, color: C.amber },
    problemeQuand: { fontWeight: 400, color: C.soft },
    prevu: { font: `13px ${font}`, color: C.soft },
    colonnes: { display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' },
    colonneDroite: { flex: '1 1 280px', display: 'flex', flexDirection: 'column', gap: 8 },
    adresse: { flex: '1 1 260px', font: `14px/1.45 ${font}`, color: C.ink },
    adresseTitre: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700, marginBottom: 4,
    },
    adresseNote: { textTransform: 'none', letterSpacing: 0, fontWeight: 500 },
    adresseNom: { fontWeight: 700 },
    adresseAbsente: { flex: '1 1 260px', font: `italic 13.5px ${font}`, color: C.amber },
    telephone: { font: `700 17px ${mono}`, marginTop: 6, letterSpacing: '0.02em' },
    absent: { font: `italic 13px ${font}`, color: C.soft },
    noteClient: {
        padding: '10px 12px', borderRadius: 8, background: C.amberBg,
        border: '1px solid #E8D3AE', color: C.ink,
    },
    noteTitre: { font: `700 12px ${font}`, color: C.amber, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 },
    noteTexte: { font: `14px/1.5 ${font}`, whiteSpace: 'pre-wrap' },
    noteVide: { font: `italic 13px ${font}`, color: C.soft },
    produitsTitre: { fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em', color: C.soft, fontWeight: 700 },
    produits: { margin: 0, paddingLeft: 18 },
    produit: { font: `13.5px/1.5 ${font}` },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 },
    boutonValider: {
        font: `700 15px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 10, padding: '10px 20px', cursor: 'pointer',
    },
    boutonSignaler: {
        font: `700 14px ${font}`, color: '#FFFFFF', background: C.amber,
        border: 'none', borderRadius: 10, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    formulaire: { marginTop: 12, paddingTop: 12, borderTop: `1px dashed ${C.jauneLigne}` },
    etiquette: { display: 'block', font: `700 12.5px ${font}`, color: C.soft, marginBottom: 6, marginTop: 8 },
    groupeChoix: { display: 'flex', gap: 8, flexWrap: 'wrap' },
    choix: {
        font: `600 14px ${font}`, color: C.ink, background: C.card,
        border: `1.5px solid ${C.sageLine}`, borderRadius: 9, padding: '9px 14px', cursor: 'pointer',
    },
    choixActif: {
        font: `700 14px ${font}`, color: '#FFFFFF', background: C.amber,
        border: `1.5px solid ${C.amber}`, borderRadius: 9, padding: '9px 14px', cursor: 'pointer',
    },
    saisie: {
        font: `14px/1.5 ${font}`, color: C.ink, padding: '9px 11px', width: '100%',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
        outlineColor: C.forest, resize: 'vertical', display: 'block', marginTop: 4,
    },
    raison: { font: `13px ${font}`, color: C.amber },
    erreur: { font: `13.5px ${font}`, color: C.red },
    bandeau: {
        display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap',
        marginTop: 10, padding: '10px 14px', borderRadius: 10,
        background: C.sage, border: `1px solid ${C.sageLine}`, color: C.forestDark,
        font: `14px ${font}`,
    },
};
