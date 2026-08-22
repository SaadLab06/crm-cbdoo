// Historique d'appels — tous clients confondus.
//
// Meme source et MEME DEDUPLICATION que la timeline de la fiche : interactions
// plus vue_appels_rattaches, cle source_evenement_id, degradation du bon cote.
// Tout est fait cote serveur, GET /api/appels — l'ecran ne fait qu'afficher.

import { useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireAppels } from './api.js';
import { Badge, Carte, Th, Td, Vide } from './composants.jsx';
import { dateHeure, duree, telephoneLisible, typeInteraction, badgesQualification } from './format.js';

export default function HistoriqueAppels({ surOuvrirFiche, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);

    useEffect(() => {
        let vivant = true;
        lireAppels()
            .then((d) => { if (vivant) { setDonnees(d); setEchec(false); } })
            .catch((err) => {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                setEchec(true);
            });
        return () => { vivant = false; };
    }, [surErreurDonnees]);

    if (echec) {
        return (
            <Carte style={styles.alerte}>
                <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                L’historique ne peut pas être lu. Ce n’est pas une liste vide.
            </Carte>
        );
    }
    if (donnees === null) return <div style={styles.attente}>Chargement…</div>;
    if (donnees.appels.length === 0) {
        return <Carte><Vide>Aucun appel enregistré.</Vide></Carte>;
    }

    return (
        <>
            <Carte style={{ overflow: 'hidden' }}>
                <div style={styles.defilement}>
                    <table style={styles.tableau}>
                        <thead>
                            <tr>
                                <Th>Quand</Th>
                                <Th>Type</Th>
                                <Th>Client</Th>
                                <Th>Durée</Th>
                                {/* Le prototype nomme cette colonne « Resume
                                    (note vocale -> IA) ». LA TRANSCRIPTION IA
                                    EST AU LOT 6 : rien ici n'est resume, ni
                                    genere. On affiche ce que l'interaction
                                    contient, et le titre le dit. */}
                                <Th>Contenu enregistré</Th>
                                {/* Qualification saisie par Jay — etape D du
                                    retour de demo du 11/08/2026. La colonne
                                    existe des maintenant et reste vide tant
                                    que la migration n'est pas faite : le
                                    serveur ne rend encore ni probleme ni
                                    issue de qualification. */}
                                <Th>Qualification</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {donnees.appels.map((a) => (
                                <LigneAppel key={a.cle} appel={a} surOuvrirFiche={surOuvrirFiche} />
                            ))}
                        </tbody>
                    </table>
                </div>
            </Carte>
            {donnees.tronque && <div style={styles.etat}>Liste tronquée.</div>}
        </>
    );
}

function LigneAppel({ appel, surOuvrirFiche }) {
    const t = typeInteraction(appel.type);
    const tel = telephoneLisible(appel.numero);

    return (
        <tr>
            <Td style={{ whiteSpace: 'nowrap' }}>{dateHeure(appel.date)}</Td>
            <Td><Badge ton={t.ton}>{t.texte}</Badge></Td>

            <Td>
                {appel.client_id
                    ? <>
                        <button
                            type="button"
                            onClick={() => surOuvrirFiche(appel.client_id)}
                            style={styles.lienClient}
                        >{appel.client_nom}</button>
                        {tel && <div style={styles.numeroSecondaire}>{tel}</div>}
                      </>
                    : <>
                        {/* Meme convention que la file du jour : le numero est
                            l'element dominant quand il n'y a pas de fiche, et
                            rien n'est cliquable — l'interface ne promet pas ce
                            qu'elle ne peut pas tenir. */}
                        <div style={styles.numeroSeul}>{tel ?? '—'}</div>
                        <Badge ton="amber">Inconnu</Badge>
                      </>}
            </Td>

            <Td style={{ whiteSpace: 'nowrap' }}>
                {appel.duree_sec !== null && appel.duree_sec !== undefined
                    ? duree(appel.duree_sec)
                    : <span style={styles.absent}>—</span>}
            </Td>

            <Td>
                {appel.contenu
                    ? <span style={styles.contenu}>{appel.contenu}</span>
                    : <span style={styles.absent}>—</span>}
            </Td>

            <Td>
                {(() => {
                    const badges = badgesQualification(appel.probleme, appel.issue_qualification, appel.ressenti);
                    if (badges.length === 0) return <span style={styles.absent}>—</span>;
                    return (
                        <>
                            <span style={styles.qualification}>
                                {badges.map((b, j) => <Badge key={j} ton={b.ton}>{b.texte}</Badge>)}
                            </span>
                            {/* Les mots de Jay, sous les badges. La colonne
                                « Contenu enregistre » garde le texte machine
                                de n8n : les deux ne se melangent jamais. */}
                            {appel.commentaire && (
                                <div style={styles.commentaire}>{appel.commentaire}</div>
                            )}
                        </>
                    );
                })()}
            </Td>
        </tr>
    );
}

const styles = {
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    alerte: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    lienClient: {
        font: `700 13.5px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    numeroSecondaire: { fontFamily: mono, fontSize: 12, color: C.soft, marginTop: 3 },
    numeroSeul: { fontFamily: mono, fontSize: 13.5, fontWeight: 700, color: C.ink, marginBottom: 4 },
    absent: { color: C.soft, fontSize: 12.5 },
    contenu: { fontSize: 13, whiteSpace: 'pre-wrap' },
    qualification: { display: 'inline-flex', gap: 6, flexWrap: 'wrap' },
    commentaire: { fontSize: 13, whiteSpace: 'pre-wrap', marginTop: 5 },
};
