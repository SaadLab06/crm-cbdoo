// Le panneau « Modifier » d'une commande — LE SEUL panneau depuis le
// 27/09/2026 (« Notes » et « Modifier » faisaient doublon). Il montre :
//   - l'etat CRM : validee le..., avec « Remettre a valider » ; le
//     probleme ouvert, s'il y en a un ;
//   - l'adresse et la note client (dernier webhook) — pour une commande
//     qui n'est plus a valider, c'est ici qu'on les retrouve ;
//   - LA SAISIE (ModificationCommande) : ajouter / enlever des produits,
//     un commentaire — une note vers WooCommerce et des mouvements Stock
//     SAV, jamais les lignes ni le total de la commande ; et les produits
//     deja ajoutes (details.ajouts), avec « Retirer » (15/10/2026) ;
//   - LES NOTES deja ecrites, de la plus recente a la plus ancienne ;
//   - LE JOURNAL des actions de Jay sur cette commande (C5).
//
// Tout ce qu'il ecrit passe par des routes qui rendent la commande
// enrichie : la ligne au-dessus se met a jour par `surMiseAJour`.

import { useCallback, useEffect, useState } from 'react';
import { C, font } from './palette.js';
import { lireDetailsCommande, remettreAValider } from './api.js';
import { Badge, BoutonSecondaire, Vide } from './composants.jsx';
import { dateHeure } from './format.js';
import { AdresseLivraison, NoteClient } from './ValidationCommande.jsx';
import ModificationCommande from './ModificationCommande.jsx';
import { libelleAction } from '../statut-commande.js';

// Les photos du double controle (poste d'expedition), demande de Lukas le
// 14/10/2026 : un sous-dossier Drive par jour, fichiers « <commande>_<bac>.jpg ».
// La recherche Drive par numero les trouve sans connaitre le jour. Il faut un
// compte Google qui a acces au dossier.
const DOSSIER_PHOTOS = 'https://drive.google.com/drive/folders/1ZwHwdQ6TU_k8XQEoeKtIDn-x4Lp_jrcx';

