// Ecrire a un numero qui n'a pas encore de conversation.
//
// =====================================================================
// LA NORMALISATION N'EST PAS ICI, ET NE DOIT PAS Y VENIR.
//
// Le champ envoie la saisie brute a GET /api/numero et affiche ce que le
// SERVEUR en a compris. C'est normaliserE164() qui tranche, la meme fonction
// que POST /api/sms utilisera a l'envoi : le numero montre pendant la saisie
// est donc, par construction, celui qui partira.
//
// Reimplementer la normalisation ici donnerait deux verites pour une seule
// question. On a deja ce probleme avec le compteur de segments — deux
// implementations, une dans sms-segments.js, une dans n8n, et un point ouvert
// pour le dire. On ne le refait pas avec les numeros.
// =====================================================================
//
// DEUX TEMPS, ET C'EST VOULU. Le champ de message n'apparait qu'une fois le
// numero reconnu. Tant qu'on ne sait pas a qui on ecrit, il n'y a rien a
// ecrire — et surtout, la bascule vers une conversation existante peut alors
// se faire sans rien detruire, puisque rien n'est encore tape.

import { useCallback, useEffect, useRef, useState } from 'react';
import { C, font, mono } from './palette.js';
import { resoudreNumero } from './api.js';
import { Carte, Badge, BoutonSecondaire } from './composants.jsx';
import { telephoneLisible } from './format.js';
import SaisieSms from './SaisieSms.jsx';

// Delai avant d'interroger le serveur. Assez court pour que la reponse arrive
// avant que Jay ait fini de lire ce qu'il a tape, assez long pour ne pas
// lancer une requete par touche sur un numero a dix chiffres.
const ATTENTE_FRAPPE = 300;

export default function NouveauMessage({
    surOuvrirConversation, surAnnuler, fenetreOuverte, surErreurDonnees,
}) {
    const [saisie, setSaisie] = useState('');
    const [resolution, setResolution] = useState(null);
    const [echec, setEchec] = useState(false);
    // Miroir du texte tape dans SaisieSms. Sert a UNE decision : basculer tout
    // seul vers une conversation existante, ou demander un geste explicite
    // parce qu'il y a quelque chose a perdre.
    const [brouillon, setBrouillon] = useState('');
    const champ = useRef(null);

    useEffect(() => { champ.current?.focus(); }, []);

    // La reponse la plus recente gagne. Sans ce garde, une resolution lente
    // partie a « 06 42 » pourrait ecraser celle de « 06 42 18 77 03 » et
    // afficher un numero que Jay ne regarde plus.
    const demande = useRef(0);

    useEffect(() => {
        const v = saisie.trim();
        if (v.length === 0) { setResolution(null); setEchec(false); return; }

        const mien = ++demande.current;
        const minuteur = setTimeout(async () => {
            try {
                const r = await resoudreNumero(v);
                if (demande.current === mien) { setResolution(r); setEchec(false); }
            } catch (err) {
                if (err.name === 'SessionExpiree') { surErreurDonnees(err); return; }
                if (demande.current === mien) { setResolution(null); setEchec(true); }
            }
        }, ATTENTE_FRAPPE);

        return () => clearTimeout(minuteur);
    }, [saisie, surErreurDonnees]);

    const numero = resolution?.numero ?? null;
    const existante = Boolean(numero && resolution.conversation);

    const basculer = useCallback(() => {
        surOuvrirConversation(numero, brouillon);
    }, [surOuvrirConversation, numero, brouillon]);

    // BASCULE AUTOMATIQUE, MAIS SEULEMENT QUAND IL N'Y A RIEN A PERDRE.
    // Le fil est par NUMERO : ouvrir un second formulaire pour un numero qui a
    // deja une conversation creerait deux endroits pour la meme chose. On
    // bascule donc. Mais si Jay a deja tape un message, la bascule le
    // detruirait sans le dire — c'est exactement le geste que CLAUDE.md
    // interdit de faire tout seul. Dans ce cas on propose, on n'impose pas.
    useEffect(() => {
        if (existante && brouillon.trim().length === 0) basculer();
    }, [existante, brouillon, basculer]);

    return (
        <>
            <Carte style={styles.carte}>
                <div style={styles.entete}>
                    <strong style={styles.titre}>Nouveau message</strong>
                    <BoutonSecondaire onClick={surAnnuler}>Annuler</BoutonSecondaire>
                </div>

                <input
                    ref={champ}
                    value={saisie}
                    onChange={(e) => setSaisie(e.target.value)}
                    placeholder="Numéro — 06 12 34 56 78 ou +33…"
                    style={styles.saisie}
                    inputMode="tel"
                />

                <Etat
                    saisie={saisie}
                    resolution={resolution}
                    echec={echec}
                    existante={existante}
                    aUnBrouillon={brouillon.trim().length > 0}
                    surBasculer={basculer}
                />
            </Carte>

            {/* LE CHAMP NE DISPARAIT JAMAIS SOUS UN TEXTE DEJA TAPE.
                Sans conversation, il s'affiche : c'est le cas nominal. Avec
                conversation, il ne s'affiche que si Jay a deja ecrit — sinon
                la bascule automatique est deja partie et il n'y a rien a
                montrer. Faire disparaitre le champ avec son contenu donnerait
                a voir une perte, meme si le texte est conserve en coulisse. */}
            {numero && (!existante || brouillon.trim().length > 0) && (
                <SaisieSms
                    destinataire={{ numero }}
                    fenetreOuverte={fenetreOuverte}
                    surTexte={setBrouillon}
                    // Le serveur rend le numero qu'il a REELLEMENT insere.
                    // C'est lui qu'on ouvre, jamais la saisie de Jay : les deux
                    // coincident aujourd'hui, mais c'est le serveur qui fait foi.
                    surEnvoye={(reponse) =>
                        surOuvrirConversation(reponse?.sms?.numero ?? numero, '')}
                    surErreurDonnees={surErreurDonnees}
                    compact
                />
            )}
        </>
    );
}

