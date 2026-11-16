// Onglet Stock SAV — les mouvements de stock que Jay ENVOIE a la base Stock.
//
// LE PRINCIPE (brief-stock.md). La base Stock ne calcule rien : elle
// additionne des lignes. Chaque geste de Jay qui touche a la fleur envoie
// une ligne. Le SAV envoie, il ne lit jamais le stock — sauf ici, en bas,
// pour VERIFIER que ses lignes sont arrivees (ecran de controle, pas une
// logique metier : DECISIONS-stock.md, D2).
//
// DEUX BLOCS. En haut, « Nouvelle saisie » : toujours ouvert, parce que ce
// qui ajoute est toujours disponible. Le type d'abord (six boutons, le
// sens a cote), puis les champs que ce type exige, et Valider grise AVEC
// LA RAISON tant que la saisie n'est pas complete. En bas, le carnet : ce
// que Jay a saisi, rapproche du stock ligne par ligne, avec « Renvoyer »
// sur ce qui n'est pas arrive et « Annuler » (contre-passation, en deux
// temps) sur ce qui l'est.
//
// EN CAS D'ECHEC, LA SAISIE NE DISPARAIT JAMAIS. Un refus du serveur laisse
// le formulaire tel quel avec le message. Un echec d'ENVOI (n8n a terre)
// n'est pas un refus : la ligne est en base, en echec, et le tableau la
// montre avec un bouton « Renvoyer ». Un doublon visible vaut mieux qu'une
// perte invisible.
//
// LES GRAMMES SONT TOUJOURS POSITIFS. Le signe affiche vient du type
// (mouvements-stock.js), le signe qui compte est pose par la base Stock.

import { useCallback, useEffect, useState } from 'react';
import { C, font, mono } from './palette.js';
import {
    lireCommandePourStock, lireMouvementsStock, lireProduits, saisirMouvementsStock,
    renvoyerMouvementStock, annulerMouvementStock, lireAlertesStock, ignorerAlerteStock,
} from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, Numero } from './composants.jsx';
import { dateHeure, dateCourte } from './format.js';
// MEME liste que le serveur : l'ecran ne peut pas proposer un type que le
// serveur refuserait.
import {
    TYPES_MOUVEMENT, TYPE_CONTRE_PASSATION, typeMouvement, ETATS_ENVOI,
} from '../mouvements-stock.js';

const LIGNE_CATALOGUE_VIDE = () => ({ variete: '', recherche: '', grammage: '', quantite: '1' });

