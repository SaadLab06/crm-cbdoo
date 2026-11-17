// Onglet Renvois — les colis renvoyes aux clients, tenus dans le CRM.
//
// =====================================================================
// LE CRM ECRIT, IL NE LIT JAMAIS LE SHEET.
//
// Le principe est arrete : Jay saisit, modifie, coche « traite » et
// supprime ICI ; chaque ecriture est repercutee vers le Google Sheet
// « Renvois » par n8n (relais cote serveur, etape 2 branchee le
// 18/08/2026). Si le relais echoue, la base garde la ligne et l'ecran
// affiche un avertissement ambre (sheet_ok: false) — rien n'est perdu,
// le Sheet se corrige a la main. Une modification faite directement
// dans le Sheet ne remontera JAMAIS —
// c'est assume. Le prototype affichait « Alimente automatiquement depuis
// le Google Sheet » : c'est l'INVERSE du sens retenu, la mention n'est
// pas reprise — meme refus de fausse promesse que le SourceTag « API
// transporteurs » de l'onglet Retours.
//
// L'historique : 1 432 lignes importees du Sheet par un one-shot n8n a
// declencheur manuel, termine. Beaucoup n'ont pas de date_renvoi — elles
// coulent en bas du tri, sans casser l'ordre. Le badge `statut` du
// prototype (« À expédier »/« Expédié ») ne sert pas : la colonne est
// INUTILISEE en base, c'est `traite` — la case a cocher du Sheet — qui
// porte l'etat.
//
// Differences voulues avec l'onglet Retours, son gabarit :
//   - commande_numero est du TEXTE LIBRE sans cle etrangere (le Sheet ne
//     connait pas commandes.id) — pas de menu de commandes de la fiche ;
//   - transporteur est un CHAMP LIBRE, pas une liste : le Sheet y range
//     parfois des notes (« on profite de sa commande 450699 ») ;
//   - une ligne existante se MODIFIE (le formulaire se rouvre pre-rempli),
//     la ou un retour se supprime et se recree.
//
// RELIE AU STOCK (29/09/2026, partie 3) : quand la commande est connue du
// CRM, les produits se choisissent AU CATALOGUE (ChoixProduits, le meme
// composant que le panneau Modifier — produit, palier ou poids libre,
// quantite ; « reprendre les produits de la commande » pre-remplit), le
// texte « Produits renvoyés » du Sheet est GENERE, et Enregistrer cree les
// mouvements « Renvoi colis perdu ». Modifier contre-passe les anciens et
// en cree de nouveaux ; Supprimer contre-passe. Une commande inconnue du
// CRM : texte libre, comme avant, sans mouvement. Rien de retroactif.
//
// LA SUPPRESSION est la deuxieme exception nommee a la regle « aucun
// DELETE » (db/grants.sql, section 6 ter) : ligne feuille, appli seule
// ecrivaine, et un clic seul n'efface JAMAIS — confirmation en deux temps.
// =====================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { filtresMemorises, memoriserFiltres } from './navigation.js';
import { C, font, mono } from './palette.js';
import {
    lireRenvois, creerRenvoi, modifierRenvoi, supprimerRenvoi,
    rechercherClients, lireClientDeCommande, lireProduits,
    deposerEtiquetteRenvoi, urlEtiquetteRenvoi,
} from './api.js';
import { Badge, Carte, TitreSection, Th, Td, Vide, BoutonSecondaire } from './composants.jsx';
import { dateCourte } from './format.js';
import ChoixProduits, { blocageLignes, lignesPretes, nouvelleLigne, nouvelUuid } from './ChoixProduits.jsx';
import { stockAutorise, messageNoteSeule } from '../statut-commande.js';

