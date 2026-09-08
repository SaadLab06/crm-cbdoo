// Mails — vue conversation, liste a gauche, fil a droite.
//
// PAS DE FLECHE RETOUR ICI, ET C'EST CONDITIONNEL — voir CLAUDE.md section 5,
// « La navigation ». Cet ecran est a DEUX VOLETS : choisir un fil ne quitte
// rien, la liste reste affichee a gauche. Une fleche y ramenerait nulle part.
//
// LA REGLE TOMBE DES QUE LES DEUX VOLETS NE TIENNENT PLUS COTE A COTE. Sur
// telephone la grille se replie, la liste disparait quand un fil s'ouvre, et
// l'ecran devient un vrai ecran de detail : LA FLECHE DEVIENT ALORS
// OBLIGATOIRE. Ne lis pas « jamais de fleche », lis « pas de fleche tant que
// les deux volets sont visibles ensemble ».
//
// =====================================================================
// TOUT EST ORGANISE PAR gmail_thread_id, JAMAIS PAR client_id.
//
// Meme raisonnement que les conversations SMS, ou la cle est le numero :
// client_id est rarement rempli sur les interactions mail, et le fil Gmail
// est la cle STABLE — c'est la que Gmail regroupe deja l'echange.
//
// L'ETAT « TRAITE » VIENT DE GMAIL, via le libelle crm-traite : c'est une
// propriete du FIL, ecrite par n8n sur toutes les lignes du thread. Le
// bouton « Traité » passe par le webhook n8n qui pose le libelle ET met la
// base a jour avant de repondre — recharger apres le clic suffit. Le retour
// a « a traiter » est automatique cote n8n quand le client repond.
//
// PAS DE BULLES, contrairement aux SMS, et c'est voulu : les mails sont
// longs, les bulles les rendent illisibles — et la difference de forme aide
// Jay a savoir ou il est. Chaque message est un bloc pleine largeur, au
// gabarit de l'encadre du prototype.
//
// LA REPONSE PART PAR LE WEBHOOK n8n (POST /api/mails/repondre), qui envoie
// via Gmail dans le bon fil et journalise le mail_envoye AVANT de repondre :
// recharger le fil apres un succes suffit a faire apparaitre le message.
// Pas de brouillon pre-rempli, pas d'IA — le brouillon du prototype est hors
// perimetre (Lot 6).
// =====================================================================

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireMailsConversations, lireMailFil, repondreMail, traiterMail } from './api.js';
import { Badge, Carte, Vide, BoutonSecondaire } from './composants.jsx';
import { dateHeure } from './format.js';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { CarteCommande } from './Fiche.jsx';

// « À traiter » d'abord : c'est la pile de travail de Jay, les deux autres
// sont des consultations.
const FILTRES = [
    { id: 'a_traiter', libelle: 'À traiter' },
    { id: 'traites', libelle: 'Traités' },
    { id: 'tous', libelle: 'Tous' },
];