export default function PanneauCommande({ commande, catalogue, surMiseAJour, surFermer, surErreurDonnees }) {
    const [details, setDetails] = useState(null);
    const [echec, setEchec] = useState(false);
    const [erreurAction, setErreurAction] = useState(null);
    const [enCours, setEnCours] = useState(false);

    const charger = useCallback(async () => {
        try {
            const d = await lireDetailsCommande(commande.id);
            setDetails(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [commande.id, surErreurDonnees]);

    useEffect(() => { charger(); }, [charger]);

    async function remettre() {
        setEnCours(true);
        setErreurAction(null);
        try {
            const r = await remettreAValider(commande.id);
            surMiseAJour(r.commande);
            await charger();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(err.message || 'La commande n’a pas pu être remise à valider.');
        } finally {
            setEnCours(false);
        }
    }

    const crm = commande.crm;

    return (
        <div style={styles.panneau}>
            <div style={styles.titreLigne}>
                <div style={styles.titre}>Modifier</div>
                <BoutonSecondaire onClick={surFermer}>Fermer</BoutonSecondaire>
            </div>

            {/* L'etat CRM, et le geste inverse de la validation. */}
            {crm && (
                <div style={styles.etat}>
                    <Badge ton={crm.ton}>{crm.texte}</Badge>
                    {crm.validee_le && (
                        <span style={styles.etatTexte}>
                            validée le {dateHeure(crm.validee_le)}
                        </span>
                    )}
                    {crm.validee_le && crm.slug === 'processing' && (
                        <BoutonSecondaire onClick={remettre} disabled={enCours}>
                            {enCours ? 'En cours…' : 'Remettre à valider'}
                        </BoutonSecondaire>
                    )}
                    {crm.probleme && (
                        <span style={styles.probleme}>
                            <Badge ton="amber">Problème</Badge> {crm.probleme.texte}
                            {crm.probleme.detail && <> — {crm.probleme.detail}</>}
                        </span>
                    )}
                    {erreurAction && <span style={styles.erreur}>{erreurAction}</span>}
                </div>
            )}

            <div style={styles.photos}>
                <a href={`https://drive.google.com/drive/search?q=${encodeURIComponent(commande.numero_affiche ?? commande.id)}`}
                    target="_blank" rel="noreferrer" style={styles.lien}>Photos du colis (double contrôle)</a>
                <a href={DOSSIER_PHOTOS} target="_blank" rel="noreferrer" style={styles.lien}>Toutes les photos</a>
            </div>

            {echec && (
                <Vide>Détails inaccessibles — réessayez.</Vide>
            )}
            {!echec && details === null && <Vide>Chargement…</Vide>}

            {!echec && details !== null && (
                <>
                    {crm?.code !== 'a_valider' && (
                        <div style={styles.colonnes}>
                            <AdresseLivraison livraison={details.livraison} telephoneFiche={commande.client_telephone} />
                            <div style={{ flex: '1 1 280px' }}>
                                <NoteClient texte={details.livraison?.note_client ?? null} commandeId={commande.id}
                                    catalogue={catalogue}
                                    surMiseAJour={(c) => { surMiseAJour(c); charger(); }}
                                    surErreurDonnees={surErreurDonnees} />
                            </div>
                        </div>
                    )}

                    {/* Un ajout retire : la note client de la ligne du
                        tableau (et sa livraison) suit tout de suite, sans
                        attendre le webhook. */}
                    <ModificationCommande
                        commande={commande}
                        catalogue={catalogue}
                        ajoutsEnregistres={details.ajouts ?? []}
                        surEnregistre={(r) => { if (r?.commande) surMiseAJour(r.commande); charger(); }}
                        surAjoutRetire={(r) => {
                            if (r?.commande) surMiseAJour({ ...r.commande, note_client: r.commande.livraison?.note_client ?? null });
                            charger();
                        }}
                        surErreurDonnees={surErreurDonnees}
                    />

                    {(details.notes ?? []).length > 0 && (
                        <ul style={styles.notes}>
                            {details.notes.map((n) => (
                                <li key={n.id} style={styles.note}>
                                    <div style={styles.action}>
                                        <span style={styles.quand}>{dateHeure(n.cree_le)}</span>
                                        <span style={styles.qui}>{n.auteur}</span>
                                        {n.woo_ok === false && (
                                            <Badge ton="amber" title={n.woo_erreur ?? undefined}>pas dans WooCommerce</Badge>
                                        )}
                                        {n.genre === 'remplacement' && <Badge ton="blue">note client remplacée</Badge>}
                                    </div>
                                    {/* Un remplacement (crayon) : l'ancien texte barre, puis le nouveau. */}
                                    {n.genre === 'remplacement' && n.avant && (
                                        <div style={styles.noteAvant}>{n.avant}</div>
                                    )}
                                    <div style={styles.noteTexte}>{n.texte}</div>
                                </li>
                            ))}
                        </ul>
                    )}

                    {/* Le journal n'apparait que s'il a quelque chose a dire
                        (partie 2) : pas de titre ni de « aucune action ». */}
                    {details.journal.length > 0 && <div style={styles.sousTitre}>Actions</div>}
                    {details.journal.length === 0
                        ? null
                        : <ul style={styles.journal}>
                            {details.journal.map((j) => (
                                <li key={j.id} style={styles.action}>
                                    <span style={styles.quand}>{dateHeure(j.cree_le)}</span>
                                    <Badge ton={tonAction(j.action)}>{libelleAction(j.action)}</Badge>
                                    <span style={styles.qui}>{j.utilisateur}</span>
                                    {j.detail && <span style={styles.detail}>{j.detail}</span>}
                                </li>
                            ))}
                          </ul>}
                </>
            )}
        </div>
    );
}

export function tonAction(action) {
    return {
        validation: 'sage', remise_a_valider: 'amber', signalement: 'amber',
        note: 'blue', mouvement_stock: 'ink', alerte_stock: 'red', retour_recu: 'sage', colis_retire: 'sage',
    }[action] ?? 'ink';
}

const styles = {
    panneau: { padding: '16px 20px', background: '#FBFCFA', borderTop: `1px solid ${C.sageLine}` },
    titreLigne: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 10 },
    titre: { font: `700 17px ${font}`, color: C.ink },
    etat: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
    etatTexte: { font: `13.5px ${font}`, color: C.soft },
    probleme: { font: `13.5px ${font}`, color: C.amber, display: 'inline-flex', gap: 6, alignItems: 'center' },
    erreur: { font: `13.5px ${font}`, color: C.red },
    photos: { display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12, font: `13.5px ${font}` },
    lien: { color: C.forest, textUnderlineOffset: 3 },
    colonnes: { display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 14 },
    sousTitre: {
        fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em',
        color: C.soft, fontWeight: 700, margin: '16px 0 8px',
    },
    notes: { listStyle: 'none', margin: '0 0 12px', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 },
    note: { padding: '8px 12px', borderRadius: 8, background: C.card, border: `1px solid ${C.line}` },
    noteTexte: { font: `14px/1.5 ${font}`, color: C.ink, whiteSpace: 'pre-wrap', marginTop: 4 },
    noteAvant: { font: `13px/1.4 ${font}`, color: C.soft, whiteSpace: 'pre-wrap', marginTop: 4, textDecoration: 'line-through' },
    journal: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 },
    action: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', font: `13.5px ${font}` },
    quand: { color: C.soft, whiteSpace: 'nowrap', minWidth: 120 },
    qui: { color: C.soft },
    detail: { color: C.ink },
};
