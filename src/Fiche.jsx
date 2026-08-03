// Fiche client.
//
// =====================================================================
// L'ORDRE DES BLOCS EST CLASSE PAR COUT DE L'ERREUR, PAS PAR LOGIQUE DU
// MODELE DE DONNEES. NE PAS « RANGER ».
//
//   1. Identite    — qui est au telephone
//   2. Vigilance   — note_sav, evite, aime, taches ouvertes
//   3. Commandes   — « ou est ma commande » est la question dominante
//   4. Historique  — le contexte, en dernier car il se parcourt, il ne se
//                    consulte pas d'un coup d'oeil
//
// La vigilance passe AVANT les commandes, et c'est contre-intuitif. Raison :
// ignorer l'etat d'une commande coute une seconde de silence, on la lit et on
// repond. Dire a quelqu'un une chose qu'il fallait eviter de lui dire ne se
// rattrape pas. C'est le seul bloc ou l'ignorance cause un dommage ACTIF.
//
// Corollaire : rien d'essentiel ne doit demander de faire defiler. Les trois
// premiers blocs tiennent sur un ecran de PC, cible prioritaire.
// =====================================================================

import { useEffect, useState } from 'react';
import { C, font } from './palette.js';
import { lireFiche } from './api.js';
import { Badge, Carte, TitreSection, Vide, BoutonSecondaire } from './composants.jsx';
import {
    telephoneLisible, motifTelephone, dateCourte, dateHeure,
    euros, statutCommande, prioriteTache, duree, typeInteraction, issueAppel,
} from './format.js';