export default function Mails({ surOuvrirFiche, surErreurDonnees }) {
    const [liste, setListe] = useState(null);
    const [echec, setEchec] = useState(false);
    // Filtre, recherche ET FIL OUVERT sont retrouves au retour d'une fiche.
    // Le fil compte autant que le filtre : ouvrir la fiche du client depuis un
    // mail puis revenir rouvrait la liste sur rien, et Jay devait retrouver
    // son fil a la main pour repondre.
    const memoire = filtresMemorises('mails', { filtre: 'a_traiter', saisie: '', choisi: null });
    const [choisi, setChoisi] = useState(memoire.choisi);
    const [filtre, setFiltre] = useState(memoire.filtre);
    const [saisie, setSaisie] = useState(memoire.saisie);

    useEffect(() => {
        memoriserFiltres('mails', { filtre, saisie, choisi });
    }, [filtre, saisie, choisi]);

    const chargerListe = useCallback(async () => {
        try {
            const d = await lireMailsConversations(filtre, saisie.trim());
            setListe(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [filtre, saisie, surErreurDonnees]);

    // Recherche differee, meme forme que l'onglet Clients : on attend que la
    // frappe se calme plutot que d'interroger le serveur a chaque touche. Un
    // changement d'onglet ou une saisie vide partent immediatement.
    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(async () => {
            if (vivant) await chargerListe();
        }, saisie.trim().length === 0 ? 0 : 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [chargerListe, saisie]);

    if (echec) {
        return (
            <Carte style={styles.alerte}>
                <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                Les mails ne peuvent pas être lus.
            </Carte>
        );
    }
    if (liste === null) return <div style={styles.attente}>Chargement…</div>;

    return (
        <div style={styles.grille}>
            <div style={styles.volet}>
                <div style={styles.pilules}>
                    {FILTRES.map((f) => (
                        <button
                            key={f.id}
                            type="button"
                            onClick={() => setFiltre(f.id)}
                            aria-current={filtre === f.id ? 'true' : undefined}
                            style={filtre === f.id ? styles.piluleActive : styles.pilule}
                        >{f.libelle}</button>
                    ))}
                </div>

                {/* La recherche porte sur l'adresse et le nom du client
                    rattache — pas le sujet, pas le corps. C'est le serveur
                    qui filtre, comme l'onglet Clients. */}
                <input
                    value={saisie}
                    onChange={(e) => setSaisie(e.target.value)}
                    placeholder="Adresse ou nom du client…"
                    style={styles.champ}
                />

                {liste.conversations.length === 0
                    ? <Carte><Vide>
                        {saisie.trim().length > 0
                            ? 'Aucun fil ne correspond à cette recherche.'
                            : filtre === 'a_traiter'
                            ? 'Aucun mail à traiter.'
                            : filtre === 'traites'
                            ? 'Aucun fil traité.'
                            : 'Aucune conversation mail.'}
                      </Vide></Carte>
                    : liste.conversations.map((c) => (
                        <LigneMail
                            key={c.thread}
                            conversation={c}
                            actif={choisi === c.thread}
                            surChoisir={() => setChoisi(c.thread)}
                        />
                    ))}
                {liste.tronque && <div style={styles.etat}>Liste tronquée.</div>}
            </div>

            <div style={styles.fil}>
                {choisi
                    ? <Fil
                        thread={choisi}
                        surOuvrirFiche={surOuvrirFiche}
                        surMajListe={chargerListe}
                        surErreurDonnees={surErreurDonnees}
                      />
                    : <Carte><Vide>
                        Choisissez une conversation pour lire le fil et répondre.
                      </Vide></Carte>}
            </div>
        </div>
    );
}

function LigneMail({ conversation, actif, surChoisir }) {
    return (
        <Carte
            style={{ ...styles.ligne, ...(actif ? styles.ligneActive : null) }}
            onClick={surChoisir}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); surChoisir(); }
            }}
        >
            <div style={styles.ligneHaut}>
                {/* SANS FICHE, L'ADRESSE EST LE TITRE, en chasse fixe — meme
                    convention que le numero dans les conversations SMS : Jay
                    lit deja la chasse fixe comme « quelqu'un sans fiche ». */}
                {conversation.client_nom
                    ? <span style={styles.nom}>{conversation.client_nom}</span>
                    : <span style={styles.adresseTitre}>
                        {conversation.correspondant ?? 'adresse inconnue'}
                      </span>}
                {/* Un fil traite n'est JAMAIS en retard : le serveur
                    construit en_retard ainsi, on ne le recalcule pas ici. */}
                {conversation.en_retard && <Badge ton="red">En retard</Badge>}
                <Badge ton={conversation.traite ? 'sage' : 'amber'}>
                    {conversation.traite ? 'traité' : 'à traiter'}
                </Badge>
            </div>

            <div style={styles.sujet}>
                {conversation.sujet ?? <em>sans sujet</em>}
            </div>
            <div style={styles.ligneDate}>
                {dateHeure(conversation.derniere_date)} · {conversation.nb_messages} message
                {conversation.nb_messages > 1 ? 's' : ''}
            </div>
        </Carte>
    );
}

