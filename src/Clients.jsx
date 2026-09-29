// Onglet Clients — le fichier client en TABLEAU, filtre par la recherche.
//
// Forme reprise de reference/crm_sav_cbdoo_prototype.jsx : tableau plein
// largeur, champ de recherche au-dessus a droite, ligne cliquable vers la
// fiche. Le prototype est la maquette validee, pas une inspiration.
//
// La saisie vide ne renvoie plus une liste vide mais TOUT le fichier : une
// page qui s'ouvre sur du blanc n'apprend rien, et 15 clients tiennent a
// l'ecran. Le champ filtre, il ne conditionne plus l'affichage.
//
// Quatre facons de trouver quelqu'un : nom, e-mail, telephone, numero de
// commande. Le serveur decide, l'ecran n'affiche que ce qu'il rend.
//
// PAGINATION SERVEUR (partie 2.6, 29/09/2026) : 50 fiches par page, le
// total reel dans le titre ; un filtre sur le champ cherche et un sur la
// fidelite (Premier achat / Deja client). Tout est memorise pour le retour
// d'une fiche.

import { useEffect, useRef, useState } from 'react';
import { C, font, mono } from './palette.js';
import { rechercherClients } from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide } from './composants.jsx';
import {
    ancrage, filtresMemorises, memoriserDepart, memoriserFiltres, useRetourEnPlace,
} from './navigation.js';
import {
    telephoneLisible, motifTelephone, dateCourte, euros, statutCommande,
    badgeFidelite, lignesProduitsAffichees,
} from './format.js';

// Le champ cherche : le serveur accepte ces quatre valeurs, et '' pour tout.
const CHAMPS = [
    { valeur: '', texte: 'Tout', indice: 'Nom, e-mail, téléphone ou n° de commande' },
    { valeur: 'nom', texte: 'Nom', indice: 'Nom' },
    { valeur: 'telephone', texte: 'Téléphone', indice: 'Téléphone' },
    { valeur: 'email', texte: 'E-mail', indice: 'E-mail' },
    { valeur: 'commande', texte: 'N° commande', indice: 'N° de commande' },
];
// Les deux cas de badgeFidelite (format.js) qu'on peut isoler.
const FIDELITES = [
    { valeur: 'premier', texte: 'Premier achat' },
    { valeur: 'deja', texte: 'Déjà client' },
];

