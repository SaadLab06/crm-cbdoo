// Le choix de produits AU CATALOGUE — le meme composant pour le panneau
// Modifier, le formulaire Renvoi et le formulaire Retour (29/09/2026,
// parties 1, 3 et 4). Une ligne = une variete (recherche libre), un poids,
// et — si `motifs` est fourni — un motif en pastilles.
//
// DEUX FACONS DE DIRE LE POIDS :
//   - Renvoi, Retour (par defaut) : un palier du site dans une liste, ou
//     « libre » (les grammes tapes a la main), et une quantite ;
//   - Modifier (`grammesLibres`, 07/10/2026) : UN SEUL CHAMP, Jay tape un
//     nombre de grammes. 20 -> « Ajouter 20 g SNOW WHITE », 15 -> « Ajouter
//     15 g SNOW WHITE » ; jamais « 15 × 1 g », le decoupage en variantes
//     ne regarde personne. Pas de quantite : le catalogue ne contient que
//     des produits vendus au poids (catalogue-boutique.js), un grinder ne
//     s'ajoute pas ici. Grammes entiers, > 0 ; 0, vide, decimale, lettres
//     sont refuses, la raison s'ecrit a cote d'Enregistrer (blocageLignes).
//     Si les grammes tapes sont un palier du site, la ligne part avec sa
//     variation (libre: false) ; sinon en poids libre (libre: true) — la
//     note est la meme, seul le mouvement de stock est plus precis.
//
// L'etat vit chez le parent : `lignes` est un tableau de
//   { id, variete, recherche, grammage, quantite, motif?, libre }
// et `surChanger(lignes)` recoit le tableau entier. `nouvelleLigne()` et
// `lignesPretes()` donnent au parent la forme qui part au serveur.
//
// Le minimum de texte (regle de la direction) : pas de titre, un bouton
// « + Ajouter », des champs sans etiquette.

import { C, font, mono } from './palette.js';

export const QUANTITE_MAX = 20;
export const GRAMMES_LIBRES_MAX = 500;   // meme garde-fou que le serveur
const POIDS_LIBRE = 'libre';

export const nouvelUuid = () => (globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    }));

/** Une ligne vide, ou pre-remplie : { variete, grammage, quantite, libre }. */
export function nouvelleLigne(depuis = null, motif = null) {
    return {
        id: nouvelUuid(),
        variete: depuis?.variete ?? '',
        recherche: depuis?.variete ?? '',
        grammage: depuis?.grammage ?? null,
        quantite: depuis?.quantite ?? 1,
        libre: depuis?.libre === true,
        ...(motif !== null ? { motif } : {}),
    };
}

/** La raison pour laquelle les lignes ne partent pas encore, ou null. */
export function blocageLignes(lignes) {
    for (const a of lignes) {
        if (!a.variete) return 'Choisissez un produit.';
        if (a.decimale) return `${a.variete} : grammes entiers`;
        if (a.zero) return `${a.variete} : au moins 1 g`;
        if (!a.grammage) return `${a.variete} : ${a.libre ? 'combien de g ?' : 'choisissez un poids.'}`;
        if (a.libre && a.grammage > GRAMMES_LIBRES_MAX) return `${a.variete} : au plus ${GRAMMES_LIBRES_MAX} g`;
        if (!Number.isInteger(a.quantite) || a.quantite < 1 || a.quantite > QUANTITE_MAX) return `${a.variete} : 1 à ${QUANTITE_MAX}`;
    }
    return null;
}

/** Ce qui part au serveur : [{ variete, grammage, quantite, libre, motif? }]. */
export function lignesPretes(lignes) {
    return lignes.filter((a) => a.variete && a.grammage).map((a) => ({
        variete: a.variete, grammage: a.grammage, quantite: a.quantite, libre: a.libre === true,
        ...(a.motif !== undefined ? { motif: a.motif } : {}),
    }));
}

/** Le poids libre — dans la base Stock, une ligne se rattache a sa VARIETE,
 *  pas a une variation : « 3 g GELATO » s'additionne avec le reste du GELATO. */
