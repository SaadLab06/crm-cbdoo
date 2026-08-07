// Le pouls — « est-ce qu'il y a du neuf ? », interrogé en fond.
//
// =====================================================================
// CE FICHIER NE RAFRAICHIT RIEN. Il rapporte, il ne remplace pas.
//
// Aucun écran ne se met à jour tout seul. Le pouls sert uniquement à
// COMPARER : chaque écran confronte ce qu'il affiche à ce que le serveur
// annonce, et allume un bandeau. La liste ne bouge que sur un clic de Jay.
// =====================================================================
//
// POURQUOI ICI ET PAS DANS L'ECRAN. Un sondage posé dans FileDuJour mourrait
// à chaque ouverture de fiche — Accueil démonte l'écran — et repartirait au
// retour, décalé. Accueil, lui, ne se démonte jamais : un seul battement pour
// toute l'appli, quel que soit l'onglet regardé.

import { useCallback, useEffect, useRef, useState } from 'react';
import { lirePouls } from './api.js';

// 60 s. En dessous de 30 s le gain est imperceptible : le délai de référence
// du métier est déjà de 2 minutes côté Tasker, et on doublerait la facture
// pour rien.
const INTERVALLE = 60_000;

/**
 * Rend `{ pouls, battre }` : le dernier pouls connu — null tant qu'aucun n'est
 * arrivé — et de quoi en réclamer un tout de suite.
 *
 * POURQUOI `battre` EST EXPOSE, et ce n'est pas du confort.
 * Les écrans comparent le pouls à CE QU'ILS AFFICHENT. Quand Jay coche une
 * case, l'affichage change à l'instant même, alors que le pouls peut avoir
 * jusqu'à 60 secondes de retard : la file montrerait 14 tâches quand le
 * dernier pouls en annonce encore 15, et le bandeau dirait « 1 tâche de plus »
 * pour la tâche que Jay vient de fermer. Le geste de Jay doit donc rebattre le
 * pouls, sinon il s'annonce lui-même.
 * Coût réel : une requête de 200 octets par case cochée, une vingtaine par
 * jour.
 *
 * TROIS REGLES, et chacune a coûté une décision :
 *
 * 1. EN PAUSE QUAND L'ONGLET N'EST PAS VISIBLE. Jay passe ses journées entre
 *    l'appli, WooCommerce et sa boîte mail. Sonder un onglet que personne ne
 *    regarde, c'est la moitié des requêtes de la journée pour rien.
 *
 * 2. TIR IMMEDIAT AU RETOUR. C'est l'instant précis où Jay veut savoir ce
 *    qu'il a manqué. Attendre le prochain battement lui montrerait un écran
 *    périmé au seul moment où il le regarde vraiment.
 *
 * 3. UN ECHEC NE CHANGE RIEN. On garde le dernier pouls connu plutôt que de
 *    le remettre à zéro : un bandeau faux vaut moins que pas de bandeau. Et
 *    la base injoignable est déjà dite par le bandeau de dégradation.
 */
export function usePouls() {
    const [pouls, setPouls] = useState(null);

    const vivant = useRef(true);
    // Une session expirée arrête le sondage DEFINITIVEMENT, sans relancer :
    // sinon on rejouerait un 401 toutes les 60 secondes jusqu'au soir.
    const arrete = useRef(false);

    const battre = useCallback(async () => {
        if (arrete.current || document.visibilityState !== 'visible') return;
        try {
            const p = await lirePouls();
            if (vivant.current) setPouls(p);
        } catch (err) {
            // UN SONDAGE DE FOND NE DECONNECTE PAS JAY.
            // Partout ailleurs, une SessionExpiree renvoie a l'ecran de
            // connexion — c'est le bon geste quand Jay vient de cliquer. Ici,
            // personne n'a rien demande : detruire l'ecran, et avec lui un SMS
            // a moitie ecrit, sur une minuterie de fond serait exactement le
            // « ca bouge tout seul » qu'on refuse. On se tait, et la prochaine
            // action reelle de Jay fera remonter l'expiration par le chemin
            // normal.
            if (err.name === 'SessionExpiree') arrete.current = true;
        }
    }, []);

    useEffect(() => {
        vivant.current = true;
        let minuteur = null;

        // Chaînage par setTimeout et non setInterval : si un battement traîne,
        // le suivant ne s'empile pas derrière — il part APRES.
        function programmer() {
            clearTimeout(minuteur);
            minuteur = setTimeout(async () => {
                await battre();
                if (vivant.current) programmer();
            }, INTERVALLE);
        }

        function surVisibilite() {
            if (document.visibilityState === 'visible') { battre(); programmer(); }
            else clearTimeout(minuteur);
        }

        battre();
        programmer();
        document.addEventListener('visibilitychange', surVisibilite);

        return () => {
            vivant.current = false;
            clearTimeout(minuteur);
            document.removeEventListener('visibilitychange', surVisibilite);
        };
    }, [battre]);

    return { pouls, battre };
}

/**
 * `a` est-il strictement plus récent que `b` ? Tolère les nuls des deux côtés.
 *
 * LA COMPARAISON EST STRICTE ET ORIENTEE, ce n'est pas une inégalité. Une date
 * maximale qui RECULE veut dire qu'une tâche a été close — pas qu'il y a du
 * neuf. Avec un simple `!==`, Jay qui coche la tâche la plus récente ferait
 * reculer le maximum côté serveur et déclencherait un bandeau annonçant son
 * propre geste.
 */
export function plusRecent(a, b) {
    if (a === null || a === undefined) return false;
    if (b === null || b === undefined) return true;
    return Date.parse(a) > Date.parse(b);
}
