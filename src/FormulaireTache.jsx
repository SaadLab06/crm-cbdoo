// Formulaire de creation de tache, partage par la file et la fiche.
//
// DEPLIABLE, JAMAIS UNE MODALE — meme raison que le champ de note : une
// fenetre modale masque le contexte au moment precis ou l'on en a besoin pour
// ecrire un detail utile. Depuis une fiche, c'est la commande et l'historique
// qui permettent de formuler « verifier le colis parti le 28 ».
//
// Deux usages, un seul composant :
//   - depuis une FICHE : le client est impose, il n'y a rien a choisir ;
//   - depuis la FILE   : il faut designer quelqu'un, client existant ou
//                        numero libre.

import { useEffect, useRef, useState } from 'react';
import { C, font, mono } from './palette.js';
import { creerTache, creerClient, rechercherClients } from './api.js';
import { Carte, BoutonSecondaire } from './composants.jsx';
import { telephoneLisible } from './format.js';

// Propositions, pas contraintes : taches.type est du texte libre. La liste
// alimente un <datalist>, Jay peut ecrire autre chose.
const TYPES_PROPOSES = ['rappeler', 'verifier'];

// Les trois seules valeurs acceptees par taches_priorite_check. « normale »
// n'existe pas : c'est « moyenne », qui est aussi le defaut de la colonne.
const PRIORITES = [
    { valeur: 'haute', libelle: 'Haute' },
    { valeur: 'moyenne', libelle: 'Moyenne' },
    { valeur: 'basse', libelle: 'Basse' },
];

export default function FormulaireTache({ client, surCreee, surAnnuler, surOuvrirFiche, surErreurDonnees }) {
    const [type, setType] = useState('rappeler');
    const [detail, setDetail] = useState('');
    const [priorite, setPriorite] = useState('moyenne');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    const [conflit, setConflit] = useState(null);

    // Destinataire, seulement quand le client n'est pas impose.
    const [mode, setMode] = useState('client'); // 'client' | 'numero' | 'nouveau'
    const [choisi, setChoisi] = useState(null);
    const [numero, setNumero] = useState('');
    // Nouvelle fiche : le nom seul est obligatoire.
    const [nouveau, setNouveau] = useState({ nom: '', telephone: '', email: '', ville: '' });

    const premier = useRef(null);
    useEffect(() => { premier.current?.focus(); }, []);

    const destinatairePret = client
        || (mode === 'client' && choisi)
        || (mode === 'numero' && numero.trim().length > 0)
        || (mode === 'nouveau' && nouveau.nom.trim().length > 0);

    // UN BOUTON DESACTIVE DOIT DIRE POURQUOI.
    // Sans ca, l'interface attend quelque chose sans l'exprimer : on croit que
    // le bouton n'existe pas, ou qu'il est casse. C'est le meme defaut que la
    // carte au curseur pointeur dont le onClick etait jete — l'ecran promet ou
    // refuse sans jamais dire ce qu'il attend.
    // Une phrase a cote du bouton, pas une alerte : l'obstacle est attendu,
    // pas exceptionnel.
    const raisonInactif = (() => {
        if (type.trim().length === 0) return 'Indiquez un type de tâche.';
        if (destinatairePret) return null;
        if (mode === 'client') return 'Choisissez un client dans la liste.';
        if (mode === 'numero') return 'Saisissez un numéro.';
        return 'Indiquez au moins un nom.';
    })();

    async function envoyer(evenement) {
        evenement.preventDefault();
        if (enCours || type.trim().length === 0 || !destinatairePret) return;

        setEnCours(true);
        setErreur(null);
        try {
            const corps = { type, detail, priorite };

            if (client) {
                corps.client_id = client.id;
            } else if (mode === 'client') {
                corps.client_id = choisi.id;
            } else if (mode === 'nouveau') {
                // DEUX APPELS, PAS UN. La fiche d'abord, la tache ensuite.
                // Si le second echoue, il reste une fiche sans tache — sans
                // gravite, et Jay la retrouve dans l'onglet Clients. L'ordre
                // inverse perdrait le nom qu'il vient d'apprendre, qui est
                // precisement ce qu'on cherche a sauver.
                const { client: cree } = await creerClient({
                    nom: nouveau.nom,
                    telephone: nouveau.telephone,
                    email: nouveau.email,
                    ville: nouveau.ville,
                });
                corps.client_id = cree.id;
            } else {
                corps.numero = numero;
            }

            const { tache } = await creerTache(corps);
            surCreee(tache);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            // Le serveur renvoie un message utilisable tel quel — notamment
            // pour un numero qu'il a REFUSE de deviner, ou pour une adresse
            // deja prise, auquel cas il NOMME la fiche qui la detient.
            setErreur(err.message || 'La tâche n’a pas pu être créée.');
            setConflit(err.donnees?.conflit ?? null);
        } finally {
            setEnCours(false);
        }
    }

    return (
        <Carte style={styles.carte}>
            <form onSubmit={envoyer}>
                <div style={styles.rangee}>
                    <label style={styles.champBloc}>
                        <span style={styles.etiquette}>Type</span>
                        <input
                            ref={premier}
                            list="types-taches"
                            value={type}
                            onChange={(e) => setType(e.target.value)}
                            style={styles.saisie}
                            disabled={enCours}
                        />
                        <datalist id="types-taches">
                            {TYPES_PROPOSES.map((t) => <option key={t} value={t} />)}
                        </datalist>
                    </label>

                    <label style={styles.champBloc}>
                        <span style={styles.etiquette}>Priorité</span>
                        <select
                            value={priorite}
                            onChange={(e) => setPriorite(e.target.value)}
                            style={styles.saisie}
                            disabled={enCours}
                        >
                            {PRIORITES.map((p) => (
                                <option key={p.valeur} value={p.valeur}>{p.libelle}</option>
                            ))}
                        </select>
                    </label>
                </div>

                {!client && (
                    <Destinataire
                        mode={mode} setMode={setMode}
                        choisi={choisi} setChoisi={setChoisi}
                        numero={numero} setNumero={setNumero}
                        nouveau={nouveau} setNouveau={setNouveau}
                        enCours={enCours}
                        surErreurDonnees={surErreurDonnees}
                    />
                )}

                <label style={styles.champBloc}>
                    <span style={styles.etiquette}>Détail</span>
                    <textarea
                        value={detail}
                        onChange={(e) => setDetail(e.target.value)}
                        placeholder="Ce qu’il y a à faire, et pourquoi"
                        rows={2}
                        style={{ ...styles.saisie, resize: 'vertical' }}
                        disabled={enCours}
                    />
                </label>

                {erreur && (
                    <div style={styles.erreur}>
                        {erreur}
                        {conflit?.client_id && surOuvrirFiche && (
                            <>
                                {' '}
                                <button
                                    type="button"
                                    onClick={() => surOuvrirFiche(conflit.client_id)}
                                    style={styles.lienConflit}
                                >Ouvrir la fiche « {conflit.nom} »</button>
                            </>
                        )}
                    </div>
                )}

                <div style={styles.actions}>
                    <button
                        type="submit"
                        disabled={enCours || type.trim().length === 0 || !destinatairePret}
                        style={{
                            ...styles.bouton,
                            ...(enCours || !destinatairePret ? styles.boutonInactif : null),
                        }}
                    >
                        {enCours ? 'Création…' : 'Créer la tâche'}
                    </button>
                    <BoutonSecondaire onClick={surAnnuler} disabled={enCours}>
                        Annuler
                    </BoutonSecondaire>
                    {raisonInactif && !enCours && (
                        <span style={styles.raison}>{raisonInactif}</span>
                    )}
                    {client && !raisonInactif && (
                        <span style={styles.pour}>pour {client.nom}</span>
                    )}
                </div>
            </form>
        </Carte>
    );
}

