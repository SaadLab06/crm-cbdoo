// Ecran de recherche.
//
// Le point d'entree de la journee de Jay : le telephone sonne, la
// notification Tasker donne un nom, il tape ce nom ici et ouvre la fiche
// PENDANT l'appel. Tout est dimensionne pour ca — le champ prend le focus au
// chargement, et un resultat s'ouvre en un clic.
//
// Quatre facons de trouver quelqu'un : nom, email, telephone, numero de
// commande. Le serveur decide, l'ecran ne fait qu'afficher.

import { useEffect, useRef, useState } from 'react';
import { C, font } from './palette.js';
import { rechercherClients } from './api.js';
import { Badge, Carte, Vide, BoutonSecondaire } from './composants.jsx';
import { telephoneLisible, motifTelephone, dateCourte, euros, statutCommande } from './format.js';

export default function Recherche({ surOuvrirFiche, surRetour, surErreurDonnees }) {
    const [saisie, setSaisie] = useState('');
    const [reponse, setReponse] = useState(null);
    const [enCours, setEnCours] = useState(false);
    const [echec, setEchec] = useState(false);
    const champ = useRef(null);

    useEffect(() => { champ.current?.focus(); }, []);

    // Recherche differee : on attend que la frappe se calme plutot que
    // d'interroger le serveur a chaque touche. 250 ms est assez court pour
    // paraitre instantane, assez long pour ne pas lancer huit requetes en
    // tapant un nom.
    useEffect(() => {
        const q = saisie.trim();
        if (q.length === 0) { setReponse(null); setEchec(false); return; }

        let vivant = true;
        const minuteur = setTimeout(async () => {
            setEnCours(true);
            try {
                const r = await rechercherClients(q);
                if (vivant) { setReponse(r); setEchec(false); }
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                // On distingue soigneusement l'echec du resultat vide :
                // afficher « aucun resultat » alors que la base est tombee
                // ferait croire a Jay que le client n'existe pas.
                setEchec(true);
                setReponse(null);
            } finally {
                if (vivant) setEnCours(false);
            }
        }, 250);

        return () => { vivant = false; clearTimeout(minuteur); };
    }, [saisie, surErreurDonnees]);

    const clients = reponse?.resultats ?? [];
    const orphelines = reponse?.commandes_orphelines ?? [];
    const aCherche = saisie.trim().length > 0 && reponse !== null;

    return (
        <div style={styles.page}>
            {/* La file est l'accueil : on y revient, on n'y arrive pas par
                hasard. Le titre en en-tete y ramene aussi. */}
            {surRetour && (
                <div style={styles.retour}>
                    <BoutonSecondaire onClick={surRetour}>← Retour à la file</BoutonSecondaire>
                </div>
            )}
            <input
                ref={champ}
                type="search"
                value={saisie}
                onChange={(e) => setSaisie(e.target.value)}
                placeholder="Nom, e-mail, téléphone ou numéro de commande"
                style={styles.champ}
                autoComplete="off"
            />

            <div style={styles.etat}>
                {enCours && 'Recherche…'}
                {!enCours && aCherche && !echec && (
                    `${clients.length + orphelines.length} résultat${clients.length + orphelines.length > 1 ? 's' : ''}`
                )}
                {reponse?.tronque && ' — liste tronquée'}
            </div>

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Impossible de savoir si cette personne existe. Réessayez dans un instant.
                </Carte>
            )}

            {aCherche && !echec && clients.length === 0 && orphelines.length === 0 && (
                <Carte><Vide>Aucune fiche ne correspond à « {saisie.trim()} ».</Vide></Carte>
            )}

            {clients.map((c) => (
                <LigneClient key={c.id} client={c} surOuvrir={() => surOuvrirFiche(c.id)} />
            ))}

            {orphelines.map((o) => <CommandeOrpheline key={o.id} commande={o} />)}
        </div>
    );
}

