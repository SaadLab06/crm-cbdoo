// Onglet Commandes — les dernieres commandes, en tableau.
//
// Forme reprise de reference/crm_sav_cbdoo_prototype.jsx. La LECTURE vient
// de n8n, qui alimente `commandes` depuis WooCommerce. L'ECRITURE existe
// depuis le 21/09/2026 : « Modifier la commande » (migration 016), et elle
// passe par WooCommerce AVANT la base, jamais l'inverse.
//
// Le nom du client mene a sa fiche. Une commande sans client_id s'affiche
// quand meme, sans lien — commandes.client_id est en ON DELETE SET NULL, ces
// lignes existent, et montrer ce que la base sait vaut mieux que rien.

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import { lireCommandes, lireProduits, modifierCommande, lireExportCommande } from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire } from './composants.jsx';
import {
    cleJour, jourLong, heureCourte, euros, statutCommande, numeroCommandeLisible,
    lignesProduitsAffichees,
} from './format.js';
import ValidationCommande, { recemmentValidee } from './ValidationCommande.jsx';
import PanneauCommande from './PanneauCommande.jsx';
// Le statut CRM : memes codes, libelles et couleurs que le serveur.
import { STATUTS_CRM } from '../statut-commande.js';
import {
    ancrage, memoriserDepart, useRetourEnPlace, filtresMemorises, memoriserFiltres,
} from './navigation.js';
// MEME code que le serveur, sur le modele de sms-segments.js : l'apercu
// montre exactement ce qui sera construit, il ne peut pas en diverger.
import {
    classerLignes, composerGrammage, decouperProduit, redigerNote,
} from '../composition-commande.js';
// La variete de stock d'un cadeau, pour preremplir la saisie SAV apres une
// modification sur commande exportee (chantier Stock SAV).
import { sansMarqueCadeau } from '../mouvements-stock.js';

// Plafond d'ajout, cahier des charges du 21/09/2026. Le serveur l'applique
// aussi, et c'est LUI qui fait foi : celui-ci evite un aller-retour, il ne
// protege rien.
const MAX_GRAMMES_AJOUT = 50;

// Les filtres de l'ecran, avec leur valeur « pas de filtre ». Memorises
// entre deux visites (navigation.js) : Jay retrouve sa page et ses filtres
// au retour d'une fiche.
const FILTRES_VIDES = { q: '', periode: 'tout', paiement: '', livraison: '', statut: '', retard: false, page: 1 };
const PERIODES = [
    { valeur: 'tout', texte: 'Tout' },
    { valeur: 'aujourdhui', texte: 'Aujourd’hui' },
    { valeur: '7j', texte: '7 jours' },
    { valeur: '30j', texte: '30 jours' },
];

/** « 1 234 commandes » — l'espace fine des milliers vient de fr-FR. */
const nombreCommandes = (n) => `${n.toLocaleString('fr-FR')} commande${n > 1 ? 's' : ''}`;