export default function Clients({ surOuvrirFiche, surErreurDonnees }) {
    // La recherche est retrouvee au retour d'une fiche. L'ecran est demonte
    // en partant — c'est voulu, il doit se recharger —, la saisie vivrait
    // donc le temps d'un aller. Jay cherche « Dupont », ouvre la fiche,
    // revient : il retrouvait un champ vide et tout le fichier.
    const memo = filtresMemorises('clients', { saisie: '', champ: '', fidelite: '', page: 1 });
    const [saisie, setSaisie] = useState(memo.saisie);
    const [champChoisi, setChampChoisi] = useState(memo.champ ?? '');
    const [fidelite, setFidelite] = useState(memo.fidelite ?? '');
    const [page, setPage] = useState(memo.page ?? 1);
    const [reponse, setReponse] = useState(null);
    const [enCours, setEnCours] = useState(false);
    const [echec, setEchec] = useState(false);
    const champ = useRef(null);

    useEffect(() => { champ.current?.focus(); }, []);

    useEffect(() => { memoriserFiltres('clients', { saisie, champ: champChoisi, fidelite, page }); },
        [saisie, champChoisi, fidelite, page]);

    useRetourEnPlace('clients', reponse ? (reponse.resultats ?? []).map((c) => c.id) : null);

    // Recherche differee : on attend que la frappe se calme plutot que
    // d'interroger le serveur a chaque touche. Le premier appel part avec une
    // saisie vide et ramene tout le fichier.
    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(async () => {
            setEnCours(true);
            try {
                const r = await rechercherClients(saisie.trim(), { page, champ: champChoisi, fidelite });
                if (vivant) {
                    setReponse(r); setEchec(false);
                    // Une page au-dela de la derniere (filtre resserre) :
                    // le serveur a rendu la derniere, on s'y cale.
                    if (r.page && r.page !== page) setPage(r.page);
                }
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                // On distingue soigneusement l'echec du resultat vide :
                // afficher « aucun client » alors que la base est tombee
                // ferait croire a Jay que le fichier est vide.
                setEchec(true);
                setReponse(null);
            } finally {
                if (vivant) setEnCours(false);
            }
        }, saisie.trim().length === 0 ? 0 : 250);

        return () => { vivant = false; clearTimeout(minuteur); };
    }, [saisie, page, champChoisi, fidelite, surErreurDonnees]);

    const clients = reponse?.resultats ?? [];
    const orphelines = reponse?.commandes_orphelines ?? [];
    const filtre = saisie.trim().length > 0 || fidelite !== '';
    const total = reponse?.total ?? clients.length;
    const pages = reponse?.pages ?? 1;
    // Changer la recherche ou un filtre ramene en page 1.
    const chercher = (v) => { setSaisie(v); setPage(1); };
    const choisirChamp = (v) => { setChampChoisi(v); setPage(1); };
    const choisirFidelite = (v) => { setFidelite(v === fidelite ? '' : v); setPage(1); };

    return (
        <div style={styles.page}>
            <TitreSection
                titre={reponse && !echec
                    ? `Clients — ${total}${filtre ? ' trouvé' + (total > 1 ? 's' : '') : ''}`
                    : 'Clients'}
                droite={
                    <div style={styles.outils}>
                        <select value={champChoisi} onChange={(e) => choisirChamp(e.target.value)}
                            style={styles.liste} aria-label="Chercher dans">
                            {CHAMPS.map((c) => <option key={c.valeur} value={c.valeur}>{c.texte}</option>)}
                        </select>
                        <input
                            ref={champ}
                            type="search"
                            value={saisie}
                            onChange={(e) => chercher(e.target.value)}
                            placeholder={CHAMPS.find((c) => c.valeur === champChoisi)?.indice ?? ''}
                            style={styles.champ}
                            autoComplete="off"
                        />
                    </div>
                }
            />

            <div style={styles.filtres} role="radiogroup">
                {FIDELITES.map((f) => (
                    <button key={f.valeur} type="button" role="radio" aria-checked={fidelite === f.valeur}
                        onClick={() => choisirFidelite(f.valeur)}
                        style={{ ...styles.pastille, ...(fidelite === f.valeur ? styles.pastilleActive : null) }}>
                        {f.texte}
                    </button>
                ))}
                {pages > 1 && (
                    <span style={styles.pagination}>
                        <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} style={styles.boutonPage}>‹</button>
                        <span style={styles.pageTexte}>page {page} / {pages}</span>
                        <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} style={styles.boutonPage}>›</button>
                    </span>
                )}
            </div>

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Le fichier client ne peut pas être lu. Ce n’est pas une liste
                    vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && reponse === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && reponse !== null && (
                clients.length === 0
                    ? <Carte><Vide>
                        {filtre
                            ? (saisie.trim() ? `Aucune fiche ne correspond à « ${saisie.trim()} ».` : 'Aucune fiche.')
                            : 'Aucune fiche client dans la base.'}
                      </Vide></Carte>
                    : <Carte style={styles.carteTableau}>
                        <div style={styles.defilement}>
                            <table style={styles.tableau}>
                                <thead>
                                    <tr>
                                        <Th>Client</Th>
                                        <Th>Téléphone</Th>
                                        <Th>Ville</Th>
                                        <Th>Préférences</Th>
                                        <Th>Dernière commande</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {clients.map((c, rang) => (
                                        <LigneClient
                                            key={c.id}
                                            client={c}
                                            ancre={ancrage('clients', c.id)}
                                            surOuvrir={() => {
                                                memoriserDepart('clients', c.id, rang);
                                                surOuvrirFiche(c.id);
                                            }}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                      </Carte>
            )}

            {enCours && reponse !== null && <div style={styles.etat}>Recherche…</div>}
            {pages > 1 && (
                <div style={styles.paginationBas}>
                    <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} style={styles.boutonPage}>‹</button>
                    <span style={styles.pageTexte}>page {page} / {pages}</span>
                    <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} style={styles.boutonPage}>›</button>
                </div>
            )}

            {orphelines.length > 0 && (
                <div style={styles.sectionOrphelines}>
                    <TitreSection titre="Commandes sans fiche client" />
                    {orphelines.map((o) => <CommandeOrpheline key={o.id} commande={o} />)}
                </div>
            )}
        </div>
    );
}

