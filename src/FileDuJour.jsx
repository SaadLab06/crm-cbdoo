// La file du jour — ecran d'ACCUEIL de Jay.
//
// =====================================================================
// CE QUE CET ECRAN DOIT REUSSIR, ET OU IL PEUT MENTIR
//
// Une file vide est une bonne nouvelle. Une file vide parce que le telephone
// ne parle plus au serveur est une panne. LES DEUX PRODUISENT LE MEME ECRAN
// SEREIN — et c'est le seul vrai danger de cet ecran : Jay lit « rien a
// rappeler », et rentre chez lui pendant que des appels manques ne remontent
// plus depuis trois jours.
//
// D'ou trois etats STRICTEMENT distincts, jamais interchangeables :
//   - chargement          -> on ne sait pas encore
//   - donnees indisponibles -> on ne PEUT pas savoir  (jamais « rien a faire »)
//   - file vide + preuve de vie -> il n'y a vraiment rien a faire
//
// C'est la regle posee au livrable 7 — « pas de donnees » ne doit jamais
// ressembler a « donnees indisponibles » — appliquee la ou elle coute le plus
// cher.
// =====================================================================
//
// ON N'AGIT PAS DEPUIS CETTE LISTE. Un clic ouvre la fiche, il ne clot rien.
// Entre le clic et la cloture, il y a un appel telephonique : Jay doit
// d'abord savoir POURQUOI il rappelle — quelle commande, ce qui s'est dit,
// ce qu'il faut eviter de dire — puis appeler, puis seulement clore. Un
// bouton « Fait » ici inviterait a clore au moment ou l'on planifie, pas au
// moment ou l'on a tenu la promesse.

import { useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireFileDuJour } from './api.js';
import { Badge, Carte, TitreSection, Vide } from './composants.jsx';
import { telephoneLisible, dateCourte, dateHeure, prioriteTache, detailTache } from './format.js';

