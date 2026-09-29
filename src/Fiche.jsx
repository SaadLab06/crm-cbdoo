// Fiche client.
//
// =====================================================================
// L'ORDRE DES BLOCS EST CLASSE PAR COUT DE L'ERREUR, PAS PAR LOGIQUE DU
// MODELE DE DONNEES. NE PAS « RANGER ».
//
//   1. Identite    — qui est au telephone
//   2. Note        — ce que Jay tape en raccrochant
//   3. Vigilance   — note_sav, evite, aime, taches ouvertes
//   4. Commandes   — « ou est ma commande » est la question dominante
//   5. SMS         — repondre par ecrit, avec l'etat d'envoi
//   6. Historique  — le contexte, en dernier car il se parcourt, il ne se
//                    consulte pas d'un coup d'oeil
//
// La vigilance passe AVANT les commandes, et c'est contre-intuitif. Raison :
// ignorer l'etat d'une commande coute une seconde de silence, on la lit et on
// repond. Dire a quelqu'un une chose qu'il fallait eviter de lui dire ne se
// rattrape pas. C'est le seul bloc ou l'ignorance cause un dommage ACTIF.
//
// POURQUOI LA NOTE EST EN 2, ET PAS EN BAS PRES DE L'HISTORIQUE
// C'est la seule position dont la distance au haut de l'ecran est FIXE. Sous
// la vigilance, un client avec une longue note_sav et quatre taches ouvertes
// pousserait le champ sous la ligne de flottaison — precisement le client sur
// lequel une note est la plus utile.
//
// REGLE D'INTERFACE (CLAUDE.md, section 5)
// Ce qui ajoute est toujours disponible : le champ de note reste ouvert en
// permanence, une note n'ecrase jamais rien. Ce qui peut detruire demande un
// geste explicite : la vigilance est en lecture seule derriere « Modifier ».
// =====================================================================

import { useEffect, useState } from 'react';
import { C, font } from './palette.js';
import { lireFiche, enregistrerNote, modifierClient, modifierTache } from './api.js';
import { lireBrouillon, ecrireBrouillon, effacerBrouillon } from './brouillon.js';
import { Badge, Carte, TitreSection, Vide, BoutonSecondaire, Numero } from './composants.jsx';
import FormulaireTache from './FormulaireTache.jsx';
import ChampSms from './ChampSms.jsx';
import {
    telephoneLisible, motifTelephone, dateCourte, dateHeure,
    badgeFidelite, libelleAncienneteClient,
    euros, statutCommande, prioriteTache, duree, typeInteraction, issueAppel, etatSms,
    badgesQualification, sourceAvis, etoilesAvis, couleurNoteAvis, lignesProduitsAffichees,
} from './format.js';

// =====================================================================
// BLOC « A SAVOIR AVANT DE PARLER » : MASQUE, PAS SUPPRIME.
//
// Retour de demo du 11/08/2026 : le bloc complet — Modifier, promesses en
// cours, + Ajouter une tache, consignes — disparait de la fiche pour que Jay
// se serve du systeme sans etre noye. Le composant Vigilance et tout ce qu'il
// porte restent dans le depot : remettre la constante a true les raffiche
// tels quels. Ne pas supprimer le code en croyant nettoyer.
// =====================================================================
const AFFICHER_VIGILANCE = false;

