// Composants visuels repris de reference/crm_sav_cbdoo_prototype.jsx.
//
// Ce sont les seuls emprunts au prototype, avec la palette : sa forme
// visuelle est reutilisable, son modele de donnees ne l'est pas. Il imbrique
// les commandes dans le client et stocke des telephones au format national :
// les deux sont faux. LA BASE FAIT FOI.
//
// =====================================================================
// REGLE DE CE FICHIER, SANS EXCEPTION :
// TOUT COMPOSANT TRANSMET `...reste` A SON ELEMENT RACINE.
//
// Un composant qui ne destructure que ses propres props JETTE toutes les
// autres, EN SILENCE. React n'y voit pas une faute — ignorer une prop est un
// choix legitime — donc rien n'avertit :
//
//   - aucune erreur dans la console du navigateur,
//   - aucune ligne dans l'onglet Network,
//   - rien dans les journaux du conteneur.
//
// Le symptome, tel qu'il se presente : « LA CARTE A L'AIR CLIQUABLE ET NE
// FAIT RIEN ». Elle a l'air cliquable parce que `style` fait partie des props
// acceptees, donc le `cursor: pointer` passe ; elle ne fait rien parce que
// `onClick` a ete jete au passage. L'interface promet un clic qu'elle ne peut
// pas tenir, et on cherche le bug partout sauf ici.
//
// C'est arrive le 03/08/2026 sur le clic vers la fiche client : plusieurs
// heures de recherche cote serveur pour une accolade manquante cote
// composant. Un defaut qui ne produit AUCUNE erreur est le plus cher a
// retrouver.
//
// En pratique : `({ children, maProp, ...reste })` puis `{...reste}` sur la
// racine. Les props propres au composant sont consommees par la
// destructuration, elles ne partent donc jamais polluer le DOM.
// =====================================================================

import { C, font } from './palette.js';
import { tons, groupesNumero } from './format.js';

export const Badge = ({ children, ton = 'sage', style, ...reste }) => {
    const t = tons[ton] ?? tons.ink;
    return (
        <span
            style={{
                background: t.bg, color: t.fg, border: `1px solid ${t.bd}`,
                borderRadius: 999, padding: '2px 10px', fontSize: 12,
                fontWeight: 600, whiteSpace: 'nowrap',
                // Le ton « barre » (statut CRM « Non validee ») : texte raye.
                ...(t.barre ? { textDecoration: 'line-through' } : null),
                ...style,
            }}
            {...reste}
        >{children}</span>
    );
};

export const Carte = ({ children, style, ...reste }) => (
    <div
        style={{
            background: C.card, border: `1px solid ${C.line}`,
            borderRadius: 12, ...style,
        }}
        {...reste}
    >{children}</div>
);

/**
 * En-tete de section.
 *
 * REGLE DE PLACEMENT, valable pour tous les ecrans a venir :
 * LE TITRE DIT OU L'ON EST, LA DROITE DU TITRE DIT CE QU'ON PEUT Y FAIRE.
 *
 * Le creneau `droite` accueille l'action principale de l'ecran, et elle
 * seule : la recherche sur l'onglet Clients, « Ajouter une tache » sur la
 * file. Une action posee ailleurs — au milieu d'une liste, en bas de page —
 * oblige a la chercher ; posee toujours au meme endroit, elle se trouve sans
 * y penser. Ne pas y empiler plusieurs boutons : s'il en faut deux, c'est
 * qu'il y a deux ecrans.
 */
export const TitreSection = ({ titre, droite, ...reste }) => (
    <div
        style={{
            display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
            gap: 12, margin: '0 0 14px', flexWrap: 'wrap',
        }}
        {...reste}
    >
        <h2 style={{
            margin: 0, fontSize: 19, fontWeight: 700,
            letterSpacing: '-0.01em', color: C.ink,
        }}>{titre}</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {droite}
        </div>
    </div>
);

export const Th = ({ children, l, ...reste }) => (
    <th
        style={{
            textAlign: 'left', fontSize: 11.5, textTransform: 'uppercase',
            letterSpacing: '0.06em', color: C.soft, fontWeight: 700,
            padding: '10px 14px', borderBottom: `1px solid ${C.line}`, width: l,
        }}
        {...reste}
    >{children}</th>
);

export const Td = ({ children, style, ...reste }) => (
    <td
        style={{
            padding: '12px 14px', borderBottom: `1px solid ${C.line}`,
            fontSize: 13.5, color: C.ink, verticalAlign: 'top', ...style,
        }}
        {...reste}
    >{children}</td>
);

/**
 * Message d'absence de donnees.
 *
 * REGLE DU LIVRABLE 7, valable partout : « pas de donnees » ne doit JAMAIS
 * ressembler a « donnees indisponibles ». Un client sans commande affiche une
 * phrase explicite, jamais une zone vide qu'on pourrait prendre pour un
 * chargement rate ou une panne.
 */
export const Vide = ({ children, ...reste }) => (
    <div
        style={{
            color: C.soft, fontSize: 14,
            padding: '18px 14px', font: `italic 14px ${font}`,
        }}
        {...reste}
    >{children}</div>
);

/**
 * Barre d'onglets, forme visuelle reprise de
 * reference/crm_sav_cbdoo_prototype.jsx : soulignement de 3 px sous l'onglet
 * actif, graisse et couleur renforcees, le reste en gris.
 *
 * Un vrai <button> par onglet, pas un <div role="button"> : on obtient le
 * clavier, le focus et Entree/Espace sans les reecrire.
 */
export const Onglets = ({ onglets, actif, surChanger }) => (
    <nav style={{
        background: C.card, borderBottom: `1px solid ${C.line}`,
        padding: '0 14px', display: 'flex', gap: 2, overflowX: 'auto',
    }}>
        {onglets.map((o) => (
            <button
                key={o.id}
                type="button"
                onClick={() => surChanger(o.id)}
                aria-current={actif === o.id ? 'page' : undefined}
                style={{
                    border: 'none', background: 'transparent', font: `${actif === o.id ? 800 : 600} 14px ${font}`,
                    cursor: 'pointer', padding: '13px 14px',
                    color: actif === o.id ? C.forestDark : C.soft,
                    borderBottom: `3px solid ${actif === o.id ? C.forest : 'transparent'}`,
                    whiteSpace: 'nowrap',
                }}
            >{o.libelle}</button>
        ))}
    </nav>
);

export const BoutonSecondaire = ({ children, ...reste }) => (
    <button
        type="button"
        style={{
            font: `14px ${font}`, color: C.soft, background: 'transparent',
            border: `1px solid ${C.line}`, borderRadius: 8,
            padding: '7px 14px', cursor: 'pointer',
        }}
        {...reste}
    >{children}</button>
);

/**
 * UN NUMERO DE COMMANDE : groupe par deux chiffres a l'ecran (45 73 08),
 * mais SANS espace reel — l'ecart est en CSS. Copier-coller donne 457308,
 * ce qu'on colle dans WooCommerce ou dans la recherche (partie 2.4 du
 * 29/09/2026). Un numero qui n'est pas fait que de chiffres est rendu
 * tel quel.
 */
export const Numero = ({ valeur, style, ...reste }) => {
    const brut = valeur === null || valeur === undefined ? '' : String(valeur).trim();
    if (!/^\d+$/.test(brut)) return <span style={style} {...reste}>{brut}</span>;
    const groupes = groupesNumero(brut);
    return (
        <span style={style} {...reste}>
            {groupes.map((g, i) => (
                <span key={i} style={i < groupes.length - 1 ? { marginRight: '0.32em' } : undefined}>{g}</span>
            ))}
        </span>
    );
};