export default function Fiche({ clientId, surRetour, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(null);

    useEffect(() => {
        let vivant = true;
        setDonnees(null);
        setEchec(null);
        lireFiche(clientId)
            .then((d) => { if (vivant) setDonnees(d); })
            .catch((err) => {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                setEchec(err.message === 'fiche introuvable' ? 'introuvable' : 'indisponible');
            });
        return () => { vivant = false; };
    }, [clientId, surErreurDonnees]);

    if (echec) {
        return (
            <div style={styles.page}>
                <BoutonSecondaire onClick={surRetour}>← Retour à la recherche</BoutonSecondaire>
                <Carte style={styles.alerte}>
                    {/* Deux pannes differentes, deux messages differents : une
                        fiche qui n'existe pas n'est pas une base en panne. */}
                    {echec === 'introuvable'
                        ? 'Cette fiche n’existe pas ou a été supprimée.'
                        : 'Les données ne sont pas accessibles pour le moment. La fiche existe peut-être, mais elle ne peut pas être lue.'}
                </Carte>
            </div>
        );
    }

    if (!donnees) {
        return <div style={styles.page}><div style={styles.attente}>Chargement…</div></div>;
    }

    const { client, taches, commandes } = donnees;
    const derniere = commandes[0] ?? null;
    const autres = commandes.slice(1);
    const aVigilance = client.note_sav
        || client.evite?.length > 0 || client.aime?.length > 0 || taches.length > 0;

    return (
        <div style={styles.page}>
            <BoutonSecondaire onClick={surRetour}>← Retour à la recherche</BoutonSecondaire>

            {/* --- 1. IDENTITE ------------------------------------------- */}
            <Identite client={client} nbCommandes={commandes.length} />

            {/* --- 2. VIGILANCE — avant les commandes, voir l'en-tete ----- */}
            {aVigilance && <Vigilance client={client} taches={taches} />}

            {/* --- 3. COMMANDES ------------------------------------------ */}
            <section style={styles.section}>
                <TitreSection titre="Dernière commande" />
                {derniere
                    ? <CarteCommande commande={derniere} complete />
                    : <Carte><Vide>Aucune commande enregistrée pour ce client.</Vide></Carte>}
            </section>

            {autres.length > 0 && (
                <section style={styles.section}>
                    <TitreSection titre={`Commandes précédentes (${autres.length})`} />
                    {autres.map((o) => <CarteCommande key={o.id} commande={o} />)}
                </section>
            )}

            {/* --- 4. TIMELINE ------------------------------------------- */}
            <section style={styles.section}>
                <TitreSection titre="Historique" />
                <Timeline entrees={donnees.timeline ?? []} />
            </section>
        </div>
    );
}

function Identite({ client, nbCommandes }) {
    const tel = telephoneLisible(client.telephone);
    const motif = !client.telephone ? motifTelephone(client.telephone_motif) : null;

    return (
        <Carte style={styles.identite}>
            <div style={styles.identiteHaut}>
                <h1 style={styles.nom}>{client.nom}</h1>
                {nbCommandes === 0 && <Badge ton="blue">Aucune commande</Badge>}
                {nbCommandes === 1 && <Badge ton="blue">Premier achat</Badge>}
                {nbCommandes > 1 && <Badge ton="sage">{nbCommandes} commandes</Badge>}
                {client.cree_le && (
                    <Badge ton="ink">Client depuis le {dateCourte(client.cree_le)}</Badge>
                )}
            </div>
            <div style={styles.coordonnees}>
                {/* Le telephone est le renseignement le plus consulte pendant
                    un appel : il est en premier et en gros. Formate ici, a
                    l'affichage — la base reste en E.164. */}
                <span style={styles.telephone}>{tel ?? '—'}</span>
                {motif && <span style={styles.motif}>({motif})</span>}
                {client.email && <span style={styles.secondaire}>{client.email}</span>}
                {client.ville && <span style={styles.secondaire}>{client.ville}</span>}
            </div>
        </Carte>
    );
}

/**
 * Bloc de vigilance. Ne s'affiche QUE s'il contient quelque chose, et n'est
 * jamais replie : c'est le seul bloc dont l'ignorance cause un dommage actif.
 */
function Vigilance({ client, taches }) {
    return (
        <Carte style={styles.vigilance}>
            {taches.length > 0 && (
                <div style={styles.bloc}>
                    <div style={styles.titreBloc}>
                        {taches.length === 1 ? 'Une promesse en cours' : `${taches.length} promesses en cours`}
                    </div>
                    {taches.map((t) => (
                        <div key={t.id} style={styles.tache}>
                            <Badge ton={prioriteTache(t.priorite).ton}>
                                {prioriteTache(t.priorite).texte}
                            </Badge>
                            <span style={styles.tacheTexte}>
                                <strong>{t.type}</strong>
                                {t.detail && <> — {t.detail}</>}
                                <span style={styles.tacheDate}> · depuis le {dateCourte(t.cree_le)}</span>
                            </span>
                        </div>
                    ))}
                </div>
            )}

            {client.evite?.length > 0 && (
                <div style={styles.bloc}>
                    <div style={styles.titreBloc}>À éviter</div>
                    <div style={styles.etiquettes}>
                        {client.evite.map((e, i) => <Badge key={i} ton="red">{e}</Badge>)}
                    </div>
                </div>
            )}

            {client.aime?.length > 0 && (
                <div style={styles.bloc}>
                    <div style={styles.titreBloc}>Apprécie</div>
                    <div style={styles.etiquettes}>
                        {client.aime.map((a, i) => <Badge key={i} ton="sage">{a}</Badge>)}
                    </div>
                </div>
            )}

            {client.note_sav && (
                <div style={styles.bloc}>
                    <div style={styles.titreBloc}>Note SAV</div>
                    <div style={styles.note}>{client.note_sav}</div>
                </div>
            )}
        </Carte>
    );
}

function CarteCommande({ commande, complete }) {
    const statut = statutCommande(commande.statut);
    return (
        <Carte style={styles.commande}>
            <div style={styles.commandeHaut}>
                <span style={styles.numero}>{commande.numero_affiche ?? commande.id}</span>
                {/* Un statut inconnu s'affiche brut, en ton neutre, sans
                    casser l'ecran : commandes.statut n'a pas de CHECK. */}
                <Badge ton={statut.ton}>{statut.texte}</Badge>
                {commande.primo && <Badge ton="blue">Première commande</Badge>}
                <span style={styles.commandeDate}>{dateHeure(commande.date_commande)}</span>
                <span style={styles.montant}>{euros(commande.total_cts)}</span>
            </div>

            <div style={styles.livraison}>
                {commande.transporteur
                    ? <>Transporteur : <strong>{commande.transporteur}</strong></>
                    : 'Transporteur non renseigné'}
                {commande.tracking && <> · suivi <strong>{commande.tracking}</strong></>}
                {/* transporteur et mode_livraison portent souvent la MEME
                    valeur — « Colissimo Domicile (1 a 3 jours) » dans les deux
                    colonnes. Les afficher tous les deux donnait un doublon.
                    On ne montre le mode que s'il apporte quelque chose. */}
                {commande.mode_livraison
                    && commande.mode_livraison !== commande.transporteur
                    && <> · {commande.mode_livraison}</>}
            </div>

            {complete && (
                commande.lignes.length > 0
                    ? <div style={styles.lignes}>
                        {commande.lignes.map((l) => (
                            <div key={l.id} style={styles.ligneProduit}>
                                <span>{l.quantite} × {l.produit}</span>
                                <span style={styles.secondaire}>{euros(l.prix_unitaire_cts)}</span>
                            </div>
                        ))}
                    </div>
                    : <Vide>Aucun produit enregistré sur cette commande.</Vide>
            )}
        </Carte>
    );
}

/**
 * Historique : appels, SMS, mails, notes et commandes, du plus recent au plus
 * ancien. Le serveur a deja trie et dedoublonne — voir le commentaire de
 * GET /api/clients/:id, qui explique pourquoi les appels viennent de DEUX
 * sources et pourquoi il ne faut pas en supprimer une.
 */
function Timeline({ entrees }) {
    if (entrees.length === 0) {
        return <Carte><Vide>
            Aucun échange enregistré avec ce client pour le moment.
        </Vide></Carte>;
    }

    return (
        <Carte>
            {entrees.map((e, i) => (
                <div key={e.cle} style={{
                    ...styles.entree,
                    borderTop: i === 0 ? 'none' : `1px solid ${C.line}`,
                }}>
                    <div style={styles.entreeDate}>{dateHeure(e.date)}</div>
                    <div style={styles.entreeCorps}>
                        <div style={styles.entreeHaut}>
                            <EtiquetteEntree entree={e} />
                            {e.duree_sec !== null && e.duree_sec !== undefined && (
                                <span style={styles.entreeMeta}>{duree(e.duree_sec)}</span>
                            )}
                            {e.envoye_auto && <Badge ton="ink">automatique</Badge>}
                        </div>
                        {e.genre === 'commande' && (
                            <div style={styles.entreeTexte}>
                                Commande {e.reference} — {statutCommande(e.statut).texte}
                                {e.total_cts !== null && <> · {euros(e.total_cts)}</>}
                            </div>
                        )}
                        {e.contenu && <div style={styles.entreeTexte}>{e.contenu}</div>}
                    </div>
                </div>
            ))}
        </Carte>
    );
}

function EtiquetteEntree({ entree }) {
    if (entree.genre === 'commande') return <Badge ton="blue">Commande</Badge>;
    if (entree.genre === 'appel') {
        const a = issueAppel(entree.sens, entree.issue);
        return <Badge ton={a.ton}>{a.texte}</Badge>;
    }
    const t = typeInteraction(entree.type);
    return <Badge ton={t.ton}>{t.texte}</Badge>;
}

const styles = {
    page: { maxWidth: 900, margin: '0 auto', padding: '20px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    alerte: { padding: '16px 18px', marginTop: 16, background: C.amberBg, borderColor: '#E8D3AE', color: C.amber },
    identite: { padding: '18px 20px', marginTop: 16 },
    identiteHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    nom: { margin: 0, fontSize: 24, fontWeight: 700, letterSpacing: '-0.01em', color: C.ink },
    coordonnees: { display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap', marginTop: 10 },
    telephone: { font: `600 20px ${font}`, color: C.forest, letterSpacing: '0.02em' },
    motif: { fontSize: 13, color: C.amber },
    secondaire: { fontSize: 14, color: C.soft },
    vigilance: { padding: '16px 20px', marginTop: 14, background: '#FBFCFA', borderColor: C.sageLine },
    bloc: { marginBottom: 14 },
    titreBloc: { fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em', color: C.soft, fontWeight: 700, marginBottom: 7 },
    etiquettes: { display: 'flex', gap: 6, flexWrap: 'wrap' },
    note: { fontSize: 14.5, color: C.ink, lineHeight: 1.5, whiteSpace: 'pre-wrap' },
    tache: { display: 'flex', alignItems: 'baseline', gap: 9, marginBottom: 6 },
    tacheTexte: { fontSize: 14, color: C.ink },
    tacheDate: { color: C.soft, fontSize: 13 },
    section: { marginTop: 26 },
    commande: { padding: '14px 18px', marginBottom: 10 },
    commandeHaut: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' },
    numero: { font: `600 16px ${font}`, color: C.ink },
    commandeDate: { fontSize: 13.5, color: C.soft },
    montant: { marginLeft: 'auto', font: `600 16px ${font}`, color: C.ink },
    livraison: { marginTop: 8, fontSize: 13.5, color: C.soft },
    lignes: { marginTop: 12, borderTop: `1px solid ${C.line}`, paddingTop: 10 },
    ligneProduit: { display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 14, padding: '3px 0' },
    entree: { display: 'flex', gap: 16, padding: '12px 18px' },
    entreeDate: { flex: '0 0 132px', fontSize: 13, color: C.soft, paddingTop: 2 },
    entreeCorps: { flex: 1, minWidth: 0 },
    entreeHaut: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    entreeMeta: { fontSize: 13, color: C.soft },
    entreeTexte: { marginTop: 5, fontSize: 14, color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
};