export default function Fiche({ clientId, surRetour, libelleRetour, surOuvrirFiche, surErreurDonnees }) {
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
                <BoutonSecondaire onClick={surRetour}>{libelleRetour ?? '← Retour'}</BoutonSecondaire>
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
    const tachesFaites = donnees.taches_faites_recemment ?? [];
    const derniere = commandes[0] ?? null;
    const autres = commandes.slice(1);

    /** La note enregistree apparait en tete de l'historique, sans recharger. */
    function ajouterEntree(entree) {
        setDonnees((d) => ({ ...d, timeline: [entree, ...(d.timeline ?? [])] }));
    }

    function remplacerClient(nouveau) {
        setDonnees((d) => ({ ...d, client: { ...d.client, ...nouveau } }));
    }

    /** Une tache creee depuis la fiche rejoint les promesses en cours. */
    function ajouterTache(tache) {
        setDonnees((d) => ({ ...d, taches: [...d.taches, tache] }));
    }

    /** Deplace la tache entre « en cours » et « faites recemment ». */
    function deplacerTache(tache) {
        setDonnees((d) => {
            const ouvertes = d.taches.filter((t) => t.id !== tache.id);
            const faites = (d.taches_faites_recemment ?? []).filter((t) => t.id !== tache.id);
            return tache.statut === 'fait'
                ? { ...d, taches: ouvertes, taches_faites_recemment: [tache, ...faites] }
                : { ...d, taches: [...ouvertes, tache], taches_faites_recemment: faites };
        });
    }

    // bool_or(primo) cote front. La fiche charge TOUTES les commandes du
    // client, sans LIMIT — verifie le 22/08/2026. SI UN LIMIT APPARAIT UN
    // JOUR SUR CETTE REQUETE, CE CALCUL DEVIENT FAUX en silence : il faudra
    // le remonter en SQL, comme il l'est deja dans la liste Clients
    // (GET /api/clients, colonne historique_complet).
    const historiqueComplet = commandes.some((o) => o.primo);

    return (
        <div style={styles.page}>
            <BoutonSecondaire onClick={surRetour}>{libelleRetour ?? '← Retour'}</BoutonSecondaire>

            {/* --- 1. IDENTITE ------------------------------------------- */}
            <Identite
                client={client}
                nbCommandes={commandes.length}
                historiqueComplet={historiqueComplet}
                surClientModifie={remplacerClient}
                surOuvrirFiche={surOuvrirFiche}
                surErreurDonnees={surErreurDonnees}
            />

            {/* --- 2. NOTE — toujours ouverte, voir l'en-tete ------------- */}
            <ChampNote
                clientId={clientId}
                surAjout={ajouterEntree}
                surErreurDonnees={surErreurDonnees}
            />

            {/* --- 3. VIGILANCE — masquee, voir AFFICHER_VIGILANCE -------- */}
            {AFFICHER_VIGILANCE && (
                <Vigilance
                    client={client}
                    taches={taches}
                    tachesFaites={tachesFaites}
                    surClientModifie={remplacerClient}
                    surTacheModifiee={deplacerTache}
                    surTacheCreee={ajouterTache}
                    surErreurDonnees={surErreurDonnees}
                />
            )}

            {/* --- 4. COMMANDES ------------------------------------------ */}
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

            {/* --- 5. SMS ------------------------------------------------ */}
            <ChampSms clientId={clientId} surErreurDonnees={surErreurDonnees} />

            {/* --- 6. HISTORIQUE ----------------------------------------- */}
            <section style={styles.section}>
                <TitreSection titre="Historique" />
                <Timeline entrees={donnees.timeline ?? []} />
            </section>
        </div>
    );
}

/**
 * Champ de note apres appel.
 *
 * LE TEXTE NE DOIT JAMAIS DISPARAITRE. Jay vient de raccrocher et de taper
 * trois lignes ; il n'y a pas de seconde chance pour s'en souvenir.
 *   - le champ n'est vide qu'APRES confirmation du serveur ;
 *   - a chaque frappe, le texte est ecrit dans localStorage, donc il survit a
 *     un rechargement, a une fermeture d'onglet, a un plantage du navigateur
 *     et a une session expiree — voir brouillon.js ;
 *   - un echec laisse le texte en place avec un bouton « Réessayer ».
 *
 * Risque assume : si le serveur enregistre mais que la reponse se perd, un
 * nouvel essai cree une note en double. On ne peut pas rendre l'insertion
 * idempotente — le seul index qui s'y preterait, uq_interactions_source, doit
 * rester nul pour les notes manuelles. Une note en double est visible et sans
 * gravite ; une note perdue est invisible et definitive.
 */
