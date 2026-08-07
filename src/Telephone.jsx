// Onglet Telephone — historique d'appels et conversations SMS.
//
// Deux sous-onglets en pilules, forme reprise de
// reference/crm_sav_cbdoo_prototype.jsx.
//
// LE SOUS-ONGLET ACTIF EST TENU PAR Accueil.jsx, PAS ICI. Cet ecran est
// demonte des qu'une fiche s'ouvre — c'est ce qui garantit qu'il se recharge
// au retour. Un etat local disparaitrait avec lui : Jay partirait des
// conversations SMS et reviendrait sur l'historique d'appels.

import { C, font } from './palette.js';
import { TitreSection } from './composants.jsx';
import HistoriqueAppels from './HistoriqueAppels.jsx';
import Conversations from './Conversations.jsx';

// Le numero du telephone SAV vient du cahier des charges. Il est aussi dans
// l'en-tete de Accueil.jsx — deux affichages, une seule verite : si un jour il
// change, un grep sur ce numero doit tout trouver.
const TELEPHONE_SAV = '07 83 34 82 95';

const SOUS_ONGLETS = [
    { id: 'appels', libelle: 'Historique d’appels' },
    { id: 'sms', libelle: 'Conversations SMS' },
];

export default function Telephone({ sousOnglet, surChangerSousOnglet, surOuvrirFiche, surErreurDonnees }) {
    return (
        <div style={styles.page}>
            <TitreSection titre={`Téléphone SAV — ${TELEPHONE_SAV}`} />

            <div style={styles.pilules}>
                {SOUS_ONGLETS.map((o) => (
                    <button
                        key={o.id}
                        type="button"
                        onClick={() => surChangerSousOnglet(o.id)}
                        aria-current={sousOnglet === o.id ? 'true' : undefined}
                        style={sousOnglet === o.id ? styles.piluleActive : styles.pilule}
                    >{o.libelle}</button>
                ))}
            </div>

            {sousOnglet === 'appels'
                ? <HistoriqueAppels
                    surOuvrirFiche={surOuvrirFiche}
                    surErreurDonnees={surErreurDonnees}
                  />
                : <Conversations
                    surOuvrirFiche={surOuvrirFiche}
                    surErreurDonnees={surErreurDonnees}
                  />}
        </div>
    );
}

const styles = {
    page: { maxWidth: 1120, margin: '0 auto', padding: '28px 24px 48px' },
    pilules: { display: 'flex', gap: 8, marginBottom: 18, flexWrap: 'wrap' },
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
};
