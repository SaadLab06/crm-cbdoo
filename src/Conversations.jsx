// Conversations SMS — liste a gauche, fil a droite.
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
// TOUT EST ORGANISE PAR NUMERO, JAMAIS PAR client_id.
//
// Les 24 conversations relevees le 07/08/2026 n'ont AUCUNE fiche client :
// les gens qui ecrivent au 07 ne sont pas ceux qui commandent sur la boutique.
// Grouper par client masquerait la totalite des echanges.
//
// Le numero est aussi la cle STABLE : une interaction creee avant l'apparition
// d'une fiche garde `client_id` nul pour toujours — voir
// infra/points-ouverts.md, point 2 — alors que le numero ne change jamais.
// =====================================================================

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireConversations, lireFil } from './api.js';
import { Badge, Carte, Vide, BoutonSecondaire } from './composants.jsx';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { dateHeure, etatSms, telephoneLisible } from './format.js';
import SaisieSms from './SaisieSms.jsx';
import FormulaireFiche from './FormulaireFiche.jsx';
import NouveauMessage from './NouveauMessage.jsx';

export default function Conversations({ surOuvrirFiche, surErreurDonnees }) {
    const [liste, setListe] = useState(null);
    const [echec, setEchec] = useState(false);
    // LE FIL OUVERT SURVIT A L'ALLER-RETOUR VERS UNE FICHE. Cet ecran est
    // demonte en partant — c'est voulu, il doit se recharger —, et Jay
    // revenait donc sur une liste sans fil ouvert apres avoir seulement ete
    // verifier une fiche. Le numero est la cle stable, comme partout ici.
    const [choisi, setChoisi] = useState(() => filtresMemorises('sms', { choisi: null }).choisi);
    const [nouveau, setNouveau] = useState(false);
    // Brouillon repris du formulaire « Nouveau message » quand la bascule vers
    // une conversation existante a ete demandee alors qu'un texte etait deja
    // tape. Il traverse jusqu'au champ du fil : la saisie de Jay ne disparait
    // pas parce que l'interface a change d'ecran.
    const [reporte, setReporte] = useState('');

    const chargerListe = useCallback(async () => {
        try {
            const d = await lireConversations();
            setListe(d);
            setEchec(false);
            return d;
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return null; }
            setEchec(true);
            return null;
        }
    }, [surErreurDonnees]);

    useEffect(() => { chargerListe(); }, [chargerListe]);

    useEffect(() => { memoriserFiltres('sms', { choisi }); }, [choisi]);

    // Point d'arrivee unique du formulaire « Nouveau message », dans ses deux
    // issues : bascule sur une conversation existante, et retour d'envoi a un
    // numero neuf. Les deux font la meme chose — ouvrir CE numero et recharger
    // la liste pour qu'il y figure, avec son message en attente.
    const ouvrirConversation = useCallback(async (numero, brouillon = '') => {
        setReporte(brouillon);
        setChoisi(numero);
        setNouveau(false);
        await chargerListe();
    }, [chargerListe]);

    function choisir(numero) {
        // Choisir a la main efface le report : sinon un brouillon abandonne
        // reapparaitrait dans une conversation qui n'a rien a voir.
        setReporte('');
        setNouveau(false);
        setChoisi(numero);
    }

    if (echec) {
        return (
            <Carte style={styles.alerte}>
                <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                Les conversations ne peuvent pas être lues.
            </Carte>
        );
    }
    if (liste === null) return <div style={styles.attente}>Chargement…</div>;

    // AUCUNE SORTIE ANTICIPEE SUR UNE LISTE VIDE. Zero conversation est
    // exactement le moment ou « Nouveau message » sert le plus ; un retour
    // « Aucune conversation SMS » avant le bouton le rendrait inatteignable.
    return (
        <div style={styles.grille}>
            <div style={styles.volet}>
                {/* EN TETE DE LISTE : c'est le geste qui AJOUTE, il est donc
                    toujours disponible et jamais replie derriere autre chose. */}
                <button
                    type="button"
                    onClick={() => { setReporte(''); setChoisi(null); setNouveau(true); }}
                    style={nouveau ? styles.boutonNouveauActif : styles.boutonNouveau}
                >
                    + Nouveau message
                </button>

                {liste.conversations.length === 0
                    ? <Carte><Vide>Aucune conversation SMS.</Vide></Carte>
                    : liste.conversations.map((c) => (
                        <LigneConversation
                            key={c.numero}
                            conversation={c}
                            actif={!nouveau && choisi === c.numero}
                            surChoisir={() => choisir(c.numero)}
                        />
                    ))}
                {liste.tronque && <div style={styles.etat}>Liste tronquée.</div>}
            </div>

            <div style={styles.fil}>
                {nouveau
                    ? <NouveauMessage
                        fenetreOuverte={liste.fenetre_ouverte}
                        surOuvrirConversation={ouvrirConversation}
                        surAnnuler={() => setNouveau(false)}
                        surErreurDonnees={surErreurDonnees}
                      />
                    : choisi
                    ? <Fil
                        numero={choisi}
                        texteInitial={reporte}
                        surOuvrirFiche={surOuvrirFiche}
                        surFicheCreee={chargerListe}
                        surErreurDonnees={surErreurDonnees}
                      />
                    : <Carte><Vide>
                        Choisissez une conversation pour lire le fil et répondre,
                        ou écrivez à un nouveau numéro.
                      </Vide></Carte>}
            </div>
        </div>
    );
}