function ChampNote({ clientId, surAjout, surErreurDonnees }) {
    const [texte, setTexte] = useState(() => lireBrouillon(clientId));
    const [ouvert, setOuvert] = useState(false);
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    // Changement de fiche : on recharge le brouillon de CELLE-CI.
    useEffect(() => {
        setTexte(lireBrouillon(clientId));
        setErreur(null);
        setOuvert(false);
    }, [clientId]);

    function saisir(valeur) {
        setTexte(valeur);
        ecrireBrouillon(clientId, valeur);
    }

    async function envoyer() {
        const contenu = texte.trim();
        if (contenu.length === 0 || enCours) return;
        setEnCours(true);
        setErreur(null);
        try {
            const { entree } = await enregistrerNote(clientId, contenu);
            // Dans cet ordre : on ne vide qu'une fois le serveur confirme.
            effacerBrouillon(clientId);
            setTexte('');
            setOuvert(false);
            surAjout(entree);
        } catch (err) {
            if (err.name === 'SessionExpiree') {
                // Le brouillon reste en localStorage : apres reconnexion,
                // le texte est encore la.
                surErreurDonnees(err);
                return;
            }
            setErreur('La note n’a pas pu être enregistrée. Votre texte est conservé.');
        } finally {
            setEnCours(false);
        }
    }

    const deploye = ouvert || texte.length > 0;

    return (
        <Carte style={styles.note}>
            <textarea
                value={texte}
                onChange={(e) => saisir(e.target.value)}
                onFocus={() => setOuvert(true)}
                placeholder="Ce qui s’est dit, et la suite à donner"
                rows={deploye ? 4 : 1}
                style={styles.champNote}
                disabled={enCours}
            />
            {deploye && (
                <div style={styles.noteBas}>
                    <span style={styles.noteAide}>
                        {erreur
                            ? <span style={styles.noteErreur}>{erreur}</span>
                            : 'Enregistrée dans l’historique du client.'}
                    </span>
                    <button
                        type="button"
                        onClick={envoyer}
                        disabled={enCours || texte.trim().length === 0}
                        style={{
                            ...styles.boutonPrincipal,
                            ...(enCours || texte.trim().length === 0 ? styles.boutonInactif : null),
                        }}
                    >
                        {enCours ? 'Enregistrement…' : erreur ? 'Réessayer' : 'Enregistrer la note'}
                    </button>
                </div>
            )}
        </Carte>
    );
}

/**
 * Identite, avec edition de l'E-MAIL et de la VILLE.
 *
 * POURQUOI L'E-MAIL EST MODIFIABLE ICI. Une fiche creee par Jay au telephone
 * n'a pas d'adresse. Quand il l'apprend, la saisir permet a l'import
 * WooCommerce — qui rapproche sur l'e-mail — de retrouver CETTE fiche au lieu
 * d'en creer une seconde. C'est la parade la moins chere au doublon decrit
 * dans infra/points-ouverts.md, section 4 : quelques lignes ici, aucun
 * workflow de production touche.
 *
 * LE TELEPHONE N'EST PAS MODIFIABLE, et ce n'est pas un oubli. Il lie la
 * fiche aux evenements Tasker : vue_appels_rattaches joint dessus, et
 * identifier_appelant() aussi. Le changer romprait ces liens en silence.
 *
 * Lecture seule par defaut, derriere « Modifier » : ce bloc peut ECRASER une
 * donnee, il demande donc un geste explicite. Regle d'interface, CLAUDE.md.
 */
