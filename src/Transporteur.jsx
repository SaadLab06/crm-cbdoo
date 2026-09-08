// Onglet Transporteur — les colis NON LIVRES, tous transporteurs confondus.
//
// =====================================================================
// CE QUE CET ECRAN NE FAIT PAS, ET NE DOIT JAMAIS FAIRE.
//
// 1. AUCUN SEUIL DE RETARD, AUCUNE COULEUR D'ALERTE.
//    Pas de « en retard » en rouge au-dela de N jours. Un point relais et
//    une livraison a domicile n'ont pas le meme rythme ; un envoi du
//    vendredi soir n'a pas le meme sens qu'un envoi du mardi matin. Coder
//    un seuil, ce serait decider a la place de Jay — et se tromper la
//    moitie du temps, dans les deux sens : crier au loup sur un relais
//    normal, et rester muet sur un domicile qui traine.
//    L'ecran donne les faits — transporteur, age, dernier evenement — et
//    les range du plus ancien au plus recent. Jay descend la liste tant
//    qu'il juge que ca vaut la peine. C'est tout.
//
// 2. AUCUNE ECRITURE. Pas de bouton « marquer livre », pas de statut
//    modifiable. Les etats viennent des transporteurs par les workflows
//    n8n, et une modification a la main serait ecrasee a l'interrogation
//    suivante — une fausse promesse a l'ecran.
//
// 3. AUCUNE MENTION D'UNE AUTOMATISATION QUI N'EXISTE PAS. L'onglet
//    « Chronopost » du prototype promettait une gestion des litiges : elle
//    n'est pas reprise. Ici, on regarde des colis, on ne reclame rien.
// =====================================================================
//
// COLISSIMO N'A PAS LE MEME SUIVI, ET L'ECRAN LE DIT.
// Le plugin LPC n'a pas d'API : son etat vit dans commandes.statut
// ('lpc_transit'), il n'a donc ni code, ni libelle, ni horodatage
// d'evenement. Plutot que trois cases vides — que Jay lirait comme une
// panne du CRM —, la ligne porte une phrase qui dit pourquoi.
// Son numero de suivi, lui, EXISTE : le workflow de decouverte le copie
// dans commandes.tracking depuis le payload du webhook, et le serveur le
// remonte en COALESCE. Voir infra/n8n-colis-decouverte.md.

import { useCallback, useEffect, useState } from 'react';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { C, font, mono } from './palette.js';
import { lireColis, ecarterColis } from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire } from './composants.jsx';
import {
    dateHeure, ageDepuis, libelleTransporteur, libellePays, badgeFidelite,
} from './format.js';

