// Composants visuels repris de reference/crm_sav_cbdoo_prototype.jsx.
//
// Ce sont les seuls emprunts au prototype, avec la palette : sa forme
// visuelle est reutilisable, son modele de donnees ne l'est pas. Il imbrique
// les commandes dans le client et stocke des telephones au format national :
// les deux sont faux. LA BASE FAIT FOI.

import { C, font } from './palette.js';
import { tons } from './format.js';

export const Badge = ({ children, ton = 'sage' }) => {
    const t = tons[ton] ?? tons.ink;
    return (
        <span style={{
            background: t.bg, color: t.fg, border: `1px solid ${t.bd}`,
            borderRadius: 999, padding: '2px 10px', fontSize: 12,
            fontWeight: 600, whiteSpace: 'nowrap',
        }}>{children}</span>
    );
};

export const Carte = ({ children, style }) => (
    <div style={{
        background: C.card, border: `1px solid ${C.line}`,
        borderRadius: 12, ...style,
    }}>{children}</div>
);

export const TitreSection = ({ titre, droite }) => (
    <div style={{
        display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
        gap: 12, margin: '0 0 14px', flexWrap: 'wrap',
    }}>
        <h2 style={{
            margin: 0, fontSize: 19, fontWeight: 700,
            letterSpacing: '-0.01em', color: C.ink,
        }}>{titre}</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {droite}
        </div>
    </div>
);

export const Th = ({ children, l }) => (
    <th style={{
        textAlign: 'left', fontSize: 11.5, textTransform: 'uppercase',
        letterSpacing: '0.06em', color: C.soft, fontWeight: 700,
        padding: '10px 14px', borderBottom: `1px solid ${C.line}`, width: l,
    }}>{children}</th>
);

export const Td = ({ children, style }) => (
    <td style={{
        padding: '12px 14px', borderBottom: `1px solid ${C.line}`,
        fontSize: 13.5, color: C.ink, verticalAlign: 'top', ...style,
    }}>{children}</td>
);

/**
 * Message d'absence de donnees.
 *
 * REGLE DU LIVRABLE 7, valable partout : « pas de donnees » ne doit JAMAIS
 * ressembler a « donnees indisponibles ». Un client sans commande affiche une
 * phrase explicite, jamais une zone vide qu'on pourrait prendre pour un
 * chargement rate ou une panne.
 */
export const Vide = ({ children }) => (
    <div style={{
        color: C.soft, fontSize: 14, fontStyle: 'italic',
        padding: '18px 14px', font: `italic 14px ${font}`,
    }}>{children}</div>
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