function Identite({ client, nbCommandes, historiqueComplet,
                   surClientModifie, surOuvrirFiche, surErreurDonnees }) {
    const [edition, setEdition] = useState(false);
    const [email, setEmail] = useState(client.email ?? '');
    const [ville, setVille] = useState(client.ville ?? '');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    const [conflit, setConflit] = useState(null);

    function ouvrir() {
        setEmail(client.email ?? '');
        setVille(client.ville ?? '');
        setErreur(null);
        setConflit(null);
        setEdition(true);
    }

    async function enregistrer() {
        setEnCours(true);
        setErreur(null);
        setConflit(null);
        try {
            // On n'envoie QUE email et ville : les champs absents ne sont pas
            // touches cote serveur, la note SAV et les etiquettes survivent.
            const { client: maj } = await modifierClient(client.id, { email, ville });
            surClientModifie(maj);
            setEdition(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'Les modifications n’ont pas pu être enregistrées.');
            setConflit(err.donnees?.conflit ?? null);
        } finally {
            setEnCours(false);
        }
    }

    return edition
        ? (
            <Carte style={styles.identite}>
                <div style={styles.identiteHaut}>
                    <h1 style={styles.nom}>{client.nom}</h1>
                </div>
                <div style={styles.editionIdentite}>
                    <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="E-mail"
                        style={styles.saisieIdentite}
                        disabled={enCours}
                    />
                    <input
                        value={ville}
                        onChange={(e) => setVille(e.target.value)}
                        placeholder="Ville"
                        style={styles.saisieIdentite}
                        disabled={enCours}
                    />
                </div>
                {erreur && (
                    <div style={styles.erreurIdentite}>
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
                <div style={styles.actionsIdentite}>
                    <button type="button" onClick={enregistrer} disabled={enCours} style={styles.boutonIdentite}>
                        {enCours ? 'Enregistrement…' : 'Enregistrer'}
                    </button>
                    <BoutonSecondaire onClick={() => setEdition(false)} disabled={enCours}>
                        Annuler
                    </BoutonSecondaire>
                </div>
            </Carte>
        )
        : <IdentiteLecture client={client} nbCommandes={nbCommandes}
                           historiqueComplet={historiqueComplet} surModifier={ouvrir} />;
}

function IdentiteLecture({ client, nbCommandes, historiqueComplet, surModifier }) {
    const fidelite = badgeFidelite(nbCommandes, historiqueComplet);
    const tel = telephoneLisible(client.telephone);
    const motif = !client.telephone ? motifTelephone(client.telephone_motif) : null;

    return (
        <Carte style={styles.identite}>
            <div style={styles.identiteHaut}>
                <h1 style={styles.nom}>{client.nom}</h1>
                {/* LES DEUX BADGES SONT PASSES PAR format.js LE 22/08/2026,
                    et ce n'est pas de l'esthetique : ils DISAIENT FAUX depuis
                    l'ouverture du filtre d'entree du Lot 1.
                    Le CRM ne recevait avant que les primo-commandes et les
                    commandes de clients deja connus ; depuis, il recoit tout,
                    mais SEULEMENT A PARTIR DE CETTE DATE. Un client qui
                    commande depuis deux ans entre donc avec une seule
                    commande en base : « Premier achat » etait un mensonge, et
                    « Client depuis le 22/08/2026 » un autre.
                    bool_or(primo) tranche — voir badgeFidelite(). */}
                <Badge ton={fidelite.ton}>{fidelite.texte}</Badge>
                {fidelite.precision && (
                    <span style={styles.precisionFidelite}>{fidelite.precision}</span>
                )}
                {client.cree_le && (
                    <Badge ton="ink">
                        {libelleAncienneteClient(historiqueComplet)} {dateCourte(client.cree_le)}
                    </Badge>
                )}
            </div>
            <div style={styles.coordonnees}>
                {/* Le telephone est le renseignement le plus consulte pendant
                    un appel : il est en premier et en gros. Formate ici, a
                    l'affichage — la base reste en E.164. */}
                <span style={styles.telephone}>{tel ?? '—'}</span>
                {motif && <span style={styles.motif}>({motif})</span>}
                {/* PAS DE VILLE ICI — retiree au retour de demo du
                    11/08/2026 : la ligne du haut ne garde que le telephone et
                    l'e-mail. La ville reste saisissable derriere Modifier
                    (elle sert a l'import Woo), elle ne s'affiche plus. */}
                {client.email
                    ? <span style={styles.secondaire}>{client.email}</span>
                    : <span style={styles.sansEmail}>pas d’adresse</span>}
                <BoutonSecondaire onClick={surModifier} style={styles.boutonModifierIdentite}>
                    Modifier
                </BoutonSecondaire>
            </div>
        </Carte>
    );
}

/**
 * Bloc de vigilance — EN LECTURE SEULE PAR DEFAUT.
 *
 * C'est le seul bloc dont l'alteration cause un dommage actif : effacer un
 * `evite` par inadvertance pendant un appel ne se remarquerait pas, et
 * l'information qui empechait de dire une betise serait perdue. D'ou le
 * bouton « Modifier » — voir la regle d'interface de CLAUDE.md, section 5.
 *
 * Le bloc reste affiche meme vide, pour que « Modifier » soit atteignable :
 * sans ca, on ne pourrait jamais saisir la premiere consigne.
 */
function Vigilance({
    client, taches, tachesFaites,
    surClientModifie, surTacheModifiee, surTacheCreee, surErreurDonnees,
}) {
    // Formulaire d'ajout, replie par defaut. Le bloc de vigilance est le seul
    // endroit coherent : c'est la que vivent deja les promesses faites a ce
    // client, et il se rend inconditionnellement — le bouton est donc visible
    // meme sur une fiche vierge, justement le cas ou l'on cree la premiere.
    const [ajout, setAjout] = useState(false);
    const [edition, setEdition] = useState(false);
    const [noteSav, setNoteSav] = useState(client.note_sav ?? '');
    const [aime, setAime] = useState(client.aime ?? []);
    const [evite, setEvite] = useState(client.evite ?? []);
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    function ouvrirEdition() {
        setNoteSav(client.note_sav ?? '');
        setAime(client.aime ?? []);
        setEvite(client.evite ?? []);
        setErreur(null);
        setEdition(true);
    }

    async function enregistrer() {
        setEnCours(true);
        setErreur(null);
        try {
            // Les TABLEAUX COMPLETS partent a chaque fois — jamais un ajout
            // incrementiel. Voir le commentaire de PATCH /api/clients/:id.
            const { client: maj } = await modifierClient(client.id, {
                note_sav: noteSav,
                aime,
                evite,
            });
            surClientModifie(maj);
            setEdition(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur('Les modifications n’ont pas pu être enregistrées. Rien n’a été perdu.');
        } finally {
            setEnCours(false);
        }
    }

    async function basculerTache(tache, statut) {
        try {
            const { tache: maj } = await modifierTache(tache.id, statut);
            surTacheModifiee(maj);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur('La tâche n’a pas pu être mise à jour.');
        }
    }

    const rienASignaler = !client.note_sav
        && (client.aime ?? []).length === 0
        && (client.evite ?? []).length === 0
        && taches.length === 0
        && tachesFaites.length === 0;

    return (
        <Carte style={styles.vigilance}>
            <div style={styles.vigilanceHaut}>
                <div style={styles.titreBloc}>À savoir avant de parler</div>
                {!edition && (
                    <BoutonSecondaire onClick={ouvrirEdition}>Modifier</BoutonSecondaire>
                )}
            </div>

            {erreur && <div style={styles.erreurBloc}>{erreur}</div>}

            <div style={styles.enteteVigilance}>
                <div style={styles.titreBloc}>
                    {taches.length === 0 ? 'Aucune promesse en cours' : ''}
                </div>
                {!ajout && (
                    <BoutonSecondaire onClick={() => setAjout(true)}>
                        + Ajouter une tâche
                    </BoutonSecondaire>
                )}
            </div>

            {ajout && (
                <FormulaireTache
                    client={client}
                    surAnnuler={() => setAjout(false)}
                    surErreurDonnees={surErreurDonnees}
                    surCreee={(tache) => { setAjout(false); surTacheCreee(tache); }}
                />
            )}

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
                            <BoutonSecondaire onClick={() => basculerTache(t, 'fait')}>
                                Fait
                            </BoutonSecondaire>
                        </div>
                    ))}
                </div>
            )}

            {tachesFaites.length > 0 && (
                <div style={styles.bloc}>
                    <div style={styles.titreBloc}>Faites récemment</div>
                    {tachesFaites.map((t) => (
                        <div key={t.id} style={styles.tache}>
                            <span style={{ ...styles.tacheTexte, color: C.soft }}>
                                {t.type}{t.detail && <> — {t.detail}</>}
                                {/* HEURE ET PAS SEULEMENT DATE, contrairement aux
                                    promesses en cours juste au-dessus. Sur une
                                    promesse, la date est une ANCIENNETE — savoir
                                    qu'elle traine depuis le 30/07 suffit. Ici,
                                    c'est une action qu'on vient de faire, et
                                    deux taches closes a quelques secondes
                                    d'intervalle seraient indistinguables sans
                                    l'heure : on ne saurait plus laquelle rouvrir
                                    apres un clic sur la mauvaise ligne.
                                    Source : fait_le, pose par le serveur a la
                                    cloture — jamais la date du jour, qui serait
                                    fausse pour une tache close hier soir. */}
                                {t.fait_le && <span style={styles.tacheDate}> · le {dateHeure(t.fait_le)}</span>}
                            </span>
                            {/* Rouvrir est indispensable : sans DELETE ni
                                reouverture, un clic sur la mauvaise ligne
                                serait irreparable depuis l'appli. */}
                            <BoutonSecondaire onClick={() => basculerTache(t, 'a_faire')}>
                                Rouvrir
                            </BoutonSecondaire>
                        </div>
                    ))}
                </div>
            )}

            {edition ? (
                <>
                    <div style={styles.bloc}>
                        <div style={styles.titreBloc}>À éviter</div>
                        <Etiquettes valeurs={evite} ton="red" surChanger={setEvite} />
                    </div>
                    <div style={styles.bloc}>
                        <div style={styles.titreBloc}>Apprécie</div>
                        <Etiquettes valeurs={aime} ton="sage" surChanger={setAime} />
                    </div>
                    <div style={styles.bloc}>
                        <div style={styles.titreBloc}>Note SAV</div>
                        <textarea
                            value={noteSav}
                            onChange={(e) => setNoteSav(e.target.value)}
                            rows={3}
                            style={styles.champNote}
                            placeholder="Ce qu’il faut savoir en permanence sur ce client"
                        />
                    </div>
                    <div style={styles.actions}>
                        <BoutonSecondaire onClick={() => setEdition(false)} disabled={enCours}>
                            Annuler
                        </BoutonSecondaire>
                        <button
                            type="button"
                            onClick={enregistrer}
                            disabled={enCours}
                            style={{ ...styles.boutonPrincipal, ...(enCours ? styles.boutonInactif : null) }}
                        >
                            {enCours ? 'Enregistrement…' : 'Enregistrer'}
                        </button>
                    </div>
                </>
            ) : (
                <>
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
                            <div style={styles.note_sav}>{client.note_sav}</div>
                        </div>
                    )}
                    {rienASignaler && (
                        <div style={styles.rienASignaler}>
                            Aucune consigne particulière pour ce client.
                        </div>
                    )}
                </>
            )}
        </Carte>
    );
}

