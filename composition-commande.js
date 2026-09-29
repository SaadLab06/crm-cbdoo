// Lire et ecrire les noms de produits, et rediger la note de modification.
//
// PARTAGE ENTRE LE SERVEUR ET L'APPLI, sur le modele de sms-segments.js :
// server.js s'en sert pour la note qui part vers customer_note WooCommerce
// et pour lire les lignes de commande ; src/ModificationCommande.jsx pour
// montrer a Jay la note AVANT qu'il enregistre. Une seule implementation,
// donc l'apercu ne peut pas mentir sur ce qui sera ecrit.
//
// =====================================================================
// CE QUE CE FICHIER NE FAIT PLUS (27/09/2026)
//
// Jusqu'au 27/09, il composait des grammages en paliers (15 g = 10 + 4 +
// 1) et classait les lignes d'une commande pour que le panneau « Modifier
// la commande » reecrive les line_items chez WooCommerce. Regle definitive
// de Karol : LE CRM NE MODIFIE JAMAIS LES PRODUITS NI LE TOTAL D'UNE
// COMMANDE WOOCOMMERCE. « Modifier » ecrit une note (customer_note) et
// des mouvements Stock SAV, au palier pres, tels que le catalogue les
// vend. composerGrammage et classerLignes sont donc partis avec le
// panneau ; il reste la lecture des noms et la note.
//
// La boutique ne vend PAS au gramme : « WHITE WIDOW V3 - 20 grammes » est
// un produit, « ... - 15 grammes » n'existe pour aucune variete. Un
// mouvement de stock porte donc UN palier et une quantite (D9).
// =====================================================================

/**
 * Coupe « VARIETE - N grammes » en { variete, grammes }.
 *
 * Rend null pour tout le reste, et ce n'est pas un echec : 10 references
 * n'ont aucun grammage (grinder, feuilles, porte-briquet, spray, tube,
 * bougie, et les box sans poids). Une case en grammes n'a aucun sens pour
 * elles, elles se retirent entierement ou pas du tout.
 */
export function decouperProduit(nom) {
    const m = String(nom).match(/^(.*?)\s*-\s*(\d+)\s*grammes?$/i);
    if (!m) return null;
    return { variete: m[1].trim(), grammes: Number(m[2]) };
}

/** L'inverse. Le singulier de « 1 gramme » existe dans les vraies donnees. */
export function nommerProduit(variete, grammes) {
    return `${variete} - ${grammes} gramme${grammes > 1 ? 's' : ''}`;
}

/**
 * Le texte ajoute a la « customer note » WordPress, depuis le panneau
 * « Modifier » (27/09/2026 — le CRM ne touche plus aux lignes Woo, la
 * note EST la modification, avec les mouvements Stock SAV derriere).
 *
 * `lignes` : [{ action: 'ajouter' | 'enlever', motif, variete, grammage,
 *              quantite }] — grammage null pour un produit sans poids.
 * `commentaire` : le texte libre de Jay, ou vide.
 *
 *   « Ajouter 10 g WHITE WIDOW V3 ; échantillon 1 g AMNESIA ;
 *     échange 4 g LIFTER ; retirer 4 g GORILLA GLUE — pour l'anniversaire. »
 *
 * Une quantite de plus d'un se lit « 2 × 10 g ». Les ajouts d'abord,
 * dans l'ordre saisi, les retraits ensuite. Rend null s'il n'y a ni
 * ligne ni commentaire : rien a ecrire.
 */
export const VERBES_NOTE = {
    cadeau_ajout: 'ajouter',
    echantillon: 'échantillon',
    echange_envoi: 'échange',
    annulation_export: 'retirer',
};

export function redigerNoteModification(lignes, commentaire = '') {
    const bouts = [];
    const ordre = (l) => (l.action === 'enlever' ? 1 : 0);
    for (const l of [...(lignes ?? [])].sort((a, b) => ordre(a) - ordre(b))) {
        const verbe = l.action === 'enlever' ? VERBES_NOTE.annulation_export
            : (VERBES_NOTE[l.motif] ?? 'ajouter');
        const q = Number(l.quantite) > 1 ? `${l.quantite} × ` : '';
        const poids = Number.isInteger(l.grammage) && l.grammage > 0 ? `${l.grammage} g ` : '';
        bouts.push(`${verbe} ${q}${poids}${String(l.variete ?? '').trim()}`.replace(/\s+/g, ' ').trim());
    }
    const libre = String(commentaire ?? '').trim();
    if (bouts.length === 0 && libre.length === 0) return null;
    let texte = bouts.join(' ; ');
    if (texte.length > 0) texte = texte.charAt(0).toUpperCase() + texte.slice(1);
    if (libre.length > 0) texte = texte.length > 0 ? `${texte} — ${libre}` : libre;
    return /[.!?]$/.test(texte) ? texte : `${texte}.`;
}