export default function Renvois({ surOuvrirFiche, surErreurDonnees }) {
    const [liste, setListe] = useState(null);
    // Le catalogue (varietes, paliers) pour le choix des produits. Son
    // echec ne bloque rien : le texte libre reste possible.
    const [catalogue, setCatalogue] = useState(null);
    useEffect(() => {
        let vivant = true;
        lireProduits()
            .then((d) => { if (vivant) setCatalogue(d.produits ?? []); })
            .catch(() => { if (vivant) setCatalogue([]); });
        return () => { vivant = false; };
    }, []);
    const [echec, setEchec] = useState(false);
    const [saisie, setSaisie] = useState(() => filtresMemorises('renvois', { saisie: '' }).saisie);
    // null = ferme ; { renvoi: null } = creation ; { renvoi } = edition.
    const [formulaire, setFormulaire] = useState(null);
    // L'identifiant en attente de confirmation de suppression. UN SEUL a la
    // fois : ouvrir une confirmation ferme la precedente.
    const [aConfirmer, setAConfirmer] = useState(null);
    const [erreurAction, setErreurAction] = useState(null);

    useEffect(() => { memoriserFiltres('renvois', { saisie }); }, [saisie]);
    // L'ECRITURE EN BASE A REUSSI mais le relais vers le Google Sheet a
    // echoue (sheet_ok: false). Ce n'est PAS une erreur — rien n'est perdu,
    // pas de rollback — c'est un avertissement : le Sheet est en retard
    // d'une ligne et Jay le corrigera a la main. Ambre, pas rouge.
    const [avertissementSheet, setAvertissementSheet] = useState(null);

    const AVERTISSEMENT_ECRITURE = 'Enregistré dans le CRM, mais le Google '
        + 'Sheet n’a pas été mis à jour — pensez à l’y reporter à la main.';
    const AVERTISSEMENT_SUPPRESSION = 'Supprimé du CRM, mais la ligne n’a '
        + 'pas pu être retirée du Google Sheet — pensez à l’y supprimer à la main.';
    const AVERTISSEMENT_STOCK = 'Mouvement(s) de stock non reçus par la base Stock : '
        + 'voir Stock SAV › Mouvements (bouton Renvoyer).';
    // Un mouvement de stock qui n'est pas parti (n8n a terre) : la ligne est
    // en base, en echec, dans Stock SAV. On le dit, on ne cache rien.
    const stockEnEchec = (resultat) => (resultat?.mouvements ?? []).some((m) => m.envoi_statut !== 'envoye');

    const chargerListe = useCallback(async () => {
        try {
            const d = await lireRenvois(saisie.trim());
            setListe(d);
            setEchec(false);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setEchec(true);
        }
    }, [saisie, surErreurDonnees]);

    // Recherche differee, meme forme que Clients, Mails et Retours.
    useEffect(() => {
        let vivant = true;
        const minuteur = setTimeout(async () => {
            if (vivant) await chargerListe();
        }, saisie.trim().length === 0 ? 0 : 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [chargerListe, saisie]);

    /**
     * La case « traite », PATCH immediat au clic. Pas d'optimisme : en cas
     * d'echec, la liste recharge et la case revient VISIBLEMENT a l'etat
     * reel de la base — jamais une coche a l'ecran qui n'existe pas en base.
     */
    async function basculerTraite(renvoi) {
        setErreurAction(null);
        setAvertissementSheet(null);
        try {
            const resultat = await modifierRenvoi(renvoi.id, { traite: !renvoi.traite });
            if (resultat?.sheet_ok === false) setAvertissementSheet(AVERTISSEMENT_ECRITURE);
            await chargerListe();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction('L’état traité n’a pas pu être enregistré — réessayez.');
            await chargerListe();
        }
    }

    async function supprimer(id) {
        setErreurAction(null);
        setAvertissementSheet(null);
        try {
            const resultat = await supprimerRenvoi(id);
            if (resultat?.sheet_ok === false) setAvertissementSheet(AVERTISSEMENT_SUPPRESSION);
            else if (stockEnEchec(resultat)) setAvertissementSheet(AVERTISSEMENT_STOCK);
            setAConfirmer(null);
            await chargerListe();
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction('La suppression n’a pas pu être confirmée — réessayez.');
            setAConfirmer(null);
            await chargerListe();
        }
    }

    /**
     * L'etiquette transporteur (migration 034) : le PDF que le poste
     * d'expedition imprime au scan du bac. Un second depot remplace le
     * premier. La liste recharge dans tous les cas : la colonne dit l'etat
     * reel de la base.
     */
    async function deposerEtiquette(renvoi, fichier) {
        setErreurAction(null);
        if (!fichier) return;
        if (fichier.type !== 'application/pdf' && !/\.pdf$/i.test(fichier.name)) {
            setErreurAction('L’étiquette doit être un PDF.');
            return;
        }
        if (fichier.size > 2 * 1024 * 1024) {
            setErreurAction('Ce PDF est trop lourd (2 Mo au plus).');
            return;
        }
        try {
            await deposerEtiquetteRenvoi(renvoi.id, fichier);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreurAction(`L’étiquette n’a pas été enregistrée : ${err.message}.`);
        }
        await chargerListe();
    }

    const renvois = liste?.renvois ?? [];

    return (
        <div style={styles.page}>
            <TitreSection
                titre="Renvois aux clients"
                droite={
                    <button
                        type="button"
                        onClick={() => setFormulaire(formulaire ? null : { renvoi: null })}
                        style={formulaire ? styles.boutonAjoutActif : styles.boutonAjout}
                    >
                        {formulaire ? 'Annuler' : '+ Noter un renvoi'}
                    </button>
                }
            />

            {formulaire && (
                <FormulaireRenvoi
                    renvoi={formulaire.renvoi}
                    catalogue={catalogue}
                    surTermine={async (resultat) => {
                        setFormulaire(null);
                        setAvertissementSheet(
                            resultat?.sheet_ok === false ? AVERTISSEMENT_ECRITURE
                                : stockEnEchec(resultat) ? AVERTISSEMENT_STOCK : null
                        );
                        await chargerListe();
                    }}
                    surErreurDonnees={surErreurDonnees}
                />
            )}

            <input
                value={saisie}
                onChange={(e) => setSaisie(e.target.value)}
                placeholder="Rechercher par nom ou numéro de commande…"
                style={styles.champRecherche}
            />

            {erreurAction && <div style={styles.erreurAction}>{erreurAction}</div>}
            {avertissementSheet && (
                <Carte style={styles.avertissementSheet} role="status">
                    {avertissementSheet}
                </Carte>
            )}

            {echec && (
                <Carte style={styles.echec}>
                    <strong>Les données ne sont pas accessibles pour le moment.</strong>{' '}
                    Les renvois ne peuvent pas être lus. Ce n’est pas une liste
                    vide : c’est une liste inconnue.
                </Carte>
            )}

            {!echec && liste === null && <div style={styles.attente}>Chargement…</div>}

            {!echec && liste !== null && (
                renvois.length === 0
                    ? <Carte><Vide>
                        {saisie.trim().length > 0
                            ? 'Aucun renvoi ne correspond à cette recherche.'
                            : 'Aucun renvoi enregistré.'}
                      </Vide></Carte>
                    : <Carte style={{ overflow: 'hidden' }}>
                        <div style={styles.defilement}>
                            <table style={styles.tableau}>
                                <thead>
                                    <tr>
                                        <Th>Client</Th>
                                        <Th>Commande</Th>
                                        <Th>Transporteur</Th>
                                        <Th>Produits renvoyés</Th>
                                        <Th>Cause</Th>
                                        <Th>Date de renvoi</Th>
                                        <Th>Étiquette</Th>
                                        <Th>Traité</Th>
                                        <Th> </Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {renvois.map((r) => (
                                        <LigneRenvoi
                                            key={r.id}
                                            renvoi={r}
                                            confirmation={aConfirmer === r.id}
                                            surOuvrirFiche={surOuvrirFiche}
                                            surBasculerTraite={() => basculerTraite(r)}
                                            surDeposerEtiquette={(f) => deposerEtiquette(r, f)}
                                            surModifier={() => {
                                                setAConfirmer(null);
                                                setFormulaire({ renvoi: r });
                                            }}
                                            surDemanderSuppression={() => setAConfirmer(r.id)}
                                            surAnnulerSuppression={() => setAConfirmer(null)}
                                            surConfirmerSuppression={() => supprimer(r.id)}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                      </Carte>
            )}
            {liste?.tronque && (
                <div style={styles.etat}>
                    Liste tronquée : la recherche permet de retrouver le reste.
                </div>
            )}
        </div>
    );
}

function LigneRenvoi({
    renvoi, confirmation, surOuvrirFiche, surBasculerTraite, surDeposerEtiquette, surModifier,
    surDemanderSuppression, surAnnulerSuppression, surConfirmerSuppression,
}) {
    const choixFichier = useRef(null);
    return (
        <tr>
            {/* Nom de FICHE en gras et cliquable, nom LIBRE en italique
                maigre, tiret a defaut — la convention des Retours. */}
            <Td style={{ fontWeight: 700 }}>
                {renvoi.client_id
                    ? <button
                        type="button"
                        onClick={() => surOuvrirFiche(renvoi.client_id)}
                        style={styles.lienClient}
                      >{renvoi.client_nom}</button>
                    : renvoi.nom_libre
                        ? <span style={styles.nomLibre}>{renvoi.nom_libre}</span>
                        : '—'}
            </Td>
            <Td style={styles.mono}>{renvoi.commande_numero ?? '—'}</Td>
            <Td style={{ lineHeight: 1.5 }}>{renvoi.transporteur ?? '—'}</Td>
            <Td style={{ lineHeight: 1.5 }}>
                {renvoi.produits ?? '—'}
                {/* Les mouvements de stock vivants de ce renvoi (partie 3). */}
                {renvoi.nb_mouvements > 0 && (
                    <div><Badge ton="ink">stock −{renvoi.nb_mouvements}</Badge></div>
                )}
            </Td>
            <Td style={{ lineHeight: 1.5 }}>{renvoi.cause ?? '—'}</Td>
            <Td style={{ whiteSpace: 'nowrap', color: C.soft }}>
                {renvoi.date_renvoi ? dateCourte(renvoi.date_renvoi) : '—'}
            </Td>
            <Td>
                {/* L'etiquette transporteur (PDF) que le poste imprime au
                    scan du bac, sur l'imprimante logistique (034). */}
                <span style={styles.actionsLigne}>
                    {renvoi.etiquette && (
                        <a href={urlEtiquetteRenvoi(renvoi.id)} target="_blank" rel="noreferrer"
                           style={styles.lienClient}>Voir le PDF</a>
                    )}
                    {/* Le format 10 x 15 du transporteur, jamais l'A4 : le poste refuse une page plus grande. */}
                    <BoutonSecondaire onClick={() => choixFichier.current?.click()}
                                      title="PDF de l’étiquette au format 10 × 15 (pas A4)">
                        {renvoi.etiquette ? 'Remplacer' : 'Ajouter le PDF'}
                    </BoutonSecondaire>
                    <input
                        ref={choixFichier}
                        type="file"
                        accept="application/pdf,.pdf"
                        style={{ display: 'none' }}
                        onChange={(e) => { surDeposerEtiquette(e.target.files?.[0]); e.target.value = ''; }}
                    />
                </span>
            </Td>
            <Td>
                {/* L'equivalent de la case du Sheet, modifiable ICI. PATCH
                    immediat ; un echec recharge la liste et la case revient
                    d'elle-meme a l'etat reel. */}
                <input
                    type="checkbox"
                    checked={renvoi.traite}
                    onChange={surBasculerTraite}
                    style={styles.caseTraite}
                    aria-label={renvoi.traite ? 'Marquer comme non traité' : 'Marquer comme traité'}
                />
            </Td>
            <Td>
                {/* UN CLIC SEUL N'EFFACE JAMAIS. Le premier bouton ne fait
                    qu'ouvrir la confirmation ; seul « Confirmer » appelle la
                    route DELETE. */}
                {confirmation
                    ? <span style={styles.confirmation}>
                        Effacer ce renvoi ?
                        <button type="button" onClick={surConfirmerSuppression} style={styles.boutonDanger}>
                            Confirmer
                        </button>
                        <BoutonSecondaire onClick={surAnnulerSuppression}>Annuler</BoutonSecondaire>
                      </span>
                    : <span style={styles.actionsLigne}>
                        <BoutonSecondaire onClick={surModifier}>Modifier</BoutonSecondaire>
                        <button type="button" onClick={surDemanderSuppression} style={styles.boutonSupprimer}>
                            Supprimer
                        </button>
                      </span>}
            </Td>
        </tr>
    );
}

/** La date du jour en heure LOCALE. toISOString() rendrait la veille en UTC
 *  avant 1h ou 2h du matin heure de Paris — meme piege que partout. */
function aujourdhui() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Creation ET edition, un seul formulaire : `renvoi` null pour une ligne
 * neuve, l'objet de la ligne pour une modification — champs pre-remplis.
 *
 * L'EDITION ENVOIE TOUT, y compris client_id et client_nom ensemble : le
 * serveur arbitre leur exclusivite (la fiche gagne) et refuse l'un sans
 * l'autre. La saisie ne se vide qu'APRES confirmation ; un echec laisse
 * tout en place, Jay ne retape rien.
 *
 * `traite` ne figure pas ici : une nouvelle ligne nait non traitee, et la
 * bascule vit dans le tableau — comme la case du Sheet.
 */
function FormulaireRenvoi({ renvoi, catalogue, surTermine, surErreurDonnees }) {
    // --- Rattachement client, par RECHERCHE ou texte libre -----------
    const [clientSaisie, setClientSaisie] = useState(
        renvoi && !renvoi.client_id ? (renvoi.nom_libre ?? '') : ''
    );
    const [resultats, setResultats] = useState(null);
    const [client, setClient] = useState(
        renvoi?.client_id ? { id: renvoi.client_id, nom: renvoi.client_nom } : null
    );
    // --- Les champs du renvoi ----------------------------------------
    const [commandeNumero, setCommandeNumero] = useState(renvoi?.commande_numero ?? '');
    const [transporteur, setTransporteur] = useState(renvoi?.transporteur ?? '');
    const [produits, setProduits] = useState(renvoi?.produits ?? '');
    // Les produits AU CATALOGUE (partie 3) : des lignes ChoixProduits. En
    // edition, celles de la base ; sinon vide. `mode` : 'catalogue' des que
    // la commande est connue du CRM (ou que la ligne a deja des lignes),
    // 'texte' sinon — ou sur choix de Jay pour une vieille ligne.
    const [lignes, setLignes] = useState(() => (renvoi?.lignes ?? []).map((l) => nouvelleLigne(l)));
    const [mode, setMode] = useState(renvoi?.lignes?.length > 0 ? 'catalogue' : (renvoi ? 'texte' : 'auto'));
    // La commande telle que le CRM la connait : { commande_id, lignes, crm } ou null.
    const [commandeTrouvee, setCommandeTrouvee] = useState(null);
    // L'uuid de la saisie, garde jusqu'au succes : un nouvel essai ne
    // recree rien (renvoi ni mouvements).
    const [uuid] = useState(nouvelUuid);
    const [cause, setCause] = useState(renvoi?.cause ?? '');
    // Une ligne historique sans date s'edite : le champ part vide, et la
    // regle « date obligatoire » ne s'applique qu'a ce que Jay ENREGISTRE —
    // il devra en choisir une pour valider, c'est voulu.
    const [dateRenvoi, setDateRenvoi] = useState(renvoi?.date_renvoi
        ? String(renvoi.date_renvoi).slice(0, 10)
        : (renvoi ? '' : aujourdhui()));
    const [enCours, setEnCours] = useState(false);
    const [erreur, setErreur] = useState(null);
    // Ce que le serveur sait de la commande tapee (lot A, A6) :
    //   null                          -> rien a dire (champ vide, ou pas encore lu)
    //   { etat: 'recherche' }         -> lecture en cours
    //   { etat: 'introuvable' }       -> aucune commande a ce numero
    //   { etat: 'sans_fiche' }        -> commande trouvee, sans fiche client
    //   { etat: 'autre', nom }        -> trouvee, mais Jay a deja choisi un autre client
    //   { etat: 'remplie', nom }      -> le nom vient d'etre rempli d'apres la commande
    // JAMAIS BLOQUANT : c'est une aide sous le champ, pas une validation.
    const [commandeInfo, setCommandeInfo] = useState(null);
    const clientRef = useRef(client);
    clientRef.current = client;
    // Le numero d'origine en edition : on ne re-remplit pas un nom que Jay
    // a deja sur une ligne existante tant qu'il ne change pas le numero.
    const numeroInitial = renvoi?.commande_numero ?? '';

    // LE NOM SE REMPLIT TOUT SEUL depuis le n° de commande, apres 250 ms
    // sans frappe, sans bouton. Table locale seulement (pas de webhook).
    // Si une fiche est deja choisie, on ne l'ecrase pas : on dit juste a
    // qui appartient la commande, et Jay tranche.
    useEffect(() => {
        const numero = commandeNumero.trim();
        const memeNumero = numero === numeroInitial.trim();
        if (numero.length === 0) {
            setCommandeInfo(null);
            setCommandeTrouvee(null);
            return undefined;
        }
        let vivant = true;
        if (!memeNumero) setCommandeInfo({ etat: 'recherche' });
        const minuteur = setTimeout(async () => {
            try {
                const r = await lireClientDeCommande(numero);
                if (!vivant) return;
                // Ce que le CRM sait de la commande, pour les produits et la
                // regle stock / statut — meme en edition, meme numero.
                setCommandeTrouvee(r.trouvee
                    ? { commande_id: r.commande_id, numero_affiche: r.numero_affiche, lignes: r.lignes ?? [], crm: r.crm ?? null }
                    : null);
                if (memeNumero) return;
                if (!r.trouvee) { setCommandeInfo({ etat: 'introuvable' }); return; }
                if (!r.client_id) { setCommandeInfo({ etat: 'sans_fiche' }); return; }
                // Le client courant se lit dans une ref : l'effet ne depend
                // pas de `client`, sinon chaque choix de fiche relancerait
                // la lecture de la commande.
                const actuel = clientRef.current;
                if (actuel && actuel.id !== r.client_id) {
                    setCommandeInfo({ etat: 'autre', nom: r.client_nom });
                    return;
                }
                setClient({ id: r.client_id, nom: r.client_nom });
                setClientSaisie('');
                setResultats(null);
                setCommandeInfo({ etat: 'remplie', nom: r.client_nom });
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                // Base injoignable : on ne dit rien de faux, le champ reste libre.
                setCommandeInfo(null);
            }
        }, 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [commandeNumero, numeroInitial, surErreurDonnees]);

    // Recherche de fiche differee. Elle ne part que si aucun client n'est
    // deja choisi : le choix fige la recherche.
    useEffect(() => {
        if (client !== null || clientSaisie.trim().length === 0) {
            setResultats(null);
            return undefined;
        }
        let vivant = true;
        const minuteur = setTimeout(async () => {
            try {
                const r = await rechercherClients(clientSaisie.trim());
                if (vivant) setResultats(r.resultats ?? []);
            } catch (err) {
                if (!vivant) return;
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                if (vivant) setResultats([]);
            }
        }, 250);
        return () => { vivant = false; clearTimeout(minuteur); };
    }, [clientSaisie, client, surErreurDonnees]);

    // Le mode effectif : au catalogue si la commande est connue du CRM et
    // que Jay n'a pas choisi le texte ; texte sinon.
    const catalogueOuvert = commandeTrouvee !== null && (catalogue?.length ?? 0) > 0;
    const auCatalogue = mode === 'catalogue' || (mode === 'auto' && catalogueOuvert);
    // Partie 0 : une commande non validee ou en attente ne recoit pas de
    // mouvement — le formulaire le dit, et retombe sur le texte.
    const sansStock = commandeTrouvee?.crm && !stockAutorise(commandeTrouvee.crm.code);
    const modeCatalogue = auCatalogue && catalogueOuvert && !sansStock;
    const raisonLignes = modeCatalogue ? blocageLignes(lignes) : null;
    const incomplet = dateRenvoi.length === 0
        || (modeCatalogue ? (lignesPretes(lignes).length === 0 || raisonLignes !== null) : produits.trim().length === 0);
    const inactif = enCours || incomplet;

    // « Reprendre les produits de la commande » : les lignes de fleur de la
    // commande, telles quelles — Jay ajuste ensuite.
    // Un grammage qui n'est plus un palier du site (ancienne commande) passe
    // en poids libre : la base Stock rattache a la variete, pas au palier.
    const reprendre = () => setLignes((commandeTrouvee?.lignes ?? []).map((l) => {
        const paliers = (catalogue ?? []).find((p) => p.variete === l.variete)?.poids ?? [];
        return nouvelleLigne({ ...l, libre: !paliers.includes(l.grammage) });
    }));

    async function enregistrer(evenement) {
        evenement.preventDefault();
        if (inactif) return;
        setEnCours(true);
        setErreur(null);
        const champs = {
            client_id: client?.id ?? null,
            // Pas de fiche choisie -> le texte tape EST le nom, tel quel.
            client_nom: client ? null : (clientSaisie.trim() || null),
            commande_numero: commandeNumero.trim() || null,
            transporteur: transporteur.trim() || null,
            cause: cause.trim() || null,
            date_renvoi: dateRenvoi,
            // Au catalogue : les lignes (le texte est genere par le serveur,
            // les mouvements suivent), et l'uuid de la saisie. En texte : le
            // texte, et `lignes: []` en edition pour contre-passer d'anciens
            // mouvements si la ligne en avait.
            ...(modeCatalogue
                ? { lignes: lignesPretes(lignes), uuid }
                : { produits: produits.trim(), ...(renvoi?.lignes?.length > 0 ? { lignes: [] } : {}) }),
        };
        try {
            const resultat = renvoi
                ? await modifierRenvoi(renvoi.id, champs)
                : await creerRenvoi(champs);
            await surTermine(resultat);
        } catch (err) {
            if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
            setErreur(err.message || 'Le renvoi n’a pas pu être enregistré — votre saisie est conservée.');
        } finally {
            setEnCours(false);
        }
    }

    return (
        <Carte style={styles.formulaire}>
            <form onSubmit={enregistrer}>
                <div style={styles.grilleChamps}>
                    <label style={styles.etiquette}>Client (facultatif)
                        {client
                            ? <span style={styles.clientChoisi}>
                                <Badge ton="sage">{client.nom}</Badge>
                                <button type="button" onClick={() => setClient(null)}
                                    style={styles.retirer} title="Retirer le rattachement">×</button>
                              </span>
                            : <>
                                <input
                                    value={clientSaisie}
                                    onChange={(e) => setClientSaisie(e.target.value)}
                                    placeholder="Nom du client — une fiche, ou tel quel"
                                    style={styles.champ}
                                />
                                {resultats !== null && (
                                    <div style={styles.resultats}>
                                        {resultats.length === 0
                                            ? <span style={styles.aucun}>
                                                Aucune fiche à ce nom — il sera
                                                enregistré tel quel.
                                              </span>
                                            : resultats.slice(0, 8).map((c) => (
                                                <button key={c.id} type="button"
                                                    onClick={() => {
                                                        setClient({ id: c.id, nom: c.nom });
                                                        setClientSaisie('');
                                                        setResultats(null);
                                                    }}
                                                    style={styles.resultat}>
                                                    {c.nom}
                                                    {c.email && <span style={styles.resultatEmail}> · {c.email}</span>}
                                                </button>
                                            ))}
                                    </div>
                                )}
                                {clientSaisie.trim().length > 0 && (
                                    <span style={styles.indice}>
                                        Sans fiche choisie, « {clientSaisie.trim()} »
                                        sera enregistré tel quel.
                                    </span>
                                )}
                              </>}
                    </label>

                    {/* TEXTE LIBRE, sans cle etrangere ni menu de commandes :
                        le Sheet ne connait pas commandes.id, et l'historique
                        porte des numeros de toutes formes. */}
                    <label style={styles.etiquette}>N° de commande (facultatif)
                        <input value={commandeNumero}
                            onChange={(e) => setCommandeNumero(e.target.value)}
                            placeholder="Ex : 449162" style={{ ...styles.champ, fontFamily: mono }} />
                        {/* Ce que le serveur a compris du numero, sous le
                            champ. Une commande introuvable n'empeche rien :
                            le numero est du texte libre, l'historique en
                            porte de toutes formes. */}
                        {commandeInfo?.etat === 'recherche' && (
                            <span style={styles.indice}>Recherche de la commande…</span>
                        )}
                        {commandeInfo?.etat === 'introuvable' && (
                            <span style={styles.indiceAlerte}>
                                Commande introuvable dans le CRM — le numéro sera enregistré tel quel.
                            </span>
                        )}
                        {commandeInfo?.etat === 'sans_fiche' && (
                            <span style={styles.indiceAlerte}>
                                Commande trouvée, mais sans fiche client : le nom reste à saisir.
                            </span>
                        )}
                        {commandeInfo?.etat === 'remplie' && (
                            <span style={styles.indice}>Client rempli d’après la commande : {commandeInfo.nom}.</span>
                        )}
                        {commandeInfo?.etat === 'autre' && (
                            <span style={styles.indiceAlerte}>
                                Cette commande appartient à {commandeInfo.nom}, pas au client choisi.
                            </span>
                        )}
                    </label>

                    {/* LIBRE AUSSI, pas une liste : le Sheet y range parfois
                        une note entiere a la place du transporteur. */}
                    <label style={styles.etiquette}>Transporteur (facultatif)
                        <input value={transporteur}
                            onChange={(e) => setTransporteur(e.target.value)}
                            placeholder="Colissimo, GLS… ou une note" style={styles.champ} />
                    </label>

                    {!modeCatalogue && (
                        <label style={styles.etiquette}>Produits renvoyés
                            <input value={produits} onChange={(e) => setProduits(e.target.value)}
                                placeholder="Ex : Huile CBD 10 % x2" style={styles.champ} />
                            {sansStock && <span style={styles.indiceAlerte}>{messageNoteSeule(commandeTrouvee.crm.code)}</span>}
                            {!sansStock && catalogueOuvert && mode !== 'auto' && (
                                <button type="button" onClick={() => setMode('catalogue')} style={styles.lienMode}>
                                    → au catalogue (stock)
                                </button>
                            )}
                        </label>
                    )}

                    <label style={styles.etiquette}>Cause (facultatif)
                        <input value={cause} onChange={(e) => setCause(e.target.value)}
                            placeholder="Ex : colis perdu par le transporteur" style={styles.champ} />
                    </label>

                    <label style={styles.etiquette}>Date de renvoi
                        <input type="date" value={dateRenvoi}
                            onChange={(e) => setDateRenvoi(e.target.value)} style={styles.champ} />
                    </label>
                </div>

                {/* Les produits AU CATALOGUE (partie 3) : ChoixProduits, le
                    meme composant que le panneau Modifier ; le texte du
                    Sheet et les mouvements « Renvoi colis perdu » suivent. */}
                {modeCatalogue && (
                    <div style={styles.produits}>
                        <ChoixProduits catalogue={catalogue} lignes={lignes} surChanger={setLignes}
                            desactive={enCours} boutonAjouter="+ Produit" />
                        <div style={styles.ligneOutils}>
                            {(commandeTrouvee?.lignes ?? []).length > 0 && (
                                <button type="button" onClick={reprendre} disabled={enCours} style={styles.lienMode}>
                                    Reprendre les produits de la commande
                                </button>
                            )}
                            <button type="button" onClick={() => setMode('texte')} disabled={enCours} style={styles.lienMode}>
                                Texte libre, sans stock
                            </button>
                        </div>
                    </div>
                )}

                {erreur && <div style={styles.erreur}>{erreur}</div>}

                <div style={styles.actions}>
                    <button type="submit" disabled={inactif}
                        style={{ ...styles.boutonEnregistrer, ...(inactif ? styles.boutonInactif : null) }}>
                        {enCours
                            ? 'Enregistrement…'
                            : renvoi ? 'Enregistrer les modifications' : 'Enregistrer le renvoi'}
                    </button>
                    {/* UN BOUTON DESACTIVE DIT POURQUOI. */}
                    {incomplet && !enCours && (
                        <span style={styles.raison}>
                            {raisonLignes ?? 'Les produits et la date de renvoi sont obligatoires.'}
                        </span>
                    )}
                </div>
            </form>
        </Carte>
    );
}

const styles = {
    page: { maxWidth: 1120, margin: '0 auto', padding: '28px 24px 48px' },
    attente: { color: C.soft, padding: 40, textAlign: 'center' },
    etat: { fontSize: 13, color: C.soft, margin: '10px 2px' },
    echec: { padding: '14px 16px', background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 14 },
    erreurAction: { color: C.red, fontSize: 13.5, margin: '0 0 10px' },
    avertissementSheet: {
        padding: '11px 14px', margin: '0 0 12px',
        background: C.amberBg, borderColor: '#E8D3AE', color: C.amber, fontSize: 13.5,
    },
    boutonAjout: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonAjoutActif: {
        font: `600 14px ${font}`, color: C.forest, background: C.card,
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        padding: '9px 16px', cursor: 'pointer',
    },
    champRecherche: {
        font: `14px ${font}`, color: C.ink, padding: '9px 13px',
        border: `1px solid ${C.sageLine}`, borderRadius: 9,
        background: C.card, outlineColor: C.forest, minWidth: 300,
        margin: '0 0 12px', display: 'block',
    },
    defilement: { overflowX: 'auto' },
    tableau: { width: '100%', borderCollapse: 'collapse' },
    mono: { fontFamily: mono, fontSize: 12.5 },
    lienClient: {
        font: `700 13.5px ${font}`, color: C.forest, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
    nomLibre: { fontWeight: 400, fontStyle: 'italic', color: C.ink },
    caseTraite: { width: 17, height: 17, accentColor: C.forest, cursor: 'pointer' },
    actionsLigne: { display: 'inline-flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' },
    confirmation: { display: 'inline-flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: C.red, whiteSpace: 'nowrap' },
    boutonDanger: {
        font: `600 12.5px ${font}`, color: '#FFFFFF', background: C.red,
        border: 'none', borderRadius: 7, padding: '5px 11px', cursor: 'pointer',
    },
    boutonSupprimer: {
        font: `600 12.5px ${font}`, color: C.red, background: 'transparent',
        border: `1px solid #EBC7C1`, borderRadius: 7,
        padding: '5px 11px', cursor: 'pointer',
    },
    formulaire: { padding: 16, marginBottom: 14 },
    grilleChamps: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 },
    etiquette: { display: 'flex', flexDirection: 'column', gap: 5, font: `600 12.5px ${font}`, color: C.soft },
    champ: {
        font: `14px ${font}`, color: C.ink, padding: '8px 11px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.paper, outlineColor: C.forest,
    },
    clientChoisi: { display: 'flex', gap: 6, alignItems: 'center' },
    retirer: {
        font: `700 14px ${font}`, color: C.soft, background: 'transparent',
        border: 'none', cursor: 'pointer', padding: '0 4px',
    },
    resultats: {
        display: 'flex', flexDirection: 'column', gap: 2,
        border: `1px solid ${C.line}`, borderRadius: 8, background: C.card,
        maxHeight: 180, overflowY: 'auto',
    },
    resultat: {
        font: `13.5px ${font}`, color: C.ink, background: 'transparent',
        border: 'none', textAlign: 'left', padding: '7px 10px', cursor: 'pointer',
    },
    resultatEmail: { color: C.soft, fontSize: 12.5 },
    aucun: { font: `12.5px ${font}`, color: C.soft, padding: '7px 10px' },
    indice: { font: `12px ${font}`, color: C.soft, fontStyle: 'italic' },
    // Ambre, pas rouge : une commande introuvable n'est pas une erreur de
    // saisie, c'est une information — rien n'est bloque.
    indiceAlerte: { font: `12px ${font}`, color: C.amber },
    erreur: { color: C.red, fontSize: 13.5, marginTop: 10 },
    produits: { display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 },
    ligneOutils: { display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' },
    lienMode: {
        font: `600 12.5px ${font}`, color: C.forest, background: 'transparent', border: 'none',
        padding: 0, cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: 3, textAlign: 'left',
    },
    actions: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 },
    boutonEnregistrer: {
        font: `600 14px ${font}`, color: '#FFFFFF', background: C.forest,
        border: 'none', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
    },
    boutonInactif: { background: C.sageLine, color: C.soft, cursor: 'default' },
    raison: { fontSize: 13, color: C.soft },
};