/**
 * Editeur de tableau text[] : des pastilles qu'on retire d'une croix, un
 * champ qui ajoute a Entree ou au bouton.
 *
 * Volontairement PAS un champ unique a virgules : la correspondance entre le
 * texte et le tableau y serait implicite, et quelqu'un finirait par taper
 * « le mardi, pas le lundi » en pensant saisir UNE valeur.
 */
function Etiquettes({ valeurs, ton, surChanger }) {
    const [saisie, setSaisie] = useState('');

    function ajouter() {
        const v = saisie.trim();
        if (v.length === 0 || valeurs.includes(v)) { setSaisie(''); return; }
        surChanger([...valeurs, v]);
        setSaisie('');
    }

    return (
        <div>
            <div style={styles.etiquettes}>
                {valeurs.map((v, i) => (
                    <span key={i} style={styles.etiquetteEditable}>
                        <Badge ton={ton}>{v}</Badge>
                        <button
                            type="button"
                            onClick={() => surChanger(valeurs.filter((_, j) => j !== i))}
                            style={styles.retirer}
                            title={`Retirer « ${v} »`}
                        >×</button>
                    </span>
                ))}
            </div>
            <div style={styles.ajout}>
                <input
                    value={saisie}
                    onChange={(e) => setSaisie(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); ajouter(); }
                    }}
                    placeholder="Ajouter, puis Entrée"
                    style={styles.champAjout}
                />
                <BoutonSecondaire onClick={ajouter}>Ajouter</BoutonSecondaire>
            </div>
        </div>
    );
}

