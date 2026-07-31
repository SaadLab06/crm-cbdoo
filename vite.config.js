// Configuration Vite — construction du front, et serveur de developpement.
//
// En production, ce fichier ne tourne pas : il produit dist/, et c'est
// Express qui sert le resultat. Le bloc server ci-dessous ne sert donc qu'au
// developpement sur le Mac.

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],

    build: {
        outDir: 'dist',
        emptyOutDir: true,
        // Pas de sourcemap en production : elles exposeraient le code source
        // lisible a quiconque ouvre les outils du navigateur, et alourdissent
        // le build sur un VPS deja charge.
        sourcemap: false,
    },

    server: {
        port: 5173,
        // En developpement, deux processus tournent sur le Mac : Vite sur
        // 5173 pour le front, et `npm start` sur 3000 pour l'API. Ce proxy
        // renvoie /api vers le second, de sorte que le code React appelle
        // « /api/... » exactement comme en production, sans jamais connaitre
        // d'adresse absolue. C'est ce qui evite d'avoir deux facons d'ecrire
        // un appel reseau selon l'environnement.
        proxy: {
            '/api': {
                target: 'http://localhost:3000',
                changeOrigin: false,
            },
        },
    },
});
