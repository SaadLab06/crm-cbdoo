// Onglet Commandes — les dernieres commandes, en tableau.
//
// Forme reprise de reference/crm_sav_cbdoo_prototype.jsx. La LECTURE vient
// de n8n, qui alimente `commandes` depuis WooCommerce. La seule ECRITURE
// est le panneau « Modifier » (PanneauCommande) : une note vers
// customer_note WooCommerce et des mouvements Stock SAV — JAMAIS les
// lignes ni le total de la commande (regle du 27/09/2026).
//
// Le nom du client mene a sa fiche. Une commande sans client_id s'affiche
// quand meme, sans lien — commandes.client_id est en ON DELETE SET NULL, ces
// lignes existent, et montrer ce que la base sait vaut mieux que rien.

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireCommandes, lireProduits } from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire, Numero } from './composants.jsx';
import {
    cleJour, jourLong, heureCourte, dateHeure, euros, statutCommande, lignesProduitsAffichees,
} from './format.js';
import ValidationCommande, { recemmentValidee } from './ValidationCommande.jsx';
import PanneauCommande from './PanneauCommande.jsx';
// Le statut CRM : memes codes, libelles et couleurs que le serveur.
import { STATUTS_CRM } from '../statut-commande.js';
import {
    ancrage, memoriserDepart, useRetourEnPlace, filtresMemorises, memoriserFiltres,
} from './navigation.js';

const FILTRES_VIDES = { q: '', periode: 'tout', paiement: '', livraison: '', statut: '', retard: false, page: 1 };
const PERIODES = [
    { valeur: 'tout', texte: 'Tout' },
    { valeur: 'aujourdhui', texte: 'Aujourd’hui' },
    { valeur: '7j', texte: '7 jours' },
    { valeur: '30j', texte: '30 jours' },
];

/** « 1 234 commandes » — l'espace fine des milliers vient de fr-FR. */
const nombreCommandes = (n) => `${n.toLocaleString('fr-FR')} commande${n > 1 ? 's' : ''}`;