export default function Commandes({ surOuvrirFiche, surOuvrirStock, surErreurDonnees, cible }) {
    const [donnees, setDonnees] = useState(null);
    const [echec, setEchec] = useState(false);
    const [catalogue, setCatalogue] = useState(null);
    // Le panneau ouvert sous une ligne : { id, quoi: 'modifier' | 'details' } ou null.
    const [ouvert, setOuvert] = useState(() => (cible ? { id: cible.id, quoi: 'details' } : null));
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
    // bandeau d'annulation expire.
    const remplacer = useCallback((commande) => {
        setDonnees((d) => d && {
            ...d,
            commandes: d.commandes.map((o) => (o.id === commande.id
                ? { ...o, ...commande, livraison: o.livraison } : o)),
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
                    <option value="">Paiement : tous</option>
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
                    <option value="">Livraison : toutes</option>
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
                    >Tous les statuts</button>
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
                        Expédition en retard <span style={styles.pastilleCompte}>({donnees.compteurs.retard})</span>
                    </button>
                </div>
            )}

            {pagination}

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Les commandes ne peuvent pas être lues. Ce n’est pas une liste
                    vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && donnees === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && donnees !== null && (
                commandes.length === 0
                    ? <Carte><Vide>
                        {filtreActif
                            ? 'Aucune commande ne correspond à ces filtres.'
                            : 'Aucune commande dans la base.'}
                      </Vide></Carte>
                    : <Carte style={{ overflow: 'hidden' }}>
                        {/* Neuf colonnes : le tableau defile dans sa carte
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
                                                surOuvrirStock={surOuvrirStock}
                                                catalogue={catalogue}
                                                ouvert={ouvert?.id === o.id ? ouvert.quoi : null}
                                                surOuvrir={(quoi) => setOuvert(
                                                    ouvert?.id === o.id && ouvert.quoi === quoi ? null : { id: o.id, quoi })}
                                                surEnregistre={() => { setOuvert(null); charger(); }}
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

const NB_COLONNES = 9;

/** La couleur du point d'une pastille de statut, depuis son ton. */
function couleurPoint(ton) {
    return {
        jaune: C.jaune, blue: C.blue, ink: C.soft, sage: C.forest, gris: C.line, barre: C.line,
    }[ton] ?? C.soft;
}

/** « prevue le 24/09 » depuis 'AAAA-MM-JJ'. */
const jourCourt = (cle) => (cle ? `${cle.slice(8, 10)}/${cle.slice(5, 7)}` : '');

function LigneCommande({ commande, surOuvrirFiche, surOuvrirStock, rang, catalogue, ouvert,
                         enTeteJour, surOuvrir, surEnregistre, surRecharger, surMiseAJour,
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
                                Expédition en retard · prévue le {jourCourt(retard.prevu)}
                            </Badge>
                        </div>
                    )}
                </Td>

                {/* LE NUMERO EST L'ELEMENT DOMINANT DE LA LIGNE : gras, nettement
                    plus gros, groupe par deux chiffres (45 73 08) — c'est ce que
                    Jay lit au client ou tape dans WooCommerce. Affichage
                    seulement, voir numeroCommandeLisible. */}
                <Td style={styles.numero}>
                    {numeroCommandeLisible(commande.numero_affiche ?? commande.id)}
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
                        : <span style={styles.sansFiche}>Aucune fiche client</span>}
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
                </Td>

                {/* Entre Produits et Total, comme demande : « Modifier la
                    commande » (panneau de Saad) et, dessous, « Notes et
                    historique » (lot C / D). Un seul panneau ouvert a la fois. */}
                <Td style={{ whiteSpace: 'nowrap' }}>
                    <div style={styles.boutonsLigne}>
                        <button
                            type="button"
                            onClick={() => surOuvrir('modifier')}
                            aria-expanded={ouvert === 'modifier'}
                            style={{ ...styles.boutonModifier, ...(ouvert === 'modifier' ? styles.boutonModifierOuvert : null) }}
                        >
                            {ouvert === 'modifier' ? 'Fermer' : 'Modifier la commande'}
                        </button>
                        <button
                            type="button"
                            onClick={() => surOuvrir('details')}
                            aria-expanded={ouvert === 'details'}
                            style={{ ...styles.boutonDetails, ...(ouvert === 'details' ? styles.boutonModifierOuvert : null) }}
                        >
                            {ouvert === 'details' ? 'Fermer' : 'Notes et historique'}
                        </button>
                    </div>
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

            </tr>

            {blocValidation && (
                <tr>
                    <td colSpan={NB_COLONNES} style={styles.celluleValidation}>
                        <ValidationCommande
                            commande={commande}
                            sansProduits
                            surMiseAJour={surMiseAJour}
                            surTermine={surRecharger}
                            surAjouterNote={() => surOuvrir('details')}
                            surErreurDonnees={surErreurDonnees}
                        />
                    </td>
                </tr>
            )}

            {ouvert === 'modifier' && (
                <tr>
                    <td colSpan={NB_COLONNES} style={styles.celluleP}>
                        <PanneauModification
                            commande={commande}
                            catalogue={catalogue}
                            surOuvrirStock={surOuvrirStock}
                            surAnnuler={() => surOuvrir('modifier')}
                            surEnregistre={surEnregistre}
                            surRecharger={surRecharger}
                            surErreurDonnees={surErreurDonnees}
                        />
                    </td>
                </tr>
            )}

            {ouvert === 'details' && (
                <tr>
                    <td colSpan={NB_COLONNES} style={styles.celluleP}>
                        <PanneauCommande
                            commande={commande}
                            surMiseAJour={surMiseAJour}
                            surOuvrirStock={surOuvrirStock}
                            surFermer={() => surOuvrir('details')}
                            surErreurDonnees={surErreurDonnees}
                        />
                    </td>
                </tr>
            )}
        </>
    );
}

// L'APERCU NE MONTRE AUCUN PRIX, deliberement. Les paliers ne sont pas
// proportionnels, une estimation serait fausse, et une somme fausse a
// l'ecran est pire qu'une somme absente. Le total vient de WooCommerce a
// la validation. Les prix du catalogue servent uniquement a departager
// deux compositions de meme longueur, exactement comme cote serveur.

/**
 * « Je suis en train de modifier la commande ».
 *
 * Meme forme que le panneau de qualification de la File du jour : il
 * s'ouvre sous la ligne, Valider et Annuler en bas, et UN BOUTON DESACTIVE
 * DIT TOUJOURS POURQUOI.
 *
 * EN CAS D'ECHEC, LA SAISIE NE DISPARAIT JAMAIS. Le panneau reste ouvert
 * avec les grammages en place. Regle generale du projet : un doublon
 * visible vaut mieux qu'une perte invisible.
 */
function PanneauModification({ commande, catalogue, surOuvrirStock, surAnnuler, surEnregistre,
                               surRecharger, surErreurDonnees }) {
    const lignes = commande.lignes ?? [];

    // COMMANDE EXPORTEE : AVERTISSEMENT, PAS DE BLOCAGE (Karol, 23/09/2026 —
    // DECISIONS-stock.md, D3). Le colis est peut-etre deja prepare, et
    // l'export a deja compte la commande : ce que Jay ajoute ici doit AUSSI
    // etre saisi dans Stock SAV en « Ajout » (-), ce qu'il retire
    // en « Annulation partielle » (+). Sinon le stock sera faux. Apres la
    // validation, le panneau reste ouvert et propose ces saisies
    // PREREMPLIES ; c'est Jay qui les valide, dans l'onglet Stock.
    // `null` = pas encore lu, ou inconnu. Non exportee : rien de tout ca.
    const [exportation, setExportation] = useState(null);
    // Ce qu'il reste a saisir dans Stock SAV apres une modification sur
    // commande exportee : { ajouts: [...], retraits: [...] } en lignes
    // { variete, grammage, quantite }, ou null.
    const [suite, setSuite] = useState(null);
    useEffect(() => {
        let vivant = true;
        lireExportCommande(commande.id)
            .then((e) => { if (vivant) setExportation(e); })
            .catch(() => { if (vivant) setExportation({ exportee: null, detail: 'illisible' }); });
        return () => { vivant = false; };
    }, [commande.id]);

    // SEULE LA SAISIE DE JAY EST UN ETAT. Le reste se deduit du catalogue a
    // chaque rendu : le panneau peut s'ouvrir avant que le catalogue soit
    // charge, et une classification figee a cet instant serait fausse.
    const [saisies, setSaisies] = useState({});
    const [retires, setRetires] = useState([]);
    const [ajouts, setAjouts] = useState([{ nom: '', recherche: '', saisie: '' }]);
    const [mode, setMode] = useState('');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);

    // { variete, poids: [1, 4, 10...], prix: { 1: 483, 4: 1584... } }
    const entreeDe = (nom) => (catalogue ?? []).find((p) => p.variete === nom) ?? null;

    // Le tri vient de composition-commande.js, partage avec le serveur :
    // un cadeau doit tomber du meme cote des deux cotes. Sans catalogue
    // charge, TOUT tombe en « hors poids » et rien n'est modifiable au
    // gramme, ce qui est le bon comportement par defaut : le panneau dit
    // qu'il charge, et ne propose pas une case qui serait fausse.
    const connues = new Set((catalogue ?? []).map((p) => p.variete));
    const { groupes, horsPoids: brut } = classerLignes(
        lignes.map((l, i) => ({ ...l, cle: l.ligne_id ?? `i${i}` })), connues);
    const horsPoids = brut;

    // JAY SAISIT CE QU'IL ENLEVE, PAS CE QU'IL GARDE. Cahier des charges du
    // 21/09/2026, point 2.2 : « une case pour noter combien de grammes on
    // enleve ». La case part donc de 0, et ne rien taper ne change rien.
    //
    // Tout le reste du panneau raisonne en grammes RESTANTS — c'est ce qui
    // se compose en paliers et c'est ce que le serveur attend. La
    // conversion se fait ICI, a un seul endroit : `retireDe` lit la saisie,
    // `grammesDe` rend la cible. Les deux formes ne se croisent nulle part
    // ailleurs, sinon l'une finirait par etre prise pour l'autre.
    const saisieDe = (g) => saisies[g.nom] ?? '0';
    function retireDe(g) {
        const n = parseInt(saisieDe(g), 10);
        return Number.isInteger(n) && n >= 0 ? n : null;
    }
    function grammesDe(g) {
        const r = retireDe(g);
        return r === null ? null : g.commande - r;
    }

    // --- Ce qui change, en grammes, pour la note client ------------------
    const listeRetraits = [];
    const listeAjouts = [];
    for (const gr of groupes) {
        const g = grammesDe(gr);
        if (g === null) continue;
        if (g < gr.commande) listeRetraits.push(`enlever ${gr.commande - g} g ${gr.nom}`);
        else if (g > gr.commande) listeAjouts.push(`ajouter ${g - gr.commande} g ${gr.nom}`);
    }
    for (const l of horsPoids) {
        if (retires.includes(l.cle)) listeRetraits.push(`retirer ${l.produit}`);
    }
    for (const a of ajouts) {
        const n = parseInt(a.saisie, 10);
        if (a.nom && Number.isInteger(n) && n > 0) listeAjouts.push(`ajouter ${n} g ${a.nom}`);
    }
    const note = redigerNote(listeRetraits, listeAjouts);

    // --- Pourquoi Valider est grise, s'il l'est --------------------------
    function raisonBlocage() {
        if (catalogue !== null && catalogue.length === 0) {
            return 'Le catalogue des produits n’a pas pu être lu.';
        }
        for (const gr of groupes) {
            const r = retireDe(gr);
            if (r === null) return `Quantité illisible pour ${gr.nom}.`;
            if (r > gr.commande) {
                return `On ne peut pas enlever plus que les ${gr.commande} g commandés `
                    + `de ${gr.nom}.`;
            }
            const g = grammesDe(gr);
            const e = entreeDe(gr.nom);
            if (e && composerGrammage(e.poids, g) === null) {
                return `${g} g impossible pour ${gr.nom}, cette variété existe `
                    + `en ${e.poids.join(', ')} g.`;
            }
        }
        for (const a of ajouts) {
            if (!a.nom) continue;
            const n = parseInt(a.saisie, 10);
            if (!Number.isInteger(n) || n <= 0) return `Indiquez une quantité pour ${a.nom}.`;
            if (n > MAX_GRAMMES_AJOUT) return `Maximum ${MAX_GRAMMES_AJOUT} g par variété.`;
            const e = entreeDe(a.nom);
            if (e && composerGrammage(e.poids, n) === null) {
                return `${n} g impossible pour ${a.nom}, cette variété existe `
                    + `en ${e.poids.join(', ')} g.`;
            }
        }
        if (note === null) return 'Aucun changement pour le moment.';
        return null;
    }
    const blocage = raisonBlocage();

    async function valider(evenement) {
        evenement.preventDefault();
        if (blocage !== null || enCours) return;
        setEnCours(true);
        setErreur(null);
        try {
            const varietes = [];
            for (const gr of groupes) {
                const g = grammesDe(gr);
                if (g !== gr.commande) varietes.push({ nom: gr.nom, grammes: g });
            }
            for (const a of ajouts) {
                const n = parseInt(a.saisie, 10);
                if (!a.nom || !Number.isInteger(n) || n <= 0) continue;
                const deja = groupes.find((gr) => gr.nom === a.nom);
                const base = deja ? (grammesDe(deja) ?? deja.commande) : 0;
                const existant = varietes.find((v) => v.nom === a.nom);
                if (existant) existant.grammes = base + n;
                else varietes.push({ nom: a.nom, grammes: base + n });
            }
            const retirerLignes = horsPoids
                .filter((l) => retires.includes(l.cle))
                .map((l) => l.ligne_id)
                .filter((id) => Number.isInteger(id));

            // Ce qui part / revient, en lignes de stock, pour la suite SAV
            // (commande exportee seulement). Calcule AVANT la modification :
            // apres, la commande ne porte plus les lignes retirees.
            const suiteSav = exportation?.exportee === true
                ? preparerSuiteSav(groupes, grammesDe, ajouts, horsPoids, retires, entreeDe)
                : null;

            await modifierCommande(commande.id,
                { varietes, retirer_lignes: retirerLignes });
            if (suiteSav && (suiteSav.ajouts.length > 0 || suiteSav.retraits.length > 0)) {
                // Le panneau reste ouvert, la liste se recharge derriere :
                // Jay doit encore faire la saisie Stock.
                setSuite(suiteSav);
                surRecharger?.();
            } else {
                surEnregistre();
            }
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message
                || 'La modification n’a pas pu être enregistrée. Votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    const resultats = (recherche) => {
        const q = recherche.trim().toUpperCase();
        if (q.length === 0) return [];
        return (catalogue ?? [])
            .filter((p) => p.variete.toUpperCase().includes(q))
            .slice(0, 30);
    };

    // Modification faite sur une commande exportee : le panneau ne montre
    // plus que la suite a donner dans Stock SAV. Le formulaire a fait son
    // travail, le laisser affiche inviterait a re-valider la meme chose.
    if (suite !== null) {
        return (
            <div style={styles.panneau}>
                <div style={styles.panneauTitre}>Commande modifiée</div>
                <div style={styles.exportee}>
                    <strong>Modification enregistrée.</strong> La commande était déjà
                    exportée : pour que le stock reste juste, faites maintenant la saisie
                    Stock SAV correspondante — c’est vous qui la validez.
                    <div style={styles.boutonsSuite}>
                        {suite.ajouts.length > 0 && (
                            <button type="button" style={styles.boutonStock}
                                onClick={() => surOuvrirStock?.({
                                    type: 'cadeau_ajout',
                                    numero_commande: commande.numero_affiche ?? commande.id,
                                    lignes_catalogue: suite.ajouts,
                                })}>
                                Saisir « Ajout » (− {totalGrammes(suite.ajouts)} g)
                            </button>
                        )}
                        {suite.retraits.length > 0 && (
                            <button type="button" style={styles.boutonStock}
                                onClick={() => surOuvrirStock?.({
                                    type: 'annulation_export',
                                    numero_commande: commande.numero_affiche ?? commande.id,
                                    lignes_catalogue: suite.retraits,
                                })}>
                                Saisir « Annulation partielle » (+ {totalGrammes(suite.retraits)} g)
                            </button>
                        )}
                        <button type="button" style={styles.boutonFermerSuite} onClick={surEnregistre}>
                            Fermer sans saisir
                        </button>
                    </div>
                </div>
                        </div>
        );
    }

    return (
        <form onSubmit={valider} style={styles.panneau}>
            <div style={styles.panneauTitre}>Je suis en train de modifier la commande</div>

            {suite === null && exportation?.exportee === true && (
                <div style={styles.exportee}>
                    <strong>Commande déjà exportée</strong> — le colis est peut-être déjà
                    préparé. Vous pouvez modifier, mais le stock ne le saura pas tout seul :
                    si vous <strong>ajoutez</strong> un produit, faites aussi la saisie Stock
                    SAV « Ajout » (−) ; si vous <strong>retirez</strong> un produit
                    qui ne partira pas, faites aussi « Annulation partielle » (+). Sinon le
                    stock sera faux. Les deux vous seront proposées, préremplies, après
                    Valider.
                </div>
            )}
            {suite === null && exportation && exportation.exportee === null && (
                <div style={styles.exportInconnu}>
                    L’état d’export de la commande n’a pas pu être vérifié
                    ({exportation.detail}). Si elle est déjà exportée, un ajout se saisit
                    aussi en Stock SAV « Ajout », un retrait en « Annulation
                    partielle ».
                </div>
            )}

            {catalogue === null && (
                <div style={styles.attentePanneau}>Chargement du catalogue…</div>
            )}

            <div style={styles.groupeChoix}>
                <button type="button" onClick={() => setMode('enlever')}
                    style={{ ...styles.choix, ...(mode === 'enlever' ? styles.choixActif : null) }}
                >Enlever un produit</button>
                <button type="button" onClick={() => setMode('ajouter')}
                    style={{ ...styles.choix, ...(mode === 'ajouter' ? styles.choixActif : null) }}
                >Ajouter un produit</button>
            </div>

            {mode === 'enlever' && (
                <>
                    <div style={styles.etiquette}>Produits de la commande</div>
                    {groupes.map((gr) => {
                        const r = retireDe(gr);
                        const g = grammesDe(gr);
                        const e = entreeDe(gr.nom);
                        // g peut etre NEGATIF si Jay tape plus que le
                        // commande : on ne compose pas, on le lui dit.
                        const compo = (e && g !== null && g >= 0)
                            ? composerGrammage(e.poids, g) : null;
                        const trop = r !== null && r > gr.commande;
                        return (
                            <div key={gr.nom} style={styles.ligneEdit}>
                                <span style={styles.nomProduit}>
                                    {gr.nom}
                                    <span style={styles.sousTexte}>{gr.commande} g commandés</span>
                                </span>
                                <label style={styles.champLabel}>
                                    enlever{' '}
                                    <input
                                        type="number" min="0" max={gr.commande} step="1"
                                        value={saisieDe(gr)}
                                        disabled={enCours}
                                        onChange={(ev) => setSaisies({
                                            ...saisies, [gr.nom]: ev.target.value,
                                        })}
                                        style={{ ...styles.champNombre, ...(trop ? styles.champFaux : null) }}
                                    /> g
                                </label>
                                {trop && (
                                    <span style={styles.compoKo}>
                                        {gr.commande} g commandés au maximum
                                    </span>
                                )}
                                {r !== null && r > 0 && g > 0 && (
                                    <span style={styles.delta}>il restera {g} g</span>
                                )}
                                {compo && compo.paliers.length > 0 && (
                                    <div style={styles.compo}>
                                        composé avec {compo.paliers.join(' g + ')} g
                                    </div>
                                )}
                                {compo === null && g !== null && g > 0 && e && (
                                    <div style={styles.compoKo}>
                                        {g} g impossible, cette variété existe en {e.poids.join(', ')} g
                                    </div>
                                )}
                                {g === 0 && <div style={styles.compo}>ligne retirée de la commande</div>}
                            </div>
                        );
                    })}

                    {horsPoids.map((l) => (
                        <div key={l.cle} style={styles.ligneEdit}>
                            <span style={styles.nomProduit}>{l.produit}</span>
                            <label style={styles.champLabel}>
                                <input
                                    type="checkbox"
                                    checked={retires.includes(l.cle)}
                                    disabled={enCours}
                                    onChange={(e) => setRetires(e.target.checked
                                        ? [...retires, l.cle]
                                        : retires.filter((x) => x !== l.cle))}
                                /> retirer la ligne
                            </label>
                            <div style={styles.compo}>
                                pas de grammage, la ligne se retire entièrement
                            </div>
                        </div>
                    ))}
                </>
            )}

            {mode === 'ajouter' && (
                <>
                    <div style={styles.etiquette}>Ajouter un produit</div>
                    {ajouts.map((a, i) => {
                        const n = parseInt(a.saisie, 10);
                        const e = a.nom ? entreeDe(a.nom) : null;
                        const compo = (e && Number.isInteger(n) && n > 0)
                            ? composerGrammage(e.poids, n) : null;
                        return (
                            <div key={i} style={styles.ligneEdit}>
                                {!a.nom ? (
                                    <div style={{ flex: '1 1 100%' }}>
                                        <input
                                            type="text"
                                            value={a.recherche}
                                            disabled={enCours}
                                            placeholder="Tapez pour filtrer, par exemple Wh"
                                            onChange={(e) => setAjouts(ajouts.map((x, j) =>
                                                j === i ? { ...x, recherche: e.target.value } : x))}
                                            style={styles.champTexte}
                                        />
                                        {a.recherche.trim() !== '' && (
                                            <div style={styles.resultats}>
                                                {resultats(a.recherche).length === 0
                                                    ? <div style={styles.vide}>Aucune variété ne correspond.</div>
                                                    : resultats(a.recherche).map((p) => (
                                                        <button
                                                            key={p.variete}
                                                            type="button"
                                                            onClick={() => setAjouts(ajouts.map((x, j) =>
                                                                j === i
                                                                    ? { ...x, nom: p.variete, recherche: p.variete }
                                                                    : x))}
                                                            style={styles.resultat}
                                                        >
                                                            {p.variete}
                                                            <span style={styles.sousTexteInline}>
                                                                {p.poids.join(', ')} g
                                                            </span>
                                                        </button>
                                                    ))}
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <>
                                        <span style={styles.nomProduit}><strong>{a.nom}</strong></span>
                                        <label style={styles.champLabel}>
                                            <input
                                                type="number" min="1" max={MAX_GRAMMES_AJOUT} step="1"
                                                value={a.saisie}
                                                disabled={enCours}
                                                onChange={(e) => {
                                                    const suite = ajouts.map((x, j) =>
                                                        j === i ? { ...x, saisie: e.target.value } : x);
                                                    const v = parseInt(e.target.value, 10);
                                                    // Une ligne vide apparait des qu'un
                                                    // produit est complet, comme demande.
                                                    if (Number.isInteger(v) && v > 0
                                                        && i === ajouts.length - 1) {
                                                        suite.push({ nom: '', recherche: '', saisie: '' });
                                                    }
                                                    setAjouts(suite);
                                                }}
                                                style={{
                                                    ...styles.champNombre,
                                                    ...(n > MAX_GRAMMES_AJOUT ? styles.champFaux : null),
                                                }}
                                            /> g
                                        </label>
                                        <button
                                            type="button"
                                            disabled={enCours}
                                            onClick={() => setAjouts(ajouts.map((x, j) =>
                                                j === i ? { nom: '', recherche: '', saisie: '' } : x))}
                                            style={styles.boutonDiscret}
                                        >changer</button>
                                        {compo && (
                                            <div style={styles.compo}>
                                                composé avec {compo.paliers.join(' g + ')} g
                                            </div>
                                        )}
                                        {compo === null && Number.isInteger(n) && n > 0 && e && (
                                            <div style={styles.compoKo}>
                                                {n} g impossible, cette variété existe en {e.poids.join(', ')} g
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        );
                    })}
                </>
            )}

            {mode !== '' && (
                <>
                    <div style={styles.etiquette}>Note client ajoutée dans WordPress</div>
                    <div style={styles.note}>
                        {note ?? <span style={styles.absent}>
                            rien pour le moment, la note existante reste inchangée
                        </span>}
                    </div>
                    <div style={styles.avertPrix}>
                        Le nouveau total est calculé par WooCommerce à la validation.
                        Les paliers ne sont pas proportionnels, une estimation ici serait fausse.
                    </div>
                </>
            )}

            {erreur && <div style={styles.erreur}>{erreur}</div>}

            {mode !== '' && (
                <div style={styles.actions}>
                    <button
                        type="submit"
                        disabled={enCours || blocage !== null}
                        style={{
                            ...styles.boutonValider,
                            ...(enCours || blocage !== null ? styles.boutonInactif : null),
                        }}
                    >
                        {enCours ? 'Enregistrement…' : erreur ? 'Réessayer' : 'Valider'}
                    </button>
                    <button type="button" onClick={surAnnuler} disabled={enCours}
                        style={styles.boutonAnnuler}>Annuler</button>
                    {/* Un bouton desactive doit dire pourquoi — meme regle que
                        le panneau de qualification et le formulaire de tache. */}
                    {blocage !== null && !enCours && (
                        <span style={styles.raison}>{blocage}</span>
                    )}
                </div>
            )}
        </form>
    );
}

/**
 * Ce que la modification fait PARTIR ou REVENIR, en lignes de stock
 * { variete, grammage, quantite }, pour preremplir la saisie SAV apres une
 * modification sur commande exportee. Les grammes ajoutes ou retires d'une
 * variete sont decoupes en paliers reels (composerGrammage), un palier par
 * ligne ; une ligne sans grammage retiree (cadeau, box) part telle quelle,
 * la variete sans le paquet-cadeau. Une variete introuvable au catalogue
 * n'est pas devinee : elle est laissee de cote, Jay la saisira a la main.
 */
function preparerSuiteSav(groupes, grammesDe, ajouts, horsPoids, retires, entreeDe) {
    const suite = { ajouts: [], retraits: [] };
    const paliers = (nom, grammes) => {
        const e = entreeDe(nom);
        const compo = e ? composerGrammage(e.poids, grammes) : null;
        if (compo) return compo.paliers.map((p) => ({ variete: nom, grammage: p, quantite: 1 }));
        // Variete absente du catalogue (produit retire de la vente) : une
        // seule ligne, les grammes tels quels, marquee hors catalogue — le
        // serveur l'accepte sans identifiant boutique.
        return [{ variete: nom, grammage: grammes, quantite: 1, hors_catalogue: true }];
    };
    // Les varietes deja dans la commande : moins ou plus qu'avant.
    const cibles = new Map();
    for (const gr of groupes) {
        const g = grammesDe(gr);
        if (g !== null) cibles.set(gr.nom, { avant: gr.commande, apres: g });
    }
    for (const a of ajouts) {
        const n = parseInt(a.saisie, 10);
        if (!a.nom || !Number.isInteger(n) || n <= 0) continue;
        const c = cibles.get(a.nom) ?? { avant: 0, apres: 0 };
        cibles.set(a.nom, { avant: c.avant, apres: c.apres + n });
    }
    for (const [nom, { avant, apres }] of cibles) {
        if (apres > avant) suite.ajouts.push(...paliers(nom, apres - avant));
        else if (apres < avant) suite.retraits.push(...paliers(nom, avant - apres));
    }
    // Les lignes sans grammage retirees d'un bloc : un cadeau est de la fleur.
    for (const l of horsPoids) {
        if (!retires.includes(l.cle)) continue;
        const d = decouperProduit(l.produit);
        if (!d) continue;
        const { nom } = sansMarqueCadeau(d.variete);
        // Un cadeau n'est jamais au catalogue sous ce nom : hors catalogue,
        // le serveur retrouvera les identifiants de la vraie variete s'il
        // peut, sinon la ligne part sans.
        suite.retraits.push({ variete: nom, grammage: d.grammes, quantite: l.quantite || 1,
                              hors_catalogue: !entreeDe(nom) });
    }
    return suite;
}

const totalGrammes = (lignes) => lignes.reduce((s, l) => s + l.grammage * l.quantite, 0);

const styles = {
    page: { maxWidth: 1320, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    attentePanneau: { color: C.soft, fontSize: 13.5, marginBottom: 12 },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    // Les filtres (lot B) : une ligne, qui passe a la ligne sur un ecran etroit.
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
    // Le numero : gras, 20 px de chasse fixe contre 13,5 pour le reste de la
    // ligne. Meme logique que le telephone en 22 px sur la file du jour —
    // ce que Jay lit a voix haute doit se voir sans chercher.
    numero: { font: `700 20px ${mono}`, letterSpacing: '0.02em', whiteSpace: 'nowrap', color: C.ink },
    // L'heure seule, discrete : la date est dans l'en-tete du jour.
    heure: { whiteSpace: 'nowrap', color: C.soft, fontSize: 12.5 },
    enTeteJour: {
        padding: '16px 14px 8px', fontSize: 14.5, fontWeight: 700, color: C.forestDark,
        background: C.paper, borderBottom: `1px solid ${C.line}`,
    },
    produits: { margin: 0, paddingLeft: 16 },
    produit: { fontSize: 13, lineHeight: 1.5 },
    primo: { fontSize: 11, color: C.blue, fontWeight: 600, marginTop: 3 },
    tracking: { fontFamily: mono, fontSize: 11.5, color: C.soft, marginTop: 3 },
    absent: { color: C.soft, fontSize: 12.5 },

    boutonModifier: {
        font: `600 12.5px ${font}`, color: C.forest, background: C.sage,
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        padding: '6px 10px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    boutonModifierOuvert: { background: C.forest, color: '#FFFFFF', borderColor: C.forest },
    boutonDetails: {
        font: `600 12.5px ${font}`, color: C.forest, background: 'transparent',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        padding: '6px 10px', cursor: 'pointer', whiteSpace: 'nowrap',
    },
    boutonsLigne: { display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'stretch' },
    // La colonne statut CRM (lot C).
    celluleStatut: { minWidth: 140, maxWidth: 190 },
    celluleProduits: { minWidth: 220 },
    sousBadge: { marginTop: 5 },
    ligneAValider: { background: '#FFFDF2' },
    // « Non validee » (annulee, echouee, remboursee) : fond gris nettement
    // plus fonce et texte attenue — la ligne se lit comme close. « Ancienne »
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
    panneau: { padding: '18px 20px', background: '#FBFCFA', borderTop: `1px solid ${C.sageLine}` },
    panneauTitre: { font: `700 19px ${font}`, color: C.ink, marginBottom: 14 },
    // Garde Stock (23/09/2026) : commande exportee, ou etat d'export inconnu.
    exportee: {
        padding: '10px 12px', borderRadius: 8, background: C.amberBg, color: C.amber,
        border: '1px solid #E8D3AE', fontSize: 13.5, marginBottom: 12, lineHeight: 1.45,
    },
    exportInconnu: { fontSize: 12.5, color: C.soft, fontStyle: 'italic', marginBottom: 12 },
    boutonsSuite: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 },
    boutonFermerSuite: {
        font: `600 13px ${font}`, color: C.soft, background: 'transparent',
        border: `1px solid ${C.line}`, borderRadius: 8, padding: '7px 13px', cursor: 'pointer', marginTop: 8,
    },
    boutonStock: {
        font: `600 13px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '7px 13px', cursor: 'pointer', marginTop: 8,
    },
    etiquette: {
        display: 'block', fontSize: 13, textTransform: 'uppercase',
        letterSpacing: '0.05em', fontWeight: 700, color: C.soft,
        marginBottom: 8, marginTop: 4,
    },
    groupeChoix: { display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 },
    choix: {
        font: `600 14.5px ${font}`, padding: '9px 16px', borderRadius: 9,
        cursor: 'pointer', background: C.card, border: `1px solid ${C.sageLine}`, color: C.ink,
    },
    choixActif: { background: C.forest, borderColor: C.forest, color: '#FFFFFF' },

    ligneEdit: {
        display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap',
        padding: '11px 0', borderBottom: `1px dashed ${C.sageLine}`,
    },
    nomProduit: { flex: '1 1 240px', fontSize: 14 },
    sousTexte: { display: 'block', color: C.soft, fontSize: 12.5, marginTop: 2 },
    sousTexteInline: { color: C.soft, fontSize: 12.5, marginLeft: 8 },
    champLabel: { fontSize: 13.5, color: C.soft },
    champNombre: {
        font: `14.5px ${font}`, color: C.ink, padding: '8px 10px', width: 88,
        border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
        margin: '0 4px',
    },
    champTexte: {
        font: `14.5px ${font}`, color: C.ink, padding: '9px 11px', width: '100%',
        maxWidth: 420, border: `1px solid ${C.sageLine}`, borderRadius: 8, background: C.card,
    },
    champFaux: { borderColor: C.red, background: C.redBg },
    delta: { fontSize: 13, color: C.forestDark },
    compo: { flex: '1 1 100%', fontSize: 13, color: C.soft },
    compoKo: { flex: '1 1 100%', fontSize: 13, color: C.red },

    resultats: {
        maxHeight: 190, overflowY: 'auto', border: `1px solid ${C.sageLine}`,
        borderRadius: 8, background: C.card, marginTop: 8, maxWidth: 420,
    },
    resultat: {
        display: 'block', width: '100%', textAlign: 'left', font: `14px ${font}`,
        color: C.ink, background: 'transparent', border: 'none',
        borderBottom: `1px solid ${C.line}`, padding: '9px 12px', cursor: 'pointer',
    },
    vide: { padding: '10px 12px', color: C.soft, fontSize: 13.5 },

    note: {
        background: C.card, border: `1px solid ${C.sageLine}`, borderRadius: 8,
        padding: '11px 13px', fontSize: 13.5, lineHeight: 1.6, marginBottom: 10,
    },
    avertPrix: { fontSize: 13, color: C.soft, marginBottom: 4 },
    erreur: { color: C.red, fontSize: 14, margin: '12px 0' },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 16 },
    boutonValider: {
        font: `700 15.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 10, padding: '12px 22px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    boutonAnnuler: {
        font: `600 15px ${font}`, color: C.forest, background: 'none',
        border: `1px solid ${C.sageLine}`, borderRadius: 10, padding: '11px 18px', cursor: 'pointer',
    },
    boutonDiscret: {
        font: `600 13px ${font}`, color: C.forest, background: 'none',
        border: `1px solid ${C.sageLine}`, borderRadius: 8, padding: '6px 11px', cursor: 'pointer',
    },
    raison: { fontSize: 13.5, color: C.amber },
};
