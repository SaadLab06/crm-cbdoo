// La file du jour — ecran d'ACCUEIL de Jay.
//
// =====================================================================
// LE NOM EST TROMPEUR, ET IL VIENT DU CAHIER DES CHARGES.
//
// CETTE FILE N'EST PAS QUOTIDIENNE. Elle affiche TOUTES les taches
// `a_faire`, sans aucun filtre de date : une tache non faite reste affichee
// jusqu'a ce qu'on la coche, qu'elle date d'aujourd'hui ou du mois dernier.
// C'est voulu — une promesse non tenue ne s'efface pas a minuit.
//
// SEULE la section « Fait aujourd'hui » est quotidienne, bornee a minuit
// HEURE DE PARIS cote serveur. Elle se vide donc chaque nuit, pas la file.
//
// Ne pas « corriger » l'un pour le faire ressembler a l'autre : ce sont deux
// intentions differentes qui partagent un ecran.
// =====================================================================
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
// DEUX GESTES DISTINCTS SUR CHAQUE LIGNE :
//   - un clic sur la CARTE ouvre la fiche ;
//   - un clic sur la CASE coche la tache.
// La case arrete la propagation, sinon cocher ouvrirait aussi la fiche.
//
// L'objection au fait de clore depuis la file — on risque de cocher avant
// d'avoir appele — tombe grace au BARRE : la tache cochee ne disparait pas,
// elle passe sous « Fait aujourd'hui », decochable d'un clic sans quitter
// l'ecran. Voir sa journee avancer vaut mieux que voir des lignes
// s'evanouir, et une erreur reparable sur place n'est plus une erreur.

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireFileDuJour, modifierTache } from './api.js';
import { Badge, Carte, TitreSection, Vide, BoutonSecondaire } from './composants.jsx';
import FormulaireTache from './FormulaireTache.jsx';
import { telephoneLisible, dateCourte, dateHeure, prioriteTache, detailTache } from './format.js';