export function CarteCommande({ commande, complete }) {
    const statut = statutCommande(commande.statut);
    return (
        <Carte style={styles.commande}>
            <div style={styles.commandeHaut}>
                <Numero valeur={commande.numero_affiche ?? commande.id} style={styles.numero} />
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
                        {lignesProduitsAffichees(commande.lignes).map((x) => (
                            <div key={x.cle} style={styles.ligneProduit}>
                                <span>{x.libelle}</span>
                                <span style={styles.secondaire}>{euros(x.ligne.prix_unitaire_cts)}</span>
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

                            {/* QUALIFICATION DE L'APPEL, a droite — probleme
                                rencontre et issue, saisis par Jay a l'etape D
                                du retour de demo du 11/08/2026. Le serveur ne
                                rend encore rien : l'emplacement existe et
                                reste vide, il se remplira sans retoucher cet
                                ecran. */}
                            <span style={styles.qualification}>
                                {badgesQualification(e.probleme, e.issue_qualification, e.ressenti)
                                    .map((b, j) => <Badge key={j} ton={b.ton}>{b.texte}</Badge>)}
                            </span>
                        </div>
                        {e.genre === 'commande' && (
                            <div style={styles.entreeTexte}>
                                Commande {e.reference} — {statutCommande(e.statut).texte}
                                {e.total_cts !== null && <> · {euros(e.total_cts)}</>}
                            </div>
                        )}
                        {e.contenu && <div style={styles.entreeTexte}>{e.contenu}</div>}
                        {/* Un avis TRONQUE le dit et renvoie chez la source.
                            On n'essaie jamais de reconstituer le texte
                            manquant : les mails Google coupent l'avis et le
                            passent par leur traduction automatique. */}
                        {e.genre === 'avis' && (!e.texte_complet || e.url_avis) && (
                            <div style={styles.avisSource}>
                                {!e.texte_complet && 'Texte tronqué par la source. '}
                                {e.url_avis && (
                                    <a href={e.url_avis} target="_blank" rel="noreferrer" style={styles.avisLien}>
                                        Voir l’avis
                                    </a>
                                )}
                            </div>
                        )}
                        {/* Le commentaire de qualification vit dans sa propre
                            colonne en base (qualif_commentaire, migration
                            005) : `contenu` garde le texte machine de n8n,
                            celui-ci porte les mots de Jay. Les deux peuvent
                            coexister sur une meme ligne d'appel. */}
                        {e.commentaire && <div style={styles.entreeTexte}>{e.commentaire}</div>}
                    </div>
                </div>
            ))}
        </Carte>
    );
}