/**
 * Choix du destinataire depuis la file : un client existant, ou un numero.
 *
 * La recherche client REUTILISE /api/clients — la meme route que l'onglet
 * Clients, avec ses quatre facons de trouver quelqu'un. Rien de nouveau cote
 * serveur.
 */
function Destinataire({ mode, setMode, choisi, setChoisi, numero, setNumero, nouveau, setNouveau, enCours, surErreurDonnees }) {
    const [saisie, setSaisie] = useState('');
    const [resultats, setResultats] = useState([]);

    useEffect(() => {
        const q = saisie.trim();
        if (mode !== 'client' || q.length === 0 || choisi) { setResultats([]); return; }
        let vivant = true;
        const minuteur = setTimeout(async () => {
            try {
                const r = await rechercherClients(q);
                if (vivant) setResultats(r.resultats.slice(0, 6));
            } catch (err) {
                if (err.name === 'SessionExpiree') surErreurDonnees(err);
            }
        }, 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [saisie, mode, choisi, surErreurDonnees]);

    return (
        <div style={styles.destinataire}>
            <div style={styles.bascule}>
                {[['client', 'Client existant'], ['numero', 'Numéro seul'], ['nouveau', 'Nouvelle fiche']].map(([v, l]) => (
                    <label key={v} style={styles.radio}>
                        <input
                            type="radio"
                            checked={mode === v}
                            onChange={() => { setMode(v); setChoisi(null); }}
                            disabled={enCours}
                        />
                        {l}
                    </label>
                ))}
            </div>

            {mode === 'client' ? (
                choisi ? (
                    <div style={styles.choisi}>
                        <strong>{choisi.nom}</strong>
                        {choisi.telephone && (
                            <span style={styles.choisiTel}>{telephoneLisible(choisi.telephone)}</span>
                        )}
                        <BoutonSecondaire onClick={() => { setChoisi(null); setSaisie(''); }}>
                            Changer
                        </BoutonSecondaire>
                    </div>
                ) : (
                    <>
                        <input
                            type="search"
                            value={saisie}
                            onChange={(e) => setSaisie(e.target.value)}
                            placeholder="Nom, e-mail, téléphone ou n° de commande"
                            style={styles.saisie}
                            disabled={enCours}
                        />
                        {resultats.length > 0 && (
                            <div style={styles.propositions}>
                                {resultats.map((c) => (
                                    <button
                                        key={c.id}
                                        type="button"
                                        onClick={() => setChoisi(c)}
                                        style={styles.proposition}
                                    >
                                        {c.nom}
                                        {c.telephone && (
                                            <span style={styles.propositionTel}>
                                                {telephoneLisible(c.telephone)}
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        )}
                    </>
                )
            ) : mode === 'nouveau' ? (
                <div style={styles.nouvelleFiche}>
                    {/* Le NOM seul est obligatoire : c'est la seule colonne
                        NOT NULL de clients, et c'est la raison d'etre de la
                        fiche. L'e-mail est facultatif depuis la migration
                        001 — Jay ne l'aura pas au telephone. */}
                    <input
                        value={nouveau.nom}
                        onChange={(e) => setNouveau({ ...nouveau, nom: e.target.value })}
                        placeholder="Nom (obligatoire)"
                        style={styles.saisie}
                        disabled={enCours}
                    />
                    <input
                        type="tel"
                        value={nouveau.telephone}
                        onChange={(e) => setNouveau({ ...nouveau, telephone: e.target.value })}
                        placeholder="Téléphone"
                        style={{ ...styles.saisie, fontFamily: mono }}
                        disabled={enCours}
                    />
                    <input
                        type="email"
                        value={nouveau.email}
                        onChange={(e) => setNouveau({ ...nouveau, email: e.target.value })}
                        placeholder="E-mail (facultatif)"
                        style={styles.saisie}
                        disabled={enCours}
                    />
                    <input
                        value={nouveau.ville}
                        onChange={(e) => setNouveau({ ...nouveau, ville: e.target.value })}
                        placeholder="Ville (facultatif)"
                        style={styles.saisie}
                        disabled={enCours}
                    />
                    <div style={styles.aide}>
                        La fiche est créée avec la tâche. Dès qu’elle existe, le
                        nom apparaîtra dans la notification d’appel du téléphone.
                    </div>
                </div>
            ) : (
                <>
                    <input
                        type="tel"
                        value={numero}
                        onChange={(e) => setNumero(e.target.value)}
                        placeholder="06 42 18 77 03 ou +48 533 910 267"
                        style={{ ...styles.saisie, fontFamily: mono }}
                        disabled={enCours}
                    />
                    {/* Le serveur REFUSE ce dont il n'est pas sur plutot que
                        de deviner : on annonce donc ce qu'il accepte. */}
                    <div style={styles.aide}>
                        10 chiffres pour un numéro français, ou un indicatif
                        international explicite. Un numéro incomplet est refusé.
                    </div>
                </>
            )}
        </div>
    );
}

const styles = {
    carte: { padding: '16px 18px', marginBottom: 14, background: '#FBFCFA', borderColor: C.sageLine },
    rangee: { display: 'flex', gap: 12, flexWrap: 'wrap' },
    champBloc: { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 180, marginBottom: 12 },
    etiquette: { fontSize: 12, color: C.soft, marginBottom: 5 },
    saisie: {
        font: `14px ${font}`, color: C.ink, padding: '9px 11px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.card, outlineColor: C.forest, width: '100%',
    },
    destinataire: { marginBottom: 12 },
    bascule: { display: 'flex', gap: 16, marginBottom: 8, fontSize: 13.5, color: C.ink },
    radio: { display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' },
    choisi: { display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, flexWrap: 'wrap' },
    choisiTel: { fontFamily: mono, fontSize: 13, color: C.soft },
    propositions: { display: 'flex', flexDirection: 'column', marginTop: 6, border: `1px solid ${C.line}`, borderRadius: 8, overflow: 'hidden' },
    proposition: {
        display: 'flex', justifyContent: 'space-between', gap: 10,
        font: `14px ${font}`, color: C.ink, background: C.card,
        border: 'none', borderBottom: `1px solid ${C.line}`,
        padding: '9px 11px', cursor: 'pointer', textAlign: 'left',
    },
    propositionTel: { fontFamily: mono, fontSize: 12.5, color: C.soft },
    aide: { fontSize: 12, color: C.soft, marginTop: 5 },
    nouvelleFiche: { display: 'flex', flexDirection: 'column', gap: 8 },
    lienConflit: {
        font: `600 13.5px ${font}`, color: C.red, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    erreur: { color: C.red, fontSize: 13.5, marginBottom: 10 },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
    bouton: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    pour: { fontSize: 13, color: C.soft },
    raison: { fontSize: 13, color: C.amber },
};