export default function FileDuJour({ surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);

    // Rechargement a chaque montage. Accueil.jsx demonte cet ecran quand une
    // fiche s'ouvre : revenir le remonte, donc le rafraichit. Une tache close
    // sur la fiche ne peut pas reapparaitre ici.
    useEffect(() => {
        let vivant = true;
        lireFileDuJour()
            .then((d) => { if (vivant) { setDonnees(d); setEchec(false); } })
            .catch((err) => {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                setEchec(true);
            });
        return () => { vivant = false; };
    }, [surErreurDonnees]);

    const nombre = donnees?.taches.length;
    const titre = (echec || donnees === null)
        ? 'File du jour'
        : nombre === 0
            ? 'File du jour — rien à traiter'
            : `File du jour — ${nombre} tâche${nombre > 1 ? 's' : ''} à traiter`;

    return (
        <div style={styles.page}>
            {/* Le compteur n'apparait QUE lorsque le nombre est connu. Ecrire
                « rien a traiter » pendant un chargement ou un echec serait
                exactement le mensonge que cet ecran doit eviter : Jay lirait
                qu'il n'a rien a faire alors qu'on n'en sait rien. */}
            <TitreSection titre={titre} />

            {echec && (
                <Carte style={styles.alerte}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Impossible de savoir ce qu’il y a à faire. Ce n’est pas une
                    liste vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && donnees === null && (
                <div style={styles.attente}>Chargement…</div>
            )}

            {!echec && donnees !== null && (
                <>
                    <EtatTasker tasker={donnees.tasker} />
                    {donnees.taches.length === 0
                        ? <Carte><Vide>Rien à rappeler.</Vide></Carte>
                        : donnees.taches.map((t) => (
                            <LigneTache
                                key={t.id}
                                tache={t}
                                surOuvrir={t.client_id ? () => surOuvrirFiche(t.client_id) : null}
                            />
                        ))}
                    {donnees.tronque && (
                        <div style={styles.note}>Liste tronquée : toutes les tâches ne sont pas affichées.</div>
                    )}
                </>
            )}
        </div>
    );
}

/**
 * Preuve de vie du canal Tasker.
 *
 * Affiche en permanence — pas seulement en cas de panne. Une file vide sans
 * cette ligne ne prouve rien ; avec elle, « dernier appel reçu il y a 12
 * minutes » dit que la chaine fonctionne.
 *
 * L'alerte, elle, ne se declenche que pendant les heures ouvrees. La nuit, le
 * silence est normal : alerter en permanence apprendrait a ignorer l'alerte,
 * et elle ne servirait plus le jour ou elle compte.
 */
function EtatTasker({ tasker }) {
    const quand = tasker?.dernier_evenement;

    if (tasker?.silence_anormal) {
        return (
            <Carte style={styles.panne}>
                <strong>Le téléphone ne transmet plus rien depuis plus de deux heures.</strong>
                <div style={styles.panneDetail}>
                    {quand
                        ? <>Dernier événement reçu le {dateHeure(quand)}. Les appels manqués
                           n’arrivent probablement plus : cette liste peut être incomplète.</>
                        : <>Aucun événement n’a jamais été reçu. Cette liste ne peut pas être fiable.</>}
                </div>
            </Carte>
        );
    }

    return (
        <div style={styles.viePaisible}>
            {quand
                ? <>Dernier appel reçu le {dateHeure(quand)}.</>
                : <>Aucun appel reçu à ce jour.</>}
            {!tasker?.fenetre_ouverte && <> Hors des heures d’ouverture.</>}
        </div>
    );
}

function LigneTache({ tache, surOuvrir }) {
    const priorite = prioriteTache(tache.priorite);
    const tel = telephoneLisible(tache.numero);
    const cliquable = surOuvrir !== null;

    return (
        <Carte
            style={{ ...styles.ligne, ...(cliquable ? styles.cliquable : styles.orpheline) }}
            {...(cliquable
                ? {
                    onClick: surOuvrir,
                    role: 'button',
                    tabIndex: 0,
                    onKeyDown: (e) => {
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); surOuvrir(); }
                    },
                }
                : {})}
        >
            <div style={styles.ligneHaut}>
                {tache.client_nom && <span style={styles.nom}>{tache.client_nom}</span>}
                <Badge ton={priorite.ton}>{priorite.texte}</Badge>

                {/* A PARTIR DE 2 SEULEMENT. « 1 appel manqué » est le cas
                    normal : l'afficher partout noierait l'exception. Au-dela,
                    la personne a insiste, et c'est la seule information qui
                    distingue vraiment les lignes — elles ont toutes la meme
                    priorite. C'est aussi le critere de tri, apres priorite. */}
                {tache.nb_appels_manques >= 2 && (
                    <Badge ton="red">{tache.nb_appels_manques} appels manqués</Badge>
                )}

                {!cliquable && <Badge ton="amber">Aucune fiche client</Badge>}
            </div>

            {/* LE NUMERO EST L'ELEMENT DOMINANT DE LA LIGNE, forme reprise du
                prototype : chasse fixe, 19 px, gras. C'est ce que Jay va
                composer — la seule information de la carte dont il a besoin
                les yeux sur son telephone plutot que sur l'ecran. Il est donc
                en gros pour toutes les lignes, avec fiche ou non. */}
            <div style={styles.telephone}>
                <span aria-hidden="true">📞</span> {tel ?? 'numéro inconnu'}
            </div>

            {/* Les separateurs sont poses ENTRE les morceaux presents, jamais
                devant chacun : ecrire « · {x} » sur chaque element fait
                apparaitre une puce orpheline en tete de ligne des que le
                premier morceau est absent. */}
            <div style={styles.ligneBas}>
                {[
                    tache.client_ville,
                    detailTache(tache.detail, Boolean(tache.client_id)),
                    `depuis le ${dateCourte(tache.cree_le)}`,
                ]
                    .filter(Boolean)
                    .map((morceau, i) => (
                        <span key={i}>{i > 0 && '· '}{morceau}</span>
                    ))}
            </div>

            {/* Meme traitement que la commande orpheline de la recherche :
                la ligne existe, on montre ce que la base sait plutot que rien,
                et on dit pourquoi rien ne s'ouvre au clic. */}
            {!cliquable && (
                <div style={styles.noteOrpheline}>
                    Ce numéro n’est rattaché à aucune fiche. Les informations
                    ci-dessus sont tout ce que la base contient à son sujet.
                </div>
            )}
        </Carte>
    );
}

const styles = {
    page: { maxWidth: 900, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    alerte: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    panne: { padding: '14px 16px', marginBottom: 14, background: C.redBg, borderColor: '#EBC7C1', color: C.red, fontSize: 14 },
    panneDetail: { marginTop: 5, fontSize: 13.5 },
    viePaisible: { fontSize: 13, color: C.soft, margin: '0 2px 14px' },
    ligne: { padding: '14px 16px', marginBottom: 10 },
    cliquable: { cursor: 'pointer' },
    orpheline: { borderColor: '#E8D3AE' },
    ligneHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    nom: { fontWeight: 700, fontSize: 16, color: C.ink },
    telephone: {
        font: `700 19px ${mono}`, letterSpacing: '0.02em',
        color: C.ink, marginTop: 8,
    },
    ligneBas: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, fontSize: 13.5, color: C.soft },
    noteOrpheline: { marginTop: 10, fontSize: 12.5, color: C.amber },
    note: { marginTop: 12, fontSize: 13, color: C.soft },
};