function EtiquetteEntree({ entree }) {
    if (entree.genre === 'commande') return <Badge ton="blue">Commande</Badge>;
    if (entree.genre === 'sms') {
        // SMS depose par l'appli. Son etat compte autant que son texte : « en
        // attente d'envoi » et « parti » ne disent pas la meme chose a
        // quelqu'un qui prepare le prochain appel.
        const e = etatSms(entree.etat);
        return <Badge ton={e.ton}>SMS · {e.texte}</Badge>;
    }
    if (entree.genre === 'appel') {
        const a = issueAppel(entree.sens, entree.issue);
        return <Badge ton={a.ton}>{a.texte}</Badge>;
    }
    if (entree.genre === 'avis') {
        // Les etoiles portent la note, la couleur porte le jugement — memes
        // seuils que l'onglet Avis (vert a partir de 4, ambre a 3, rouge en
        // dessous). Une note inconnue affiche le mot, jamais cinq etoiles
        // vides qui se liraient comme un zero.
        const source = sourceAvis(entree.source);
        const etoiles = etoilesAvis(entree.note);
        return (
            <span style={styles.etiquetteAvis}>
                <Badge ton="ink">Avis {source.texte}</Badge>
                {etoiles
                    ? <span style={{ ...styles.etoilesTimeline, color: couleurNoteAvis(entree.note) }}>
                        {etoiles}
                      </span>
                    : <span style={styles.noteInconnue}>note inconnue</span>}
            </span>
        );
    }
    const t = typeInteraction(entree.type);
    return <Badge ton={t.ton}>{t.texte}</Badge>;
}