/** Ce que le serveur a compris, dit en clair sous le champ. */
function Etat({ saisie, resolution, echec, existante, aUnBrouillon, surBasculer }) {
    if (saisie.trim().length === 0) {
        return <div style={styles.aide}>
            Tapez un numéro : dix chiffres, ou un format international.
        </div>;
    }
    if (echec) {
        return <div style={styles.alerte}>
            Les données ne sont pas accessibles pour le moment : ce numéro ne
            peut pas être vérifié.
        </div>;
    }
    if (resolution === null) return <div style={styles.aide}>Vérification…</div>;

    if (resolution.numero === null) {
        // LE REFUS EST DIT SANS ETRE ALARMANT. C'est l'etat normal des
        // premieres frappes : il explique ce qu'on attend, il ne reproche rien.
        return <div style={styles.aide}>
            Numéro non reconnu pour l’instant : dix chiffres (0X XX XX XX XX)
            ou un format international (+33…).
        </div>;
    }

    return (
        <div style={styles.resultat}>
            <div style={styles.ligneNumero}>
                <span style={styles.numero}>{telephoneLisible(resolution.numero)}</span>
                {resolution.client
                    ? <>
                        {/* SAVOIR A QUI ON ECRIT, AVANT D'ECRIRE. */}
                        <span style={styles.nom}>{resolution.client.nom}</span>
                        {resolution.client.nb_fiches > 1 && (
                            <Badge ton="amber">
                                {resolution.client.nb_fiches} fiches partagent ce numéro
                            </Badge>
                        )}
                      </>
                    : <Badge ton="amber">Inconnu</Badge>}
            </div>

            {existante && (
                aUnBrouillon
                    ? <div style={styles.conflit}>
                        Une conversation existe déjà avec ce numéro.{' '}
                        <button type="button" onClick={surBasculer} style={styles.lien}>
                            Ouvrir la conversation
                        </button>
                        {' '}— votre message y sera repris.
                      </div>
                    : <div style={styles.aide}>Conversation existante — ouverture…</div>
            )}
        </div>
    );
}

const styles = {
    carte: { padding: '12px 14px' },
    entete: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 10, marginBottom: 10,
    },
    titre: { font: `700 15px ${font}`, color: C.ink },
    saisie: {
        width: '100%', font: `15px ${mono}`, color: C.ink, padding: '10px 12px',
        border: `1px solid ${C.sageLine}`, borderRadius: 8,
        background: C.paper, outlineColor: C.forest,
    },
    aide: { fontSize: 12.5, color: C.soft, marginTop: 8 },
    alerte: { fontSize: 12.5, color: C.amber, marginTop: 8 },
    resultat: { marginTop: 10 },
    ligneNumero: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    numero: { fontFamily: mono, fontWeight: 700, fontSize: 14.5, color: C.ink },
    nom: { font: `700 14.5px ${font}`, color: C.forest },
    conflit: { fontSize: 12.5, color: C.amber, marginTop: 8 },
    lien: {
        font: `600 12.5px ${font}`, color: C.amber, background: 'transparent',
        border: 'none', padding: 0, cursor: 'pointer',
        textDecoration: 'underline', textUnderlineOffset: 3,
    },
};
