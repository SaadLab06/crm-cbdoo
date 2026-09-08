// Onglet Avis — les avis clients des trois sources, et leur rattachement.
//
// =====================================================================
// FORME REPRISE DU PROTOTYPE, avec UNE difference voulue.
//
// reference/crm_sav_cbdoo_prototype.jsx, onglet Avis : cartes, etoiles
// colorees (vert a partir de 4, ambre a 3, rouge en dessous), badge de
// source, date, texte, badge de rattachement a droite. Tout est repris.
//
// LA DIFFERENCE : le badge ambre « Client non identifie — a rattacher » du
// prototype est un BOUTON. C'etait un constat, ca devient un geste : il
// ouvre la meme liste deroulante de clients que les autres formulaires
// (src/SelecteurClient.jsx, extrait pour l'occasion), Jay choisit la fiche,
// le badge passe au vert.
//
// LE BADGE DE TETE DIT LA VERITE. Le prototype affichait « Verification auto
// des nouveaux avis -> rattachement fiche », ce qui promettait un
// rattachement automatique. Il n'existe pas et ne peut pas exister : aucune
// des trois sources ne donne l'e-mail ni le numero de commande, et le nom
// qu'elles donnent est un NOM D'AFFICHAGE — « Jean.louis M. » chez Avis
// Garantis, un pseudo (« Tioneb ») aussi souvent qu'un vrai nom chez
// Trustpilot, le nom du compte Google chez Google. Ca ne designe personne
// de facon sure.
// La collecte est automatique, le rattachement est manuel : c'est ce que le
// badge dit maintenant. Meme refus de fausse promesse que le SourceTag
// « API transporteurs » des Retours et le « alimente depuis le Sheet » des
// Renvois.
// =====================================================================
//
// CE QUE L'ECRAN NE FERA PAS : repondre a un avis. Les reponses deja
// publiees s'affichent — Avis Garantis en porte sur 342 des avis releves,
// texte gabarit signe CBDOO — mais ecrire une reponse depuis le CRM
// demanderait une API en ecriture chez chaque source. Rien ici ne le laisse
// croire.

import { useCallback, useEffect, useState } from 'react';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { C, font } from './palette.js';
import { lireAvis, lireCandidatsAvis, rattacherAvis, releverAvis } from './api.js';
import { Badge, Carte, TitreSection, Vide, BoutonSecondaire } from './composants.jsx';
import { dateCourte, sourceAvis, etoilesAvis, couleurNoteAvis } from './format.js';
import SelecteurClient from './SelecteurClient.jsx';

const FILTRES = [
    { valeur: 'tous', libelle: 'Tous' },
    // « A traiter » = tout ce qui n'est pas 5 etoiles, 4 compris. C'est le
    // meme perimetre que la creation de taches, et c'est voulu : l'ecran et
    // la file du jour doivent parler du meme ensemble.
    { valeur: 'a_traiter', libelle: 'Notes < 5' },
    { valeur: 'a_rattacher', libelle: 'À rattacher' },
];