export default function Commandes({ surOuvrirFiche, surErreurDonnees, cible }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [catalogue, setCatalogue] = useState(null);
    // La commande dont le panneau « Modifier » est ouvert (un seul a la fois).
    const [ouvert, setOuvert] = useState(() => (cible ? cible.id : null));
    // `cible` : une commande visee depuis un autre ecran (file du jour) —
    // on cherche son numero et on ouvre son panneau. Pas memorise.
    const [filtres, setFiltres] = useState(() => (cible
        ? { ...FILTRES_VIDES, q: String(cible.numero ?? cible.id) }
        : filtresMemorises('commandes', FILTRES_VIDES)));

    useEffect(() => { memoriserFiltres('commandes', filtres); }, [filtres]);

    // CHANGER UN FILTRE REVIENT A LA PAGE 1 : la page n'a de sens que pour
    // une liste donnee. Seul `page` se change sans remise a zero.
    function changerFiltre(champ, valeur) {
        setFiltres((f) => (champ === 'page' ? { ...f, page: valeur } : { ...f, [champ]: valeur, page: 1 }));
    }
    const filtreActif = filtres.q.trim() !== '' || filtres.periode !== 'tout'
        || filtres.paiement !== '' || filtres.livraison !== '' || filtres.statut !== '' || filtres.retard;

    // Une commande rendue par le serveur apres un geste (validation,
    // signalement...) remplace sa ligne : la colonne statut et le bloc se
    // mettent a jour sans recharger. Les compteurs des pastilles, eux,
    // seront justes au prochain chargement — ils se rechargent quand le
    // bandeau d'annulation expire. Une commande rendue AVEC sa livraison (le
    // crayon, « Retirer » un ajout) la remplace aussi : sinon le bloc de
    // validation garderait l'ancienne note client, et son crayon partirait
    // de ce texte perime (15/10/2026).
    const remplacer = useCallback((commande) => {
        setDonnees((d) => d && {
            ...d,
            commandes: d.commandes.map((o) => (o.id === commande.id
                ? { ...o, ...commande, livraison: commande.livraison ?? o.livraison } : o)),
        });
    }, []);

    const charger = useCallback(() => lireCommandes({ ...filtres, q: filtres.q.trim() })
        .then((d) => { setDonnees(d); setEchec(false); })
        .catch((err) => {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }), [filtres, surErreurDonnees]);

    // Recherche differee de 250 ms sur la frappe, immediate sur les autres
    // filtres et la page — meme forme que Clients et Renvois.
    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(() => { if (vivant) charger(); },
            filtres.q.trim().length === 0 ? 0 : 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [charger, filtres.q]);

    useEffect(() => {
        let vivant = true;
        // Le catalogue est charge une fois pour l'onglet, pas a chaque
        // ouverture de panneau : il change rarement et pese peu.
        // Son echec n'empeche PAS la lecture du tableau — il retire juste la
        // possibilite de modifier, et le panneau le dit.
        lireProduits()
            .then((d) => { if (vivant) setCatalogue(d.produits ?? []); })
            .catch(() => { if (vivant) setCatalogue([]); });
        return () => { vivant = false; };
    }, []);

    const commandes = donnees?.commandes ?? [];

    useRetourEnPlace('commandes', donnees ? commandes.map((o) => o.id) : null);

    const pagination = donnees && !echec && donnees.total > 0 && (
        <Pagination
            page={donnees.page}
            pages={donnees.pages}
            total={donnees.total}
            surAller={(p) => changerFiltre('page', p)}
        />
    );

    return (
        <div style={styles.page}>
            <TitreSection
                titre={donnees && !echec ? `Commandes — ${nombreCommandes(donnees.total)}` : 'Commandes'}
                droite={filtreActif && (
                    <BoutonSecondaire onClick={() => setFiltres({ ...FILTRES_VIDES })}>
                        Effacer les filtres
                    </BoutonSecondaire>
                )}
            />

            {/* LES FILTRES, EN HAUT, COMBINABLES, COTE SERVEUR. Une seule
                barre de recherche pour tout (numero avec ou sans espaces,
                nom, e-mail, telephone), la periode en pastilles, paiement
                et livraison en listes sur les libelles COURTS. */}
            <div style={styles.filtres}>
                <input
                    value={filtres.q}
                    onChange={(e) => changerFiltre('q', e.target.value)}
                    placeholder="N° de commande, nom, e-mail ou téléphone…"
                    style={styles.champRecherche}
                    aria-label="Rechercher une commande"
                />
                <div style={styles.pastilles} role="tablist" aria-label="Période">
                    {PERIODES.map((p) => (
                        <button
                            key={p.valeur}
                            type="button"
                            role="tab"
                            aria-selected={filtres.periode === p.valeur}
                            onClick={() => changerFiltre('periode', p.valeur)}
                            style={{ ...styles.pastille, ...(filtres.periode === p.valeur ? styles.pastilleActive : null) }}
                        >{p.texte}</button>
                    ))}
                </div>
                <select
                    value={filtres.paiement}
                    onChange={(e) => changerFiltre('paiement', e.target.value)}
                    style={styles.liste}
                    aria-label="Paiement"
                >
                    <option value="">Paiement</option>
                    {(donnees?.filtres?.paiements ?? []).map((p) => (
                        <option key={p} value={p}>{p}</option>
                    ))}
                </select>
                <select
                    value={filtres.livraison}
                    onChange={(e) => changerFiltre('livraison', e.target.value)}
                    style={styles.liste}
                    aria-label="Livraison"
                >
                    <option value="">Livraison</option>
                    {(donnees?.filtres?.livraisons ?? []).map((l) => (
                        <option key={l} value={l}>{l}</option>
                    ))}
                </select>
            </div>

            {/* LES PASTILLES DE STATUT CRM (lot C), avec compteur, et
                « Expedition en retard » en rouge des qu'il y en a une.
                Les compteurs viennent du serveur et portent sur ce que
                les AUTRES filtres retiennent. */}
            {donnees?.compteurs && (
                <div style={styles.pastilles} role="tablist" aria-label="Statut CRM">
                    <button
                        type="button" role="tab" aria-selected={filtres.statut === '' && !filtres.retard}
                        onClick={() => setFiltres((f) => ({ ...f, statut: '', retard: false, page: 1 }))}
                        style={{ ...styles.pastille, ...(filtres.statut === '' && !filtres.retard ? styles.pastilleActive : null) }}
                    >Tous</button>
                    {STATUTS_CRM.map((st) => (
                        <button
                            key={st.code} type="button" role="tab"
                            aria-selected={filtres.statut === st.code}
                            onClick={() => setFiltres((f) => ({ ...f, statut: f.statut === st.code ? '' : st.code, page: 1 }))}
                            style={{ ...styles.pastille, ...(filtres.statut === st.code ? styles.pastilleActive : null) }}
                        >
                            <span style={{ ...styles.point, background: couleurPoint(st.ton) }} aria-hidden="true" />
                            {st.texte} <span style={styles.pastilleCompte}>({donnees.compteurs.statuts[st.code] ?? 0})</span>
                        </button>
                    ))}
                    <button
                        type="button" role="tab" aria-selected={filtres.retard}
                        onClick={() => setFiltres((f) => ({ ...f, retard: !f.retard, page: 1 }))}
                        style={{
                            ...styles.pastille,
                            ...(donnees.compteurs.retard > 0 ? styles.pastilleRetard : null),
                            ...(filtres.retard ? styles.pastilleRetardActive : null),
                        }}
                    >
                        Retard <span style={styles.pastilleCompte}>({donnees.compteurs.retard})</span>
                    </button>
                </div>
            )}

            {pagination}

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Données inaccessibles.</strong>
                </Carte>
            )}

            {!echec && donnees === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && donnees !== null && (
                commandes.length === 0
                    ? <Carte><Vide>Aucune commande.</Vide></Carte>
                    : <Carte style={{ overflow: 'hidden' }}>
                        {/* Onze colonnes : le tableau defile dans sa carte
                            plutot que de faire deborder la page. */}
                        <div style={styles.defilement}>
                            <table style={styles.tableau}>
                                <thead>
                                    <tr>
                                        <Th>Statut</Th>
                                        <Th>N°</Th>
                                        <Th>Heure</Th>
                                        <Th>Client</Th>
                                        <Th>Produits</Th>
                                        <Th> </Th>
                                        <Th>Total</Th>
                                        <Th>Paiement</Th>
                                        <Th>Livraison</Th>
                                        <Th>Export n°</Th>
                                        <Th>Bac</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {/* REGROUPEMENT PAR JOUR (lot A, 24/09/2026).
                                        Le serveur rend la liste du plus recent
                                        au plus ancien : un en-tete de jour
                                        s'insere a chaque changement de journee
                                        (heure de Paris, cleJour), et les lignes
                                        gardent l'heure seule. La colonne Date a
                                        disparu — elle est dans l'en-tete.
                                        rang === 0 : la premiere ligne d'une PAGE
                                        porte toujours son en-tete, donc un jour
                                        coupe entre deux pages se relit en haut
                                        de la suivante (lot B). */}
                                    {commandes.map((o, rang) => {
                                        const jour = cleJour(o.date_commande);
                                        const nouveauJour = rang === 0
                                            || jour !== cleJour(commandes[rang - 1].date_commande);
                                        return (
                                            <LigneCommande
                                                key={o.id}
                                                commande={o}
                                                rang={rang}
                                                enTeteJour={nouveauJour ? jourLong(o.date_commande) : null}
                                                surOuvrirFiche={surOuvrirFiche}
                                                catalogue={catalogue}
                                                ouvert={ouvert === o.id}
                                                surOuvrir={() => setOuvert(ouvert === o.id ? null : o.id)}
                                                surRecharger={charger}
                                                surMiseAJour={remplacer}
                                                surErreurDonnees={surErreurDonnees}
                                            />
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                      </Carte>
            )}

            {pagination}
        </div>
    );
}

/**
 * La navigation entre pages, rendue EN HAUT ET EN BAS de la liste :
 * premiere, precedente, numero de page, suivante, derniere, et le total.
 * Un bouton hors de portee est desactive, pas cache — la barre garde la
 * meme forme d'une page a l'autre.
 */
function Pagination({ page, pages, total, surAller }) {
    const premiere = page <= 1;
    const derniere = page >= pages;
    const bouton = (texte, cible, inactif, titre) => (
        <button
            type="button"
            onClick={() => surAller(cible)}
            disabled={inactif}
            title={titre}
            style={{ ...styles.boutonPage, ...(inactif ? styles.boutonPageInactif : null) }}
        >{texte}</button>
    );
    return (
        <div style={styles.pagination} role="navigation" aria-label="Pages">
            <span style={styles.totalPages}>{nombreCommandes(total)}</span>
            <span style={styles.boutonsPages}>
                {bouton('«', 1, premiere, 'Première page')}
                {bouton('‹', page - 1, premiere, 'Page précédente')}
                <span style={styles.numeroPage}>page {page} / {pages}</span>
                {bouton('›', page + 1, derniere, 'Page suivante')}
                {bouton('»', pages, derniere, 'Dernière page')}
            </span>
        </div>
    );
}

const NB_COLONNES = 11;

/** La couleur du point d'une pastille de statut, depuis son ton. */
function couleurPoint(ton) {
    return {
        jaune: C.jaune, blue: C.blue, ink: C.soft, sage: C.forest, gris: C.line, barre: C.line,
    }[ton] ?? C.soft;
}

/** « prevue le 24/09 » depuis 'AAAA-MM-JJ'. */
const jourCourt = (cle) => (cle ? `${cle.slice(8, 10)}/${cle.slice(5, 7)}` : '');

function LigneCommande({ commande, surOuvrirFiche, rang, catalogue, ouvert,
                         enTeteJour, surOuvrir, surRecharger, surMiseAJour,
                         surErreurDonnees }) {
    // Le statut WOO, brut, reste visible au survol de la pastille CRM. Un
    // statut inconnu s'affiche BRUT en ton neutre (regle de format.js).
    const statutWoo = statutCommande(commande.statut);
    const crm = commande.crm;
    const lignes = commande.lignes ?? [];
    const retard = crm?.retard_expedition ?? null;
    // LE BLOC DE VALIDATION EST REPLIE PAR DEFAUT dans l'onglet Commandes
    // (fix du 24/09) : la ligne jaune montre « A valider » et un bouton
    // « Verifier » ; un clic ouvre l'adresse, le telephone, la note et les
    // boutons. Le bandeau « Annuler » apres validation s'affiche sans clic.
    // La file du jour, elle, garde le bloc deplie (meme composant).
    const [verification, setVerification] = useState(false);
    const aValider = crm?.code === 'a_valider';
    const blocValidation = crm && ((aValider && verification) || (!aValider && recemmentValidee(commande)));

    return (
        <>
            {enTeteJour && (
                <tr>
                    <td colSpan={NB_COLONNES} style={styles.enTeteJour}>{enTeteJour}</td>
                </tr>
            )}
            <tr {...ancrage('commandes', commande.id)}
                style={crm?.code === 'a_valider' ? styles.ligneAValider
                    : crm?.code === 'non_validee' ? styles.ligneNonValidee : undefined}>
                {/* LA COLONNE STATUT CRM (lot C), tout a gauche : la pastille
                    coloree, le statut Woo brut au survol, et les badges qui
                    precisent (Probleme, Anomalie, non confirme, statut
                    inconnu). Le retard d'expedition est un badge ROUGE
                    PLEIN, quel que soit le statut. */}
                <Td style={styles.celluleStatut}>
                    {crm
                        ? <Badge ton={crm.ton} title={`Statut WooCommerce : ${crm.slug || '(vide)'}`}>{crm.texte}</Badge>
                        : <Badge ton={statutWoo.ton}>{statutWoo.texte}</Badge>}
                    {aValider && (
                        <div style={styles.sousBadge}>
                            <button
                                type="button"
                                onClick={() => setVerification((v) => !v)}
                                aria-expanded={verification}
                                style={{ ...styles.boutonVerifier, ...(verification ? styles.boutonVerifierOuvert : null) }}
                            >
                                {verification ? 'Fermer' : 'Vérifier'}
                            </button>
                        </div>
                    )}
                    {aValider && crm.avant_heure_limite && !verification && (
                        <div style={styles.sousBadge}><Badge ton="jaune">{crm.avant_heure_limite}</Badge></div>
                    )}
                    {(crm?.badges ?? []).map((b, i) => (
                        <div key={i} style={styles.sousBadge}><Badge ton={b.ton}>{b.texte}</Badge></div>
                    ))}
                    {retard && (
                        <div style={styles.sousBadge}>
                            <Badge ton="redVif" title={`Jour d’expédition prévu : ${retard.prevu}`}
                                style={{ whiteSpace: 'normal', display: 'inline-block', lineHeight: 1.35 }}>
                                Retard · prévu {jourCourt(retard.prevu)}
                            </Badge>
                        </div>
                    )}
                </Td>

                {/* LE NUMERO EST L'ELEMENT DOMINANT DE LA LIGNE : gras, nettement
                    plus gros, groupe par deux chiffres (45 73 08) — c'est ce que
                    Jay lit au client ou tape dans WooCommerce. Affichage
                    seulement, sans espace reel : <Numero> (composants.jsx). */}
                <Td style={styles.numero}>
                    <Numero valeur={commande.numero_affiche ?? commande.id} />
                    {commande.primo && <div style={styles.primo}>1<sup>re</sup> commande</div>}
                </Td>

                <Td style={styles.heure}>{heureCourte(commande.date_commande)}</Td>

                <Td>
                    {commande.client_id
                        ? <button
                            type="button"
                            onClick={() => {
                                memoriserDepart('commandes', commande.id, rang);
                                surOuvrirFiche(commande.client_id);
                            }}
                            style={styles.lienClient}
                          >{commande.client_nom}</button>
                        : <span style={styles.sansFiche}>Sans fiche</span>}
                </Td>

                <Td style={styles.celluleProduits}>
                    {/* UNE PUCE PAR UNITE : « AMNESIA HAZE 20g » deux fois
                        pour une quantite de 2, jamais « 2 × ». Affichage
                        seulement (lignesProduitsAffichees, partie 1). */}
                    {lignes.length === 0
                        ? <span style={styles.absent}>—</span>
                        : <ul style={styles.produits}>
                            {lignesProduitsAffichees(lignes).map((x) => (
                                <li key={x.cle} style={styles.produit}>{x.libelle}</li>
                            ))}
                          </ul>}
                    {/* La note client, si elle existe (partie 2.3) : sous les
                        produits, en ambre, sans titre. */}
                    {commande.note_client && (
                        <div style={styles.noteClient} title={commande.note_client}>{commande.note_client}</div>
                    )}
                </Td>

                {/* Entre Produits et Total : UN SEUL bouton, « Modifier »
                    (27/09/2026 : « Notes » et « Modifier » faisaient doublon).
                    Le panneau porte la saisie, puis les notes et les actions. */}
                <Td style={{ whiteSpace: 'nowrap' }}>
                    <button
                        type="button"
                        onClick={surOuvrir}
                        aria-expanded={ouvert}
                        style={{ ...styles.boutonModifier, ...(ouvert ? styles.boutonModifierOuvert : null) }}
                    >
                        {ouvert ? 'Fermer' : 'Modifier'}
                    </button>
                </Td>

                <Td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                    {commande.total_cts !== null
                        ? euros(commande.total_cts)
                        : <span style={styles.absent}>—</span>}
                </Td>

                {/* LIBELLES COURTS (lot B, dictionnaire libelles-commande.js),
                    le brut au survol : « PayU » se lit, « PayU - Paiement
                    securise par carte bancaire » se retrouve si besoin. */}
                <Td>
                    {commande.paiement_court
                        ? <span title={commande.paiement ?? undefined}>{commande.paiement_court}</span>
                        : <span style={styles.absent}>—</span>}
                </Td>

                <Td>
                    {commande.livraison_court
                        ? <span title={commande.livraison_brut ?? undefined}>{commande.livraison_court}</span>
                        : <span style={styles.absent}>—</span>}
                    {commande.tracking && (
                        <div style={styles.tracking}>{commande.tracking}</div>
                    )}
                </Td>

                {/* LE POSTE D'EXPEDITION (migration 033), lecture seule : le
                    numero d'export du jour (1 = premier export de la journee,
                    exports annules sautes, l'heure au survol) et le bac.
                    "-" tant que le poste n'a rien envoye pour la commande. */}
                <Td style={{ whiteSpace: 'nowrap' }}>
                    {commande.export_poste
                        ? <span title={`Export du ${dateHeure(commande.export_poste.quand)}`}>{commande.export_poste.numero}</span>
                        : <span style={styles.absent}>-</span>}
                </Td>

                <Td style={styles.bac}>
                    {commande.export_poste?.bac ?? <span style={styles.absent}>-</span>}
                </Td>

            </tr>

            {blocValidation && (
                <tr>
                    <td colSpan={NB_COLONNES} style={styles.celluleValidation}>
                        <ValidationCommande
                            commande={commande}
                            catalogue={catalogue}
                            sansProduits
                            surMiseAJour={surMiseAJour}
                            surTermine={surRecharger}
                            surAjouterNote={() => { if (!ouvert) surOuvrir(); }}
                            surErreurDonnees={surErreurDonnees}
                        />
                    </td>
                </tr>
            )}

            {ouvert && (
                <tr>
                    <td colSpan={NB_COLONNES} style={styles.celluleP}>
                        <PanneauCommande
                            commande={commande}
                            catalogue={catalogue}
                            surMiseAJour={surMiseAJour}
                            surFermer={surOuvrir}
                            surErreurDonnees={surErreurDonnees}
                        />
                    </td>
                </tr>
            )}
        </>
    );
}

const styles = {
    page: { maxWidth: 1320, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    filtres: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 },
    champRecherche: {
        font: `14px ${font}`, color: C.ink, padding: '9px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9,
        background: C.card, outlineColor: C.forest, minWidth: 300, flex: '1 1 300px',
    },
    liste: {
        font: `13.5px ${font}`, color: C.ink, padding: '8px 10px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9, background: C.card,
    },
    pastilles: { display: 'flex', gap: 6, flexWrap: 'wrap' },
    pastille: {
        font: `600 13px ${font}`, color: C.ink, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 999,
        padding: '7px 12px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    pastilleActive: { background: C.forest, borderColor: C.forest, color: '#FFFFFF' },
    // La pagination, haut et bas.
    pagination: {
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        gap: 12, flexWrap: 'wrap', margin: '6px 2px 10px',
    },
    totalPages: { font: `600 13.5px ${font}`, color: C.soft },
    boutonsPages: { display: 'inline-flex', gap: 4, alignItems: 'center' },
    numeroPage: { font: `600 13.5px ${font}`, color: C.ink, padding: '0 10px', whiteSpace: 'nowrap' },
    boutonPage: {
        font: `700 15px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 8, minWidth: 36,
        padding: '5px 10px', cursor: 'pointer',
    },
    boutonPageInactif: { color: C.soft, background: C.paper, cursor: 'default', opacity: 0.6 },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    lienClient: {
        font: `700 13.5px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    sansFiche: { color: C.amber, fontSize: 12.5 },
    // ce que Jay lit a voix haute doit se voir sans chercher.
    numero: { font: `700 20px ${mono}`, letterSpacing: '0.02em', whiteSpace: 'nowrap', color: C.ink },
    // L'heure seule, discrete : la date est dans l'en-tete du jour.
    heure: { whiteSpace: 'nowrap', color: C.soft, fontSize: 12.5 },
    enTeteJour: {
        padding: '16px 14px 8px', fontSize: 14.5, fontWeight: 700, color: C.forestDark,
        background: C.paper, borderBottom: `1px solid ${C.line}`,
    },
    produits: { margin: 0, paddingLeft: 16 },
    noteClient: {
        font: `12.5px/1.4 ${font}`, color: C.amber, marginTop: 4, maxWidth: 320,
        whiteSpace: 'pre-wrap', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical',
    },
    produit: { fontSize: 13, lineHeight: 1.5 },
    primo: { fontSize: 11, color: C.blue, fontWeight: 600, marginTop: 3 },
    tracking: { fontFamily: mono, fontSize: 11.5, color: C.soft, marginTop: 3 },
    // Le bac se lit comme une etiquette du poste : chasse fixe, gras.
    bac: { fontFamily: mono, fontWeight: 700, whiteSpace: 'nowrap' },
    absent: { color: C.soft, fontSize: 12.5 },

    boutonModifier: {
        font: `600 12.5px ${font}`, color: C.forest, background: C.sage,
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        padding: '6px 10px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    boutonModifierOuvert: { background: C.forest, color: '#FFFFFF', borderColor: C.forest },
    celluleStatut: { minWidth: 140, maxWidth: 190 },
    celluleProduits: { minWidth: 220 },
    sousBadge: { marginTop: 5 },
    ligneAValider: { background: '#FFFDF2' },
    // ne change pas (partie 1.4 du 24/09/2026).
    ligneNonValidee: { background: C.grisFonce, color: C.soft },
    boutonVerifier: {
        font: `700 13px ${font}`, color: C.ink, background: C.jaune,
        border: `1px solid ${C.jauneLigne}`, borderRadius: 8, padding: '6px 12px', cursor: 'pointer',
    },
    boutonVerifierOuvert: { background: C.forest, color: '#FFFFFF', borderColor: C.forest },
    celluleValidation: { padding: '0 14px 12px', borderBottom: `1px solid ${C.line}`, background: '#FFFDF2' },
    point: { display: 'inline-block', width: 9, height: 9, borderRadius: 999, marginRight: 7, verticalAlign: 'middle' },
    pastilleRetard: { color: C.redVif, borderColor: C.redVif, fontWeight: 700 },
    pastilleRetardActive: { background: C.redVif, borderColor: C.redVif, color: '#FFFFFF' },

    celluleP: { padding: 0, borderBottom: `1px solid ${C.line}` },
};
