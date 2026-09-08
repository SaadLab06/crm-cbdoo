// Memoire des ecrans de liste — filtres et position, retrouves au retour.
//
// =====================================================================
// POURQUOI UN STORE DE MODULE ET PAS UN ETAT REACT
//
// Les ecrans de liste sont DEMONTES des qu'une fiche s'ouvre. C'est une
// decision deliberee d'Accueil.jsx — « rendu conditionnel et non masquage » —
// et c'est elle qui garantit qu'une tache close depuis une fiche ne
// reapparait pas dans la file au retour, sans une ligne de synchronisation.
// NE LA DEFAIS PAS pour resoudre un probleme de memoire : c'est le
// rechargement qui a raison, c'est la memoire qui doit s'y plier.
//
// Un etat porte par l'ecran mourrait donc avec lui. Le remonter dans Accueil
// obligerait a faire descendre deux props de plus dans dix composants. Une
// Map de module survit aux demontages, ne traverse rien, et se lit d'un coup
// d'oeil un dimanche dans six mois.
//
// ELLE NE MEMORISE JAMAIS DE DONNEES, seulement ce que Jay avait TAPE et un
// repere de position. Au retour, l'ecran REFAIT sa requete. On restaure la
// question, jamais la reponse — c'est exactement ce qui rend cette memoire
// compatible avec le rechargement voulu.
// =====================================================================

import { useEffect, useRef } from 'react';

const memoire = new Map();

function lire(cle) {
    return memoire.get(cle) ?? {};
}

function ecrire(cle, champs) {
    memoire.set(cle, { ...lire(cle), ...champs });
}

/**
 * Les filtres memorises pour cet ecran, fusionnes sur les valeurs par defaut.
 * A appeler dans l'initialiseur d'un useState :
 *
 *     const [saisie, setSaisie] = useState(() => filtresMemorises('clients', { saisie: '' }).saisie);
 */
export function filtresMemorises(cle, defauts) {
    return { ...defauts, ...(lire(cle).filtres ?? {}) };
}

/** Enregistre les filtres courants. Appele a chaque changement, c'est bon marche. */
export function memoriserFiltres(cle, filtres) {
    ecrire(cle, { filtres: { ...(lire(cle).filtres ?? {}), ...filtres } });
}

/**
 * Enregistre la ligne d'ou l'on part, AVANT d'ouvrir l'ecran suivant.
 *
 * `rang` est l'index de la ligne dans la liste affichee. Il compte autant que
 * l'identifiant : voir useRetourEnPlace, cas 2.
 */
export function memoriserDepart(cle, ancre, rang) {
    ecrire(cle, {
        depart: { ancre: String(ancre), rang, scroll: window.scrollY },
    });
}

/**
 * A etaler sur l'element d'une ligne pour que le retour sache la retrouver :
 *
 *     <tr {...ancrage('clients', c.id)}>
 */
export function ancrage(cle, id) {
    return { 'data-ancre': `${cle}:${id}` };
}

/**
 * Repose l'ecran la ou Jay l'avait laisse.
 *
 * `ids` : les identifiants des lignes DANS L'ORDRE AFFICHE, ou null tant que
 * les donnees ne sont pas chargees. La restauration n'a lieu qu'une fois, au
 * premier rendu qui porte des donnees.
 */
export function useRetourEnPlace(cle, ids) {
    const fait = useRef(false);

    useEffect(() => {
        if (fait.current || ids === null || ids === undefined) return;
        fait.current = true;

        const { depart } = lire(cle);
        if (!depart) return;
        // Consomme : revenir une fois repositionne, ce n'est plus un retour.
        ecrire(cle, { depart: null });

        const rangs = ids.map(String);

        // 1. La ligne d'ou l'on est parti est toujours la.
        let vise = rangs.indexOf(depart.ancre);

        // 2. Elle a disparu. C'EST LE CAS COURANT DE LA FILE DU JOUR : clore
        //    une tache depuis la fiche la retire de la liste. Jay enchaine
        //    quinze fiches par jour, il doit retomber sur CELLE QUI A PRIS SA
        //    PLACE — la tache suivante, au meme rang. Une position en pixels
        //    viserait une ligne au hasard maintenant que la liste a raccourci,
        //    et le ferait remonter chercher ou il en etait a chaque retour.
        if (vise < 0 && depart.rang != null && rangs.length > 0) {
            vise = Math.min(depart.rang, rangs.length - 1);
        }

        // 3. Aucune identite de ligne exploitable — ecrans sans lignes, ou
        //    liste devenue vide. Dernier recours seulement.
        if (vise < 0) {
            if (depart.scroll) window.scrollTo(0, depart.scroll);
            return;
        }

        const cible = document.querySelector(
            `[data-ancre="${CSS.escape(`${cle}:${rangs[vise]}`)}"]`,
        );
        if (cible) cible.scrollIntoView({ block: 'center' });
        else if (depart.scroll) window.scrollTo(0, depart.scroll);
    }, [cle, ids]);
}

// =====================================================================
// L'ANCRAGE DE LA RACINE DANS L'HISTORIQUE DU NAVIGATEUR
//
// Une entree SENTINELLE est posee SOUS la racine de l'appli. Sans elle, un
// retour demande depuis la racine ferait quitter la page avant qu'une seule
// ligne de notre code ne tourne : rien a intercepter, rien a refuser.
//
// LE DRAPEAU DE MODULE N'EST PAS UNE PRECAUTION DECORATIVE. React est monte
// en <StrictMode> (voir main.jsx) : en developpement, tout effet est joue,
// nettoye, puis rejoue. Sans ce garde, le second passage remplacerait la
// racine par une deuxieme sentinelle et il faudrait alors trois retours pour
// sortir au lieu de deux — un comportement qui ne se reproduit qu'en dev,
// donc le genre de piege qu'on debogue longtemps.
//
// Un `let` de module est exactement le bon discriminant : il survit au
// double-montage de StrictMode, et il meurt au rechargement de la page, ou
// la sentinelle doit bel et bien etre reposee.
// =====================================================================
let racineInstallee = false;

export function installerRacine() {
    if (racineInstallee) return;
    racineInstallee = true;
    window.history.replaceState({ crm: 'sentinelle' }, '');
    window.history.pushState({ crm: 'ecran', profondeur: 1 }, '');
}