export default function Avis({ surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const memoire = filtresMemorises('avis', { saisie: '', filtre: 'tous' });
    const [saisie, setSaisie] = useState(memoire.saisie);
    const [filtre, setFiltre] = useState(memoire.filtre);
    // L'avis dont le selecteur de fiche est ouvert. UN SEUL a la fois.
    const [enRattachement, setEnRattachement] = useState(null);
    const [erreurAction, setErreurAction] = useState(null);

    useEffect(() => { memoriserFiltres('avis', { saisie, filtre }); }, [saisie, filtre]);
    const [releveEnCours, setReleveEnCours] = useState(false);

    const charger = useCallback(async () => {
        try {
            const d = await lireAvis(filtre, saisie.trim());
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [filtre, saisie, surErreurDonnees]);

    // Recherche differee, meme forme que Clients, Mails, Retours et Renvois.
    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(async () => {
            if (vivant) await charger();
        }, saisie.trim().length === 0 ? 0 : 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [charger, saisie]);

    async function rattacher(avisId, clientId) {
        setErreurAction(null);
        try {
            await rattacherAvis(avisId, clientId);
            setEnRattachement(null);
            await charger();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            // La liste se recharge quand meme : l'ecran doit finir sur
            // l'etat REEL de la base, jamais sur un rattachement suppose.
            setErreurAction('Le rattachement n’a pas pu être enregistré — réessayez.');
            await charger();
        }
    }

    async function relever() {
        setErreurAction(null);
        setReleveEnCours(true);
        try {
            await releverAvis();
            await charger();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction('Le relevé n’a pas pu être lancé — réessayez.');
        } finally {
            setReleveEnCours(false);
        }
    }

    const avis = donnees?.avis ?? [];

    return (
        <div style={styles.page}>
            <TitreSection
                titre="Avis clients"
                droite={
                    <span style={styles.mention}>
                        Collecte automatique des nouveaux avis · rattachement à la fiche à la main
                    </span>
                }
            />

            <div style={styles.barre}>
                <div style={styles.filtres}>
                    {FILTRES.map((f) => (
                        <button
                            key={f.valeur}
                            type="button"
                            onClick={() => setFiltre(f.valeur)}
                            style={filtre === f.valeur ? styles.filtreActif : styles.filtre}
                            aria-pressed={filtre === f.valeur}
                        >{f.libelle}</button>
                    ))}
                </div>
                <input
                    value={saisie}
                    onChange={(e) => setSaisie(e.target.value)}
                    placeholder="Rechercher un auteur, un mot de l’avis, un client…"
                    style={styles.champRecherche}
                />
            </div>

            <Couverture
                donnees={donnees}
                affiches={avis.length}
                enCours={releveEnCours}
                surRelever={relever}
            />

            {erreurAction && <div style={styles.erreurAction}>{erreurAction}</div>}

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Les avis ne peuvent pas être lus. Ce n’est pas une liste
                    vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && donnees === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && donnees !== null && (
                avis.length === 0
                    ? <Carte><Vide>
                        {saisie.trim().length > 0 || filtre !== 'tous'
                            ? 'Aucun avis ne correspond à cette recherche.'
                            : 'Aucun avis collecté pour le moment.'}
                      </Vide></Carte>
                    : <div style={styles.cartes}>
                        {avis.map((a) => (
                            <CarteAvis
                                key={a.id}
                                avis={a}
                                enRattachement={enRattachement === a.id}
                                surOuvrirRattachement={() => {
                                    setErreurAction(null);
                                    setEnRattachement(enRattachement === a.id ? null : a.id);
                                }}
                                surRattacher={(clientId) => rattacher(a.id, clientId)}
                                surOuvrirFiche={surOuvrirFiche}
                                surErreurDonnees={surErreurDonnees}
                            />
                        ))}
                      </div>
            )}
        </div>
    );
}

/**
 * LA LIGNE QUI DIT CE QU'ON NE VOIT PAS.
 *
 * Trois chiffres, et aucun n'est decoratif :
 *   - ce qui est AFFICHE (la page est plafonnee a 100 avis) ;
 *   - ce qui est EN BASE pour ce filtre ;
 *   - ce qu'Avis Garantis ANNONCE de son cote.
 *
 * Le troisieme est le seul qui compte vraiment. L'API publique annonce
 * 1 975 avis et n'en rend que 1 588, quel que soit le decoupage de
 * pagination essaye — mesure du 18/08/2026, detail dans le commentaire de
 * collecterAvisGarantis(), cote serveur. L'ecart est REEL et il ne se
 * comblera pas : le taire ferait passer cette page pour un inventaire
 * complet des avis de CBDOO, ce qu'elle n'est pas et ne peut pas etre sans
 * l'API privee.
 */
function Couverture({ donnees, affiches, enCours, surRelever }) {
    const releve = donnees?.releve ?? null;
    const total = donnees?.total ?? 0;
    const annonces = releve?.annonces ?? null;

    return (
        <div style={styles.couverture}>
            <span>
                {donnees === null
                    ? ' '
                    : <>
                        {affiches} avis affichés
                        {total > affiches && <> sur {total}</>}
                        {annonces !== null && (
                            <span style={styles.ecart}>
                                {' · '}Avis Garantis en annonce {annonces} de son côté :
                                son API publique ne donne pas accès à tout l’historique
                            </span>
                        )}
                        {releve && releve.ok === false && (
                            <span style={styles.releveEchec}>
                                {' · '}le dernier relevé a échoué
                            </span>
                        )}
                      </>}
            </span>
            <BoutonSecondaire onClick={surRelever} disabled={enCours}>
                {enCours ? 'Relevé en cours…' : 'Relever maintenant'}
            </BoutonSecondaire>
        </div>
    );
}

function CarteAvis({
    avis, enRattachement, surOuvrirRattachement, surRattacher,
    surOuvrirFiche, surErreurDonnees,
}) {
    const source = sourceAvis(avis.source);
    const etoiles = etoilesAvis(avis.note);

    return (
        <Carte style={styles.carte}>
            <div style={styles.haut}>
                <div style={styles.hautGauche}>
                    {etoiles
                        ? <span style={{ ...styles.etoiles, color: couleurNoteAvis(avis.note) }}>
                            {etoiles}
                          </span>
                        // Note inconnue : un badge, jamais cinq etoiles vides,
                        // qui se liraient comme un zero. Ce badge ne devrait
                        // plus apparaitre — la note est extraite de tous les
                        // mails. S'il revient en nombre, le gabarit des mails
                        // Google a change : voir infra/n8n-avis-mails.md, 3.4.
                        : <Badge ton="ink">Note inconnue</Badge>}
                    <Badge ton={source.ton}>{source.texte}</Badge>
                    <span style={styles.date}>{dateCourte(avis.date_avis)}</span>
                    {avis.tache_ouverte && <Badge ton="amber">Rappel à passer</Badge>}
                </div>

                <div style={styles.hautDroite}>
                    {avis.client_id
                        ? <>
                            <button
                                type="button"
                                onClick={() => surOuvrirFiche(avis.client_id)}
                                style={styles.lienFiche}
                            >
                                <Badge ton="sage">Rattaché à {avis.client_nom}</Badge>
                            </button>
                            {/* Detacher EFFACE un geste de Jay : ca ne se fait
                                pas d'un clic sur le badge, mais par le meme
                                bouton que le rattachement, qui rouvre le
                                selecteur avec sa croix de retrait. */}
                            <BoutonSecondaire onClick={surOuvrirRattachement}>
                                {enRattachement ? 'Annuler' : 'Modifier'}
                            </BoutonSecondaire>
                          </>
                        : <button
                            type="button"
                            onClick={surOuvrirRattachement}
                            style={enRattachement ? styles.boutonRattacherActif : styles.boutonRattacher}
                          >
                            {enRattachement ? 'Annuler' : 'À rattacher'}
                          </button>}
                </div>
            </div>

            {enRattachement && (
                <Rattachement
                    avis={avis}
                    surRattacher={surRattacher}
                    surErreurDonnees={surErreurDonnees}
                />
            )}

            {avis.auteur_nom && <div style={styles.auteur}>{avis.auteur_nom}</div>}

            {avis.texte
                ? <p style={styles.texte}>{avis.texte}</p>
                : <p style={styles.sansTexte}>Cet avis ne porte qu’une note, sans commentaire.</p>}

            {/* LE TEXTE TRONQUE EST DIT, PAS RECONSTITUE. Les mails Google
                coupent l'avis et affichent la traduction Google avant
                l'original : on montre ce qu'on a, on nomme la coupure, et on
                donne le lien. Aller chercher la suite demanderait une API
                que nous n'avons pas — et deviner la suite serait pire. */}
            {!avis.texte_complet && (
                <div style={styles.tronque}>
                    Texte tronqué par {source.texte} — l’avis complet est chez la source.
                    {avis.url_avis && (
                        <> <a href={avis.url_avis} target="_blank" rel="noreferrer" style={styles.lien}>
                            Voir l’avis
                        </a></>
                    )}
                </div>
            )}
            {avis.texte_complet && avis.url_avis && (
                <div style={styles.tronque}>
                    <a href={avis.url_avis} target="_blank" rel="noreferrer" style={styles.lien}>
                        Voir l’avis chez {source.texte}
                    </a>
                </div>
            )}

            {/* LA REPONSE DEJA PUBLIEE. Elle vient de la source, le CRM ne
                l'ecrit jamais. L'afficher evite a Jay de rappeler quelqu'un
                a qui on a deja repondu — ou au contraire lui montre que la
                reponse gabarit ne repondait a rien. */}
            {avis.reponse_vendeur && (
                <div style={styles.reponse}>
                    <div style={styles.reponseTitre}>
                        Réponse déjà publiée
                        {avis.reponse_le && <> le {dateCourte(avis.reponse_le)}</>}
                    </div>
                    <div style={styles.reponseTexte}>{avis.reponse_vendeur}</div>
                </div>
            )}
        </Carte>
    );
}

/**
 * Le bloc de rattachement, ouvert sous la carte.
 *
 * IL COMMENCE PAR LES SUGGESTIONS. L'avis porte la date de la commande qui
 * l'a declenche (`odate` chez Avis Garantis, present sur la totalite des
 * avis releves) : les clients qui ont commande ce jour-la sont demandes au
 * serveur et proposes en tete. C'est ce qui rend le geste tenable — sans
 * ca, Jay devrait retrouver « Jean.louis M. » dans une base de plusieurs
 * milliers de fiches, a partir d'un prenom et d'une initiale.
 *
 * LA SUGGESTION N'EST QU'UNE SUGGESTION : rien n'est preselectionne, rien
 * n'est ecrit tant que Jay n'a pas clique, et la recherche libre reste sous
 * la liste. Une date de commande partagee par quinze clients ne designe
 * personne.
 */
function Rattachement({ avis, surRattacher, surErreurDonnees }) {
    const [candidats, setCandidats] = useState(null);
    const [dateCommande, setDateCommande] = useState(null);

    useEffect(() => {
        let vivant = true;
        (async () => {
            try {
                const d = await lireCandidatsAvis(avis.id);
                if (!vivant) return;
                setCandidats(d.candidats ?? []);
                setDateCommande(d.date_commande ?? null);
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                // Pas de suggestions : la recherche libre suffit, l'ecran ne
                // se bloque pas pour autant.
                setCandidats([]);
            }
        })();
        return () => { vivant = false; };
    }, [avis.id, surErreurDonnees]);

    return (
        <div style={styles.rattachement}>
            <SelecteurClient
                client={avis.client_id ? { id: avis.client_id, nom: avis.client_nom } : null}
                surChoisir={(c) => surRattacher(c.id)}
                surRetirer={avis.client_id ? () => surRattacher(null) : null}
                candidats={candidats}
                titreCandidats={dateCommande
                    ? `Ont commandé le ${dateCourte(dateCommande)}`
                    : null}
                placeholder="Nom, e-mail ou téléphone du client…"
                surErreurDonnees={surErreurDonnees}
            />
            {candidats !== null && candidats.length === 0 && dateCommande === null && (
                <div style={styles.aideRattachement}>
                    Cet avis ne porte pas de date de commande : aucune fiche ne
                    peut être proposée, la recherche reste le seul chemin.
                </div>
            )}
        </div>
    );
}

const styles = {
    page: { maxWidth: 900, margin: '0 auto', padding: '20px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    mention: { fontSize: 12.5, color: C.soft },

    barre: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 },
    filtres: { display: 'flex', gap: 2 },
    filtre: {
        font: `600 13.5px ${font}`, color: C.soft, background: 'transparent',
        border: `1px solid ${C.line}`, borderRadius: 8, padding: '7px 12px', cursor: 'pointer',
    },
    filtreActif: {
        font: `700 13.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: `1px solid ${C.forest}`, borderRadius: 8, padding: '7px 12px', cursor: 'pointer',
    },
    champRecherche: {
        font: `14px ${font}`, color: C.ink, padding: '9px 11px', flex: 1, minWidth: 240,
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
        outlineColor: C.forest,
    },

    couverture: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 12, flexWrap: 'wrap', fontSize: 13, color: C.soft, margin: '0 0 14px',
    },
    ecart: { color: C.soft },
    releveEchec: { color: C.amber, fontWeight: 600 },

    erreurAction: { color: C.red, fontSize: 13.5, margin: '0 0 12px' },
    echec: { padding: '16px 18px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber },

    cartes: { display: 'grid', gap: 12 },
    carte: { padding: 16 },
    haut: {
        display: 'flex', justifyContent: 'space-between', gap: 10,
        flexWrap: 'wrap', alignItems: 'center',
    },
    hautGauche: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
    hautDroite: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    etoiles: { fontSize: 15, letterSpacing: 2 },
    date: { fontSize: 12.5, color: C.soft },
    lienFiche: { background: 'transparent', border: 'none', padding: 0, cursor: 'pointer' },
    boutonRattacher: {
        font: `600 12.5px ${font}`, color: C.amber, background: C.amberBg,
        border: '1px solid #E8D3AE', borderRadius: 999, padding: '4px 12px', cursor: 'pointer',
    },
    boutonRattacherActif: {
        font: `600 12.5px ${font}`, color: C.soft, background: 'transparent',
        border: `1px solid ${C.line}`, borderRadius: 999, padding: '4px 12px', cursor: 'pointer',
    },

    rattachement: {
        marginTop: 12, padding: 12, background: C.paper,
        border: `1px solid ${C.line}`, borderRadius: 10,
    },
    aideRattachement: { font: `italic 13px ${font}`, color: C.soft, marginTop: 8 },

    auteur: { fontSize: 13.5, fontWeight: 700, color: C.ink, margin: '12px 0 0' },
    texte: { margin: '6px 0 0', fontSize: 13.5, lineHeight: 1.55, whiteSpace: 'pre-wrap' },
    sansTexte: { margin: '6px 0 0', font: `italic 13.5px ${font}`, color: C.soft },
    tronque: { marginTop: 8, fontSize: 12.5, color: C.soft },
    lien: { color: C.forest, textUnderlineOffset: 3 },

    reponse: {
        marginTop: 12, padding: '10px 12px', background: C.paper,
        borderLeft: `3px solid ${C.sageLine}`, borderRadius: 6,
    },
    reponseTitre: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700, marginBottom: 5,
    },
    reponseTexte: { fontSize: 13, lineHeight: 1.5, color: C.soft, whiteSpace: 'pre-wrap' },
};
