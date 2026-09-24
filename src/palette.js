// Palette et typographie — reprises TELLES QUELLES de
// reference/crm_sav_cbdoo_prototype.jsx.
//
// C'est le seul emprunt au prototype. Aucun composant metier n'en est repris :
// le prototype est une reference visuelle, pas une base fonctionnelle, et son
// modele de donnees differe de la base.
//
// Si une couleur change ici, elle change partout. Ne pas ecrire de code
// couleur en dur ailleurs dans src/.

export const C = {
    ink: '#182420',        // texte principal
    soft: '#5C6B62',       // texte secondaire
    paper: '#F3F5F1',      // fond de page
    card: '#FFFFFF',       // fond des cartes
    line: '#E1E6DF',       // bordures
    forest: '#1F5C3D',     // couleur d'action
    forestDark: '#164630', // action survolee
    sage: '#E4EEE6',
    sageLine: '#C9DACD',
    amber: '#A8690F',      // avertissement — degrade, mais pas casse
    amberBg: '#F7ECDA',
    red: '#B03A2E',        // erreur
    redBg: '#F8E6E3',
    // ROUGE VIF — reserve a la priorite de la direction : les taches « A
    // completer » de la file du jour (lot A, 24/09/2026). Plus franc que
    // `red`, qui dit « erreur » : ici on dit « fais ca d'abord ».
    redVif: '#D71920',
    redVifBg: '#FFF2F1',
    // JAUNE FRANC — le statut CRM « A valider » (lot C) : ce que Jay doit
    // traiter en premier dans l'onglet Commandes.
    jaune: '#FFE45C',
    jauneLigne: '#E3C43A',
    // GRIS FONCE — le fond des commandes « Non validee » dans l'onglet
    // Commandes (partie 1.4, 24/09/2026) : nettement plus sombre que
    // `paper`, pour que la ligne se lise comme close.
    grisFonce: '#D8DDD6',
    blue: '#2C5FA8',
    blueBg: '#E4ECF7',
};

export const font = "'Avenir Next','Segoe UI',system-ui,-apple-system,sans-serif";
export const mono = "ui-monospace,'SF Mono','Cascadia Code',Menlo,monospace";