export default function Stock({ prerempli, surErreurDonnees }) {
    const [liste, setListe] = useState(null);
    const [echec, setEchec] = useState(false);
    const [recherche, setRecherche] = useState('');
    const [catalogue, setCatalogue] = useState(null);
    const [aConfirmer, setAConfirmer] = useState(null);
    const [erreurAction, setErreurAction] = useState(null);
    // Partie 0 : les alertes (commande annulee apres des mouvements, note
    // ecrite En attente sur une commande payee depuis). Relues apres
    // chaque geste : une contre-passation peut en eteindre une.
    const [alertes, setAlertes] = useState([]);

    const chargerAlertes = useCallback(async () => {
        try {
            const d = await lireAlertesStock();
            setAlertes(d.alertes ?? []);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); }
            // Sinon : les alertes restent celles d'avant, le carnet suffit.
        }
    }, [surErreurDonnees]);

    const chargerListe = useCallback(async () => {
        try {
            const d = await lireMouvementsStock(recherche.trim());
            setListe(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
        chargerAlertes();
    }, [recherche, surErreurDonnees, chargerAlertes]);

    async function ignorer(cle) {
        setErreurAction(null);
        try {
            await ignorerAlerteStock(cle);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(err.message || 'Non enregistré — réessayez.');
        }
        await chargerAlertes();
    }

    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(async () => { if (vivant) await chargerListe(); },
            recherche.trim().length === 0 ? 0 : 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [chargerListe, recherche]);

    useEffect(() => {
        let vivant = true;
        // Le catalogue sert aux types « depuis le catalogue ». Son echec ne
        // bloque pas les autres : le formulaire le dit a l'endroit utile.
        lireProduits()
            .then((d) => { if (vivant) setCatalogue(d.produits ?? []); })
            .catch(() => { if (vivant) setCatalogue([]); });
        return () => { vivant = false; };
    }, []);

    async function renvoyer(id) {
        setErreurAction(null);
        try {
            await renvoyerMouvementStock(id);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(err.message || 'Le renvoi n’a pas pu être fait — réessayez.');
        }
        await chargerListe();
    }

    async function annuler(id) {
        setErreurAction(null);
        try {
            await annulerMouvementStock(id, null);
            setAConfirmer(null);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(err.message || 'L’annulation n’a pas pu être envoyée — réessayez.');
            setAConfirmer(null);
        }
        await chargerListe();
    }

    const mouvements = liste?.mouvements ?? [];

    // Un n° de ligne parle a Jay, un bout d'uuid non. Quand la ligne visee
    // est dans le tableau, on la nomme par son numero.
    const parUuid = new Map(mouvements.map((m) => [m.uuid, m]));
    const numeroDe = (uuid) => {
        const cible = uuid ? parUuid.get(uuid) : null;
        return cible ? `n° ${cible.id}` : `${String(uuid ?? '').slice(0, 8)}…`;
    };

    return (
        <div style={styles.page}>
            <TitreSection titre="Stock SAV — nouvelle saisie" />

            <FormulaireSaisie
                prerempli={prerempli}
                catalogue={catalogue}
                surSaisi={chargerListe}
                surErreurDonnees={surErreurDonnees}
            />

            <TitreSection
                titre={liste && !echec
                    ? `Mouvements envoyés par le SAV — ${mouvements.length}`
                    : 'Mouvements envoyés par le SAV'}
            />

            {alertes.length > 0 && (
                <Carte style={styles.alertes}>
                    {alertes.map((a) => (
                        <div key={a.cle} style={styles.alerte}>
                            <Badge ton={a.motif === 'commande_annulee' ? 'barre' : 'amber'}>
                                {a.motif === 'commande_annulee' ? a.crm.texte : 'Note à reporter'}
                            </Badge>
                            <button type="button" style={styles.alerteNumero}
                                onClick={() => setRecherche(String(a.numero_affiche))}
                                title="Voir ses mouvements">
                                <Numero valeur={a.numero_affiche} />
                            </button>
                            <span style={styles.alerteTexte}>
                                {a.motif === 'commande_annulee'
                                    ? `${a.mouvements} mouvement${a.mouvements > 1 ? 's' : ''} · ${[
                                        a.grammes > 0 ? `${a.grammes} g sortis` : null,
                                        a.grammes_retires > 0 ? `${a.grammes_retires} g retirés` : null,
                                    ].filter(Boolean).join(' · ')} → Annuler`
                                    : `${dateCourte(a.le)} · ${a.note_texte}`}
                            </span>
                            <button type="button" onClick={() => ignorer(a.cle)} style={styles.boutonSecondaire}>
                                Ignorer
                            </button>
                        </div>
                    ))}
                </Carte>
            )}

            <input
                value={recherche}
                onChange={(e) => setRecherche(e.target.value)}
                placeholder="Rechercher par n° de commande, ticket ou produit…"
                style={styles.champRecherche}
            />

            {erreurAction && <div style={styles.erreurAction}>{erreurAction}</div>}

            {liste && liste.stock_joignable === false && (
                <Carte style={styles.avertissement}>
                    <strong>La base Stock ne répond pas pour le moment.</strong>{' '}
                    Le tableau montre les saisies du SAV et leur dernier état
                    d’envoi connu, sans pouvoir le vérifier auprès du stock.
                </Carte>
            )}

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Les mouvements ne peuvent pas être lus. Ce n’est pas une liste
                    vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && liste === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && liste !== null && (
                mouvements.length === 0
                    ? <Carte><Vide>
                        {recherche.trim().length > 0
                            ? 'Aucun mouvement ne correspond à cette recherche.'
                            : 'Aucun mouvement saisi pour le moment.'}
                      </Vide></Carte>
                    : <Carte style={{ overflow: 'hidden' }}>
                        <div style={styles.defilement}>
                            <table style={styles.tableau}>
                                <thead>
                                    <tr>
                                        <Th>Date</Th>
                                        <Th>Type</Th>
                                        <Th>Produit</Th>
                                        <Th>Grammes</Th>
                                        <Th>Référence</Th>
                                        <Th>Saisi par</Th>
                                        <Th>Stock</Th>
                                        <Th> </Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {mouvements.map((m) => (
                                        <LigneMouvement
                                            key={m.id}
                                            mouvement={m}
                                            numeroDe={numeroDe}
                                            confirmation={aConfirmer === m.id}
                                            surRenvoyer={() => renvoyer(m.id)}
                                            surDemanderAnnulation={() => setAConfirmer(m.id)}
                                            surAnnulerAnnulation={() => setAConfirmer(null)}
                                            surConfirmerAnnulation={() => annuler(m.id)}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                      </Carte>
            )}
            {liste?.tronque && <div style={styles.etat}>Liste tronquée aux 300 dernières lignes.</div>}
        </div>
    );
}

function LigneMouvement({ mouvement: m, numeroDe, confirmation, surRenvoyer,
                          surDemanderAnnulation, surAnnulerAnnulation, surConfirmerAnnulation }) {
    const annulee = Boolean(m.annule_par_uuid);
    const estContrePassation = m.type === TYPE_CONTRE_PASSATION;
    const recu = m.envoi_statut === 'envoye';
    const signe = m.sens === 1 ? '+' : m.sens === -1 ? '−' : '';

    // L'etat d'envoi, en un badge : recu par le stock (vert), en echec
    // (rouge, avec Renvoyer), en attente (ambre). Quand le stock a ete lu
    // et connait la ligne, c'est lui qui a raison — meme si le carnet dit
    // autre chose.
    let etat;
    if (m.stock) etat = <Badge ton="sage">Reçu par le stock</Badge>;
    else if (recu) etat = <Badge ton="sage">{ETATS_ENVOI.envoye}</Badge>;
    else if (m.envoi_statut === 'echec') etat = <Badge ton="red">{ETATS_ENVOI.echec}</Badge>;
    else etat = <Badge ton="amber">{ETATS_ENVOI.en_attente}</Badge>;

    return (
        <tr style={annulee ? styles.ligneAnnulee : undefined}>
            <Td style={{ whiteSpace: 'nowrap' }}>
                {dateHeure(m.cree_le)}
                <div style={styles.sousTexte}>n° {m.id}</div>
            </Td>
            <Td>
                <div style={styles.typeCellule}>
                    <Badge ton={estContrePassation ? 'blue' : m.sens === 1 ? 'sage' : 'ink'}>
                        {m.type_libelle}
                    </Badge>
                    {estContrePassation && (
                        <span style={styles.sousTexte}>annule la ligne {numeroDe(m.annule_uuid)}</span>
                    )}
                    {annulee && (
                        <span style={styles.sousTexte}>annulée par la ligne {numeroDe(m.annule_par_uuid)}</span>
                    )}
                </div>
            </Td>
            <Td style={{ minWidth: 200 }}>
                {/* La VARIETE seule (« GELATO », pas « GELATO - 1 gramme ») :
                    la colonne Grammes dit le reste (partie 2.5). */}
                <div style={annulee ? styles.barre : undefined}>{m.variete ?? m.produit}</div>
                {m.quantite > 1 && <div style={styles.sousTexte}>{m.quantite} × {m.grammage} g</div>}
                {m.commentaire && <div style={styles.commentaire}>{m.commentaire}</div>}
            </Td>
            <Td style={{ ...styles.grammes, ...(annulee ? styles.barre : null),
                         color: m.sens === 1 ? C.forest : C.red }}>
                {signe}{m.grammes} g
            </Td>
            <Td style={styles.mono}>{m.reference}</Td>
            <Td>{m.saisi_par}</Td>
            <Td>
                <div style={styles.etatCellule}>
                    {etat}
                    {m.envoi_statut === 'echec' && m.envoi_erreur && (
                        <span style={styles.erreurEnvoi}>{m.envoi_erreur}</span>
                    )}
                    {m.envoi_statut !== 'envoye' && (
                        <button type="button" onClick={surRenvoyer} style={styles.boutonRenvoyer}>
                            Renvoyer
                        </button>
                    )}
                </div>
            </Td>
            <Td style={{ whiteSpace: 'nowrap' }}>
                {/* Annuler = contre-passer : ca AJOUTE une ligne de sens
                    oppose, ca n'efface rien. Deux temps quand meme : un
                    mouvement de plus dans le stock n'est pas anodin. */}
                {!estContrePassation && !annulee && recu && (
                    confirmation
                        ? <span style={styles.confirmationBloc}>
                            Contre-passer ?
                            <button type="button" onClick={surConfirmerAnnulation} style={styles.boutonDanger}>Oui</button>
                            <button type="button" onClick={surAnnulerAnnulation} style={styles.boutonSecondaire}>Non</button>
                          </span>
                        : <button type="button" onClick={surDemanderAnnulation} style={styles.boutonAnnuler}
                            title="Contre-passer : une ligne de sens opposé, rien n’est effacé">
                            Annuler
                          </button>
                )}
            </Td>
        </tr>
    );
}

/**
 * « Nouvelle saisie ». Le type d'abord ; les champs suivent le type.
 */
function FormulaireSaisie({ prerempli, catalogue, surSaisi, surErreurDonnees }) {
    const [type, setType] = useState(prerempli?.type ?? '');
    const [numero, setNumero] = useState(prerempli?.numero_commande ?? '');
    const [commande, setCommande] = useState(null);       // { commande, export }
    const [commandeErreur, setCommandeErreur] = useState(null);
    const [commandeEnCours, setCommandeEnCours] = useState(false);
    const [cochees, setCochees] = useState(new Set());
    // Preremplissage par un autre ecran (`prerempli`), garde pour le jour
    // ou un ecran en aura besoin : depuis le 27/09/2026, le panneau
    // « Modifier » ecrit ses mouvements lui-meme et n'ouvre plus l'onglet
    // Stock. Dans ce cas, AUCUNE ligne de la commande n'est cochee d'office.
    const prerempliLignes = Array.isArray(prerempli?.lignes_catalogue)
        && prerempli.lignes_catalogue.length > 0
        ? prerempli.lignes_catalogue.map((l) => ({
            variete: l.variete, recherche: l.variete,
            grammage: String(l.grammage), quantite: String(l.quantite ?? 1),
            // Grammage lu dans le nom du produit retire : accepte meme si
            // la variete n'est pas au catalogue (le serveur le sait par ce
            // drapeau, et n'exige alors pas d'identifiant boutique).
            hors_catalogue: l.hors_catalogue === true,
        }))
        : null;
    const [lignesCatalogue, setLignesCatalogue] = useState(prerempliLignes ?? [LIGNE_CATALOGUE_VIDE()]);
    // Pour les types « depuis la commande », le bloc catalogue sert aux
    // produits qui ne sont PLUS dans la commande (retires via le panneau).
    const [horsCommandeOuvert, setHorsCommandeOuvert] = useState(prerempliLignes !== null);
    // ... et seulement pour LA commande preremplie : si Jay en tape une
    // autre, le comportement normal reprend.
    const numeroPrerempli = String(prerempli?.numero_commande ?? '').trim();
    const cocherDOffice = prerempliLignes === null || numero.trim() !== numeroPrerempli;
    const [commentaire, setCommentaire] = useState('');
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    const [resultat, setResultat] = useState(null);

    const def = typeMouvement(type);
    const numeroSaisi = numero.trim();

    // La commande se resout des que le numero est stable (250 ms), pour
    // TOUS les types : meme un echantillon gagne a voir a qui il va.
    useEffect(() => {
        setCommande(null);
        setCommandeErreur(null);
        setCochees(new Set());
        if (numeroSaisi.length === 0) return undefined;
        let vivant = true;
        setCommandeEnCours(true);
        const minuteur = setTimeout(async () => {
            try {
                const d = await lireCommandePourStock(numeroSaisi);
                if (!vivant) return;
                setCommande(d);
                // Tout ce qui est de la fleur est coche d'office : c'est ce
                // colis-la. Jay DECOCHE ce qui n'est pas concerne. Sauf en
                // preremplissage depuis le panneau : ce qui reste part bien.
                setCochees(cocherDOffice
                    ? new Set(d.commande.lignes.filter((l) => l.grammage !== null).map((l) => l.ligne_id))
                    : new Set());
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                setCommandeErreur(err.message || 'Commande introuvable.');
            } finally {
                if (vivant) setCommandeEnCours(false);
            }
        }, 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [numeroSaisi, surErreurDonnees, cocherDOffice]);

    const entreeDe = (nom) => (catalogue ?? []).find((p) => p.variete === nom) ?? null;
    const resultatsCatalogue = (q) => {
        const t = q.trim().toUpperCase();
        if (t.length === 0) return [];
        return (catalogue ?? []).filter((p) => p.variete.toUpperCase().includes(t)).slice(0, 30);
    };

    const lignesFleur = commande?.commande?.lignes?.filter((l) => l.grammage !== null) ?? [];
    const lignesCatalogueRemplies = lignesCatalogue.filter((l) => l.variete);

    // --- Pourquoi Valider est grise, s'il l'est ---------------------------
    function raisonBlocage() {
        if (!def) return 'Choisissez d’abord le type de mouvement.';
        if (def.commande === 'obligatoire' && numeroSaisi.length === 0) {
            return 'Indiquez le n° de commande.';
        }
        if (numeroSaisi.length > 0) {
            if (commandeEnCours) return 'Recherche de la commande…';
            if (commandeErreur) return commandeErreur;
            if (!commande) return 'Commande introuvable.';
        }
        if (def.code === 'annulation_export') {
            const e = commande?.export;
            if (e?.exportee === false) return 'Cette commande n’est pas exportée : avant l’export, rien à saisir.';
            if (e?.exportee !== true) return `Impossible de vérifier l’export de la commande (${e?.detail ?? 'inconnu'}). Réessayez dans un instant.`;
        }
        const utiliseCatalogue = def.produits === 'catalogue' || horsCommandeOuvert;
        if (utiliseCatalogue && catalogue !== null && catalogue.length === 0
            && lignesCatalogueRemplies.length > 0) {
            return 'Le catalogue des produits n’a pas pu être lu.';
        }
        for (const l of lignesCatalogueRemplies) {
            const g = parseInt(l.grammage, 10);
            const q = parseInt(l.quantite, 10);
            if (!Number.isInteger(g) || g <= 0) return `Choisissez un grammage pour ${l.variete}.`;
            if (!Number.isInteger(q) || q <= 0) return `Indiquez une quantité pour ${l.variete}.`;
        }
        if (def.produits === 'commande') {
            if (cochees.size === 0 && lignesCatalogueRemplies.length === 0) {
                return lignesFleur.length === 0 && !horsCommandeOuvert
                    ? 'Cette commande ne contient pas de fleur.'
                    : 'Cochez au moins un produit.';
            }
        } else if (lignesCatalogueRemplies.length === 0) {
            return 'Ajoutez au moins un produit.';
        }
        return null;
    }
    const blocage = raisonBlocage();

    const grammesCoches = def?.produits === 'commande'
        ? lignesFleur.filter((l) => cochees.has(l.ligne_id)).reduce((s, l) => s + (l.grammes ?? 0), 0)
        : 0;
    const grammesCatalogue = lignesCatalogueRemplies.reduce((s, l) => {
        const g = parseInt(l.grammage, 10); const q = parseInt(l.quantite, 10);
        return s + (Number.isInteger(g) && Number.isInteger(q) && g > 0 && q > 0 ? g * q : 0);
    }, 0);
    const totalGrammes = grammesCoches + grammesCatalogue;

    async function valider(ev) {
        ev.preventDefault();
        if (blocage !== null || enCours) return;
        setEnCours(true);
        setErreur(null);
        setResultat(null);
        try {
            // Les deux formes se cumulent : les lignes cochees de la
            // commande, et les produits du catalogue (le serveur accepte
            // les deux, pour tous les types).
            const lignes = [
                ...(def.produits === 'commande'
                    ? lignesFleur.filter((l) => cochees.has(l.ligne_id)).map((l) => ({ ligne_id: l.ligne_id }))
                    : []),
                ...lignesCatalogueRemplies.map((l) => ({
                    variete: l.variete, grammage: parseInt(l.grammage, 10), quantite: parseInt(l.quantite, 10),
                    ...(l.hors_catalogue ? { hors_catalogue: true } : {}),
                })),
            ];
            const d = await saisirMouvementsStock({
                type: def.code,
                numero_commande: numeroSaisi.length > 0 ? numeroSaisi : undefined,
                commentaire: commentaire.trim() || undefined,
                lignes,
            });
            setResultat(d.mouvements ?? []);
            // Le type reste (Jay enchaine souvent les memes gestes), le
            // reste repart a vide.
            setNumero('');
            setCommande(null);
            setCochees(new Set());
            setLignesCatalogue([LIGNE_CATALOGUE_VIDE()]);
            setHorsCommandeOuvert(false);
            setCommentaire('');
            await surSaisi();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'La saisie n’a pas pu être enregistrée. Votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    function changerLigne(i, champ, valeur) {
        setLignesCatalogue((l) => l.map((x, j) => (j === i ? { ...x, [champ]: valeur } : x)));
    }
    function choisirVariete(i, nom) {
        const e = entreeDe(nom);
        setLignesCatalogue((l) => l.map((x, j) => (j === i
            ? { ...x, variete: nom, recherche: nom, grammage: e?.poids?.length === 1 ? String(e.poids[0]) : '' }
            : x)));
    }

    return (
        <Carte style={styles.formulaire}>
            <form onSubmit={valider}>
                {/* 1. Le type */}
                <div style={styles.etiquette}>Type de mouvement</div>
                <div style={styles.groupeTypes}>
                    {TYPES_MOUVEMENT.map((t) => (
                        <button
                            key={t.code} type="button"
                            onClick={() => { setType(t.code); setErreur(null); setResultat(null); }}
                            style={{ ...styles.choixType, ...(type === t.code ? styles.choixTypeActif : null) }}
                        >
                            <span style={{ ...styles.sens, color: t.sens === 1 ? C.forest : C.red }}>
                                {t.sens === 1 ? '+' : '−'}
                            </span>
                            {t.court}
                        </button>
                    ))}
                </div>
                {def && (
                    <div style={styles.rappel}>
                        <strong>{def.libelle}</strong>
                        {' — '}{def.sens === 1 ? 'retour au stock' : 'sortie du stock'}.{' '}
                        {def.rappel}
                    </div>
                )}

                {def && (
                    <div style={styles.grilleChamps}>
                        {/* 2. La commande */}
                        <label style={styles.etiquette}>
                            N° de commande {def.commande === 'facultatif' ? '(facultatif)' : ''}
                            <input
                                value={numero}
                                onChange={(e) => setNumero(e.target.value)}
                                placeholder="n° de commande"
                                style={{ ...styles.champ, fontFamily: mono }}
                            />
                            {commande && (
                                <span style={styles.indice}>
                                    {commande.commande.client_nom ?? 'sans fiche client'} ·{' '}
                                    {commande.commande.statut} ·{' '}
                                    {commande.export?.exportee === true ? 'exportée'
                                        : commande.export?.exportee === false ? 'non exportée'
                                        : `export inconnu (${commande.export?.detail ?? '?'})`}
                                </span>
                            )}
                            {commandeErreur && <span style={styles.indiceErreur}>{commandeErreur}</span>}
                        </label>

                        {/* 3. Le commentaire */}
                        <label style={styles.etiquette}>
                            Commentaire (facultatif)
                            <input
                                value={commentaire}
                                onChange={(e) => setCommentaire(e.target.value)}
                                maxLength={500}
                                style={styles.champ}
                            />
                        </label>
                    </div>
                )}

                {/* 4. Les produits, selon le type */}
                {def && def.produits === 'commande' && commande && (
                    <div style={styles.blocProduits}>
                        <div style={styles.etiquette}>Produits de la commande — décochez ce qui n’est pas concerné</div>
                        {commande.commande.lignes.map((l) => (
                            <label key={l.ligne_id} style={{ ...styles.ligneCommande, ...(l.grammage === null ? styles.ligneInerte : null) }}>
                                <input
                                    type="checkbox"
                                    disabled={l.grammage === null}
                                    checked={cochees.has(l.ligne_id)}
                                    onChange={(e) => setCochees((s) => {
                                        const n = new Set(s);
                                        if (e.target.checked) n.add(l.ligne_id); else n.delete(l.ligne_id);
                                        return n;
                                    })}
                                />
                                <span style={styles.nomProduit}>
                                    {l.quantite} × {l.produit}
                                    {l.cadeau && <span style={styles.sousTexte}> cadeau → compté en {l.variete}</span>}
                                </span>
                                <span style={styles.grammesLigne}>
                                    {l.grammage === null ? 'pas de fleur' : `${l.grammes} g`}
                                </span>
                            </label>
                        ))}
                    </div>
                )}

                {def && def.produits === 'commande' && commande && !horsCommandeOuvert && (
                    <button type="button" style={{ ...styles.boutonSecondaire, marginTop: 8 }}
                        onClick={() => setHorsCommandeOuvert(true)}>
                        + Un produit hors de la commande
                    </button>
                )}

                {def && (def.produits === 'catalogue' || (horsCommandeOuvert && commande)) && (
                    <div style={styles.blocProduits}>
                        <div style={styles.etiquette}>
                            {def.produits === 'commande'
                                ? 'Produits qui ne sont plus dans la commande'
                                : def.code === 'echange_envoi' ? 'Produit envoyé en remplacement' : 'Produit'}
                            {catalogue === null && <span style={styles.indice}> — chargement du catalogue…</span>}
                        </div>
                        {lignesCatalogue.map((l, i) => {
                            const e = entreeDe(l.variete);
                            return (
                                <div key={i} style={styles.ligneCatalogue}>
                                    <div style={styles.colonneVariete}>
                                        <input
                                            value={l.recherche}
                                            onChange={(ev) => {
                                                changerLigne(i, 'recherche', ev.target.value);
                                                if (l.variete && ev.target.value !== l.variete) changerLigne(i, 'variete', '');
                                            }}
                                            placeholder="Variété (tapez pour chercher)"
                                            style={styles.champ}
                                        />
                                        {!l.variete && l.recherche.trim() && (
                                            <div style={styles.resultats}>
                                                {resultatsCatalogue(l.recherche).map((p) => (
                                                    <button key={p.variete} type="button"
                                                        onClick={() => choisirVariete(i, p.variete)}
                                                        style={styles.resultat}>
                                                        {p.variete}
                                                        <span style={styles.resultatPaliers}> {p.poids.join(', ')} g</span>
                                                    </button>
                                                ))}
                                                {resultatsCatalogue(l.recherche).length === 0 && (
                                                    <div style={styles.aucun}>Aucune variété ne correspond.</div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    <select
                                        value={l.grammage}
                                        disabled={!e && !l.hors_catalogue}
                                        onChange={(ev) => changerLigne(i, 'grammage', ev.target.value)}
                                        style={styles.champ}
                                    >
                                        <option value="">grammage</option>
                                        {(e?.poids ?? (l.hors_catalogue && l.grammage ? [Number(l.grammage)] : []))
                                            .map((g) => <option key={g} value={g}>{g} g</option>)}
                                    </select>
                                    <input
                                        type="number" min="1" step="1"
                                        value={l.quantite}
                                        onChange={(ev) => changerLigne(i, 'quantite', ev.target.value)}
                                        style={{ ...styles.champ, width: 70 }}
                                        title="Quantité"
                                    />
                                    <span style={styles.grammesLigne}>
                                        {(() => {
                                            const g = parseInt(l.grammage, 10); const q = parseInt(l.quantite, 10);
                                            return Number.isInteger(g) && Number.isInteger(q) && g > 0 && q > 0 ? `= ${g * q} g` : '';
                                        })()}
                                    </span>
                                    {lignesCatalogue.length > 1 && (
                                        <button type="button" style={styles.retirer}
                                            onClick={() => setLignesCatalogue((ls) => ls.filter((_, j) => j !== i))}
                                            title="Retirer cette ligne">×</button>
                                    )}
                                </div>
                            );
                        })}
                        <button type="button" style={styles.boutonSecondaire}
                            onClick={() => setLignesCatalogue((ls) => [...ls, LIGNE_CATALOGUE_VIDE()])}>
                            + Ajouter un produit
                        </button>
                    </div>
                )}

                {/* 5. Valider */}
                {def && (
                    <div style={styles.actions}>
                        <button
                            type="submit"
                            disabled={blocage !== null || enCours}
                            style={{ ...styles.boutonValider, ...((blocage !== null || enCours) ? styles.boutonInactif : null) }}
                        >
                            {enCours ? 'Envoi…' : `Valider${totalGrammes > 0 ? ` (${def.sens === 1 ? '+' : '−'}${totalGrammes} g)` : ''}`}
                        </button>
                        {blocage !== null && <span style={styles.raison}>{blocage}</span>}
                    </div>
                )}

                {erreur && <div style={styles.erreur}>{erreur}</div>}

                {resultat && (
                    <div style={resultat.every((m) => m.envoi_statut === 'envoye') ? styles.resultatOk : styles.resultatPartiel}>
                        {resultat.length} ligne{resultat.length > 1 ? 's' : ''} enregistrée{resultat.length > 1 ? 's' : ''}
                        {' — '}
                        {resultat.filter((m) => m.envoi_statut === 'envoye').length} reçue{resultat.filter((m) => m.envoi_statut === 'envoye').length > 1 ? 's' : ''} par le stock
                        {resultat.some((m) => m.envoi_statut !== 'envoye') && (
                            <>, {resultat.filter((m) => m.envoi_statut !== 'envoye').length} en échec d’envoi : voir le tableau, bouton « Renvoyer ».</>
                        )}
                        {resultat[0]?.reference?.startsWith('SAV-') && (
                            <> Ticket : <span style={styles.mono}>{resultat[0].reference}</span>.</>
                        )}
                    </div>
                )}
            </form>
        </Carte>
    );
}

const styles = {
    page: { maxWidth: 1120, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    avertissement: { padding: '12px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 13.5, marginBottom: 12 },
    erreurAction: { color: C.red, fontSize: 13.5, margin: '0 0 10px' },
    alertes: { padding: '8px 14px', marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6 },
    alerte: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', font: `13.5px ${font}`, color: C.ink },
    alerteNumero: {
        font: `700 13.5px ${mono}`, color: C.forest, background: 'transparent', border: 'none',
        padding: 0, cursor: 'pointer', textDecoration: 'underline',
    },
    alerteTexte: { flex: '1 1 240px', color: C.ink },
    champRecherche: {
        font: `14px ${font}`, color: C.ink, padding: '9px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9,
        background: C.card, outlineColor: C.forest, minWidth: 320,
        margin: '0 0 12px', display: 'block',
    },
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    mono: { fontFamily: mono, fontSize: 12.5 },
    ligneAnnulee: { opacity: 0.6 },
    barre: { textDecoration: 'line-through' },
    typeCellule: { display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' },
    etatCellule: { display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-start' },
    sousTexte: { fontSize: 12, color: C.soft },
    commentaire: { fontSize: 12.5, color: C.soft, fontStyle: 'italic' },
    grammes: { whiteSpace: 'nowrap', fontWeight: 700, fontFamily: mono, fontSize: 13 },
    erreurEnvoi: { fontSize: 12, color: C.red, maxWidth: 260 },
    boutonRenvoyer: {
        font: `600 12.5px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 7, padding: '5px 11px', cursor: 'pointer',
    },
    boutonAnnuler: {
        font: `600 12.5px ${font}`, color: C.red, background: 'transparent',
        border: '1px solid #EBC7C1', borderRadius: 7, padding: '5px 11px', cursor: 'pointer',
    },
    confirmationBloc: { display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: C.red, whiteSpace: 'nowrap' },
    boutonDanger: {
        font: `600 12.5px ${font}`, color: '#FFFFFF', background: C.red,
        border: 'none', borderRadius: 7, padding: '5px 11px', cursor: 'pointer',
    },
    boutonSecondaire: {
        font: `600 12.5px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 7, padding: '5px 11px', cursor: 'pointer',
        alignSelf: 'flex-start',
    },
    formulaire: { padding: 16, marginBottom: 22 },
    etiquette: { display: 'flex', flexDirection: 'column', gap: 5, font: `600 12.5px ${font}`, color: C.soft },
    groupeTypes: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0 10px' },
    choixType: {
        font: `600 13px ${font}`, color: C.ink, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 9, padding: '8px 12px', cursor: 'pointer',
        display: 'inline-flex', gap: 7, alignItems: 'center',
    },
    choixTypeActif: { background: C.sage, borderColor: C.forest, color: C.forestDark },
    sens: { fontFamily: mono, fontWeight: 700, fontSize: 15 },
    rappel: { fontSize: 13, color: C.soft, margin: '0 0 12px', lineHeight: 1.45 },
    grilleChamps: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 },
    champ: {
        font: `14px ${font}`, color: C.ink, padding: '8px 11px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.paper, outlineColor: C.forest,
    },
    indice: { font: `12px ${font}`, color: C.soft, fontStyle: 'italic' },
    indiceErreur: { font: `12px ${font}`, color: C.red },
    blocProduits: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 },
    ligneCommande: {
        display: 'flex', gap: 10, alignItems: 'center', font: `13.5px ${font}`, color: C.ink,
        padding: '4px 2px', cursor: 'pointer',
    },
    ligneInerte: { color: C.soft, cursor: 'default' },
    nomProduit: { flex: 1 },
    grammesLigne: { fontFamily: mono, fontSize: 12.5, color: C.soft, whiteSpace: 'nowrap', minWidth: 60 },
    ligneCatalogue: { display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' },
    colonneVariete: { display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 260px' },
    resultats: {
        display: 'flex', flexDirection: 'column', gap: 2,
        border: `1px solid ${C.line}`, borderRadius: 8, background: C.card,
        maxHeight: 180, overflowY: 'auto',
    },
    resultat: {
        font: `13.5px ${font}`, color: C.ink, background: 'transparent',
        border: 'none', textAlign: 'left', padding: '7px 10px', cursor: 'pointer',
    },
    resultatPaliers: { color: C.soft, fontSize: 12 },
    aucun: { font: `12.5px ${font}`, color: C.soft, padding: '7px 10px' },
    retirer: {
        font: `700 14px ${font}`, color: C.soft, background: 'transparent',
        border: 'none', cursor: 'pointer', padding: '8px 4px',
    },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 14 },
    boutonValider: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { fontSize: 13, color: C.soft },
    erreur: { color: C.red, fontSize: 13.5, marginTop: 10 },
    resultatOk: { marginTop: 10, padding: '9px 12px', borderRadius: 8, background: C.sage, color: C.forestDark, fontSize: 13.5 },
    resultatPartiel: { marginTop: 10, padding: '9px 12px', borderRadius: 8, background: C.amberBg, color: C.amber, fontSize: 13.5 },
};