function LigneClient({ client, surOuvrir }) {
    const tel = telephoneLisible(client.telephone);
    const motif = !client.telephone ? motifTelephone(client.telephone_motif) : null;

    return (
        <Carte
            style={styles.ligne}
            onClick={surOuvrir}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    // Sans preventDefault, la barre d'espace fait defiler la
                    // page en plus d'ouvrir la fiche.
                    e.preventDefault();
                    surOuvrir();
                }
            }}
        >
            <div style={styles.ligneHaut}>
                <span style={styles.nom}>{client.nom}</span>
                {client.trouve_par_commande && (
                    <Badge ton="blue">via la commande {client.trouve_par_commande}</Badge>
                )}
                {client.nb_commandes !== null && client.nb_commandes > 0 && (
                    <Badge ton="ink">
                        {client.nb_commandes} commande{client.nb_commandes > 1 ? 's' : ''}
                    </Badge>
                )}
            </div>
            <div style={styles.ligneBas}>
                {/* Un numero absent n'est pas un blanc : on dit POURQUOI,
                    sinon Jay croit a un defaut d'affichage. */}
                <span>{tel ?? (motif ? `— ${motif}` : '—')}</span>
                {client.email && <span>· {client.email}</span>}
                {client.ville && <span>· {client.ville}</span>}
                {client.derniere_commande && (
                    <span>· dernière commande le {dateCourte(client.derniere_commande)}</span>
                )}
            </div>
        </Carte>
    );
}

/**
 * Commande sans fiche client.
 *
 * Le cas existe : commandes.client_id est en ON DELETE SET NULL, la
 * suppression d'une fiche orpheline ses commandes au lieu de les detruire.
 * Il faut donc afficher quelque chose d'UTILE plutot que rien — Jay doit
 * pouvoir repondre au telephone avec ce qu'il a sous les yeux.
 */
function CommandeOrpheline({ commande }) {
    const statut = statutCommande(commande.statut);
    return (
        <Carte style={styles.orpheline}>
            <div style={styles.ligneHaut}>
                <span style={styles.nom}>
                    Commande {commande.numero_affiche ?? commande.id}
                </span>
                <Badge ton={statut.ton}>{statut.texte}</Badge>
                <Badge ton="amber">Aucune fiche client</Badge>
            </div>
            <div style={styles.ligneBas}>
                <span>{dateCourte(commande.date_commande)}</span>
                {commande.total_cts !== null && <span>· {euros(commande.total_cts)}</span>}
                {commande.transporteur && <span>· {commande.transporteur}</span>}
                {commande.tracking && <span>· suivi {commande.tracking}</span>}
            </div>
            {commande.lignes?.length > 0 && (
                <div style={styles.produits}>
                    {commande.lignes.map((l, i) => (
                        <div key={i}>{l.quantite} × {l.produit}</div>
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
    page: { maxWidth: 900, margin: '0 auto', padding: '20px 24px 48px' },
    retour: { marginBottom: 16 },
    champ: {
        width: '100%', font: `17px ${font}`, color: C.ink,
        padding: '13px 16px', border: `1px solid ${C.sageLine}`,
        borderRadius: 10, background: C.card, outlineColor: C.forest,
    },
    etat: { minHeight: 20, margin: '10px 2px 14px', fontSize: 13, color: C.soft },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    ligne: { padding: '14px 16px', marginBottom: 10, cursor: 'pointer' },
    orpheline: { padding: '14px 16px', marginBottom: 10, borderColor: '#E8D3AE' },
    ligneHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    nom: { fontWeight: 600, fontSize: 16, color: C.ink },
    ligneBas: {
        display: 'flex', gap: 6, flexWrap: 'wrap',
        marginTop: 6, fontSize: 13.5, color: C.soft,
    },
    produits: { marginTop: 10, fontSize: 13.5, color: C.ink },
    noteOrpheline: { marginTop: 10, fontSize: 12.5, color: C.amber },
};