export default function ChoixProduits({ catalogue, lignes, surChanger, motifs = null, desactive = false,
                                        boutonAjouter = '+ Ajouter', motifDefaut = null, grammesLibres = false }) {
    const entreeDe = (nom) => (catalogue ?? []).find((p) => p.variete === nom) ?? null;
    // Le champ des grammes (mode grammesLibres, et « libre » de la liste).
    // GRAMMES ENTIERS : « 2,5 » n'est pas arrondi, il est refuse ; « 0 »
    // aussi (blocageLignes le dit). Champ texte numerique plutot que
    // type=number : l'ecran voit ce que Jay a tape.
    const saisirGrammes = (a, brut) => {
        const v = brut.trim();
        const entier = /^\d+$/.test(v);
        const n = entier ? parseInt(v, 10) : null;
        const paliers = entreeDe(a.variete)?.poids ?? [];
        maj(a.id, {
            saisieGrammes: v,
            grammage: n !== null && n > 0 ? n : null,
            decimale: v.length > 0 && !entier,
            zero: entier && n === 0,
            // Un palier du site : la variation ; sinon poids libre.
            ...(grammesLibres ? { libre: !(n !== null && paliers.includes(n)) } : {}),
        });
    };
    const resultats = (q) => {
        const t = q.trim().toUpperCase();
        if (t.length === 0) return [];
        return (catalogue ?? []).filter((p) => p.variete.toUpperCase().includes(t)).slice(0, 20);
    };
    const maj = (id, patch) => surChanger(lignes.map((a) => (a.id === id ? { ...a, ...patch } : a)));
    const retirer = (id) => surChanger(lignes.filter((x) => x.id !== id));

    return (
        <>
            {lignes.map((a) => (
                <div key={a.id} style={styles.ligne}>
                    {!a.variete ? (
                        <div style={styles.recherche}>
                            <input type="text" value={a.recherche} disabled={desactive} autoFocus
                                placeholder="Produit"
                                onChange={(e) => maj(a.id, { recherche: e.target.value })}
                                style={styles.texte} />
                            {a.recherche.trim() !== '' && (
                                <div style={styles.resultats}>
                                    {resultats(a.recherche).length === 0
                                        ? <div style={styles.aucun}>—</div>
                                        : resultats(a.recherche).map((p) => (
                                            <button key={p.variete} type="button" style={styles.resultat}
                                                onClick={() => maj(a.id, grammesLibres
                                                    ? { variete: p.variete, recherche: p.variete, grammage: null,
                                                        libre: true, quantite: 1, saisieGrammes: '', decimale: false, zero: false }
                                                    : { variete: p.variete, recherche: p.variete,
                                                        grammage: p.poids.length === 1 ? p.poids[0] : null })}>
                                                {p.variete}
                                            </button>
                                        ))}
                                </div>
                            )}
                        </div>
                    ) : (
                        <>
                            <span style={styles.produit}>{a.variete}</span>
                            {grammesLibres ? (
                                // Modifier : le nombre de grammes, et rien d'autre.
                                <input type="text" inputMode="numeric" value={a.saisieGrammes ?? (a.grammage ?? '')}
                                    disabled={desactive} autoFocus placeholder="g"
                                    onChange={(e) => saisirGrammes(a, e.target.value)}
                                    style={{ ...styles.nombre, ...(a.decimale || a.zero ? styles.nombreRefuse : null) }}
                                    aria-label="Grammes" />
                            ) : (
                            <>
                            {/* Un palier du site, ou « libre » : les grammes
                                tapes a la main (3 g de GELATO). */}
                            <select value={a.libre ? POIDS_LIBRE : (a.grammage ?? '')} disabled={desactive}
                                onChange={(e) => (e.target.value === POIDS_LIBRE
                                    ? maj(a.id, { libre: true, grammage: null, saisieGrammes: '', decimale: false })
                                    : maj(a.id, { libre: false, grammage: parseInt(e.target.value, 10) || null, decimale: false }))}
                                style={styles.liste} aria-label="Poids">
                                <option value="">g</option>
                                {(entreeDe(a.variete)?.poids ?? []).map((g) => <option key={g} value={g}>{g} g</option>)}
                                <option value={POIDS_LIBRE}>libre</option>
                            </select>
                            {a.libre && (
                                <input type="text" inputMode="numeric" value={a.saisieGrammes ?? (a.grammage ?? '')}
                                    disabled={desactive} autoFocus placeholder="g"
                                    onChange={(e) => saisirGrammes(a, e.target.value)}
                                    style={{ ...styles.nombre, ...(a.decimale || a.zero ? styles.nombreRefuse : null) }}
                                    aria-label="Grammes" />
                            )}
                            <input type="number" min="1" max={QUANTITE_MAX} step="1" value={a.quantite}
                                disabled={desactive}
                                onChange={(e) => maj(a.id, { quantite: parseInt(e.target.value, 10) })}
                                style={styles.nombre} aria-label="Quantité" />
                            </>
                            )}
                            {motifs && (
                                <span style={styles.motifs} role="radiogroup">
                                    {motifs.map((m) => (
                                        <button key={m.code} type="button" role="radio" disabled={desactive}
                                            aria-checked={a.motif === m.code}
                                            onClick={() => maj(a.id, { motif: m.code })}
                                            style={{ ...styles.pastille, ...(a.motif === m.code ? styles.pastilleActive : null) }}
                                        >{m.texte}</button>
                                    ))}
                                </span>
                            )}
                        </>
                    )}
                    <button type="button" disabled={desactive} aria-label="Retirer"
                        onClick={() => retirer(a.id)} style={styles.croix}>×</button>
                </div>
            ))}

            <div style={styles.ligne}>
                <button type="button" disabled={desactive || !catalogue || catalogue.length === 0}
                    onClick={() => surChanger([...lignes, nouvelleLigne(null, motifDefaut)])}
                    style={styles.pastille}
                >{boutonAjouter}</button>
                {catalogue !== null && catalogue !== undefined && catalogue.length === 0
                    && <span style={styles.gris}>catalogue illisible</span>}
            </div>
        </>
    );
}

export const styles = {
    ligne: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    produit: { font: `600 13.5px ${font}`, color: C.ink, minWidth: 180 },
    pastille: {
        font: `600 12.5px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 999, padding: '4px 11px', cursor: 'pointer',
    },
    pastilleActive: { background: C.forest, borderColor: C.forest, color: '#FFFFFF' },
    motifs: { display: 'inline-flex', gap: 6 },
    nombre: {
        width: 56, font: `14px ${mono}`, padding: '5px 8px', textAlign: 'right',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
    nombreRefuse: { borderColor: C.red, color: C.red },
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
};
