#!/usr/bin/env node
// =====================================================================
// synchroniser-workflows — les JSON n8n derivent des specs, jamais l'inverse
// =====================================================================
//
// LA REGLE QU'IL APPLIQUE, ET C'EST LA SEULE :
//
//     LA SPEC FAIT FOI. LE JSON EN DERIVE.
//
// Chaque bloc de code des workflows n8n — requetes SQL et noeuds Code —
// est ecrit UNE FOIS, dans son fichier `infra/n8n-*.md`, entoure du
// raisonnement qui explique pourquoi il est ecrit comme ca. Les fichiers
// `infra/*.workflow.json` sont importables dans n8n, mais ils ne sont pas
// la source : ils recoivent une copie.
//
// En cas de divergence, C'EST LE JSON QUI A TORT. On corrige la spec,
// puis on relance cet outil.
//
// ---------------------------------------------------------------------
// CE QU'IL NE FAIT JAMAIS : PORTER UN ETAT DE NOEUD
//
// Cet outil NE CONNAIT PAS l'etat d'activation des noeuds, ni leurs
// credentials, ni leurs positions, ni leurs reglages de retry. Il ne
// remplace QUE le contenu des champs `query` et `jsCode`, dans un JSON
// qui existe deja. Tout le reste du fichier est recopie tel quel.
//
// CE N'EST PAS UNE PRECAUTION, C'EST LA CORRECTION D'UN BUG REEL.
// Le 21/08/2026, un generateur qui reconstruisait les JSON entierement
// portait `disabled: true` en dur sur la branche Chronopost du polling —
// etat vrai le 20, faux le 21, jour ou la branche a ete activee. Le
// relancer pour une raison sans rapport a REACTIVE ce `disabled` en
// silence : le fichier de reference se remettait a dire que Chronopost
// etait eteint. Personne n'aurait rien vu avant un reimport.
//
// Un outil qui ne sait pas ecrire un etat ne peut pas le corrompre. La
// garantie est structurelle, pas disciplinaire — et c'est pour ca qu'elle
// tiendra dans six mois.
//
// SI UN JOUR IL FAUT CREER UN WORKFLOW NEUF : on l'assemble a la main
// une fois, on le commite, puis cet outil le tient a jour. Ne PAS lui
// ajouter la capacite de fabriquer des noeuds — ce serait y remettre
// l'etat qu'on vient d'en sortir.
//
// ---------------------------------------------------------------------
// USAGE
//     npm run workflows              verifie, n'ecrit rien, sort en 1 si
//                                    un JSON a derive de sa spec
//     npm run workflows -- --ecrire  resynchronise les JSON
//
// La verification est le comportement PAR DEFAUT : un outil qui ecrit
// sans qu'on le lui demande est un outil qu'on lance par accident.
// =====================================================================

import { readFileSync, writeFileSync } from 'node:fs';