function LigneConversation({ conversation, actif, surChoisir }) {
    const tel = telephoneLisible(conversation.numero);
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
                {/* SANS FICHE, LE NUMERO EST LE TITRE — meme convention que la
                    file du jour. Jay lit deja un numero en chasse fixe comme
                    « quelqu'un sans fiche » : inventer une autre forme pour la
                    meme situation lui couterait un apprentissage pour rien. */}
                {conversation.client_nom
                    ? <span style={styles.nom}>{conversation.client_nom}</span>
                    : <span style={styles.numeroTitre}>{tel}</span>}
                {!conversation.client_id && <Badge ton="amber">Inconnu</Badge>}
            </div>

            {conversation.client_nom && <div style={styles.numeroSecondaire}>{tel}</div>}

            <div style={styles.apercu}>
                {conversation.dernier_sens === 'envoye' && <span style={styles.sens}>Vous : </span>}
                {conversation.dernier_texte ?? <em>message sans texte</em>}
            </div>
            <div style={styles.ligneDate}>
                {dateHeure(conversation.derniere_date)} · {conversation.nb_messages} message
                {conversation.nb_messages > 1 ? 's' : ''}
            </div>
        </Carte>
    );
}

function Fil({ numero, texteInitial, surOuvrirFiche, surFicheCreee, surErreurDonnees }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [creation, setCreation] = useState(false);

    const charger = useCallback(async () => {
        try {
            const d = await lireFil(numero);
            setDonnees(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [numero, surErreurDonnees]);

    useEffect(() => { setDonnees(null); setCreation(false); charger(); }, [charger]);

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
                        : <span style={styles.numeroTitre}>{telephoneLisible(numero)}</span>}
                    {donnees.client && (
                        <span style={styles.numeroSecondaire}>{telephoneLisible(numero)}</span>
                    )}
                    {/* CREER UNE FICHE DEPUIS LE FIL : c'est ici que Jay lit le
                        message qui lui apprend le nom, et les 24 numeros sans
                        fiche disent que ce sera frequent. Le bouton disparait
                        des que la fiche existe. */}
                    {!donnees.client && !creation && (
                        <BoutonSecondaire onClick={() => setCreation(true)}>
                            + Créer une fiche
                        </BoutonSecondaire>
                    )}
                </div>

                {creation && (
                    <FormulaireFiche
                        numero={numero}
                        surOuvrirFiche={surOuvrirFiche}
                        surAnnuler={() => setCreation(false)}
                        surErreurDonnees={surErreurDonnees}
                        surCreee={async () => {
                            setCreation(false);
                            // Le fil se recharge : le nom remplace le numero
                            // sans intervention. Et la liste de gauche aussi,
                            // sinon elle continuerait d'afficher « Inconnu ».
                            await charger();
                            await surFicheCreee();
                        }}
                    />
                )}
            </Carte>

            <div style={styles.messages}>
                {donnees.messages.length === 0
                    ? <Vide>Aucun message dans ce fil.</Vide>
                    : donnees.messages.map((m, i) => <Bulle key={i} message={m} />)}
            </div>

            <SaisieSms
                destinataire={{ numero }}
                fenetreOuverte={donnees.fenetre_ouverte}
                texteInitial={texteInitial}
                surEnvoye={charger}
                surErreurDonnees={surErreurDonnees}
                compact
            />
        </>
    );
}

/** Verte a droite pour les sortants, grise a gauche pour les entrants. */
function Bulle({ message }) {
    const sortant = message.sens === 'envoye';
    const etat = sortant ? etatSms(message.etat) : null;

    return (
        <div style={sortant ? styles.rangeeSortant : styles.rangeeEntrant}>
            <div style={sortant ? styles.bulleSortant : styles.bulleEntrant}>
                {message.texte ?? <em>message sans texte</em>}
            </div>
            <div style={sortant ? styles.piedSortant : styles.piedEntrant}>
                {/* Un sortant pas encore parti porte son etat, comme sur la
                    fiche : « En attente d'envoi » et non une fausse
                    confirmation. « Parti », jamais « Recu ». */}
                {sortant && message.etat !== 'envoye' && (
                    <Badge ton={etat.ton}>{etat.texte}</Badge>
                )}
                <span>
                    {sortant && message.envoye_le
                        ? `parti le ${dateHeure(message.envoye_le)}`
                        : dateHeure(message.quand)}
                </span>
                {message.envoye_auto && <Badge ton="ink">automatique</Badge>}
            </div>
        </div>
    );
}

const styles = {
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    alerte: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    grille: { display: 'grid', gridTemplateColumns: 'minmax(240px, 1fr) minmax(300px, 1.8fr)', gap: 16, alignItems: 'start' },
    volet: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '70vh', overflowY: 'auto' },
    fil: { display: 'flex', flexDirection: 'column', gap: 10 },
    boutonNouveau: {
        font: `600 13.5px ${font}`, color: C.forest, background: C.card,
        border: `1px dashed ${C.sageLine}`, borderRadius: 10,
        padding: '10px 13px', cursor: 'pointer', textAlign: 'left',
    },
    boutonNouveauActif: {
        font: `700 13.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: `1px solid ${C.forest}`, borderRadius: 10,
        padding: '10px 13px', cursor: 'pointer', textAlign: 'left',
    },
    ligne: { padding: '11px 13px', cursor: 'pointer' },
    ligneActive: { borderColor: C.forest, background: C.sage },
    ligneHaut: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    nom: { fontWeight: 700, fontSize: 14.5, color: C.ink },
    numeroTitre: { fontFamily: mono, fontWeight: 700, fontSize: 14.5, color: C.ink },
    numeroSecondaire: { fontFamily: mono, fontSize: 12, color: C.soft },
    apercu: { fontSize: 13, color: C.soft, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    sens: { color: C.forestDark, fontWeight: 600 },
    ligneDate: { fontSize: 11.5, color: C.soft, marginTop: 4 },
    enteteFil: { padding: '12px 14px' },
    enteteHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    lienClient: {
        font: `700 15px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    messages: { display: 'flex', flexDirection: 'column', gap: 10, maxHeight: '55vh', overflowY: 'auto', padding: '4px 2px' },
    rangeeEntrant: { display: 'flex', flexDirection: 'column', alignItems: 'flex-start' },
    rangeeSortant: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end' },
    // VERT PLEIN A DROITE, GRIS A GAUCHE.
    // Le vert pale de la palette (`sage`) etait presque indiscernable du gris a
    // cote : restait l'alignement pour distinguer un envoi d'une reception, et
    // l'alignement seul se lit mal sur un message court. Le fond d'action porte
    // donc la difference, comme dans n'importe quelle messagerie.
    bulleEntrant: {
        background: C.line, color: C.ink, borderRadius: '14px 14px 14px 4px',
        padding: '9px 13px', maxWidth: '78%', fontSize: 14, whiteSpace: 'pre-wrap',
    },
    bulleSortant: {
        background: C.forest, color: '#FFFFFF',
        borderRadius: '14px 14px 4px 14px',
        padding: '9px 13px', maxWidth: '78%', fontSize: 14, whiteSpace: 'pre-wrap',
    },
    piedEntrant: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5, color: C.soft, marginTop: 3 },
    piedSortant: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5, color: C.soft, marginTop: 3, justifyContent: 'flex-end' },
};
