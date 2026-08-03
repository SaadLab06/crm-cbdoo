// Brouillon de note, conserve sur le poste de Jay.
//
// =====================================================================
// POURQUOI localStorage ICI, ALORS QU'ON L'EVITE AILLEURS
//
// La restriction habituelle sur localStorage vise les artefacts executes en
// bac a sable, ou l'API n'existe pas. Cette appli n'en est pas un : elle
// tourne sur crm.srv1048592.hstgr.cloud, dans un vrai navigateur, sur le
// poste de Jay. localStorage y est disponible et approprie.
// NE PAS « CORRIGER » CE FICHIER EN RETIRANT localStorage.
//
// CE QU'IL PROTEGE
// Jay vient de raccrocher et tape trois lignes. Si l'enregistrement echoue,
// si la session a expire, s'il ferme l'onglet par reflexe ou si le navigateur
// plante, ces trois lignes ne doivent pas disparaitre. Le champ seul ne
// survit a aucun de ces cas.
//
// CE QU'IL CONTIENT
// Des donnees clients en clair, sur le disque du poste. C'est accepte : le
// poste est celui de Jay. Le brouillon est efface AU SUCCES et A LA
// DECONNEXION EXPLICITE. Voir infra/crm-session.md, section 5.
// =====================================================================

const PREFIXE = 'crm-brouillon-note-';

/** Le stockage peut etre indisponible : navigation privee, quota plein. */
function stockage() {
    try {
        const s = window.localStorage;
        const essai = `${PREFIXE}essai`;
        s.setItem(essai, '1');
        s.removeItem(essai);
        return s;
    } catch {
        // Pas de brouillon possible. L'appli continue de fonctionner : le
        // champ garde son texte tant que la page n'est pas rechargee.
        return null;
    }
}

export function lireBrouillon(clientId) {
    return stockage()?.getItem(PREFIXE + clientId) ?? '';
}

export function ecrireBrouillon(clientId, texte) {
    const s = stockage();
    if (!s) return;
    if (texte.trim().length === 0) s.removeItem(PREFIXE + clientId);
    else s.setItem(PREFIXE + clientId, texte);
}

export function effacerBrouillon(clientId) {
    stockage()?.removeItem(PREFIXE + clientId);
}

/**
 * Efface TOUS les brouillons. Appele a la deconnexion explicite : le poste
 * ne doit pas garder de note client apres que Jay a ferme sa session.
 */
export function effacerTousLesBrouillons() {
    const s = stockage();
    if (!s) return;
    // On collecte avant de supprimer : retirer pendant le parcours decale les
    // indices et sauterait une cle sur deux.
    const aRetirer = [];
    for (let i = 0; i < s.length; i += 1) {
        const cle = s.key(i);
        if (cle?.startsWith(PREFIXE)) aRetirer.push(cle);
    }
    aRetirer.forEach((cle) => s.removeItem(cle));
}
