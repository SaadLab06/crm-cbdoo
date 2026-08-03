#!/usr/bin/env node
// =====================================================================
// Generer l'empreinte argon2id du mot de passe de Jay
// =====================================================================
//
// A LANCER SUR LE MAC, depuis la racine du depot :
//
//     node outils/generer-hash-argon2.js
//
// Le mot de passe est saisi ici, masque, et ne sort JAMAIS de cette
// machine : ni dans un fichier, ni dans le depot, ni dans une conversation.
// Seule l'EMPREINTE est affichee — elle est faite pour etre stockee en clair,
// c'est tout son objet.
//
// L'empreinte se colle ensuite dans /root/.env sur le VPS, sous le nom
// CRM_PASSWORD_HASH. Voir l'avertissement sur le caractere $ affiche a la fin.
// =====================================================================

import { hash, Algorithm } from '@node-rs/argon2';

// Parametres argon2id. Ecrits explicitement plutot que laisses par defaut :
// ils font partie de l'empreinte produite et doivent etre lisibles ici.
//
// m=19456 Kio (19 Mio), t=2, p=1 : la ligne de base recommandee par l'OWASP.
// Volontairement PAS augmentes, et la raison n'est pas la performance :
// monter memoryCost durcit le cassage HORS LIGNE de l'empreinte, mais il faut
// deja avoir lu /root/.env pour l'obtenir — et qui lit ce fichier y trouve
// aussi CRM_DATABASE_URL, donc la base entiere. L'empreinte n'est pas le
// tresor. En revanche, chaque Mio ici est un Mio consomme par tentative de
// connexion sur un service expose : monter ce parametre aggraverait la seule
// attaque reellement disponible, la saturation memoire.
const PARAMETRES = {
    algorithm: Algorithm.Argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
};

const LONGUEUR_MINIMALE = 12;

/**
 * Lit une ligne au clavier sans l'afficher.
 *
 * Le terminal est passe en mode « brut » : Node recoit chaque touche au lieu
 * d'attendre la validation, et surtout n'en fait pas l'echo a l'ecran. Il faut
 * alors gerer soi-meme Entree, Ctrl-C et l'effacement arriere.
 */
function lireMotDePasse(invite) {
    return new Promise((resolve, reject) => {
        const entree = process.stdin;

        if (!entree.isTTY) {
            reject(new Error(
                "Ce script attend un vrai terminal. Ne le lance pas dans un tube " +
                "ni depuis un editeur : le mot de passe serait affiche en clair."
            ));
            return;
        }

        process.stdout.write(invite);
        entree.setRawMode(true);
        entree.resume();
        entree.setEncoding('utf8');

        let saisie = '';

        const terminer = (fn, valeur) => {
            entree.setRawMode(false);
            entree.pause();
            entree.removeListener('data', surTouche);
            process.stdout.write('\n');
            fn(valeur);
        };

        // Une seule frappe arrive caractere par caractere, mais un COLLAGE
        // arrive en un seul bloc : on parcourt donc toujours le morceau recu.
        const surTouche = (morceau) => {
            for (const touche of morceau) {
                if (touche === '\r' || touche === '\n' || touche === '\u0004') {
                    terminer(resolve, saisie);
                    return;
                }
                // Ctrl-C : on abandonne sans rien produire.
                if (touche === '\u0003') {
                    terminer(reject, new Error('Interrompu, rien n\'a ete genere.'));
                    return;
                }
                if (touche === '\u007f' || touche === '\b') {
                    saisie = saisie.slice(0, -1);
                    continue;
                }
                // ATTENTION a l'ordre : \u007f (DEL), ce qu'envoie la touche
                // Retour arriere sur un terminal macOS, est SUPERIEUR a l'espace.
                // Il passerait donc le test ci-dessous et s'ajouterait au mot de
                // passe : l'effacement doit rester traite AVANT.
                // Les autres caracteres de controle — fleches, tabulation,
                // echappement — sont tous inferieurs a l'espace, donc ignores.
                if (touche >= ' ') saisie += touche;
            }
        };

        entree.on('data', surTouche);
    });
}

async function principal() {
    console.log('');
    console.log('  Empreinte argon2id du mot de passe de connexion au CRM');
    console.log('  ------------------------------------------------------');
    console.log('  Un seul utilisateur, pas d\'identifiant : ce mot de passe');
    console.log('  EST l\'acces a la fiche de tous les clients. Prends-le dans');
    console.log('  ton gestionnaire de mots de passe, ne l\'invente pas ici.');
    console.log('');

    const premiere = await lireMotDePasse('  Mot de passe            : ');
    const seconde = await lireMotDePasse('  Repeter pour confirmer  : ');

    if (premiere !== seconde) {
        console.error('\n  Les deux saisies different. Rien n\'a ete genere.\n');
        process.exit(1);
    }
    if (premiere.length < LONGUEUR_MINIMALE) {
        console.error(
            `\n  Trop court : ${premiere.length} caracteres, minimum ${LONGUEUR_MINIMALE}.` +
            '\n  Rien n\'a ete genere.\n'
        );
        process.exit(1);
    }

    const debut = Date.now();
    const empreinte = await hash(premiere, PARAMETRES);
    const duree = Date.now() - debut;

    console.log('');
    console.log(`  Empreinte calculee en ${duree} ms.`);
    // Tous les $ sont doubles : Docker Compose applique la substitution de
    // variables aux fichiers d'environnement — y compris ceux designes par
    // env_file:, ce qui n'est PAS une echappatoire — et reduit $$ a un seul $
    // en transmettant la variable au conteneur. Verifie en production le
    // 03/08/2026. Voir infra/crm-session.md, section 1.
    const pourEnv = empreinte.replaceAll('$', '$$$$');

    console.log('');
    console.log('  A coller dans le fichier d\'environnement du CRM sur le VPS,');
    console.log('  TELLE QUELLE, avec ses $ doubles :');
    console.log('');
    console.log(`CRM_PASSWORD_HASH=${pourEnv}`);
    console.log('');
    console.log('  ---------------------------------------------------------------');
    console.log('  POURQUOI LES $ SONT DOUBLES : l\'empreinte contient des $ —');
    console.log('  $argon2id$v=19$m=19456,t=2,p=1$... — et Docker Compose fait de');
    console.log('  la substitution de variables sur les fichiers d\'environnement.');
    console.log('  Sans doublement, $v, $m et $p seraient remplaces par du vide et');
    console.log('  l\'empreinte arriverait tronquee. Compose reduit $$ a un seul $.');
    console.log('');
    console.log('  A VERIFIER apres le collage, sur le VPS :');
    console.log('    docker compose exec crm node -e "console.log(process.env.CRM_PASSWORD_HASH?.slice(0,10))"');
    console.log('  Attendu exactement : $argon2id$');
    console.log('');
    console.log('  L\'appli refuse de demarrer si l\'empreinte est abimee : le');
    console.log('  probleme se voit au demarrage, jamais a la connexion de Jay.');
    console.log('  ---------------------------------------------------------------');
    console.log('');
}

principal().catch((err) => {
    console.error(`\n  ${err.message}\n`);
    process.exit(1);
});