function Fil({ thread, surOuvrirFiche, surMajListe, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [marquage, setMarquage] = useState(false);
    const [erreurMarquage, setErreurMarquage] = useState(null);

    const charger = useCallback(async () => {
        try {
            const d = await lireMailFil(thread);
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [thread, surErreurDonnees]);

    useEffect(() => {
        setDonnees(null);
        setErreurMarquage(null);
        charger();
    }, [charger]);

    async function marquerTraite() {
        if (marquage) return;
        setMarquage(true);
        setErreurMarquage(null);
        try {
            await traiterMail(thread);
            // Le webhook a mis la base a jour AVANT de repondre : le fil et
            // la liste rechargent l'etat juste, sans affichage transitoire.
            await charger();
            await surMajListe();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            // Recliquer est sans danger : poser deux fois le meme libelle ne
            // change rien.
            setErreurMarquage('Le marquage n’a pas pu être confirmé — réessayez.');
        } finally {
            setMarquage(false);
        }
    }

    if (echec) {
        return <Carte style={styles.alerte}>
            <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
            Ce fil ne peut pas être lu.
        </Carte>;
    }
    if (donnees === null) return <div style={styles.attente}>Chargement…</div>;

    return (
        <>
            <Carte style={styles.enteteFil}>
                <div style={styles.enteteHaut}>
                    {donnees.client
                        ? <button
                            type="button"
                            onClick={() => surOuvrirFiche(donnees.client.id)}
                            style={styles.lienClient}
                          >{donnees.client.nom}</button>
                        : <>
                            {/* PAS DE RATTACHEMENT MANUEL POUR L'INSTANT :
                                aucun bouton, aucune recherche. On constate,
                                c'est tout. */}
                            <span style={styles.introuvable}>Client introuvable</span>
                            <span style={styles.adresseSecondaire}>
                                {donnees.correspondant ?? 'adresse inconnue'}
                            </span>
                          </>}

                    {/* DISPONIBLE SUR TOUT FIL NON TRAITE, meme sans reponse
                        de Jay — un mail peut ne pas appeler de reponse. */}
                    {donnees.traite
                        ? <Badge ton="sage">traité</Badge>
                        : <BoutonSecondaire onClick={marquerTraite} disabled={marquage}>
                            {marquage ? 'Marquage…' : 'Traité'}
                          </BoutonSecondaire>}
                </div>
                {erreurMarquage && <div style={styles.erreurEntete}>{erreurMarquage}</div>}
                {donnees.sujet && <div style={styles.sujetFil}>{donnees.sujet}</div>}

                {/* Les commandes COMPACTES de la fiche : numero, statut, date,
                    montant — sans les lignes produits (complete absent). Le
                    nom cliquable au-dessus donne acces au reste. */}
                {donnees.client && donnees.client.commandes.length > 0 && (
                    <div style={styles.commandes}>
                        {donnees.client.commandes.map((o) => (
                            <CarteCommande key={o.id} commande={o} />
                        ))}
                    </div>
                )}
            </Carte>

            <div style={styles.messages}>
                {donnees.messages.length === 0
                    ? <Vide>Aucun message dans ce fil.</Vide>
                    : donnees.messages.map((m, i) => <Message key={i} message={m} />)}
            </div>

            {/* CE QUI AJOUTE EST TOUJOURS DISPONIBLE : la zone de reponse est
                ouverte en permanence, comme la saisie SMS du fil. */}
            <SaisieMail
                thread={thread}
                surEnvoye={async () => { await charger(); await surMajListe(); }}
                surErreurDonnees={surErreurDonnees}
            />
        </>
    );
}

/**
 * Un message = un bloc pleine largeur, au gabarit de l'encadre du prototype.
 * PAS DE BULLES : les mails sont longs, et la difference de forme avec les
 * SMS aide Jay a savoir ou il est. Le message du client est un encadre
 * clair ; la reponse de Jay porte un fond vert pale et un lisere vert a
 * gauche — distincts au premier coup d'oeil, sans inverser l'ordre de
 * lecture.
 */
function Message({ message }) {
    const sortant = message.type === 'mail_envoye';

    return (
        <div style={sortant ? styles.messageSortant : styles.messageEntrant}>
            <div style={styles.messageHaut}>
                {sortant
                    ? <span style={styles.messageQui}>Vous</span>
                    : <span style={styles.messageAdresse}>
                        {message.email_expediteur ?? 'adresse inconnue'}
                      </span>}
                <span style={styles.messageDate}>{dateHeure(message.date_interaction)}</span>
            </div>
            <div style={styles.messageCorps}>
                {message.contenu ?? <em>message sans texte</em>}
            </div>
            {/* Le transfert se mentionne discretement, sous le message :
                c'est une information de provenance, pas un evenement. */}
            {message.transfere_par && (
                <div style={styles.transfert}>
                    transféré par {message.transfere_par}
                </div>
            )}
        </div>
    );
}

// Meme borne que le serveur (LIMITE_CORPS_MAIL dans server.js) : le front
// refuse AVANT l'envoi, avec la raison affichee, plutot que de laisser le
// serveur repondre 400 sur un texte que Jay a deja fini d'ecrire.
const LIMITE_CORPS = 20_000;

/**
 * La reponse dans le fil, sur le modele de SaisieSms : le champ ne se vide
 * QU'APRES confirmation du serveur — un echec laisse le texte en place, Jay
 * ne doit jamais avoir a le retaper.
 *
 * PAS DE COMPTEUR DE SEGMENTS NI DE FENETRE HORAIRE : un mail n'a ni cout
 * par segment ni file Tasker, il part a l'appel du webhook.
 */
function SaisieMail({ thread, surEnvoye, surErreurDonnees }) {
    const [texte, setTexte] = useState('');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    const tropLong = texte.length > LIMITE_CORPS;
    const inactif = enCours || texte.trim().length === 0 || tropLong;

    async function envoyer(evenement) {
        evenement.preventDefault();
        if (inactif) return;
        setEnCours(true);
        setErreur(null);
        try {
            await repondreMail(thread, texte);
            setTexte('');
            await surEnvoye();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            // UN ECHEC N'EST PAS UNE PREUVE DE NON-ENVOI : si le delai est
            // tombe alors que n8n avait fini, le mail est parti. Recharger le
            // fil avant de renvoyer evite le doublon — et si le message n'y
            // est pas, le texte est toujours la.
            setErreur(
                'La réponse n’a pas pu être confirmée. Votre texte est '
                + 'conservé — rechargez le fil avant de réessayer.'
            );
        } finally {
            setEnCours(false);
        }
    }

    return (
        <Carte style={styles.carteSaisie}>
            <form onSubmit={envoyer}>
                <textarea
                    value={texte}
                    onChange={(e) => setTexte(e.target.value)}
                    placeholder="Votre réponse"
                    rows={3}
                    style={styles.saisie}
                    disabled={enCours}
                />

                {erreur && <div style={styles.erreur}>{erreur}</div>}

                <div style={styles.actions}>
                    <button
                        type="submit"
                        disabled={inactif}
                        style={{
                            ...styles.bouton,
                            ...(inactif ? styles.boutonInactif : null),
                        }}
                    >
                        {enCours ? 'Envoi…' : 'Envoyer'}
                    </button>
                    {/* UN BOUTON DESACTIVE DIT POURQUOI. */}
                    {tropLong && (
                        <span style={styles.raison}>
                            Message trop long : {LIMITE_CORPS.toLocaleString('fr-FR')} caractères maximum.
                        </span>
                    )}
                </div>
            </form>
        </Carte>
    );
}

const styles = {
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    alerte: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    grille: { display: 'grid', gridTemplateColumns: 'minmax(240px, 1fr) minmax(300px, 1.8fr)', gap: 16, alignItems: 'start' },
    volet: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '70vh', overflowY: 'auto' },
    fil: { display: 'flex', flexDirection: 'column', gap: 10 },
    // Pilules reprises de l'onglet Telephone, champ repris de Clients : les
    // trois filtres et la recherche sont les memes gestes qu'ailleurs.
    pilules: { display: 'flex', gap: 8, flexWrap: 'wrap' },
    pilule: {
        font: `600 13.5px ${font}`, color: C.soft, background: C.card,
        border: `1px solid ${C.line}`, borderRadius: 999,
        padding: '8px 16px', cursor: 'pointer',
    },
    piluleActive: {
        font: `700 13.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: `1px solid ${C.forest}`, borderRadius: 999,
        padding: '8px 16px', cursor: 'pointer',
    },
    champ: {
        font: `14px ${font}`, color: C.ink, padding: '9px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9,
        background: C.card, outlineColor: C.forest,
    },
    ligne: { padding: '11px 13px', cursor: 'pointer' },
    ligneActive: { borderColor: C.forest, background: C.sage },
    ligneHaut: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    nom: { fontWeight: 700, fontSize: 14.5, color: C.ink },
    adresseTitre: {
        fontFamily: mono, fontWeight: 700, fontSize: 13, color: C.ink,
        overflowWrap: 'anywhere',
    },
    adresseSecondaire: { fontFamily: mono, fontSize: 12, color: C.soft, overflowWrap: 'anywhere' },
    sujet: { fontSize: 13, color: C.ink, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    ligneDate: { fontSize: 11.5, color: C.soft, marginTop: 4 },
    enteteFil: { padding: '12px 14px' },
    enteteHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    erreurEntete: { color: C.red, fontSize: 13, marginTop: 8 },
    lienClient: {
        font: `700 15px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    introuvable: { fontWeight: 700, fontSize: 15, color: C.soft },
    sujetFil: { fontSize: 13.5, color: C.ink, marginTop: 6, fontWeight: 600 },
    // La fiche peut porter beaucoup de commandes : le bloc defile plutot que
    // de pousser le fil hors de l'ecran.
    commandes: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10, maxHeight: '28vh', overflowY: 'auto' },
    messages: { display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '55vh', overflowY: 'auto', padding: '4px 2px' },
    // Blocs pleine largeur — gabarit de l'encadre du prototype (#F7F8F5,
    // bordure C.line). L'ENTRANT EST CLAIR, LE SORTANT VERT PALE AVEC UN
    // LISERE : c'est le fond qui porte la difference, pas l'alignement.
    messageEntrant: {
        background: '#F7F8F5', border: `1px solid ${C.line}`,
        borderRadius: 10, padding: '12px 14px',
    },
    messageSortant: {
        background: C.sage, border: `1px solid ${C.sageLine}`,
        borderLeft: `3px solid ${C.forest}`,
        borderRadius: 10, padding: '12px 14px',
    },
    messageHaut: {
        display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
        gap: 10, flexWrap: 'wrap', marginBottom: 6,
    },
    messageQui: { font: `700 12.5px ${font}`, color: C.forestDark },
    messageAdresse: { fontFamily: mono, fontSize: 12, fontWeight: 700, color: C.soft, overflowWrap: 'anywhere' },
    messageDate: { fontSize: 11.5, color: C.soft },
    messageCorps: { fontSize: 13.5, lineHeight: 1.55, color: C.ink, whiteSpace: 'pre-wrap' },
    transfert: { fontSize: 11.5, color: C.soft, fontStyle: 'italic', marginTop: 6 },
    // La saisie, styles repris de SaisieSms pour que la reponse mail et la
    // reponse SMS se lisent comme le meme geste.
    carteSaisie: { padding: '12px 14px' },
    saisie: {
        width: '100%', font: `14px ${font}`, color: C.ink, padding: '10px 12px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.paper, outlineColor: C.forest, resize: 'vertical',
    },
    erreur: { color: C.red, fontSize: 13.5, marginTop: 10 },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 },
    bouton: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { fontSize: 13, color: C.red },
};