export default function FileDuJour({ surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [echecBascule, setEchecBascule] = useState(null);
    const [formulaire, setFormulaire] = useState(false);

    const charger = useCallback(async () => {
        try {
            const d = await lireFileDuJour();
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [surErreurDonnees]);

    // Rechargement a chaque montage. Accueil.jsx demonte cet ecran quand une
    // fiche s'ouvre : revenir le remonte, donc le rafraichit. Une tache close
    // sur la fiche ne peut pas reapparaitre ici.
    useEffect(() => { charger(); }, [charger]);

    /**
     * Coche ou decoche. On ne deplace la ligne QU'APRES confirmation du
     * serveur : cocher optimiste puis echouer laisserait Jay croire une tache
     * close alors qu'elle est toujours due.
     */
    async function basculer(tache, statut) {
        setEchecBascule(null);
        try {
            const { tache: maj } = await modifierTache(tache.id, statut);
            setDonnees((d) => {
                const ouvertes = d.taches.filter((t) => t.id !== tache.id);
                const faites = d.taches_faites.filter((t) => t.id !== tache.id);
                const fusion = { ...tache, ...maj };
                return statut === 'fait'
                    ? { ...d, taches: ouvertes, taches_faites: [fusion, ...faites] }
                    : { ...d, taches: [...ouvertes, fusion], taches_faites: faites };
            });
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchecBascule(statut === 'fait'
                ? 'La tâche n’a pas pu être marquée comme faite.'
                : 'La tâche n’a pas pu être rouverte.');
        }
    }

    // Le compteur ne compte QUE les taches a faire : ce qui est fait n'est
    // plus « a traiter », meme si la ligne reste affichee.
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
            {/* Creneau droit du titre : l'action de l'ecran, et elle seule.
                Voir la regle sur TitreSection dans composants.jsx. */}
            <TitreSection
                titre={titre}
                droite={!formulaire && (
                    <BoutonSecondaire onClick={() => setFormulaire(true)}>
                        + Ajouter une tâche
                    </BoutonSecondaire>
                )}
            />

            {formulaire && (
                <FormulaireTache
                    client={null}
                    surOuvrirFiche={surOuvrirFiche}
                    surAnnuler={() => setFormulaire(false)}
                    surErreurDonnees={surErreurDonnees}
                    surCreee={() => {
                        setFormulaire(false);
                        // On RECHARGE au lieu d'inserer la reponse dans la
                        // liste. POST /api/taches rend la ligne `taches`
                        // brute : ni le nom du client, ni sa ville, ni le
                        // compteur d'appels manques, tous calcules par la
                        // requete de la file. Fabriquer un objet partiel
                        // afficherait une ligne incomplete jusqu'au prochain
                        // chargement — un rechargement coute une requete et
                        // rend l'ecran exact.
                        charger();
                    }}
                />
            )}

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
                    {echecBascule && (
                        <Carte style={styles.alerte}>{echecBascule}</Carte>
                    )}

                    {donnees.taches.length === 0
                        ? <Carte><Vide>Rien à rappeler.</Vide></Carte>
                        : donnees.taches.map((t) => (
                            <LigneTache
                                key={t.id}
                                tache={t}
                                faite={false}
                                surBasculer={() => basculer(t, 'fait')}
                                surOuvrir={t.client_id ? () => surOuvrirFiche(t.client_id) : null}
                            />
                        ))}

                    {(donnees.taches_faites ?? []).length > 0 && (
                        <>
                            <div style={styles.titreFaites}>Fait aujourd’hui</div>
                            {donnees.taches_faites.map((t) => (
                                <LigneTache
                                    key={t.id}
                                    tache={t}
                                    faite
                                    surBasculer={() => basculer(t, 'a_faire')}
                                    surOuvrir={t.client_id ? () => surOuvrirFiche(t.client_id) : null}
                                />
                            ))}
                        </>
                    )}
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

function LigneTache({ tache, faite, surBasculer, surOuvrir }) {
    const priorite = prioriteTache(tache.priorite);
    const tel = telephoneLisible(tache.numero);
    const cliquable = surOuvrir !== null;

    return (
        <Carte
            style={{
                ...styles.ligne,
                ...(cliquable ? styles.cliquable : styles.orpheline),
                ...(faite ? styles.ligneFaite : null),
            }}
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
          <div style={styles.corps}>
            {/* stopPropagation : sans lui, cocher declencherait AUSSI le clic
                de la carte et ouvrirait la fiche dans le meme geste. */}
            <input
                type="checkbox"
                checked={faite}
                onChange={surBasculer}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                style={styles.case}
                aria-label={faite ? 'Rouvrir la tâche' : 'Marquer la tâche comme faite'}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
            <div style={styles.ligneHaut}>
                {tache.client_nom && (
                    <span style={{ ...styles.nom, ...(faite ? styles.barre : null) }}>
                        {tache.client_nom}
                    </span>
                )}
                {!faite && <Badge ton={priorite.ton}>{priorite.texte}</Badge>}

                {/* A PARTIR DE 2 SEULEMENT. « 1 appel manqué » est le cas
                    normal : l'afficher partout noierait l'exception. Au-dela,
                    la personne a insiste, et c'est la seule information qui
                    distingue vraiment les lignes — elles ont toutes la meme
                    priorite. C'est aussi le critere de tri, apres priorite. */}
                {!faite && tache.nb_appels_manques >= 2 && (
                    <Badge ton="red">{tache.nb_appels_manques} appels manqués</Badge>
                )}

                {!cliquable && <Badge ton="amber">Aucune fiche client</Badge>}
            </div>

            {/* LE NUMERO EST L'ELEMENT DOMINANT DE LA LIGNE, forme reprise du
                prototype : chasse fixe, 19 px, gras. C'est ce que Jay va
                composer — la seule information de la carte dont il a besoin
                les yeux sur son telephone plutot que sur l'ecran. Il est donc
                en gros pour toutes les lignes, avec fiche ou non. */}
            <div style={{ ...styles.telephone, ...(faite ? styles.barre : null) }}>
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
                    faite && tache.fait_le
                        ? `fait à ${dateHeure(tache.fait_le).slice(-5)}`
                        : `depuis le ${dateCourte(tache.cree_le)}`,
                ]
                    .filter(Boolean)
                    .map((morceau, i) => (
                        <span key={i}>{i > 0 && '· '}{morceau}</span>
                    ))}
            </div>

            {/* Meme traitement que la commande orpheline de la recherche :
                la ligne existe, on montre ce que la base sait plutot que rien,
                et on dit pourquoi rien ne s'ouvre au clic. */}
            {!cliquable && !faite && (
                <div style={styles.noteOrpheline}>
                    Ce numéro n’est rattaché à aucune fiche. Les informations
                    ci-dessus sont tout ce que la base contient à son sujet.
                </div>
            )}
            </div>
          </div>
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
    ligneFaite: { opacity: 0.55, borderColor: C.line },
    corps: { display: 'flex', gap: 14, alignItems: 'flex-start' },
    case: { marginTop: 3, width: 17, height: 17, accentColor: C.forest, cursor: 'pointer', flex: '0 0 auto' },
    barre: { textDecoration: 'line-through' },
    titreFaites: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700, margin: '22px 2px 10px',
    },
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