function LigneClient({ client, surOuvrir, ancre }) {
    const tel = telephoneLisible(client.telephone);
    const motif = !client.telephone ? motifTelephone(client.telephone_motif) : null;
    const aime = client.aime ?? [];
    const evite = client.evite ?? [];
    const statut = client.derniere_commande_statut
        ? statutCommande(client.derniere_commande_statut)
        : null;
    const fidelite = badgeFidelite(client.nb_commandes, client.historique_complet);

    return (
        <tr
            {...ancre}
            onClick={surOuvrir}
            style={{ cursor: 'pointer' }}
            onMouseEnter={(e) => { e.currentTarget.style.background = '#F7FAF6'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
        >
            <Td style={{ fontWeight: 700 }}>
                {client.nom}
                {/* MEME REGLE QUE SUR LA FICHE, MEME FONCTION. La liste
                    n'a pas les commandes du client : le serveur lui rend
                    nb_commandes et historique_complet (bool_or(primo)),
                    la fiche les derive des lignes qu'elle a deja. Deux
                    facons d'obtenir les MEMES DEUX FAITS, mais une seule
                    implementation de la REGLE — c'est elle qui pouvait
                    diverger, pas un count. */}
                <div style={styles.fidelite}>
                    <Badge ton={fidelite.ton}>{fidelite.texte}</Badge>
                    {fidelite.precision && (
                        <span style={styles.absent}>{fidelite.precision}</span>
                    )}
                </div>
                {client.trouve_par_commande && (
                    <div style={styles.viaCommande}>
                        via la commande {client.trouve_par_commande}
                    </div>
                )}
            </Td>

            {/* Chasse fixe : un numero se lit chiffre par chiffre pour etre
                recopie sur un clavier de telephone. Un numero absent n'est pas
                un blanc, on dit POURQUOI — sinon Jay croit a un bug. */}
            <Td style={{ fontFamily: mono, fontSize: 12.5 }}>
                {tel ?? <span style={styles.absent}>{motif ?? '—'}</span>}
            </Td>

            <Td>{client.ville || <span style={styles.absent}>—</span>}</Td>

            <Td>
                <div style={styles.preferences}>
                    {aime.map((a) => <Badge key={`a-${a}`} ton="sage">👍 {a}</Badge>)}
                    {evite.map((e) => <Badge key={`e-${e}`} ton="red">👎 {e}</Badge>)}
                    {aime.length + evite.length === 0 && <span style={styles.absent}>—</span>}
                </div>
            </Td>

            <Td>
                {statut
                    ? <>
                        <Badge ton={statut.ton}>{statut.texte}</Badge>
                        {client.derniere_commande && (
                            <div style={styles.dateCommande}>
                                {dateCourte(client.derniere_commande)}
                            </div>
                        )}
                      </>
                    : <span style={styles.absent}>Aucune commande</span>}
            </Td>
        </tr>
    );
}

/**
 * Commande sans fiche client — commandes.client_id est en ON DELETE SET NULL.
 * On montre ce que la base sait plutot que rien, et on dit pourquoi rien ne
 * s'ouvre au clic. Meme traitement que la tache orpheline de la file.
 */
function CommandeOrpheline({ commande }) {
    const statut = statutCommande(commande.statut);
    return (
        <Carte style={styles.orpheline}>
            <div style={styles.orphelineHaut}>
                <span style={styles.orphelineNom}>
                    Commande {commande.numero_affiche ?? commande.id}
                </span>
                <Badge ton={statut.ton}>{statut.texte}</Badge>
                <Badge ton="amber">Aucune fiche client</Badge>
            </div>
            <div style={styles.orphelineBas}>
                {[
                    dateCourte(commande.date_commande),
                    commande.total_cts !== null ? euros(commande.total_cts) : null,
                    commande.transporteur,
                    commande.tracking ? `suivi ${commande.tracking}` : null,
                ].filter(Boolean).map((m, i) => <span key={i}>{i > 0 && '· '}{m}</span>)}
            </div>
            {commande.lignes?.length > 0 && (
                <div style={styles.produits}>
                    {lignesProduitsAffichees(commande.lignes).map((x) => (
                        <div key={x.cle}>{x.libelle}</div>
                    ))}
                </div>
            )}
            <div style={styles.noteOrpheline}>
                Cette commande n’est rattachée à aucune fiche. Les informations
                ci-dessus sont tout ce que la base contient à son sujet.
            </div>
        </Carte>
    );
}

const styles = {
    // Sous le nom, comme « via la commande… » : une precision sur la ligne,
    // pas une colonne de plus. Le tableau n'a pas besoin de s'elargir pour
    // porter deux mots.
    fidelite: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 4,
                fontWeight: 400 },
    page: { maxWidth: 1120, margin: '0 auto', padding: '28px 24px 48px' },
    champ: {
        font: `14px ${font}`, color: C.ink, padding: '9px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9,
        background: C.card, outlineColor: C.forest, minWidth: 300,
    },
    outils: { display: 'flex', gap: 8, alignItems: 'center' },
    liste: {
        font: `13.5px ${font}`, color: C.ink, padding: '9px 10px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9, background: C.card,
    },
    filtres: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '0 0 12px' },
    pastille: {
        font: `600 12.5px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 999, padding: '4px 11px', cursor: 'pointer',
    },
    pastilleActive: { background: C.forest, borderColor: C.forest, color: '#FFFFFF' },
    pagination: { display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 'auto' },
    paginationBas: { display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'flex-end', marginTop: 10 },
    pageTexte: { font: `600 13px ${font}`, color: C.soft },
    boutonPage: {
        font: `700 14px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 7, padding: '2px 10px', cursor: 'pointer',
    },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    carteTableau: { overflow: 'hidden' },
    // Le tableau defile horizontalement dans sa carte plutot que de faire
    // defiler la page entiere : la cible est le PC, mais cinq colonnes sur un
    // portable etroit deborderaient.
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    preferences: { display: 'flex', gap: 4, flexWrap: 'wrap' },
    absent: { color: C.soft, fontSize: 12.5 },
    dateCommande: { fontSize: 12, color: C.soft, marginTop: 4 },
    viaCommande: { fontSize: 12, color: C.blue, fontWeight: 400, marginTop: 3 },
    sectionOrphelines: { marginTop: 28 },
    orpheline: { padding: '14px 16px', marginBottom: 10, borderColor: '#E8D3AE' },
    orphelineHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    orphelineNom: { fontWeight: 600, fontSize: 16, color: C.ink },
    orphelineBas: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, fontSize: 13.5, color: C.soft },
    produits: { marginTop: 10, fontSize: 13.5, color: C.ink },
    noteOrpheline: { marginTop: 10, fontSize: 12.5, color: C.amber },
};