// ---------------------------------------------------------------------
// LA CARTE. Pour chaque JSON : quel noeud recoit quel bloc de quelle
// spec. Les bornes sont des chaines CHERCHEES TELLES QUELLES dans le
// markdown — si un titre de section change, l'outil s'arrete en le
// disant, plutot que de recopier le mauvais bloc.
// ---------------------------------------------------------------------
const CARTE = [
    {
        // Chantier Stock SAV (23/09/2026) : le webhook qui insere un
        // mouvement dans stock_cbdoo. Deux noeuds Code, secret en Header
        // Auth sur le Webhook, SQL reduit a un SELECT sur la fonction
        // inserer_mouvement(jsonb) de la base Stock.
        json: 'infra/n8n-stock-mouvement.workflow.json',
        spec: 'infra/n8n-stock-mouvement.md',
        noeuds: {
            "Préparer l'appel":
                ['javascript', '### 3.2 — Préparer l\'appel', '### 3.3 —'],
            'Mettre en forme la réponse':
                ['javascript', '### 3.4 — Mettre en forme la réponse', '### 3.5 —'],
        },
    },
    {
        // Chantier Stock SAV : la lecture d'une commande chez WooCommerce
        // (statut + meta), pour l'etat d'export. Un seul noeud Code.
        json: 'infra/n8n-commande-lire.workflow.json',
        spec: 'infra/n8n-commande-lire.md',
        noeuds: {
            'Mettre en forme la réponse':
                ['javascript', '### 3.3 — Mettre en forme la réponse', '### 3.4 —'],
        },
    },
    {
        // Ajoute le 21/09/2026. Ce workflow manquait a la carte : l'outil
        // rendait « 0 ecart » sans jamais le regarder, ce qui est pire
        // qu'une absence de controle puisque ca ressemble a un controle.
        // Il n'a que deux noeuds Code, le secret etant passe en Header
        // Auth sur le Webhook (voir la spec, section 3.2).
        json: 'infra/n8n-commande-modifier.workflow.json',
        spec: 'infra/n8n-commande-modifier.md',
        noeuds: {
            'Construire la modification':
                ['javascript', '### 3.4 — Construire la modification', '### 3.5 —'],
            'Mettre en forme la reponse':
                ['javascript', '### 3.6 — Mettre en forme la reponse', '### 3.7 —'],
        },
    },
    {
        json: 'infra/n8n-colis-decouverte.workflow.json',
        spec: 'infra/n8n-colis-decouverte.md',
        noeuds: {
            'Tracking Colissimo':
                ['sql', '### 1.1 — Branche Colissimo', '### 1.1 bis — Branche Pays'],
            'Pays de livraison':
                ['sql', '### 1.1 bis — Branche Pays', '### 1.2 — Branche Chronopost'],
            'Commandes sans colis':
                ['sql', '### 1.2 — Branche Chronopost', '## Etape 2'],
            'Extraire les numeros':
                ['javascript', '### 2.4 — Code (JavaScript)', '### 2.5 —'],
            'Inserer les colis':
                ['sql', '### 2.5 — Postgres', '**Enregistrer (Save)'],
        },
    },
    {
        json: 'infra/n8n-colis-polling.workflow.json',
        spec: 'infra/n8n-colis-polling.md',
        noeuds: {
            'Colis gls a interroger':
                ['sql', '### 1.1 — GLS', '### 1.2 — Chronopost'],
            'Colis chronopost a interroger':
                ['sql', '### 1.2 — Chronopost', '## Etape 2'],
            'Grouper par 10':
                ['javascript', '### 3.2 — Code', '### 3.3 —'],
            "Lire l'etat GLS":
                ['javascript', '### 3.5 — Code', '### 3.6 —'],
            // Les deux noeuds d'ecriture partagent LE MEME SQL, et c'est
            // voulu : les deux branches produisent la meme forme d'item
            // pour que l'ecriture en base n'ait qu'une facon de se
            // tromper. Voir la spec, section 4.5.
            "Ecrire l'etat gls":
                ['sql', '### 3.6 — Postgres', '## Etape 4'],
            "Ecrire l'etat chronopost":
                ['sql', '### 3.6 — Postgres', '## Etape 4'],
            "Lire l'etat Chronopost":
                ['javascript', '### 4.4 — Code', '### 4.5 —'],
        },
    },
    {
        json: 'infra/n8n-tache-livraison.workflow.json',
        spec: 'infra/n8n-tache-livraison.md',
        noeuds: {
            'Creer les taches de livraison':
                ['sql', '## Etape 1 — preparer le SQL', '## Etape 2 — construire le workflow'],
        },
    },
    {
        json: 'infra/n8n-colissimo-rattrapage.workflow.json',
        spec: 'infra/n8n-colissimo-rattrapage.md',
        noeuds: {
            'Colis colissimo a verifier':
                ['sql', '## Etape 1 — le SQL de selection', '## Etape 2'],
            'Lire la timeline Colissimo':
                ['javascript', '### 2.4 — Code', '### 2.5 —'],
            'Ecrire la confirmation':
                ['sql', '### 2.5 — Postgres', '**Enregistrer (Save)'],
        },
    },
];

const ecrire = process.argv.includes('--ecrire');
let ecarts = 0;
let blocs = 0;

/** Le premier bloc ```<langue> de la section [debut, fin) du markdown. */
function extraire(markdown, chemin, langue, debut, fin) {
    const d = markdown.indexOf(debut);
    if (d === -1) throw new Error(`${chemin} : section introuvable « ${debut} »`);
    const f = markdown.indexOf(fin, d + debut.length);
    if (f === -1) throw new Error(`${chemin} : fin de section introuvable « ${fin} »`);
    const m = markdown.slice(d, f).match(new RegExp('```' + langue + '\\n([\\s\\S]*?)\\n```'));
    if (!m) throw new Error(`${chemin} : aucun bloc ${langue} entre « ${debut} » et « ${fin} »`);
    return m[1];
}

for (const { json, spec, noeuds } of CARTE) {
    const markdown = readFileSync(spec, 'utf8');
    const wf = JSON.parse(readFileSync(json, 'utf8'));
    let modifie = false;

    for (const [nom, [langue, debut, fin]] of Object.entries(noeuds)) {
        const noeud = wf.nodes.find((n) => n.name === nom);
        if (!noeud) throw new Error(`${json} : noeud introuvable « ${nom} »`);

        const champ = langue === 'sql' ? 'query' : 'jsCode';
        const attendu = extraire(markdown, spec, langue, debut, fin);
        blocs += 1;

        if (noeud.parameters[champ] === attendu) continue;

        ecarts += 1;
        modifie = true;
        console.log(`  ${ecrire ? 'RESYNCHRONISE' : 'DIVERGE'} : ${nom}  (${json})`);
        if (ecrire) noeud.parameters[champ] = attendu;
    }

    // Reecriture a l'identique du reste : on serialise l'objet lu, dont
    // on n'a touche QUE les champs de code. `disabled`, credentials,
    // positions et reglages de retry traversent sans etre regardes.
    if (ecrire && modifie) writeFileSync(json, JSON.stringify(wf, null, 2) + '\n');
}

console.log(`\n${blocs} blocs verifies, ${ecarts} ecart(s).`);

if (ecarts > 0 && !ecrire) {
    console.error(
        '\nLes JSON ont derive de leurs specs.\n'
        + 'LA SPEC FAIT FOI : corriger le .md si le contenu est faux, puis\n'
        + '    npm run workflows -- --ecrire'
    );
    process.exit(1);
}
