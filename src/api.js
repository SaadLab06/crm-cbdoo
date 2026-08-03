// Le seul endroit du front qui parle au serveur.
//
// Toutes les URL sont RELATIVES — « /api/... » — jamais absolues. Une seule
// origine sert l'appli et l'API : pas de CORS, et le meme code fonctionne en
// developpement, ou Vite renvoie /api vers le port 3000 (voir vite.config.js).
//
// Le cookie de session est HttpOnly : le JavaScript ne peut pas le lire, et
// n'a pas a le faire. Le navigateur l'envoie tout seul avec chaque requete de
// meme origine. Rien a gerer ici.

/** Levee quand le serveur repond 401 : la session est absente ou expiree. */
export class SessionExpiree extends Error {
    constructor() {
        super('session expiree');
        this.name = 'SessionExpiree';
    }
}

/**
 * Appelle l'API et rend le JSON.
 *
 * Un 401 devient une SessionExpiree, que l'appli traite en un seul endroit —
 * App.jsx — en renvoyant Jay a l'ecran de connexion. Sans ca, chaque ecran de
 * l'etape 1 devrait penser a gerer le cas.
 */
export async function appelerApi(chemin, options = {}) {
    const reponse = await fetch(chemin, {
        headers: options.corps ? { 'Content-Type': 'application/json' } : undefined,
        method: options.methode ?? 'GET',
        body: options.corps ? JSON.stringify(options.corps) : undefined,
    });

    if (reponse.status === 401) throw new SessionExpiree();

    // Le serveur repond toujours en JSON sous /api, y compris pour ses
    // erreurs : le repli sur index.html ne s'applique qu'aux autres chemins.
    const donnees = await reponse.json().catch(() => ({}));

    if (!reponse.ok) {
        throw new Error(donnees.erreur ?? `erreur ${reponse.status}`);
    }
    return donnees;
}

/** Etat de la session. Ne touche pas a la base : repond meme base a terre. */
export const lireSession = () => appelerApi('/api/session');

export const seConnecter = (motDePasse) =>
    appelerApi('/api/login', { methode: 'POST', corps: { motDePasse } });

export const seDeconnecter = () =>
    appelerApi('/api/logout', { methode: 'POST' });

export const lireSante = () => appelerApi('/api/sante');

/**
 * Recherche clients — nom, e-mail, telephone, numero de commande.
 *
 * encodeURIComponent est indispensable : sans lui, un `&` ou un `+` tape par
 * Jay serait interprete comme un separateur d'URL. Un `+` est frequent, les
 * numeros etant parfois copies au format international.
 */
export const rechercherClients = (q) =>
    appelerApi(`/api/clients?q=${encodeURIComponent(q)}`);

export const lireFiche = (id) => appelerApi(`/api/clients/${id}`);
