// Point d'entree du front.
//
// PLACEHOLDER DU LIVRABLE 2. Il n'existe que pour que `npm run build`
// produise un dist/ et que la chaine Vite -> Express -> Traefik soit
// verifiable de bout en bout.
//
// L'ecran de connexion et la page d'accueil arrivent au livrable 7, en
// reprenant la palette de reference/crm_sav_cbdoo_prototype.jsx. Les couleurs
// ci-dessous en sont tirees pour que l'ecran de verification ne soit pas
// hideux — rien de plus, aucun composant n'est encore repris.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

const C = {
    ink: '#182420',
    soft: '#5C6B62',
    paper: '#F3F5F1',
    forest: '#1F5C3D',
};

function Socle() {
    return (
        <div
            style={{
                minHeight: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: C.paper,
                color: C.ink,
                font: "16px/1.5 'Avenir Next','Segoe UI',system-ui,-apple-system,sans-serif",
            }}
        >
            <div style={{ textAlign: 'center' }}>
                <div style={{ color: C.forest, fontWeight: 600, letterSpacing: '0.04em' }}>
                    CRM SAV CBDOO
                </div>
                <div style={{ color: C.soft, marginTop: 8, fontSize: 14 }}>
                    Socle en place — etape 0
                </div>
            </div>
        </div>
    );
}

createRoot(document.getElementById('root')).render(
    <StrictMode>
        <Socle />
    </StrictMode>
);