export default function Transporteur({ surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [avecAnciens, setAvecAnciens] = useState(() => filtresMemorises('transporteur', { avecAnciens: false }).avecAnciens);
    const [erreurAction, setErreurAction] = useState(null);

    useEffect(() => { memoriserFiltres('transporteur', { avecAnciens }); }, [avecAnciens]);

    const charger = useCallback(async () => {
        try {
            const d = await lireColis(avecAnciens);
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [avecAnciens, surErreurDonnees]);

    /**
     * Barrer ou reactiver. PAS D'OPTIMISME — meme regle que la case
     * « traite » des Renvois : on recharge apres la reponse, y compris en
     * cas d'echec, pour que l'ecran revienne a l'etat REEL de la base.
     * Barrer optimiste puis echouer laisserait Jay croire qu'il a traite une
     * ligne qui reviendra demain.
     */
    async function basculerEcarte(commandeId, ecarte) {
        setErreurAction(null);
        try {
            await ecarterColis(commandeId, ecarte);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction('La ligne n’a pas pu être modifiée — réessayez.');
        }
        await charger();
    }

    useEffect(() => { charger(); }, [charger]);

    const colis = donnees?.colis ?? [];

    return (
        <Carte>
            <TitreSection
                titre="Colis en cours"
                droite={
                    <span style={styles.compte}>
                        {donnees ? `${colis.length} colis non livré${colis.length > 1 ? 's' : ''}` : null}
                    </span>
                }
            />

            {/* Ce que l'ecran montre, dit une fois, en haut. Sans cette
                phrase, un colis livre ce matin et absent de la liste se lit
                comme une donnee perdue. */}
            <p style={styles.chapeau}>
                Les colis expédiés qui ne sont pas encore arrivés. Un colis
                disparaît de cette liste dès que le transporteur le déclare
                livré. Triés du plus ancien départ au plus récent.
                {' '}Colissimo ne remonte que l’état de la commande, sans le
                détail des scans : ses lignes affichent « En acheminement »
                jusqu’à la livraison.
                {' '}Le pays de livraison est là pour que l’ancienneté ait un
                sens — trois jours n’ont pas la même valeur pour Lille et
                pour Barcelone. C’est à vous d’en juger : l’écran ne signale
                aucun retard.
            </p>

            {/* LA BASCULE DE L'AGE, ET RIEN D'AUTRE. Elle ne concerne PAS
                les lignes barrees, qui restent visibles en permanence, en
                bas de liste. Deux mecanismes independants : l'un cache ce
                qui est vieux, l'autre marque ce qui est traite. */}
            {donnees && (donnees.anciens_masques > 0 || avecAnciens) && (
                <BoutonSecondaire onClick={() => setAvecAnciens((v) => !v)}>
                    {avecAnciens
                        ? 'Masquer les colis de plus de 15 jours'
                        : `Voir aussi les colis de plus de 15 jours (${donnees.anciens_masques})`}
                </BoutonSecondaire>
            )}

            {erreurAction && <Vide>{erreurAction}</Vide>}

            {echec && (
                <Vide>Les colis n’ont pas pu être chargés — réessayez.</Vide>
            )}

            {!echec && donnees === null && <Vide>Chargement…</Vide>}

            {!echec && donnees !== null && colis.length === 0 && (
                <Vide>Aucun colis en attente de livraison.</Vide>
            )}

            {!echec && colis.length > 0 && (
                <div style={styles.debordement}>
                    <table style={styles.tableau}>
                        <thead>
                            <tr>
                                <Th>Client</Th>
                                <Th>Commande</Th>
                                <Th>Pays</Th>
                                <Th>Transporteur</Th>
                                <Th>N° suivi</Th>
                                <Th>Expédié le</Th>
                                <Th>Depuis</Th>
                                <Th>Dernier événement</Th>
                                <Th> </Th>
                            </tr>
                        </thead>
                        <tbody>
                            {colis.map((c) => (
                                <Ligne
                                    key={`${c.commande_id}-${c.transporteur}-${c.numero_suivi ?? ''}`}
                                    colis={c}
                                    surOuvrirFiche={surOuvrirFiche}
                                    surBasculerEcarte={basculerEcarte}
                                />
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {donnees?.tronque && (
                <p style={styles.tronque}>
                    Liste tronquée : seuls les {colis.length} premiers colis
                    sont affichés.
                </p>
            )}
        </Carte>
    );
}

function Ligne({ colis, surOuvrirFiche, surBasculerEcarte }) {
    const ecarte = colis.suivi_ecarte_le !== null && colis.suivi_ecarte_le !== undefined;
    const fidelite = badgeFidelite(colis.nb_commandes, colis.historique_complet);
    const sansSuiviDetaille = colis.transporteur === 'colissimo';
    // dernier_label est le libelle rendu par le transporteur ; dernier_code
    // est son code brut. On prefere le libelle, et on retombe sur le code
    // plutot que sur rien — un code inconnu reste plus informatif qu'un vide,
    // meme regle que statutCommande.
    const evenement = colis.dernier_label ?? colis.dernier_code;
    const age = ageDepuis(colis.expedie_le);

    return (
        /* BARRE, PAS MASQUE. La ligne reste lisible : si le colis rebouge,
           Jay le voit encore. Le trait et l'attenuation disent « je n'ai
           plus rien a faire ici », pas « ceci n'existe plus ».
           L'ordre du serveur les met en bas — le haut de l'ecran garde ce
           qui demande une action. */
        <tr style={ecarte ? styles.ligneEcartee : null}>
            <Td>
                {colis.client_id
                    ? <button
                        type="button"
                        style={styles.lien}
                        onClick={() => surOuvrirFiche(colis.client_id)}
                      >
                        {colis.client_nom}
                      </button>
                    /* Une commande peut avoir perdu son client (FK en
                       ON DELETE SET NULL). Le colis reste a suivre. */
                    : <span style={styles.absent}>Sans fiche</span>}
                {/* MEME REGLE QUE LA FICHE ET LA LISTE CLIENTS, MEME
                    FONCTION. Sous le nom plutot qu'en colonne : le tableau
                    en porte deja huit, et l'information tient en deux mots.
                    Aucun seuil de fidelite — le fait, pas le verdict. */}
                {colis.client_id && (
                    <div style={styles.fidelite}>
                        <Badge ton={fidelite.ton}>{fidelite.texte}</Badge>
                        {fidelite.precision && (
                            <span style={styles.absent}>{fidelite.precision}</span>
                        )}
                    </div>
                )}
            </Td>

            <Td style={styles.mono}>{colis.numero_affiche ?? colis.commande_id}</Td>

            {/* AFFICHE SUR TOUTES LES LIGNES, France comprise, ET SANS
                AUCUNE MISE EN VALEUR. Jay balaie la colonne et voit
                lui-meme ce qui part a l'etranger. Surligner l'etranger
                reviendrait a dire « ici, c'est normal que ce soit long » —
                donc a juger le delai a sa place, ce que cet ecran ne fait
                nulle part.
                C'est pourtant la colonne qui rend l'age lisible : trois
                jours pour Barcelone n'ont rien a voir avec trois jours
                pour Lille. Sans elle, « Depuis » ne veut rien dire. */}
            <Td>
                {libellePays(colis.pays)
                    ?? <span style={styles.absent}>pays inconnu</span>}
            </Td>

            <Td>
                <Badge>{libelleTransporteur(colis.transporteur)}</Badge>
                {/* L'etat n'est pas colore, et c'est voulu : 'anomalie' est un
                    FAIT rapporte par le transporteur, pas notre jugement sur
                    un delai. Le mettre en rouge reviendrait a alerter a la
                    place de Jay, ce que cet ecran ne fait jamais. */}
                {colis.etat !== 'en_cours' && (
                    <span style={styles.etat}>{colis.etat}</span>
                )}
            </Td>

            <Td style={styles.mono}>
                {colis.numero_suivi ?? <span style={styles.absent}>—</span>}
            </Td>

            <Td>
                {colis.expedie_le
                    ? dateHeure(colis.expedie_le)
                    /* evenements_woo est purge a 30 jours : la date de depart
                       d'un colis parti il y a plus d'un mois n'existe plus.
                       On le dit, plutot que d'afficher une case vide ou une
                       date approchee presentee comme exacte. */
                    : <span style={styles.absent}>date perdue (plus de 30 jours)</span>}
            </Td>

            <Td style={styles.age}>{age ?? '—'}</Td>

            <Td>
                {sansSuiviDetaille
                    /* « En acheminement » et non « suivi non detaille » :
                       Jay lit un ETAT, pas une limite technique du plugin.
                       L'explication reste dans la phrase d'introduction, ou
                       elle se lit une fois au lieu d'une fois par ligne. */
                    ? <span style={styles.absent}>En acheminement</span>
                    : evenement
                        ? <>
                            <div>{evenement}</div>
                            {colis.dernier_evenement_le && (
                                <div style={styles.quand}>
                                    {dateHeure(colis.dernier_evenement_le)}
                                </div>
                            )}
                          </>
                        : <span style={styles.absent}>
                            Aucun scan du transporteur pour l’instant
                          </span>}
            </Td>

            {/* UN CLIC, SANS CONFIRMATION, ET C'EST CONFORME A LA REGLE.
                « Ce qui peut detruire demande un geste explicite » : barrer
                ne detruit rien. La ligne reste, la donnee reste, le meme
                bouton revient en arriere. Demander une confirmation ici
                userait le geste et rendrait suspects ceux qui en meritent
                une. */}
            <Td>
                <BoutonSecondaire
                    onClick={() => surBasculerEcarte(colis.commande_id, !ecarte)}
                    title={ecarte
                        ? 'Remettre cette ligne dans les colis à suivre'
                        : 'Barrer : plus rien à faire sur ce colis'}
                >
                    {ecarte ? 'Réactiver' : 'Barrer'}
                </BoutonSecondaire>
            </Td>
        </tr>
    );
}

const styles = {
    // BARRE ET ATTENUE, pas masque. Le trait traverse la ligne entiere ;
    // l'opacite la fait reculer sans la rendre illisible — Jay doit pouvoir
    // la relire d'un coup d'oeil si le colis rebouge.
    ligneEcartee: { textDecoration: 'line-through', opacity: 0.5 },
    // Sous le nom, comme dans l'onglet Clients : une precision sur la
    // ligne, pas une colonne de plus.
    fidelite: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 },
    compte: { font: `600 13px ${font}`, color: C.soft },
    chapeau: {
        margin: '0 0 18px', font: `400 14px ${font}`, color: C.soft,
        maxWidth: 720, lineHeight: 1.5,
    },
    debordement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    mono: { font: `500 13px ${mono}` },
    // L'age est la colonne que Jay balaie du regard : un peu plus lisible
    // que le reste, sans etre une alerte.
    age: { font: `600 14px ${font}`, whiteSpace: 'nowrap' },
    quand: { font: `400 12px ${font}`, color: C.soft, marginTop: 2 },
    etat: { font: `600 12px ${font}`, color: C.soft, marginLeft: 8 },
    absent: { font: `400 13px ${font}`, color: C.soft, fontStyle: 'italic' },
    lien: {
        background: 'none', border: 0, padding: 0, cursor: 'pointer',
        font: `600 14px ${font}`, color: C.forest, textAlign: 'left',
    },
    tronque: { margin: '14px 0 0', font: `400 13px ${font}`, color: C.soft },
};
