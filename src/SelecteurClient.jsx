// Le choix d'une fiche client par recherche — composant partage.
//
// =====================================================================
// D'OU IL VIENT, ET POURQUOI IL EXISTE MAINTENANT.
//
// Cette liste deroulante existait deja, RECOPIEE EN LIGNE dans deux
// formulaires : celui des retours (src/Retours.jsx) et celui des renvois
// (src/Renvois.jsx). L'onglet Avis en aurait fait une troisieme copie.
//
// Il est donc EXTRAIT ici, a l'identique de ce qui tourne : meme recherche
// differee de 250 ms, meme abandon des reponses obsoletes, meme limite de
// huit resultats, meme refus de chercher une fois la fiche choisie.
//
// LES DEUX ONGLETS EXISTANTS N'ONT PAS ETE MODIFIES. Ils marchent, ils sont
// en production, et leur variante fait une chose de plus que celle-ci : elle
// accepte un NOM LIBRE quand aucune fiche ne correspond (le champ vaut alors
// `client_nom` en base). L'onglet Avis n'a pas cet usage — un avis est
// rattache a une fiche ou ne l'est pas, il n'y a pas de nom a saisir a la
// main. Les fusionner demanderait de porter cette variante ici, donc de
// retoucher deux ecrans qui tournent : ce sera un geste a part, decide
// exprès, pas un effet de bord du Lot Avis.
// =====================================================================
//
// CE QU'IL AJOUTE PAR RAPPORT AUX DEUX COPIES : la liste de SUGGESTIONS
// (`candidats`), affichee au-dessus du champ. C'est ce qui rend le
// rattachement d'un avis tenable — voir le commentaire de la prop.

import { useEffect, useState } from 'react';
import { C, font } from './palette.js';
import { rechercherClients } from './api.js';
import { Badge } from './composants.jsx';

/**
 * @param client      La fiche choisie, { id, nom } — ou null.
 * @param surChoisir  Appele avec { id, nom } quand Jay choisit une fiche.
 * @param surRetirer  Appele sans argument pour detacher. Absent = pas de
 *                    bouton de retrait.
 * @param candidats   Suggestions a proposer AVANT toute frappe, deja triees
 *                    par l'appelant : pour un avis, les clients ayant
 *                    commande le jour de la commande a l'origine de l'avis.
 *                    null = aucune suggestion (on n'affiche alors rien du
 *                    tout, pas une liste vide).
 * @param titreCandidats  Ce que la liste de suggestions dit d'elle-meme. Il
 *                    doit nommer le CRITERE — « ont commande le 30/07 » —
 *                    sinon Jay ne sait pas pourquoi ces noms-la sont
 *                    proposes, et une suggestion inexpliquee se prend pour
 *                    une certitude.
 * @param surErreurDonnees  Remontee des sessions expirees, comme partout.
 */
export default function SelecteurClient({
    client, surChoisir, surRetirer = null,
    candidats = null, titreCandidats = null,
    placeholder = 'Nom, e-mail ou téléphone du client…',
    surErreurDonnees,
}) {
    const [saisie, setSaisie] = useState('');
    const [resultats, setResultats] = useState(null);

    // Recherche differee. Elle ne part pas si une fiche est deja choisie :
    // le choix fige la recherche, exactement comme dans les deux formulaires
    // d'origine.
    useEffect(() => {
        if (client !== null || saisie.trim().length === 0) {
            setResultats(null);
            return undefined;
        }
        let vivant = true;
        const minuteur = setTimeout(async () => {
            try {
                const r = await rechercherClients(saisie.trim());
                if (vivant) setResultats(r.resultats ?? []);
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                setResultats([]);
            }
        }, 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [saisie, client, surErreurDonnees]);

    if (client) {
        return (
            <span style={styles.choisi}>
                <Badge ton="sage">{client.nom}</Badge>
                {surRetirer && (
                    <button
                        type="button"
                        onClick={surRetirer}
                        style={styles.retirer}
                        title="Retirer le rattachement"
                    >×</button>
                )}
            </span>
        );
    }

    return (
        <div style={styles.bloc}>
            {/* LES SUGGESTIONS D'ABORD, le champ ensuite. C'est l'ordre du
                geste : dans la grande majorite des cas la bonne fiche est
                dans ces trois lignes, et Jay n'a rien a taper. La recherche
                libre reste dessous, toujours disponible — une suggestion ne
                doit jamais devenir un passage oblige. */}
            {candidats !== null && candidats.length > 0 && (
                <div style={styles.suggestions}>
                    {titreCandidats && <div style={styles.titreSuggestions}>{titreCandidats}</div>}
                    {candidats.map((c) => (
                        <button
                            key={`${c.id}-${c.numero_affiche ?? ''}`}
                            type="button"
                            onClick={() => { setSaisie(''); setResultats(null); surChoisir({ id: c.id, nom: c.nom }); }}
                            style={styles.resultat}
                        >
                            {c.nom}
                            {c.numero_affiche && (
                                <span style={styles.resultatSecondaire}> · commande {c.numero_affiche}</span>
                            )}
                        </button>
                    ))}
                </div>
            )}

            <input
                value={saisie}
                onChange={(e) => setSaisie(e.target.value)}
                placeholder={placeholder}
                style={styles.champ}
                autoFocus
            />

            {resultats !== null && (
                <div style={styles.resultats}>
                    {resultats.length === 0
                        ? <span style={styles.aucun}>Aucune fiche à ce nom.</span>
                        : resultats.slice(0, 8).map((c) => (
                            <button
                                key={c.id}
                                type="button"
                                onClick={() => { setSaisie(''); setResultats(null); surChoisir({ id: c.id, nom: c.nom }); }}
                                style={styles.resultat}
                            >
                                {c.nom}
                                {c.email && <span style={styles.resultatSecondaire}> · {c.email}</span>}
                            </button>
                        ))}
                </div>
            )}
        </div>
    );
}

const styles = {
    bloc: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 260 },
    choisi: { display: 'inline-flex', alignItems: 'center', gap: 6 },
    retirer: {
        font: `600 15px ${font}`, color: C.soft, background: 'transparent',
        border: 'none', cursor: 'pointer', padding: '0 4px', lineHeight: 1,
    },
    champ: {
        font: `14px ${font}`, color: C.ink, padding: '9px 11px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
        outlineColor: C.forest, width: '100%',
    },
    suggestions: {
        display: 'flex', flexDirection: 'column', gap: 2,
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.sage, padding: 6,
    },
    titreSuggestions: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.forestDark, fontWeight: 700, padding: '2px 6px 4px',
    },
    resultats: {
        display: 'flex', flexDirection: 'column', gap: 2,
        border: `1px solid ${C.line}`, borderRadius: 8,
        background: C.card, padding: 6, maxHeight: 240, overflowY: 'auto',
    },
    resultat: {
        font: `14px ${font}`, color: C.ink, background: 'transparent',
        border: 'none', borderRadius: 6, padding: '7px 8px', cursor: 'pointer',
        textAlign: 'left',
    },
    resultatSecondaire: { color: C.soft, fontSize: 13 },
    aucun: { font: `italic 13.5px ${font}`, color: C.soft, padding: '6px 8px' },
};
