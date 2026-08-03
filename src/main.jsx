// Point d'entree du front. Ne fait rien d'autre que monter App.
//
// Le placeholder du livrable 2 est remplace : l'appli a maintenant un ecran de
// connexion et une page d'accueil.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';

// Le reset minimal tient en deux regles, ecrites ici plutot que dans un
// fichier CSS : le projet n'en a qu'une poignee et un fichier de plus serait
// un endroit de plus a chercher.
const style = document.createElement('style');
style.textContent = `
    * { box-sizing: border-box; }
    body { margin: 0; }

    /* Contour de focus visible. Un tabIndex={0} sans repere visuel est une
       fausse accessibilite : l'element se atteint au clavier mais rien ne dit
       ou l'on est. :focus-visible ne se declenche qu'au clavier, le clic a la
       souris ne dessine donc aucun contour. */
    button:focus-visible,
    input:focus-visible,
    [role="button"]:focus-visible {
        outline: 2px solid #1F5C3D;
        outline-offset: 2px;
    }
`;
document.head.appendChild(style);

createRoot(document.getElementById('root')).render(
    <StrictMode>
        <App />
    </StrictMode>
);