const styles = {
    // Le complement du badge « Deja client » — « N commandes suivies ».
    // En petit et en gris : c'est une precision sur le chiffre, pas une
    // seconde etiquette. Le badge dit le fait, celui-ci dit sa portee.
    precisionFidelite: { font: `500 12px ${font}`, color: C.soft },
    page: { maxWidth: 900, margin: '0 auto', padding: '20px 24px 48px' },
    // --- Avis dans la timeline (Lot Avis) ---
    etiquetteAvis: { display: 'inline-flex', alignItems: 'center', gap: 8 },
    etoilesTimeline: { fontSize: 14, letterSpacing: 1.5 },
    noteInconnue: { fontSize: 12.5, color: C.soft, fontStyle: 'italic' },
    avisSource: { fontSize: 12.5, color: C.soft, marginTop: 4 },
    avisLien: { color: C.forest, textUnderlineOffset: 3 },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    alerte: { padding: '16px 18px', marginTop: 16, background: C.amberBg, borderColor: '#E8D3AE', color: C.amber },
    identite: { padding: '18px 20px', marginTop: 16 },
    identiteHaut: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    nom: { margin: 0, fontSize: 24, fontWeight: 700, letterSpacing: '-0.01em', color: C.ink },
    coordonnees: { display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap', marginTop: 10 },
    telephone: { font: `600 20px ${font}`, color: C.forest, letterSpacing: '0.02em' },
    motif: { fontSize: 13, color: C.amber },
    secondaire: { fontSize: 14, color: C.soft },
    sansEmail: { fontSize: 13.5, color: C.amber, fontStyle: 'italic' },
    boutonModifierIdentite: { marginLeft: 'auto' },
    editionIdentite: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 },
    saisieIdentite: {
        font: `14px ${font}`, color: C.ink, padding: '9px 11px', flex: 1, minWidth: 200,
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
    actionsIdentite: { display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' },
    boutonIdentite: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    erreurIdentite: { color: C.red, fontSize: 13.5, marginTop: 10 },
    lienConflit: {
        font: `600 13.5px ${font}`, color: C.red, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },

    note: { padding: '12px 14px', marginTop: 12 },
    champNote: {
        width: '100%', font: `15px/1.5 ${font}`, color: C.ink,
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        padding: '9px 11px', background: C.paper, resize: 'vertical',
        outlineColor: C.forest,
    },
    noteBas: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 9, flexWrap: 'wrap' },
    noteAide: { fontSize: 13, color: C.soft },
    noteErreur: { color: C.red },

    vigilance: { padding: '16px 20px', marginTop: 14, background: '#FBFCFA', borderColor: C.sageLine },
    vigilanceHaut: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
    bloc: { marginBottom: 14 },
    enteteVigilance: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10, flexWrap: 'wrap' },
    titreBloc: { fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.06em', color: C.soft, fontWeight: 700, marginBottom: 7 },
    etiquettes: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
    etiquetteEditable: { display: 'inline-flex', alignItems: 'center', gap: 2 },
    retirer: { border: 'none', background: 'transparent', color: C.soft, cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 2px' },
    ajout: { display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' },
    champAjout: { flex: '0 1 260px', font: `14px ${font}`, color: C.ink, padding: '7px 10px', border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card, outlineColor: C.forest },
    note_sav: { fontSize: 14.5, color: C.ink, lineHeight: 1.5, whiteSpace: 'pre-wrap' },
    rienASignaler: { fontSize: 14, color: C.soft, fontStyle: 'italic' },
    erreurBloc: { fontSize: 13.5, color: C.red, marginBottom: 10 },
    actions: { display: 'flex', gap: 8, justifyContent: 'flex-end' },
    tache: { display: 'flex', alignItems: 'center', gap: 9, marginBottom: 6, flexWrap: 'wrap' },
    tacheTexte: { fontSize: 14, color: C.ink, flex: 1, minWidth: 200 },
    tacheDate: { color: C.soft, fontSize: 13 },

    boutonPrincipal: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '8px 15px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },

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
    qualification: { marginLeft: 'auto', display: 'inline-flex', gap: 6, flexWrap: 'wrap' },
    entreeTexte: { marginTop: 5, fontSize: 14, color: C.ink, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
};
