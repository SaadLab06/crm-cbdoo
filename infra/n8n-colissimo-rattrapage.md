# Pas-a-pas — rattrapage des livraisons Colissimo, dans n8n

**Chantier livraison, dernier morceau.** Ce workflow demande a Colissimo
si un colis que WooCommerce croit encore en transit n'est pas, en fait,
deja livre.

Constat de production, 21/08/2026 : le plugin LPC **ne bascule pas
toujours** la commande en `lpc_delivered`. Le colis `6C21166344180`
(commande 451238) est livre depuis le **18/08 a 15h03** selon Colissimo,
et WooCommerce le laisse en `lpc_transit` quatre jours plus tard.
Sans rattrapage, ce colis ne quitte jamais l'onglet Transporteur et le
noeud de creation des taches ne le voit jamais.

**UN WORKFLOW NEUF, ET NON UNE BRANCHE AJOUTEE.** Sa planification lui
est propre — deux passages par jour, contre l'horaire 24/24 de la
decouverte et le 9h-19h du polling. Un workflow a deux declencheurs fait
de « lequel a tire ? » une question a resoudre en pleine panne. Il porte
en plus son propre credential, et doit pouvoir etre coupe seul sans
arreter le suivi Chronopost et GLS.

---

## Etape 0 — les verifications AVANT de commencer

**0.1 — Les migrations 011 et 012 sont jouees.** Leurs blocs de controle
rendent `true` partout. Sans la 011 il n'y a nulle part ou ecrire la
confirmation ; sans la 012, un colis en erreur serait redemande deux fois
par jour pour toujours.

**0.2 — Le lot de depart n'est pas vide, et tous ont un `tracking`.**
C'est le controle 2 de la 012. **L'API exige un `parcelNumber`** : un
colis sans numero de suivi lui est invisible, quoi qu'on construise.
C'est ce trou qu'a comble la correction de la borne du noeud « Tracking
Colissimo » le 21/08/2026 — cinq des sept colis bloques n'avaient pas de
numero.

**0.3 — LE CREDENTIAL, ET LE PIEGE QU'IL FAUT REGARDER EN FACE.**

Colissimo n'authentifie **ni par en-tete, ni par jeton** : le `login` et
le `password` voyagent **dans le corps JSON** de la requete. Or les
credentials n8n injectent normalement dans les en-tetes, la query ou
l'authentification HTTP — pas dans le corps.

> **VOIE RECOMMANDEE — le credential « Custom Auth ».**
> **Credentials → New → Custom Auth**, et y coller :
>
> ```json
> { "body": { "login": "846814", "password": "LE-MOT-DE-PASSE" } }
> ```
>
> Le nommer **« Colissimo - suivi »**. Le noeud HTTP le selectionne en
> *Generic Credential Type → Custom Auth*, et n8n fusionne ces champs
> dans le corps envoye. Les valeurs sont chiffrees au repos, n'
> apparaissent dans aucune sortie de noeud, et **ne sont jamais dans le
> depot** — le JSON versionne ne porte qu'un marqueur.
>
> **A VERIFIER AU PREMIER APPEL** : je n'ai pas pu tester que le
> fusionnement dans le `body` fonctionne sur ta version de n8n. Si la
> reponse revient en **401**, c'est probablement que les champs ne sont
> pas partis. Regarde la requete envoyee dans l'onglet Executions avant
> de conclure a un probleme de mot de passe.
>
> **VOIE DE REPLI, si Custom Auth ne fusionne pas le corps** :
> les deux valeurs en variables d'environnement n8n (`$env`). **Elle
> coute un redemarrage du conteneur n8n**, donc la perte des webhooks
> WooCommerce en vol (regle 6 de `CLAUDE.md`) : a faire sciemment, a
> heure creuse. C'est la seule etape de tout le chantier qui pourrait
> l'exiger.
>
> **Ce qu'il ne faut PAS faire** : ecrire le mot de passe dans le champ
> Body du noeud. Il partirait dans le JSON exporte, donc dans le depot.

**0.4 — CE QUE JE N'AI PAS PU VERIFIER.** La reponse a ete lue une fois,
sur un colis. Les **noms de champs** ci-dessous sont deduits de ce
relevé, pas d'une documentation :

- le champ portant le **numero du step** (`no` ? `id` ? position dans le
  tableau ?) ;
- le champ portant la **date** du step (`date` observe) ;
- l'endroit exact du **code d'evenement** (`event.code`, dans le step ou
  a la racine).

Le noeud Code est ecrit **defensif** : il essaie plusieurs noms, retombe
sur la position dans le tableau, et **abandonne proprement** plutot que
d'inventer. Un colis qu'il ne comprend pas reste `en_cours` et repasse au
tour suivant. Rien de tout cela ne peut produire une fausse livraison.

---

## Etape 1 — le SQL de selection

**Aucune date a substituer.** Ce workflow n'a pas de borne de mise en
service : il n'ecrit aucune tache, et son plafond est le `LIMIT`.

```sql
SELECT cmd.id AS commande_id, cmd.tracking AS numero_suivi
  FROM vue_colis v
  JOIN commandes cmd ON cmd.id = v.commande_id
 WHERE v.transporteur = 'colissimo'
   -- Les colis que WooCommerce croit encore en transit. Ceux que le
   -- plugin a correctement bascules ne nous interessent pas : le webhook
   -- a fait son travail, gratuitement et instantanement.
   AND v.etat = 'en_cours'
   -- L'API EXIGE UN parcelNumber. Sans numero, le colis lui est
   -- invisible — inutile de bruler un appel pour un 105 certain.
   AND cmd.tracking IS NOT NULL
   -- DEJA CONFIRME : on ne redemande jamais. Redondant avec
   -- v.etat = 'en_cours' (la 011 fait basculer la vue des que cette
   -- colonne est posee), et garde quand meme — c'est la ligne qui
   -- protegerait si la vue changeait un jour.
   AND cmd.livre_confirme_le IS NULL
   -- *** CE QUI EVITE LA BOUCLE SUR LES COLIS EN ERREUR. ***
   -- Colissimo a repondu 104, 105, 107 ou 108 : ce colis-la ne repondra
   -- jamais. Sans cette ligne il serait redemande DEUX FOIS PAR JOUR
   -- jusqu'a sortir de la fenetre, pour la meme reponse. Voir la
   -- migration 012.
   AND cmd.livre_confirme_erreur IS NULL
   -- ON N'INTERROGE PAS UN COLIS FRAIS. En dessous du delai de transit
   -- normal, l'absence de livraison n'apprend rien et le webhook fera le
   -- travail tout seul.
   --
   -- *** 5 JOURS EST UNE VALEUR MESUREE. NE PAS L'ABAISSER. ***
   -- Mesure du 21/08/2026 sur 25 livraisons Colissimo reelles :
   --     mediane   3 j 01:45
   --     p90       4 j 02:44
   --     maximum   6 j 04:29
   -- Le seuil est place JUSTE AU-DESSUS DU p90 : neuf colis sur dix sont
   -- arrives avant qu'on ne pense a demander.
   --
   -- L'ABAISSER POUR « TESTER PLUS VITE » EST LA TENTATION A CONNAITRE,
   -- et c'est une fausse economie. A 3 jours on interrogerait la moitie
   -- des colis en cours de route pour s'entendre repondre qu'il faut
   -- attendre — des appels payes a un service sans quota documente, pour
   -- une information que le webhook donnera gratuitement le lendemain.
   -- Et on n'apprendrait rien de plus vite : un colis qui arrive
   -- normalement n'a rien a rattraper.
   -- Si le workflow semble ne jamais rien faire, ce n'est pas le seuil
   -- qu'il faut bouger : c'est le signe que le plugin LPC fonctionne, et
   -- c'est une bonne nouvelle. Voir l'etape 4.
   --
   -- Le maximum mesure a 6 j 04:29 dit qu'un colis peut legitimement
   -- mettre plus de 5 jours : on en interrogera quelques-uns pour rien,
   -- c'est le prix a payer pour ne pas rater ceux qui sont bloques.
   AND COALESCE(v.expedie_le, cmd.date_commande) < now() - interval '5 days'
   -- Au-dela, Colissimo ne sait plus (codes 107/108) et evenements_woo
   -- est purge depuis longtemps.
   AND COALESCE(v.expedie_le, cmd.date_commande) > now() - interval '60 days'
 -- Le colis jamais interroge passe en premier, puis le plus anciennement
 -- verifie. Si le plafond mord un jour, personne n'est oublie.
 ORDER BY cmd.livre_confirme_verifie_le NULLS FIRST
 -- *** LE PLAFOND DUR. *** Recherche UNITAIRE : une ligne = un appel.
 -- Colissimo ne documente aucun quota — raison de plus pour en poser un
 -- nous-memes plutot que de decouvrir le leur un mardi. 40 x 2 passages
 -- = 80 appels par jour au maximum absolu, quoi qu'il arrive en amont.
 LIMIT 40;
```

---

## Etape 2 — construire le workflow

Nouveau workflow, **« CRM CBDOO - Colis - Rattrapage Colissimo »**.

### 2.0 — Le fuseau

Menu **⋯** → **Settings** → **Timezone** → **Europe/Paris**. Avant tout
noeud, comme les trois autres workflows.

### 2.1 — Schedule Trigger

- Trigger Rules : **Custom (Cron)**, expression `0 10,16 * * *`.
- **Deux passages, a 10h et a 16h.**

**Pourquoi ces heures-la et pas d'autres** : elles tombent toutes deux
**a l'interieur de la plage 9h-17h du noeud de taches**. Une livraison
confirmee a 10h produit sa tache a 11h, une confirmee a 16h la produit a
17h — le meme jour dans les deux cas. Deplacer ces heures hors de la
plage retarderait chaque rattrapage au lendemain matin.

**Pourquoi pas un polling horaire** : un colis bloque depuis huit jours
ne change pas d'etat dans l'heure. Onze passages, ce serait onze fois la
meme reponse, pour un service dont on ne connait aucun quota.

### 2.2 — Postgres : « Colis colissimo a verifier »

- **Execute a SQL query**, credential des autres noeuds Postgres.
- Le SQL de l'etape 1.
- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.

### 2.3 — HTTP Request : « Colissimo timelineCompany »

- Method **POST**, URL :
  `https://ws.colissimo.fr/tracking-timeline-ws/rest/tracking/timelineCompany`
- Authentication : **Generic Credential Type** → **Custom Auth** →
  **« Colissimo - suivi »** (etape 0.3).
- **Send Body** : actif, **JSON**, en Expression :

```
{{ JSON.stringify({ parcelNumber: $json.numero_suivi, lang: "fr_FR" }) }}
```

  Le `login` et le `password` viennent du credential et sont fusionnes
  par n8n. **Ils n'apparaissent nulle part dans le noeud.**

- **Options → Response → « Never Error » : ACTIF.** Corrige le
  21/08/2026, et ce n'est pas un detail de confort.

> ### Sans « Never Error », une panne d'authentification serait MUETTE
>
> Le noeud Code contient un garde-fou explicite : les codes **401** et
> **403** levent une exception qui arrete l'execution entiere, pour
> qu'une panne d'acces soit bruyante et reparee.
>
> **Ce garde-fou ne pourrait jamais s'executer** sans cette option. Si
> Colissimo repond avec un statut HTTP non-2xx, n8n considere le noeud en
> erreur et route l'item vers sa **sortie d'erreur** — qui n'est reliee a
> rien. Le noeud Code ne recoit alors AUCUN item, l'execution se termine
> « reussie » avec zero ligne ecrite, et rien nulle part ne dit que le
> credential est casse. On croirait a un lot vide.
>
> C'est exactement le mode de panne que ce chantier traque depuis trois
> jours : vert partout, et rien qui se fait.
>
> **Ce que l'option change** : le corps de la reponse remonte dans la
> sortie normale quel que soit le statut HTTP, le noeud Code le lit, et
> son test sur 401/403 fait ce pour quoi il a ete ecrit.
>
> **Le releve du 21/08/2026 suggere que Colissimo repond en HTTP 200 avec
> le code dans le corps** (`status.code = 0` sur un appel reussi). Si
> c'est vrai pour 401 aussi, l'option ne sert a rien — mais elle ne coute
> rien non plus, et elle couvre le cas ou ce ne serait pas vrai. On ne
> pariera pas la visibilite d'une panne d'acces sur une hypothese non
> mesuree.
>
> **Filet de securite, si Colissimo repondait 401 avec un corps VIDE** :
> le noeud Code ne verrait ni code ni timeline, journaliserait « code
> inattendu » et n'ecrirait rien. `livre_confirme_verifie_le` cesserait
> alors d'avancer — c'est la requete de surveillance de l'etape 4 qui le
> dirait. Deux filets valent mieux qu'un.

- Settings :
  - **Retry On Fail : DESACTIVE.** Recherche unitaire, aucun quota
    documente : trois essais sur quarante colis feraient cent vingt
    appels en une execution. **La boucle de rattrapage EST la reprise** —
    un colis qui echoue reste `en_cours` et repasse au passage suivant.
  - **On Error** : *Continue (using error output)* — pour les vraies
    pannes reseau, celles ou aucun corps ne revient.

### 2.4 — Code : « Lire la timeline Colissimo »

Noeud **Code**, mode **Run Once for All Items**. Coller tel quel :

```javascript
// Entree : une reponse timelineCompany par colis.
// Sortie : un item par colis DONT ON A PU IDENTIFIER L'ORIGINE — livre ou
//          non, compris ou non. La sortie porte toujours de quoi poser
//          livre_confirme_verifie_le : « j'ai regarde » est vrai meme
//          quand je n'ai pas compris la reponse.
//
// =====================================================================
// LA FORME REELLE DE LA REPONSE, MESUREE LE 22/08/2026 :
//
//     { "lang": "fr_FR",
//       "status": [ { "code": "0", "message": "OK" } ],
//       "parcel": { "parcelNumber": "...", "step": [ ... ], "event": {...} } }
//
// DEUX PIEGES, ET LES DEUX ONT MORDU :
//   `status` est un TABLEAU, pas un objet.
//   TOUT LE RESTE EST SOUS `parcel` — les steps ne sont PAS a la racine.
// Quatre formes supposees en deux jours (le suffixe FR de Chronopost, le
// {8} de GLS, ce tableau, cette imbrication). D'ou la discipline de ce
// fichier : AUCUN acces direct `a.b.c` sur des donnees externes, tout
// passe par premier() et texte(), et le releve de forme ci-dessous ne
// peut pas lever.
// =====================================================================

function texte(v) {
    if (v === null || v === undefined) return null;
    const s = String(v).trim();
    return s === '' ? null : s;
}

// Deballe un tableau d'un element. Colissimo enveloppe `status`, et rien
// ne garantit qu'il n'enveloppe pas autre chose demain.
function premier(v) {
    return Array.isArray(v) ? v[0] : v;
}

// Toujours une chaine, JAMAIS une exception. C'est le releve de forme qui
// a fait tomber le noeud le 22/08/2026 : JSON.stringify(undefined) rend
// undefined, et .slice() dessus leve. UN INSTRUMENT NE DOIT JAMAIS
// POUVOIR CASSER CE QU'IL MESURE.
function apercu(v, taille) {
    try {
        const s = JSON.stringify(v);
        return s === undefined ? 'absent' : s.slice(0, taille ?? 300);
    } catch (e) {
        return 'illisible';
    }
}

const TERMINAUX = {
    '104': 'hors plage client',
    '105': 'colis inconnu',
    '107': 'trop ancien (moins d un an)',
    '108': 'trop ancien (plus d un an)',
};

// 401/403 ne disent rien du colis : ils disent que NOTRE ACCES est casse.
// Les enregistrer colis par colis exclurait definitivement tout un lot le
// jour d'une panne d'authentification. Un echec bruyant qu'on repare vaut
// mieux qu'un classement muet.
const GLOBAUX = ['401', '403'];

function numeroDeStep(step, position) {
    for (const cle of ['no', 'id', 'step', 'stepNumber', 'numero']) {
        // `Number(null)` VAUT 0, ET Number.isInteger(0) EST VRAI. Sans ce
        // garde, un step depourvu de ces cinq champs se voyait attribuer
        // le numero 0, tous les steps valaient 0, aucun ne valait 5, et le
        // repli sur la position ci-dessous n'etait JAMAIS atteint.
        // Attrape par le banc d'essai du 22/08/2026, pas par la relecture.
        const brut = texte(premier(step?.[cle]));
        if (brut === null) continue;
        const n = Number(brut);
        if (Number.isInteger(n)) return n;
    }
    return position;
}

function dateDeStep(step) {
    return texte(premier(step?.date))
        ?? texte(premier(step?.stepDate))
        ?? texte(premier(step?.dateTime));
}

const entrees = $('Colis colissimo a verifier').all();
// L'IDENTITE PAR LE NUMERO RENDU, comme GLS le fait avec `requested`.
// C'est la seule methode qui ne peut pas se desaligner en silence :
// pairedItem peut manquer, la position peut glisser si un item se perd,
// mais un numero de colis rendu par l'API DESIGNE le colis.
const parNumero = new Map(
    entrees.map((e) => [String(e.json.numero_suivi), e.json])
);

const sortie = [];
let formeRelevee = false;

for (const [position, item] of $input.all().entries()) {
    const reponse = item.json ?? {};
    // *** TOUT CE QUI CONCERNE LE COLIS EST SOUS `parcel`. ***
    const parcel = premier(reponse.parcel) ?? {};

    // RELEVE DE FORME, UNE FOIS PAR EXECUTION, ET INCAPABLE DE LEVER.
    // Il remplace une soiree de deduction : la prochaine surprise se lira
    // dans les Executions au lieu de se deviner a partir d'un compteur
    // d'items tombe a zero. Le dernier step est dump ENTIER — c'est celui
    // qui porte la livraison, et ses noms de champs sont ce qu'il reste a
    // confirmer.
    if (!formeRelevee) {
        formeRelevee = true;
        const tousSteps = [parcel.step, parcel.steps, parcel.timeline]
            .find((v) => Array.isArray(v)) ?? [];
        console.log(
            'Forme Colissimo'
            + ' | racine : ' + Object.keys(reponse).join(', ')
            + ' | status : ' + apercu(premier(reponse.status), 120)
            + ' | parcel : ' + Object.keys(parcel).join(', ')
            + ' | nb steps : ' + tousSteps.length
            + ' | DERNIER step : ' + apercu(tousSteps[tousSteps.length - 1], 500)
            + ' | parcel.event : ' + apercu(premier(parcel.event), 200)
        );
    }

    // L'ORIGINE, EN TROIS TEMPS. Le numero rendu d'abord — il designe le
    // colis sans ambiguite. pairedItem ensuite. La position en dernier.
    const numeroRendu = texte(premier(parcel.parcelNumber))
                     ?? texte(premier(parcel.parcelNumberInternal));
    let colis = numeroRendu ? parNumero.get(numeroRendu) : null;
    if (!colis) {
        try {
            colis = $('Colis colissimo a verifier').itemMatching(item.pairedItem.item).json;
        } catch (e) {
            colis = entrees[position]?.json ?? null;
            if (colis) console.log('Origine par position ' + position
                                   + ' (' + colis.numero_suivi + ')');
        }
    }
    // SEUL CAS SANS EMISSION, et il est irreductible : sans commande_id il
    // n'y a rien a mettre a jour. Journalise.
    if (!colis || !colis.commande_id) {
        console.log('Origine introuvable pour l item ' + position
                    + ' — numero rendu : ' + (numeroRendu ?? 'aucun') + ' — ignore.');
        continue;
    }

    // « J'AI REGARDE » : le squelette commun a TOUTES les sorties. Une
    // reponse incomprise reste une reponse — c'est ce qui distingue
    // « interroge, pas encore arrive » de « jamais interroge », rend
    // l'ORDER BY sur verifie_le utile, et fait parler le temoin de quota.
    const vu = { commande_id: colis.commande_id, livre_le: null, code: null, erreur: null };

    const code = texte(premier(reponse.status)?.code) ?? texte(reponse.errorCode);

    if (code !== null && GLOBAUX.includes(code)) {
        throw new Error(
            'Colissimo repond ' + code + ' — acces refuse. Rien n a ete '
            + 'ecrit. Verifier le credential « Colissimo - suivi » et le '
            + 'contrat avant de relancer.'
        );
    }

    if (code !== null && TERMINAUX[code]) {
        console.log('Colissimo ' + code + ' (' + TERMINAUX[code] + ') pour '
                    + colis.numero_suivi + ' — ce colis ne sera plus interroge.');
        sortie.push({ json: { ...vu, erreur: code } });
        continue;
    }

    if (code !== '0') {
        console.log('Colissimo code inattendu (' + code + ') pour '
                    + colis.numero_suivi + ' — laisse en_cours, passage note.');
        sortie.push({ json: vu });
        continue;
    }

    // --- code 0 : reponse exploitable ---------------------------------
    // LES STEPS SONT SOUS `parcel`, jamais a la racine. Les trois noms
    // sont essayes parce que `step` est celui qu'on a mesure, et que deux
    // jours d'experience disent de ne pas parier sur un seul.
    const steps = [parcel.step, parcel.steps, parcel.timeline]
        .find((v) => Array.isArray(v)) ?? [];

    // LE CRITERE, ET SES TROIS CONDITIONS. Aucune n'est facultative.
    //   1. le step numero 5 PRECISEMENT — les steps 0 a 5 sont TOUS en
    //      STEP_STATUS_ACTIVE, « le dernier actif » ne veut rien dire ;
    //   2. STEP_STATUS_ACTIVE ;
    //   3. UNE DATE NON VIDE — les steps 0, 2, 3, 4 sont actifs SANS date,
    //      et sans date il n'y a rien a enregistrer de toute facon.
    const cinq = steps.find((s, i) => numeroDeStep(s, i) === 5);
    const actif = texte(premier(cinq?.status)) === 'STEP_STATUS_ACTIVE';
    const date = dateDeStep(cinq);

    if (!cinq || !actif || !date) {
        sortie.push({ json: vu });          // pas encore livre, passage note
        continue;
    }

    // POUR DEBOGUER, JAMAIS POUR DECIDER. C'est le step 5 qui a decide.
    const evenement = texte(premier(cinq?.event)?.code)
                   ?? texte(premier(parcel.event)?.code)
                   ?? texte(premier(cinq?.code));

    sortie.push({ json: {
        ...vu,
        // La date part en TEXTE BRUT : la conversion de fuseau se fait en
        // SQL. JavaScript l'interpreterait selon le fuseau du conteneur.
        livre_le: date,
        code: evenement,
    }});
}

return sortie;
```

### 2.5 — Postgres : « Ecrire la confirmation »

- **Execute a SQL query**, meme credential Postgres.
- **Query Parameters**, en Expression :

```
{{ $json.commande_id }}, {{ $json.livre_le }}, {{ $json.code }}, {{ $json.erreur }}
```

- Requete :

```sql
UPDATE commandes
   SET livre_confirme_le = CASE
           WHEN $2::text IS NOT NULL
           -- *** LE POINT LE PLUS FRAGILE DE TOUT LE CHANTIER. ***
           -- La date rendue par Colissimo N'A PAS DE FUSEAU
           -- (« 2026-08-18T15:03:09.994 »), contrairement a Chronopost et
           -- GLS. `::timestamp` la prend nue, `AT TIME ZONE 'Europe/Paris'`
           -- la DECLARE parisienne.
           -- NE JAMAIS ECRIRE `$2::timestamptz` : PostgreSQL completerait
           -- avec le fuseau de la SESSION — UTC dans un conteneur — et on
           -- enregistrerait deux heures de trop en ete. Demontre le
           -- 21/08/2026 : le controle 5 de la migration 011 rend
           -- 00:00:00 depuis une session Europe/Paris et 02:00:00 depuis
           -- une session UTC. La session de n8n n'est PAS celle de
           -- DBeaver.
           THEN $2::timestamp AT TIME ZONE 'Europe/Paris'
           ELSE livre_confirme_le
       END,
       livre_confirme_code   = COALESCE($3::text, livre_confirme_code),
       livre_confirme_erreur = $4::text,
       -- Pose a CHAQUE reponse exploitable, livraison ou non : c'est le
       -- signal « le rattrapage tourne encore ». Meme role et meme regle
       -- que colis.dernier_check_le.
       livre_confirme_verifie_le = now(),
       -- maj_le ne bouge QUE si une donnee metier change. Une
       -- interrogation qui ne trouve rien n'a rien modifie.
       maj_le = CASE WHEN $2::text IS NOT NULL THEN now() ELSE maj_le END
 WHERE id = $1
   -- LE GARDE-FOU, meme esprit que le `AND statut <> 'livre'` du polling :
   -- une confirmation n'est jamais reecrite. Sans lui, une reponse
   -- degradee pourrait effacer une livraison deja etablie, le colis
   -- reviendrait 'en_cours', et le noeud de taches recreerait une tache
   -- pour un client deja appele.
   AND livre_confirme_le IS NULL
RETURNING id, livre_confirme_le, livre_confirme_code, livre_confirme_erreur;
```

- Settings : **Retry On Fail** actif, **Max Tries** 3, **Wait** 2000,
  **On Error** *Continue (using error output)*.
  Ce noeud parle a PostgreSQL, en local, **sans quota** : un hoquet de
  connexion merite d'etre retente. Une requete Colissimo refusee, non.

**Enregistrer (Save), NE PAS activer.**

---

## Etape 3 — verifier, dans cet ordre

**3.1 — Le lot, a blanc.** Jouer le SELECT de l'etape 1 dans DBeaver.
**Ce qui doit t'arreter** : plus de quarante lignes le premier jour — le
plafond mordrait des le depart, ce qui voudrait dire que le delai de
5 jours est mal choisi.

**3.2 — UN SEUL COLIS, a la main.** Avant toute execution : le `curl` du
21/08/2026 sur un colis du lot. **Un appel consomme.** C'est le seul
moyen de voir la forme reelle de la reponse avant de demander a n8n de la
comprendre — et de confirmer les noms de champs laisses ouverts en 0.4.

**3.3 — Execute Workflow.** Compter : colis selectionnes → appels →
items compris → lignes ecrites. Le troisieme nombre peut etre inferieur
au deuxieme : un colis incomprehensible ne produit rien, et c'est voulu.

**3.4 — En base :**

```sql
SELECT cmd.id, cmd.numero_affiche, cmd.tracking,
       cmd.livre_confirme_le, cmd.livre_confirme_code,
       cmd.livre_confirme_erreur, cmd.livre_confirme_verifie_le,
       cmd.statut
  FROM commandes cmd
 WHERE cmd.livre_confirme_verifie_le IS NOT NULL
 ORDER BY cmd.livre_confirme_verifie_le DESC;
```

**Regarder l'HEURE de `livre_confirme_le`**, pas seulement la date. Sur
le colis 451238, elle doit valoir **15h03**, pas 17h03. Une heure decalee
de deux, c'est le `AT TIME ZONE` qui n'a pas ete pris.

**3.5 — LE CONTROLE QUI COMPTE : la vue a-t-elle bascule ?**

```sql
SELECT transporteur, etat, count(*) FROM vue_colis GROUP BY 1,2 ORDER BY 1,2;
```

Les colis confirmes doivent avoir quitte `colissimo / en_cours` pour
`colissimo / livre` — **sans que `commandes.statut` ait change**, il vaut
toujours `lpc_transit`. C'est tout l'objet de la migration 011.

**3.6 — L'idempotence.** Relancer **Execute Workflow** immediatement.
Les colis confirmes ne doivent **plus** ressortir du SELECT de l'etape 1,
et les colis en erreur non plus. **Le lot doit avoir diminue d'autant.**
S'il est identique, ni `livre_confirme_le` ni `livre_confirme_erreur`
n'ont ete ecrits, et le workflow tournerait en boucle : ne pas activer.

**3.7 — Activer.** Puis verifier le lendemain que les executions tombent
bien a **10h et 16h heure de Paris**.

---

## Etape 4 — surveiller

```sql
SELECT count(*) FILTER (WHERE livre_confirme_le IS NOT NULL)     AS rattrapes,
       count(*) FILTER (WHERE livre_confirme_erreur IS NOT NULL) AS abandonnes,
       max(livre_confirme_verifie_le)                            AS dernier_passage
  FROM commandes;
```

- `dernier_passage` a plus de douze heures un jour ouvre → le workflow
  est casse ou desactive.
- `abandonnes` qui monte vite → regarder les codes : un 104 massif
  voudrait dire que les colis ne sont pas affranchis sous le contrat
  846814, et tout ce workflow serait sans objet.
- `rattrapes` qui monte regulierement → **c'est la mesure du defaut du
  plugin LPC**. Si elle devient importante, le vrai sujet n'est plus le
  rattrapage : c'est le plugin.

---

## Etape 5 — le delai de transit, MESURE le 21/08/2026

Le seuil de l'etape 1 n'est pas un reglage a l'instinct. Sur
**25 livraisons Colissimo reelles** :

| | |
|---|---|
| mediane | 3 j 01:45 |
| **p90** | **4 j 02:44** |
| maximum | 6 j 04:29 |

**Le seuil de 5 jours est place juste au-dessus du p90.** Neuf colis sur
dix arrivent avant qu'on ne pense a demander.

**NE PAS L'ABAISSER.** La tentation vient quand le workflow rend zero
item plusieurs jours de suite et qu'on veut « voir s'il marche ». C'est
une fausse economie : a 3 jours on interrogerait la moitie des colis en
cours de route pour s'entendre repondre qu'il faut attendre — des appels
payes a un service sans quota documente, pour une information que le
webhook donnera gratuitement le lendemain. Et on n'apprendrait rien plus
vite : un colis qui arrive normalement n'a rien a rattraper.

**Zero item est le resultat NORMAL et souhaitable.** Il veut dire que le
plugin LPC fait son travail. C'est `rattrapes` a l'etape 4 qui mesure
son defaut, pas le nombre d'appels.

**Quand refaire la mesure** : si le transporteur change de contrat, si
les delais se degradent visiblement, ou apres une centaine de livraisons
de plus. La requete :

```sql
SELECT count(*)                                                          AS mesures,
       percentile_disc(0.5) WITHIN GROUP (ORDER BY livre_le - expedie_le) AS mediane,
       percentile_disc(0.9) WITHIN GROUP (ORDER BY livre_le - expedie_le) AS p90,
       max(livre_le - expedie_le)                                        AS maximum
  FROM vue_colis
 WHERE transporteur = 'colissimo' AND etat = 'livre'
   AND expedie_le IS NOT NULL AND livre_le IS NOT NULL;
```

**Attention en la rejouant** : `expedie_le` et `livre_le` sont recalcules
depuis `evenements_woo`, purge a 30 jours. La mesure ne porte donc que
sur le mois ecoule — ce qui est une bonne chose ici, les delais recents
etant les seuls pertinents, mais il faut le savoir avant de s'etonner que
`mesures` ne monte jamais beaucoup.

---

## Retour arriere

**Desactiver** : bascule **Active** → off. Les confirmations deja ecrites
restent, les colis concernes restent `livre`. Aucune perte.

**Annuler des confirmations faites par erreur** — par exemple si les noms
de champs se revelaient faux. **Workflow desactive**, dans DBeaver :

```sql
-- 1. REGARDER d'abord.
SELECT id, numero_affiche, livre_confirme_le, livre_confirme_code
  FROM commandes
 WHERE livre_confirme_le IS NOT NULL
   AND livre_confirme_verifie_le > 'AAAA-MM-JJ HH:MM';

-- 2. Puis, seulement si la liste est bien celle qu'on veut defaire :
UPDATE commandes
   SET livre_confirme_le = NULL, livre_confirme_code = NULL
 WHERE livre_confirme_le IS NOT NULL
   AND livre_confirme_verifie_le > 'AAAA-MM-JJ HH:MM';
```

> **Les taches deja creees ne se defont pas par cette requete.** Si le
> noeud de taches a tourne entre-temps, elles existent — et remettre les
> colis en `en_cours` les ferait recreer au prochain rattrapage. Les
> taches se traitent EN PREMIER, les colis ensuite. Meme regle que dans
> `n8n-colis-polling.md`.

**Remettre dans le lot un colis abandonne a tort** (un 105 qui se
revelerait transitoire) :

```sql
UPDATE commandes SET livre_confirme_erreur = NULL WHERE id = 'ID-COMMANDE';
```


---

## Correctif du 05/10/2026 — un colis par numero, toutes les commandes Colissimo (partie A)

**Le bug (prod, 457890 et 12 commandes du 30/09).** Le plugin LPC a cree
une seconde etiquette (6C21250383927, jamais remise a La Poste) et ne
suit plus qu'elle : la commande reste `completed`, jamais lpc_transit ni
lpc_delivered, alors que la premiere etiquette (6C21248068683) est livree.
Ce workflow ne prenait que les lpc_transit, et un seul numero
(commandes.tracking, le dernier) : il ne voyait rien. Le CRM affichait
« Retard expedition ».

**Ce qui change.** Migration 029 d'abord (`colis.transporteur` accepte
'colissimo', `colis.expedie_le`, vue_colis). Puis le workflow : UN COLIS
PAR NUMERO VU (meta `lpc_outward_parcel_number` de tout l'historique
evenements_woo + commandes.tracking), chaque ligne interrogee tant qu'elle
est en_cours, pour les commandes completed / lpc_transit / lpc_anomaly de
moins de 35 jours et posterieures a la mise en service (les lpc_delivered
ont leur ligne colis mais ne sont pas interrogees : la vue les dit
livrees). La ligne colis recoit le statut, le
dernier evenement, la date de livraison et LA DATE D'EXPEDITION REELLE
(premier evenement de la timeline). La commande est confirmee
(livre_confirme_le, comme avant) des qu'un de ses numeros est livre.
Un numero en 104/105/107/108 passe `clos` (dernier_code = le code) et
n'est plus interroge ; les autres numeros de la commande continuent.

**Les noeuds, dans l'ordre (le JSON du depot est a jour, import possible
tel quel apres rattachement du credential Postgres et du credential
« Colissimo - suivi ») :**

1. « Deux fois par jour 10h et 16h » — inchange.
2. **NOUVEAU** Postgres « Numeros Colissimo a connaitre » — Execute Query,
   option **Always Output Data = ON** (sinon un passage sans nouveau
   numero arrete le workflow). Requete :

```sql
-- CORRECTIF DU 05/10/2026 (partie A) : UN COLIS PAR NUMERO COLISSIMO VU.
-- Le plugin LPC reimprime parfois une etiquette et ne suit plus que la
-- derniere (457890 : 6C21248068683 livree, 6C21250383927 jamais remise a
-- La Poste, commande restee `completed`). On garde donc TOUS les numeros
-- vus — la meta lpc_outward_parcel_number de tout l'historique
-- evenements_woo, plus commandes.tracking — chacun sur sa ligne `colis`
-- (migration 029 : transporteur 'colissimo' accepte).
-- ON CONFLICT DO NOTHING : relancer ne cree jamais un doublon.
-- RETURNING : les Executions montrent ce qui a ete decouvert ; ce noeud
-- est en « Always Output Data » pour que la suite tourne meme a vide.
INSERT INTO colis (commande_id, transporteur, numero_suivi)
SELECT DISTINCT cmd.id, 'colissimo', n.numero
  FROM commandes cmd
  JOIN LATERAL (
      SELECT nullif(trim(jsonb_path_query_first(
                 e.payload,
                 '$.meta_data[*] ? (@.key == "lpc_outward_parcel_number").value'
             ) #>> '{}'), '') AS numero
        FROM evenements_woo e
       WHERE e.commande_woo = cmd.id
      UNION
      SELECT cmd.tracking
  ) n ON n.numero IS NOT NULL
 -- Les commandes Colissimo en cours de vie : expediees (completed, le
 -- statut que prend la commande a l'edition de l'etiquette), en transit,
 -- livrees selon le plugin (pour que la ligne colis existe et soit
 -- confirmee), en anomalie. 35 jours : au-dela evenements_woo est purge.
 WHERE cmd.statut IN ('completed', 'lpc_transit', 'lpc_delivered', 'lpc_anomaly')
   AND cmd.date_commande > now() - interval '35 days'
   -- LA BORNE DE MISE EN SERVICE (b, 05/10/2026), comme colis-decouverte :
   -- les commandes d'avant n'ont rien a rattraper (Terminee « non
   -- confirmé » depuis longtemps), inutile de les inserer puis de bruler
   -- un appel pour chacune. A remplacer a l'import, meme valeur que les
   -- autres workflows.
   AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
   -- UNE COMMANDE COLISSIMO, et rien d'autre : un numero LPC dans son
   -- historique, ou un mode de livraison Colissimo. Et jamais une
   -- commande qui a deja un colis Chronopost / GLS (commandes.tracking
   -- n'est rempli que par la branche Colissimo, mais on ne parie pas
   -- dessus : une ligne colis du mauvais transporteur serait pollee en
   -- vain pour toujours).
   AND (EXISTS (SELECT 1 FROM evenements_woo e2
                 WHERE e2.commande_woo = cmd.id
                   AND jsonb_path_exists(e2.payload,
                           '$.meta_data[*] ? (@.key == "lpc_outward_parcel_number")'))
        OR cmd.mode_livraison ILIKE '%colissimo%'
        OR cmd.transporteur ILIKE '%colissimo%')
   AND NOT EXISTS (SELECT 1 FROM colis c2
                    WHERE c2.commande_id = cmd.id AND c2.transporteur <> 'colissimo')
ON CONFLICT (commande_id, transporteur, numero_suivi) DO NOTHING
RETURNING id, commande_id, numero_suivi;
```

3. Postgres « Colis colissimo a verifier » — **Execute Once = ON**
   (une seule selection par passage). Requete REMPLACEE par :

```sql
-- CORRECTIF DU 05/10/2026 (partie A) : les LIGNES COLIS, pas la vue.
-- Chaque numero Colissimo connu (noeud precedent) est interroge tant que
-- sa ligne est en_cours — commande completed, lpc_transit, lpc_delivered
-- ou lpc_anomaly, de moins de 35 jours. `completed` sans lpc_* est
-- exactement le cas du plugin bloque sur une etiquette reimprimee.
-- Ce noeud est en « Execute Once » : une seule selection par passage,
-- quel que soit le nombre de lignes rendues par le noeud precedent.
SELECT c.id AS colis_id, c.commande_id, c.numero_suivi, cmd.statut AS statut_woo
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.transporteur = 'colissimo'
   AND c.statut = 'en_cours'
   -- PAS lpc_delivered (a, 05/10/2026) : quand le plugin dit livre, la vue
   -- le dit aussi (migration 029) et la tache de livraison la lit. Les
   -- interroger couterait un appel par livraison du mois et repousserait
   -- les vraies lignes derriere le plafond.
   AND cmd.statut IN ('completed', 'lpc_transit', 'lpc_anomaly')
   AND cmd.date_commande > now() - interval '35 days'
   -- La borne de mise en service (b), meme valeur que le noeud precedent.
   AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
   -- ON N'INTERROGE PAS UN COLIS FRAIS.
   -- lpc_transit : 5 jours apres l'expedition — valeur MESUREE le
   -- 21/08/2026 (p90 = 4 j 02:44), ne pas l'abaisser : le webhook
   -- lpc_delivered fera le travail gratuitement.
   -- completed sans lpc_* : 2 jours apres la commande — le plugin n'a pas
   -- bascule le statut a l'expedition, il ne basculera peut-etre jamais
   -- (etiquette reimprimee) ; attendre 5 jours, c'est 5 jours de fausse
   -- alerte « Retard expedition ».
   -- lpc_anomaly : tout de suite — le plugin a parle, on confirme la
   -- ligne colis et on apprend quel numero.
   AND (
        (cmd.statut = 'lpc_transit'
         AND COALESCE(c.expedie_le, cmd.date_commande) < now() - interval '5 days')
     OR (cmd.statut = 'completed'
         AND cmd.date_commande < now() - interval '2 days')
     OR cmd.statut = 'lpc_anomaly'
   )
 -- Jamais interroge d'abord, puis le plus anciennement verifie ; a egalite
 -- les commandes les plus RECENTES d'abord (c) : si le plafond mord, ce
 -- sont les vieilles qui attendent, pas celles que Jay regarde.
 ORDER BY c.dernier_check_le NULLS FIRST, cmd.date_commande DESC, c.id
 -- *** LE PLAFOND DUR. *** Une ligne = un appel. 40 x 2 passages = 80
 -- appels par jour au maximum absolu, quoi qu'il arrive en amont.
 LIMIT 40;
```

4. HTTP Request « Colissimo timelineCompany » — inchange (le corps lit
   `$json.numero_suivi`, qui existe toujours).
5. Code « Lire la timeline Colissimo » — REMPLACER TOUT le code par celui
   du JSON du depot (noeud du meme nom). Ce qui change : la sortie porte
   `colis_id`, `numero_suivi`, `expedie_le` (premier evenement de
   `parcel.event`), `dernier_le`, `label`, en plus de `livre_le`, `code`,
   `erreur`. Le critere de livraison (step 5 actif avec date) ne change
   pas. **A VERIFIER AU PREMIER PASSAGE** dans les Executions, releve de
   forme : que `parcel.event` est bien un tableau d'evenements avec
   `code` et `date` — c'est ce qui alimente expedie_le ; sinon ces champs
   restent null, rien ne casse, et on ajuste les noms de champs.
6. Postgres « Ecrire la confirmation » → renomme **« Ecrire le colis »**,
   Always Output Data = ON. Query Parameters :
   `{{ $json.colis_id }}, {{ $json.livre_le }}, {{ $json.expedie_le }}, {{ $json.dernier_le }}, {{ $json.code }}, {{ $json.label }}, {{ $json.erreur }}`
   Requete REMPLACEE par :

```sql
-- CORRECTIF DU 05/10/2026 : la LIGNE COLIS d'abord (un numero = une
-- ligne), la commande ensuite (noeud suivant).
--   $1 colis_id   $2 livre_le   $3 expedie_le   $4 dernier_le
--   $5 code       $6 label      $7 erreur
-- Les dates Colissimo N'ONT PAS DE FUSEAU (« 2026-08-18T15:03:09.994 ») :
-- `::timestamp AT TIME ZONE 'Europe/Paris'`, JAMAIS `::timestamptz`
-- (la session n8n est en UTC : deux heures de trop en ete).
UPDATE colis
   SET statut = CASE
           WHEN $2::text IS NOT NULL THEN 'livre'
           -- 104, 105, 107, 108 : ce colis ne repondra jamais. Clos, avec le
           -- code en dernier_code : plus jamais interroge, visible au survol.
           WHEN $7::text IS NOT NULL THEN 'clos'
           ELSE statut
       END,
       livre_le = CASE WHEN $2::text IS NOT NULL
                       THEN $2::timestamp AT TIME ZONE 'Europe/Paris'
                       ELSE livre_le END,
       -- Le premier scan, pose une fois, jamais reecrit.
       expedie_le = COALESCE(expedie_le,
                             CASE WHEN $3::text IS NOT NULL
                                  THEN $3::timestamp AT TIME ZONE 'Europe/Paris' END),
       dernier_evenement_le = CASE WHEN $4::text IS NOT NULL
                                   THEN $4::timestamp AT TIME ZONE 'Europe/Paris'
                                   ELSE dernier_evenement_le END,
       dernier_code  = COALESCE($7::text, $5::text, dernier_code),
       dernier_label = COALESCE(CASE WHEN $7::text IS NOT NULL THEN 'Colissimo : code ' || $7::text END,
                                $6::text, dernier_label),
       -- « J'ai regarde » : pose a chaque reponse, livraison ou non.
       dernier_check_le = now(),
       -- maj_le ne bouge que si une donnee metier change.
       maj_le = CASE WHEN $2::text IS NOT NULL OR $3::text IS NOT NULL OR $5::text IS NOT NULL OR $7::text IS NOT NULL
                     THEN now() ELSE maj_le END
 WHERE id = $1
   -- Une livraison n'est jamais reecrite, un colis clos n'est pas rouvert.
   AND statut = 'en_cours'
RETURNING id, commande_id, numero_suivi, statut, livre_le, expedie_le, dernier_code;
```

7. **NOUVEAU** Postgres « Confirmer la commande » — Execute Query,
   **Execute Once = ON**, Always Output Data = ON, branche a la suite de
   « Ecrire le colis ». Requete :

```sql
-- CORRECTIF DU 05/10/2026 : la commande est confirmee des qu'UN de ses
-- numeros est livre (le meilleur), quel que soit le statut Woo. Meme
-- colonne qu'avant (livre_confirme_le, migration 011) : le CRM, la vue
-- et la tache de livraison la lisent deja. Jamais reecrite.
-- Ce noeud est en « Execute Once » : une seule requete par passage, elle
-- balaie toutes les lignes livrees — y compris celles d'un passage
-- precedent dont la confirmation aurait manque.
UPDATE commandes cmd
   SET livre_confirme_le   = c.livre_le,
       livre_confirme_code = COALESCE(c.dernier_code, cmd.livre_confirme_code),
       livre_confirme_verifie_le = now(),
       maj_le = now()
  FROM (
      SELECT DISTINCT ON (commande_id) commande_id, livre_le, dernier_code
        FROM colis
       WHERE transporteur = 'colissimo' AND statut = 'livre' AND livre_le IS NOT NULL
       ORDER BY commande_id, livre_le
  ) c
 WHERE cmd.id = c.commande_id
   AND cmd.livre_confirme_le IS NULL
RETURNING cmd.id, cmd.numero_affiche, cmd.livre_confirme_le;
```

**Verifier, dans cet ordre.** (a) Migration 029 appliquee
(`db/etat-migrations.sql` : 029 appliquee = true). (b) Importer / modifier
le workflow, lancer a la main : « Numeros Colissimo a connaitre » rend une
ligne par numero nouveau (457890 : deux). (c) « Colis colissimo a
verifier » rend les lignes en_cours des commandes completed de plus de
2 jours — les 12 du 30/09 y sont, chacune avec ses numeros. (d) Apres
« Ecrire le colis » : `SELECT numero_suivi, statut, dernier_code,
expedie_le, livre_le FROM colis WHERE commande_id = '457890';` → une ligne
livre, une ligne clos (105) ou en_cours. (e) « Confirmer la commande » :
457890 a livre_confirme_le. (f) CRM : 457890 est Terminee, hors de
Transporteur, le journal n'a rien a dire. (g) La tache d'appel de
livraison part au passage suivant du workflow tache-livraison (vue_colis
etat livre).

**Ajustements du 05/10/2026 au soir (valides par Karol) :** (a) les
lpc_delivered ne sont plus interrogees — la vue (029) les dit livrees des
que le plugin le dit ; (b) borne de mise en service dans les deux noeuds ;
(c) tri par commande la plus recente a egalite de dernier_check_le. Sur le
releve du 05/10 (36 commandes, 50 numeros), le premier passage fait 35
appels au lieu de 40 + 10, et aucune commande d'avant le 24/09.

**Cout.** Le nouveau noeud 2 est une requete locale. Le noeud 3 garde le
plafond de 40 lignes par passage (80 appels Colissimo par jour au plus).
En regime etabli, les lignes lpc_delivered se confirment au premier
passage et sortent.

---

## Correctif du 05/10/2026 au soir — point de retrait : livre = RETIRE, le depot se lit dans la timeline (partie B, migration 031)

**L'erreur corrigee.** La partie B supposait que, sur une commande point
relais, « livre » (step 5, webhook lpc_delivered) etait le depot au
relais. Karol l'a verifie sur trois colis relais reels (laposte.fr) :
c'est le RETRAIT par le client (« Votre Colissimo a ete retire »). Le
depot est un evenement distinct, plus tot : « Votre Colissimo vous attend
dans votre point de retrait » (CG037244638FR : au relais 10:41, retire
13:27, webhook lpc_delivered 14:33 ; CG037247308FR : 14:19 / 15:16 /
16:33 ; 9M01446530427 : 09:15 / 17:15 / 17:48). Delai de garde : 5 j en
consigne Pickup, 14 j en relais commercant.

**Ce qui change.** Migration 031 d'abord (`colis.relais_depuis`,
vue_colis). Puis ce workflow, trois noeuds :
- noeud 3 « Colis colissimo a verifier » : un colis lpc_transit d'une
  commande POINT RELAIS est interroge des 2 jours (c'est la seule facon de
  connaitre la date du depot : le plugin ne la dit pas), puis A CHAQUE
  PASSAGE tant qu'il est au relais et pas retire (`relais_depuis` pose,
  `retire_le` vide, ligne en_cours, commande pas lpc_delivered). Domicile :
  5 jours, inchange. Les colis au relais passent en tete de l'ORDER BY
  (sinon, interroges au passage precedent, ils seraient derniers derriere
  le plafond). La commande point relais se reconnait par la meta LPC
  `lpc_forced_shipping_address_on_relay` (27 677 occurrences le 05/10) ou
  le libelle « relais » — meme test que vue_colis.
- noeud 5 « Lire la timeline Colissimo » : sort `relais_le`, la date de
  l'evenement « vous attend dans votre point de retrait » (PREMIERE
  occurrence). Reconnu par le LIBELLE (sans accents ni casse : « point de
  retrait », ou « vous attend » + « retrait ») ou par le code `MD2`.
  **Les codes viennent de la documentation publique du WS de suivi, de
  memoire, pas d'une reponse reelle** : le releve du 22/08 ne gardait que
  le premier evenement. Le releve de forme affiche donc maintenant TOUS
  les evenements (code | date | libelle) : au premier passage sur un colis
  relais, lire les Executions et completer `CODES_RELAIS` si le code reel
  n'est pas MD2 (le libelle fait le travail en attendant). Le critere de
  livraison (step 5 actif avec date) ne change pas : c'est le retrait.
- noeud 6 « Ecrire le colis » : `$8 relais_le` → `relais_depuis`, pose une
  fois, jamais reecrit.

**Noeud 3 — requete REMPLACEE par :**

```sql
-- CORRECTIF DU 05/10/2026 (partie A) : les LIGNES COLIS, pas la vue.
-- Chaque numero Colissimo connu (noeud precedent) est interroge tant que
-- sa ligne est en_cours — commande completed, lpc_transit ou
-- lpc_anomaly, de moins de 35 jours. `completed` sans lpc_* est
-- exactement le cas du plugin bloque sur une etiquette reimprimee.
-- Ce noeud est en « Execute Once » : une seule selection par passage,
-- quel que soit le nombre de lignes rendues par le noeud precedent.
SELECT c.id AS colis_id, c.commande_id, c.numero_suivi, cmd.statut AS statut_woo
  FROM colis c
  JOIN commandes cmd ON cmd.id = c.commande_id
  -- POINT RELAIS (031, 05/10/2026 au soir) : la meta LPC
  -- lpc_forced_shipping_address_on_relay (posee par le plugin quand le
  -- client a choisi un point de retrait), ou le libelle « relais » du mode
  -- de livraison. Meme test que vue_colis.
  CROSS JOIN LATERAL (
      SELECT (cmd.mode_livraison ILIKE '%relais%'
              OR EXISTS (SELECT 1 FROM evenements_woo e
                          WHERE e.commande_woo = cmd.id
                            AND COALESCE(lower(trim(jsonb_path_query_first(e.payload,
                                    '$.meta_data[*] ? (@.key == "lpc_forced_shipping_address_on_relay").value') #>> '{}')), '')
                                NOT IN ('', '0', 'false', 'no', 'null'))) AS relais
  ) r
 WHERE c.transporteur = 'colissimo'
   AND c.statut = 'en_cours'
   -- PAS lpc_delivered (a, 05/10/2026) : quand le plugin dit livre, la vue
   -- le dit aussi (migrations 029 / 031 : chez Colissimo, livre EST le
   -- retrait, meme en point relais) et la tache de livraison la lit. Les
   -- interroger couterait un appel par livraison du mois et repousserait
   -- les vraies lignes derriere le plafond.
   AND cmd.statut IN ('completed', 'lpc_transit', 'lpc_anomaly')
   AND cmd.date_commande > now() - interval '35 days'
   -- La borne de mise en service (b), meme valeur que le noeud precedent.
   AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
   AND (
        -- AU POINT DE RETRAIT ET PAS RETIRE (031) : A CHAQUE PASSAGE, pour
        -- attraper le retrait (step 5 de la timeline). Le webhook
        -- lpc_delivered le dira aussi, mais pas si le plugin suit une
        -- autre etiquette. S'arrete au retrait (ligne livre, commande
        -- lpc_delivered, ou clic « Retiré » de Jay), ou a la purge 35 j.
        (c.relais_depuis IS NOT NULL AND c.retire_le IS NULL)
     -- ON N'INTERROGE PAS UN COLIS FRAIS.
     -- lpc_transit, POINT RELAIS : 2 jours apres l'expedition (031) — c'est
     -- la seule facon de connaitre la date du depot au relais (l'evenement
     -- « vous attend dans votre point de retrait »), le plugin ne la dit
     -- pas. Puis a chaque passage (ligne ci-dessus).
     OR (cmd.statut = 'lpc_transit' AND r.relais
         AND COALESCE(c.expedie_le, cmd.date_commande) < now() - interval '2 days')
     -- lpc_transit, DOMICILE : 5 jours apres l'expedition — valeur MESUREE
     -- le 21/08/2026 (p90 = 4 j 02:44), ne pas l'abaisser : le webhook
     -- lpc_delivered fera le travail gratuitement.
     OR (cmd.statut = 'lpc_transit' AND NOT r.relais
         AND COALESCE(c.expedie_le, cmd.date_commande) < now() - interval '5 days')
     -- completed sans lpc_* : 2 jours apres la commande — le plugin n'a pas
     -- bascule le statut a l'expedition, il ne basculera peut-etre jamais
     -- (etiquette reimprimee) ; attendre 5 jours, c'est 5 jours de fausse
     -- alerte « Retard expedition ».
     OR (cmd.statut = 'completed'
         AND cmd.date_commande < now() - interval '2 days')
     -- lpc_anomaly : tout de suite — le plugin a parle, on confirme la
     -- ligne colis et on apprend quel numero.
     OR cmd.statut = 'lpc_anomaly'
   )
 -- Les colis au relais d'abord (ils ont ete interroges au passage
 -- precedent, l'ordre par dernier_check_le les mettrait derniers) ; puis
 -- jamais interroge, puis le plus anciennement verifie ; a egalite les
 -- commandes les plus RECENTES d'abord (c) : si le plafond mord, ce sont
 -- les vieilles qui attendent, pas celles que Jay regarde.
 ORDER BY (c.relais_depuis IS NOT NULL AND c.retire_le IS NULL) DESC,
          c.dernier_check_le NULLS FIRST, cmd.date_commande DESC, c.id
 -- *** LE PLAFOND DUR. *** Une ligne = un appel. 40 x 2 passages = 80
 -- appels par jour au maximum absolu, quoi qu'il arrive en amont.
 LIMIT 40;
```

**Noeud 5 — REMPLACER TOUT le code par celui du JSON du depot** (noeud du
meme nom). L'ajout, pour lecture :

```js
    // LE DEPOT AU POINT DE RETRAIT (031). L'evenement « Votre Colissimo
    // vous attend dans votre point de retrait » : reconnu par son LIBELLE
    // (sans accents ni casse : « point de retrait », ou « vous attend »
    // + « retrait »), et par son CODE si c'est l'un de ceux-ci.
    // *** HONNETEMENT : les codes viennent de la documentation publique
    // du WS de suivi Colissimo, de memoire, pas d'une reponse reelle (le
    // releve du 22/08 ne gardait que le premier evenement). MD2 = « mis a
    // disposition dans le point de retrait ». Le libelle est le filet. Le
    // releve de forme ci-dessus affiche desormais TOUS les evenements
    // (code | date | libelle) : au premier passage sur un colis relais,
    // lire les Executions et completer CODES_RELAIS si besoin. ***
    // La PREMIERE occurrence (la plus ancienne) fait foi : un colis peut
    // etre re-avise.
    const CODES_RELAIS = ['MD2'];
    const sansAccents = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const ditRelais = (ev) => {
        const c = codeEv(ev);
        if (c !== null && CODES_RELAIS.includes(c.toUpperCase())) return true;
        const l = sansAccents(labelEv(ev));
        return l.includes('point de retrait') || (l.includes('vous attend') && l.includes('retrait'));
    };
    const datesRelais = evenements.filter(ditRelais).map(dateEv).filter(Boolean).sort();
    vu.relais_le = datesRelais[0] ?? null;
```

**Noeud 6 — Query Parameters :**
`={{ $json.colis_id }}, {{ $json.livre_le }}, {{ $json.expedie_le }}, {{ $json.dernier_le }}, {{ $json.code }}, {{ $json.label }}, {{ $json.erreur }}, {{ $json.relais_le }}`
Requete REMPLACEE par :

```sql
-- CORRECTIF DU 05/10/2026 : la LIGNE COLIS d'abord (un numero = une
-- ligne), la commande ensuite (noeud suivant).
--   $1 colis_id   $2 livre_le   $3 expedie_le   $4 dernier_le
--   $5 code       $6 label      $7 erreur       $8 relais_le (031)
-- Les dates Colissimo N'ONT PAS DE FUSEAU (« 2026-08-18T15:03:09.994 ») :
-- `::timestamp AT TIME ZONE 'Europe/Paris'`, JAMAIS `::timestamptz`
-- (la session n8n est en UTC : deux heures de trop en ete).
UPDATE colis
   SET statut = CASE
           WHEN $2::text IS NOT NULL THEN 'livre'
           -- 104, 105, 107, 108 : ce colis ne repondra jamais. Clos, avec le
           -- code en dernier_code : plus jamais interroge, visible au survol.
           WHEN $7::text IS NOT NULL THEN 'clos'
           ELSE statut
       END,
       livre_le = CASE WHEN $2::text IS NOT NULL
                       THEN $2::timestamp AT TIME ZONE 'Europe/Paris'
                       ELSE livre_le END,
       -- Le premier scan, pose une fois, jamais reecrit.
       expedie_le = COALESCE(expedie_le,
                             CASE WHEN $3::text IS NOT NULL
                                  THEN $3::timestamp AT TIME ZONE 'Europe/Paris' END),
       dernier_evenement_le = CASE WHEN $4::text IS NOT NULL
                                   THEN $4::timestamp AT TIME ZONE 'Europe/Paris'
                                   ELSE dernier_evenement_le END,
       -- Le depot au point de retrait (031), pose une fois, jamais reecrit.
       -- La vue en fait l'etat 'relais' tant que le colis n'est pas livre
       -- (= retire, chez Colissimo).
       relais_depuis = COALESCE(relais_depuis,
                                CASE WHEN $8::text IS NOT NULL
                                     THEN $8::timestamp AT TIME ZONE 'Europe/Paris' END),
       dernier_code  = COALESCE($7::text, $5::text, dernier_code),
       dernier_label = COALESCE(CASE WHEN $7::text IS NOT NULL THEN 'Colissimo : code ' || $7::text END,
                                $6::text, dernier_label),
       -- « J'ai regarde » : pose a chaque reponse, livraison ou non.
       dernier_check_le = now(),
       -- maj_le ne bouge que si une donnee metier change.
       maj_le = CASE WHEN $2::text IS NOT NULL OR $3::text IS NOT NULL OR $5::text IS NOT NULL OR $7::text IS NOT NULL
                       OR ($8::text IS NOT NULL AND relais_depuis IS NULL)
                     THEN now() ELSE maj_le END
 WHERE id = $1
   -- Une livraison n'est jamais reecrite, un colis clos n'est pas rouvert.
   AND statut = 'en_cours'
RETURNING id, commande_id, numero_suivi, statut, livre_le, expedie_le, relais_depuis, dernier_code;
```

**Cout.** Sur le releve du 05/10 (36 commandes Colissimo en 11 jours, soit
3 a 4 par jour ; les commandes relais sont environ un quart des
evenements LPC, donc environ un colis relais par jour), un colis relais
coute 2 appels par jour entre son 2e jour et son retrait — 2 a 6 appels
par colis, soit **de l'ordre de 2 a 6 appels de plus par jour**, et un
regime etabli autour de 10 a 15 appels par jour tous cas confondus.
Plafond inchange : 40 lignes par passage, 80 appels par jour. Un colis
jamais retire est interroge jusqu'a la purge (35 j) : 70 appels au pire,
etales.

**Verifier.** Un colis relais frais : `SELECT numero_suivi, statut,
relais_depuis, livre_le, dernier_label FROM colis WHERE commande_id =
'…';` → `relais_depuis` pose au passage qui suit le depot, `statut`
en_cours ; `vue_colis.etat` = `relais`, CRM « Envoyée · Au relais · X j ».
Au retrait : webhook lpc_delivered (ou step 5 au passage suivant) →
`livre`, `retire_le` = la date du retrait, Terminee, appel de bienvenue.

---

## Correctif du 25/10/2026 — colis au relais : 20 places sur 40 au plus, plus aucun appel 16 jours apres le depot

**Les deux trous.** Le correctif du 05/10 au soir met les colis au relais
non retires EN TETE de la selection, a chaque passage, sans limite ni fin
avant la purge a 35 jours :

- **la famine** : avec 40 colis en attente de retrait, ils prennent les 40
  places et plus rien d'autre n'est verifie — ni les `completed` bloques
  (etiquette reimprimee), ni les `lpc_transit` domicile, ni les
  anomalies. Mesure sur un jeu d'essai (PGlite, 30 colis au relais + 30
  `completed`) : l'ancienne requete rend 30 relais + 10 autres ;
- **les appels pour rien** : Colissimo renvoie le colis a l'expediteur a
  14 jours de garde. Un colis jamais retire etait pourtant interroge
  jusqu'a la purge (35 j), deux fois par jour.

**Ce qui change — noeud 3 « Colis colissimo a verifier » seulement.**

- (d) **20 places au plus sur 40** pour les colis en attente de retrait
  (`relais_depuis` pose, `retire_le` vide). Les autres prennent le reste,
  et les 40 si aucun colis n'attend. Au-dela de 20 colis au relais, ils
  tournent : le moins recemment verifie d'abord (`row_number()` par
  groupe, dans l'ordre de passage habituel).
- (e) **Plus aucun appel 16 jours apres `relais_depuis`**, quelle que soit
  la branche qui aurait retenu le colis (`completed`, `lpc_anomaly`
  compris) : 14 jours de garde + 2 jours de marge pour un retrait du
  dernier jour. La vue dit deja « non confirmé » a 14 j
  (`JOURS_RELAIS_NON_CONFIRME`, `config-metier.js`) ; le 16 est ecrit en
  dur ici, n8n ne lit pas ce fichier.
- Les colonnes rendues ne changent pas (`colis_id, commande_id,
  numero_suivi, statut_woo`) : les noeuds 4 a 7 ne bougent pas.

**Ce qui ne change pas.** Un colis relais **avant** son depot connu
(`relais_depuis` vide, `lpc_transit`, des 2 jours) n'est pas dans le
groupe plafonne : il compte avec les autres. Un colis clique « Retiré »
mais encore `lpc_transit` reste interroge par la branche « lpc_transit
point relais » jusqu'au webhook `lpc_delivered` ou au 16e jour — c'etait
deja le cas, ce correctif ne l'aggrave pas.

**Cout.** Un colis jamais retire coute desormais 2 appels par jour du 2e
jour apres l'expedition au 16e jour apres le depot, soit une trentaine
d'appels au pire, au lieu de 70. Plafond dur inchange : 40 lignes par
passage, 80 appels par jour.

**Noeud 3 — requete REMPLACEE par** (meme reglage « Execute Once », meme
borne `DATE-DE-MISE-EN-SERVICE` a substituer) :

```sql
-- CORRECTIF DU 05/10/2026 (partie A) : les LIGNES COLIS, pas la vue.
-- Chaque numero Colissimo connu (noeud precedent) est interroge tant que
-- sa ligne est en_cours — commande completed, lpc_transit ou
-- lpc_anomaly, de moins de 35 jours. `completed` sans lpc_* est
-- exactement le cas du plugin bloque sur une etiquette reimprimee.
-- Ce noeud est en « Execute Once » : une seule selection par passage,
-- quel que soit le nombre de lignes rendues par le noeud precedent.
--
-- CORRECTIF DU 25/10/2026 — DEUX GARDE-FOUS SUR LES COLIS AU RELAIS :
--   (d) 20 PLACES SUR 40 AU PLUS pour les colis en attente de retrait
--       (relais_depuis pose, retire_le vide), interroges a chaque passage :
--       sans plafond propre, une vingtaine de colis non retires suffisait a
--       affamer les autres verifications (completed bloques, lpc_transit
--       domicile, anomalies). Au-dela de 20, ils tournent : le moins
--       recemment verifie d'abord.
--   (e) PLUS AUCUN APPEL 16 JOURS APRES relais_depuis : Colissimo renvoie
--       le colis a l'expediteur a 14 jours de garde, il n'y a plus de
--       retrait a attraper. La vue dit deja « non confirmé » a 14 j
--       (JOURS_RELAIS_NON_CONFIRME) ; 16 = 14 + 2 jours de marge pour un
--       retrait du dernier jour. Ce garde-fou vaut pour TOUTES les
--       branches ci-dessous (completed, lpc_anomaly compris).
WITH candidats AS (
    SELECT c.id AS colis_id, c.commande_id, c.numero_suivi, cmd.statut AS statut_woo,
           -- EN ATTENTE DE RETRAIT : le groupe plafonne a 20 (d).
           (c.relais_depuis IS NOT NULL AND c.retire_le IS NULL) AS attente_retrait,
           c.dernier_check_le, cmd.date_commande
      FROM colis c
      JOIN commandes cmd ON cmd.id = c.commande_id
      -- POINT RELAIS (031, 05/10/2026 au soir) : la meta LPC
      -- lpc_forced_shipping_address_on_relay (posee par le plugin quand le
      -- client a choisi un point de retrait), ou le libelle « relais » du mode
      -- de livraison. Meme test que vue_colis.
      CROSS JOIN LATERAL (
          SELECT (cmd.mode_livraison ILIKE '%relais%'
                  OR EXISTS (SELECT 1 FROM evenements_woo e
                              WHERE e.commande_woo = cmd.id
                                AND COALESCE(lower(trim(jsonb_path_query_first(e.payload,
                                        '$.meta_data[*] ? (@.key == "lpc_forced_shipping_address_on_relay").value') #>> '{}')), '')
                                    NOT IN ('', '0', 'false', 'no', 'null'))) AS relais
      ) r
     WHERE c.transporteur = 'colissimo'
       AND c.statut = 'en_cours'
       -- PAS lpc_delivered (a, 05/10/2026) : quand le plugin dit livre, la vue
       -- le dit aussi (migrations 029 / 031 : chez Colissimo, livre EST le
       -- retrait, meme en point relais) et la tache de livraison la lit. Les
       -- interroger couterait un appel par livraison du mois et repousserait
       -- les vraies lignes derriere le plafond.
       AND cmd.statut IN ('completed', 'lpc_transit', 'lpc_anomaly')
       AND cmd.date_commande > now() - interval '35 days'
       -- La borne de mise en service (b), meme valeur que le noeud precedent.
       AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
       -- (e) 16 JOURS APRES LE DEPOT AU RELAIS, PLUS JAMAIS : le colis est
       -- reparti chez l'expediteur (garde de 14 j). Toutes branches.
       AND (c.relais_depuis IS NULL OR c.relais_depuis > now() - interval '16 days')
       AND (
            -- AU POINT DE RETRAIT ET PAS RETIRE (031) : A CHAQUE PASSAGE, pour
            -- attraper le retrait (step 5 de la timeline). Le webhook
            -- lpc_delivered le dira aussi, mais pas si le plugin suit une
            -- autre etiquette. S'arrete au retrait (ligne livre, commande
            -- lpc_delivered, ou clic « Retiré » de Jay), ou 16 jours apres le
            -- depot (e).
            (c.relais_depuis IS NOT NULL AND c.retire_le IS NULL)
         -- ON N'INTERROGE PAS UN COLIS FRAIS.
         -- lpc_transit, POINT RELAIS : 2 jours apres l'expedition (031) — c'est
         -- la seule facon de connaitre la date du depot au relais (l'evenement
         -- « vous attend dans votre point de retrait »), le plugin ne la dit
         -- pas. Puis a chaque passage (ligne ci-dessus).
         OR (cmd.statut = 'lpc_transit' AND r.relais
             AND COALESCE(c.expedie_le, cmd.date_commande) < now() - interval '2 days')
         -- lpc_transit, DOMICILE : 5 jours apres l'expedition — valeur MESUREE
         -- le 21/08/2026 (p90 = 4 j 02:44), ne pas l'abaisser : le webhook
         -- lpc_delivered fera le travail gratuitement.
         OR (cmd.statut = 'lpc_transit' AND NOT r.relais
             AND COALESCE(c.expedie_le, cmd.date_commande) < now() - interval '5 days')
         -- completed sans lpc_* : 2 jours apres la commande — le plugin n'a pas
         -- bascule le statut a l'expedition, il ne basculera peut-etre jamais
         -- (etiquette reimprimee) ; attendre 5 jours, c'est 5 jours de fausse
         -- alerte « Retard expedition ».
         OR (cmd.statut = 'completed'
             AND cmd.date_commande < now() - interval '2 days')
         -- lpc_anomaly : tout de suite — le plugin a parle, on confirme la
         -- ligne colis et on apprend quel numero.
         OR cmd.statut = 'lpc_anomaly'
       )
), ranges AS (
    -- Le rang DANS SON GROUPE (en attente de retrait / le reste), dans
    -- l'ordre de passage : jamais interroge, puis le plus anciennement
    -- verifie ; a egalite les commandes les plus RECENTES d'abord (c).
    SELECT k.*,
           row_number() OVER (PARTITION BY k.attente_retrait
                              ORDER BY k.dernier_check_le NULLS FIRST, k.date_commande DESC, k.colis_id) AS rang
      FROM candidats k
)
SELECT colis_id, commande_id, numero_suivi, statut_woo
  FROM ranges
 -- (d) *** 20 PLACES AU PLUS POUR LES COLIS EN ATTENTE DE RETRAIT. *** Les
 -- autres prennent le reste — et les 40 si aucun colis n'attend au relais.
 WHERE NOT attente_retrait OR rang <= 20
 -- Les colis au relais d'abord (ils ont ete interroges au passage
 -- precedent, l'ordre par dernier_check_le les mettrait derniers) — leurs
 -- 20 places au plus sont deja comptees au-dessus ; puis le reste, dans
 -- l'ordre de son rang.
 ORDER BY attente_retrait DESC, rang
 -- *** LE PLAFOND DUR. *** Une ligne = un appel. 40 x 2 passages = 80
 -- appels par jour au maximum absolu, quoi qu'il arrive en amont.
 LIMIT 40;
```

**Verifier, avant d'activer.** (a) Jouer le SELECT dans DBeaver (borne
substituee) et compter : `count(*) FILTER (WHERE relais_depuis IS NOT
NULL AND retire_le IS NULL)` sur les `colis_id` rendus ne depasse jamais
20. (b) Aucun colis rendu n'a un `relais_depuis` de plus de 16 jours :

```
SELECT c.numero_suivi, c.relais_depuis
  FROM colis c
 WHERE c.id IN (/* les colis_id rendus */)
   AND c.relais_depuis <= now() - interval '16 days';   -- 0 ligne
```

(c) Executer une fois le workflow a la main et lire le nombre d'items du
noeud 3.

---

## Correctif du 25/10/2026 au soir — le depot au relais : code AARREL, libelle dans labelLong

**Le releve reel** (Karol, `timelineCompany` sur le colis relais de la
commande 457916) a montre que le depot au point de retrait n'etait
JAMAIS lu :

| Champ | Reel | Ce que le code lisait |
|---|---|---|
| code du depot | `AARREL` (« Votre Colissimo vous attend dans votre point de retrait... », 2026-10-05T16:16) | `MD2`, suppose de memoire |
| code du retrait | `LIVCFM` (« Votre colis est livre. », 2026-10-07T18:28) | — (le step 5 decide, inchange) |
| libelle | `event[].labelLong` | `label`, `eventLabel`, `message` : `label` est toujours null |
| point de retrait | `parcel.removalPoint` : objet pour un envoi relais, null sinon | non lu |

Autres codes vus : PCHMQT, DEPSIO, PCHTRI, PCHIND, AARCFM, PRELIV. Les
dates sans fuseau sont l'heure de Paris (18:28 = 18:28 La Poste) : le
`AT TIME ZONE 'Europe/Paris'` des requetes est juste. Consequence :
`relais_depuis` n'a jamais ete pose, et `dernier_label` est reste vide.

**Ce qui change, trois noeuds.**

- **Noeud 5 « Lire la timeline Colissimo »** — le code ENTIER est celui du
  JSON du depot (noeud du meme nom) :
  - libelle = `labelLong`, puis `label`, `eventLabel`, `message` en repli ;
  - `CODES_RELAIS = ['AARREL', 'MD2']`. Le CODE decide ; le libelle n'est
    un filet que si AUCUN evenement ne porte un de ces codes, et il exige
    « vous attend » ET « retrait » (depuis qu'on lit labelLong, « point de
    retrait » seul attraperait PRELIV, « sera livre dans votre point de
    retrait ») ;
  - `relais_le` = date du PREMIER depot, calculee a chaque reponse, colis
    retire compris (LIVCFM en dernier) ;
  - le dernier evenement est choisi PAR SA DATE, plus par sa position :
    l'ordre du tableau n'est pas documente ;
  - `parcel.removalPoint` sert de TEMOIN (il ne date rien) : un envoi en
    point de retrait que Colissimo dit au relais ou retire (step 4 ou 5
    actif) sans depot reconnu est ecrit dans le journal de l'execution,
    avec ses codes — c'est la que se lirait un nouveau code de depot.
- **Noeud 6 « Ecrire le colis »** — deux changements :
  - **Query Parameters EN TABLEAU** (obligatoire en meme temps que le
    noeud 5) : `$6` porte maintenant labelLong, qui peut contenir une
    virgule ; la forme « a, b, c » le couperait et decalerait tous les
    parametres (meme piege que le libelle NA de Chronopost, voir
    infra/n8n-colis-polling.md, C.2) ;
  - un colis DEJA `livre` sans `relais_depuis` le recoit ; sur une telle
    ligne seuls `relais_depuis`, le dernier evenement et
    `dernier_check_le` bougent — ni statut, ni `livre_le`, jamais un code
    d'erreur. `dernier_label` n'est plus jamais NULL apres un passage
    (`(relu sans libellé)` si la reponse n'en a pas).
- **Noeud 3 « Colis colissimo a verifier »** — branche (f) : les colis
  relais retires AVANT ce correctif (`livre`, ou restes `en_cours` d'une
  commande passee `lpc_delivered`), sans `relais_depuis`, sont relus UNE
  fois. `dernier_label IS NULL` les designe exactement : le nouveau code
  ecrit labelLong. Commandes de moins de 35 jours ; ils comptent dans « le
  reste », pas dans les 20 places des colis en attente de retrait.

**Ce qui ne change pas.** Le critere de livraison (step 5 actif avec
date), les deux autres noeuds Postgres, le noeud HTTP.

**Noeud 6 — Query Parameters, en Expression :**

```
{{ [ $json.colis_id, $json.livre_le, $json.expedie_le, $json.dernier_le, $json.code, $json.label, $json.erreur, $json.relais_le ] }}
```

**Noeud 6 — requete REMPLACEE par :**

```sql
-- CORRECTIF DU 05/10/2026 : la LIGNE COLIS d'abord (un numero = une
-- ligne), la commande ensuite (noeud suivant).
--   $1 colis_id   $2 livre_le   $3 expedie_le   $4 dernier_le
--   $5 code       $6 label      $7 erreur       $8 relais_le (031)
-- Query Parameters EN TABLEAU (25/10/2026) : $6 porte desormais labelLong,
-- qui peut contenir une virgule ; la forme « a, b, c » le couperait et
-- decalerait tous les parametres.
-- Les dates Colissimo N'ONT PAS DE FUSEAU (« 2026-08-18T15:03:09.994 ») :
-- `::timestamp AT TIME ZONE 'Europe/Paris'`, JAMAIS `::timestamptz`
-- (la session n8n est en UTC : deux heures de trop en ete).
--
-- CORRECTIF DU 25/10/2026 : UN COLIS DEJA 'livre' (retire) RECOIT SON
-- relais_depuis s'il ne l'a pas — avant ce jour, le code de depot AARREL
-- n'etait pas reconnu. Sur une telle ligne, SEULS relais_depuis, le
-- dernier evenement (code, libelle, date — jamais un code d'erreur) et
-- dernier_check_le bougent : ni statut, ni livre_le. `statut` ci-dessous
-- est la valeur AVANT l'UPDATE.
UPDATE colis
   SET statut = CASE
           WHEN statut <> 'en_cours' THEN statut
           WHEN $2::text IS NOT NULL THEN 'livre'
           -- 104, 105, 107, 108 : ce colis ne repondra jamais. Clos, avec le
           -- code en dernier_code : plus jamais interroge, visible au survol.
           WHEN $7::text IS NOT NULL THEN 'clos'
           ELSE statut
       END,
       livre_le = CASE WHEN statut = 'en_cours' AND $2::text IS NOT NULL
                       THEN $2::timestamp AT TIME ZONE 'Europe/Paris'
                       ELSE livre_le END,
       -- Le premier scan, pose une fois, jamais reecrit.
       expedie_le = COALESCE(expedie_le,
                             CASE WHEN $3::text IS NOT NULL
                                  THEN $3::timestamp AT TIME ZONE 'Europe/Paris' END),
       dernier_evenement_le = CASE WHEN $4::text IS NOT NULL
                                   THEN $4::timestamp AT TIME ZONE 'Europe/Paris'
                                   ELSE dernier_evenement_le END,
       -- Le depot au point de retrait (031), pose une fois, jamais reecrit
       -- — y compris sur un colis deja retire (25/10/2026).
       relais_depuis = COALESCE(relais_depuis,
                                CASE WHEN $8::text IS NOT NULL
                                     THEN $8::timestamp AT TIME ZONE 'Europe/Paris' END),
       -- Un code d'erreur ne s'ecrit que sur un colis en cours.
       dernier_code  = COALESCE(CASE WHEN statut = 'en_cours' THEN $7::text END, $5::text, dernier_code),
       -- Jamais NULL apres un passage (25/10/2026) : dernier_label NULL
       -- designe un colis lu avec l'ancien code (relecture (f) du noeud
       -- « Colis colissimo a verifier ») ; une reponse sans libelle laisse
       -- donc une marque, sinon le colis serait relu a chaque passage.
       dernier_label = COALESCE(CASE WHEN statut = 'en_cours' AND $7::text IS NOT NULL
                                     THEN 'Colissimo : code ' || $7::text END,
                                $6::text, dernier_label, '(relu sans libellé)'),
       -- « J'ai regarde » : pose a chaque reponse, livraison ou non.
       dernier_check_le = now(),
       -- maj_le ne bouge que si une donnee metier change.
       maj_le = CASE WHEN (statut = 'en_cours'
                           AND ($2::text IS NOT NULL OR $3::text IS NOT NULL OR $5::text IS NOT NULL OR $7::text IS NOT NULL))
                       OR ($8::text IS NOT NULL AND relais_depuis IS NULL)
                     THEN now() ELSE maj_le END
 WHERE id = $1
   -- Une livraison n'est jamais reecrite, un colis clos n'est pas rouvert.
   -- Seule exception : le depot manquant d'un colis retire (25/10/2026).
   AND (statut = 'en_cours' OR (statut = 'livre' AND relais_depuis IS NULL))
RETURNING id, commande_id, numero_suivi, statut, livre_le, expedie_le, relais_depuis, dernier_code;
```

**Noeud 3 — requete REMPLACEE par** (borne `DATE-DE-MISE-EN-SERVICE` a
substituer, meme valeur qu'avant) :

```sql
-- CORRECTIF DU 05/10/2026 (partie A) : les LIGNES COLIS, pas la vue.
-- Chaque numero Colissimo connu (noeud precedent) est interroge tant que
-- sa ligne est en_cours — commande completed, lpc_transit ou
-- lpc_anomaly, de moins de 35 jours. `completed` sans lpc_* est
-- exactement le cas du plugin bloque sur une etiquette reimprimee.
-- Ce noeud est en « Execute Once » : une seule selection par passage,
-- quel que soit le nombre de lignes rendues par le noeud precedent.
--
-- CORRECTIF DU 25/10/2026 — DEUX GARDE-FOUS SUR LES COLIS AU RELAIS :
--   (d) 20 PLACES SUR 40 AU PLUS pour les colis en attente de retrait
--       (relais_depuis pose, retire_le vide), interroges a chaque passage :
--       sans plafond propre, une vingtaine de colis non retires suffisait a
--       affamer les autres verifications (completed bloques, lpc_transit
--       domicile, anomalies). Au-dela de 20, ils tournent : le moins
--       recemment verifie d'abord.
--   (e) PLUS AUCUN APPEL 16 JOURS APRES relais_depuis : Colissimo renvoie
--       le colis a l'expediteur a 14 jours de garde, il n'y a plus de
--       retrait a attraper. La vue dit deja « non confirmé » a 14 j
--       (JOURS_RELAIS_NON_CONFIRME) ; 16 = 14 + 2 jours de marge pour un
--       retrait du dernier jour. Ce garde-fou vaut pour TOUTES les
--       branches ci-dessous (completed, lpc_anomaly compris).
--   (f) 25/10/2026 au soir : relecture UNIQUE des colis relais retires
--       avant que le code de depot AARREL soit reconnu, pour leur
--       relais_depuis. Ils comptent dans « le reste », pas dans les 20.
WITH candidats AS (
    SELECT c.id AS colis_id, c.commande_id, c.numero_suivi, cmd.statut AS statut_woo,
           -- EN ATTENTE DE RETRAIT : le groupe plafonne a 20 (d).
           (c.relais_depuis IS NOT NULL AND c.retire_le IS NULL) AS attente_retrait,
           c.dernier_check_le, cmd.date_commande
      FROM colis c
      JOIN commandes cmd ON cmd.id = c.commande_id
      -- POINT RELAIS (031, 05/10/2026 au soir) : la meta LPC
      -- lpc_forced_shipping_address_on_relay (posee par le plugin quand le
      -- client a choisi un point de retrait), ou le libelle « relais » du mode
      -- de livraison. Meme test que vue_colis.
      CROSS JOIN LATERAL (
          SELECT (cmd.mode_livraison ILIKE '%relais%'
                  OR EXISTS (SELECT 1 FROM evenements_woo e
                              WHERE e.commande_woo = cmd.id
                                AND COALESCE(lower(trim(jsonb_path_query_first(e.payload,
                                        '$.meta_data[*] ? (@.key == "lpc_forced_shipping_address_on_relay").value') #>> '{}')), '')
                                    NOT IN ('', '0', 'false', 'no', 'null'))) AS relais
      ) r
     WHERE c.transporteur = 'colissimo'
       AND cmd.date_commande > now() - interval '35 days'
       -- La borne de mise en service (b), meme valeur que le noeud precedent.
       AND cmd.date_commande >= 'DATE-DE-MISE-EN-SERVICE'
       -- (e) 16 JOURS APRES LE DEPOT AU RELAIS, PLUS JAMAIS : le colis est
       -- reparti chez l'expediteur (garde de 14 j). Toutes branches.
       AND (c.relais_depuis IS NULL OR c.relais_depuis > now() - interval '16 days')
       AND (
        (c.statut = 'en_cours'
         -- PAS lpc_delivered (a, 05/10/2026) : quand le plugin dit livre, la vue
         -- le dit aussi (migrations 029 / 031 : chez Colissimo, livre EST le
         -- retrait, meme en point relais) et la tache de livraison la lit. Les
         -- interroger couterait un appel par livraison du mois et repousserait
         -- les vraies lignes derriere le plafond.
         AND cmd.statut IN ('completed', 'lpc_transit', 'lpc_anomaly')
         AND (
            -- AU POINT DE RETRAIT ET PAS RETIRE (031) : A CHAQUE PASSAGE, pour
            -- attraper le retrait (step 5 de la timeline). Le webhook
            -- lpc_delivered le dira aussi, mais pas si le plugin suit une
            -- autre etiquette. S'arrete au retrait (ligne livre, commande
            -- lpc_delivered, ou clic « Retiré » de Jay), ou 16 jours apres le
            -- depot (e).
            (c.relais_depuis IS NOT NULL AND c.retire_le IS NULL)
         -- ON N'INTERROGE PAS UN COLIS FRAIS.
         -- lpc_transit, POINT RELAIS : 2 jours apres l'expedition (031) — c'est
         -- la seule facon de connaitre la date du depot au relais (l'evenement
         -- « vous attend dans votre point de retrait »), le plugin ne la dit
         -- pas. Puis a chaque passage (ligne ci-dessus).
         OR (cmd.statut = 'lpc_transit' AND r.relais
             AND COALESCE(c.expedie_le, cmd.date_commande) < now() - interval '2 days')
         -- lpc_transit, DOMICILE : 5 jours apres l'expedition — valeur MESUREE
         -- le 21/08/2026 (p90 = 4 j 02:44), ne pas l'abaisser : le webhook
         -- lpc_delivered fera le travail gratuitement.
         OR (cmd.statut = 'lpc_transit' AND NOT r.relais
             AND COALESCE(c.expedie_le, cmd.date_commande) < now() - interval '5 days')
         -- completed sans lpc_* : 2 jours apres la commande — le plugin n'a pas
         -- bascule le statut a l'expedition, il ne basculera peut-etre jamais
         -- (etiquette reimprimee) ; attendre 5 jours, c'est 5 jours de fausse
         -- alerte « Retard expedition ».
         OR (cmd.statut = 'completed'
             AND cmd.date_commande < now() - interval '2 days')
         -- lpc_anomaly : tout de suite — le plugin a parle, on confirme la
         -- ligne colis et on apprend quel numero.
         OR cmd.statut = 'lpc_anomaly'
         )
        )
        -- (f) LE DEPOT MANQUANT D'UN COLIS RETIRE, RELU UNE FOIS (25/10/2026).
        -- Jusqu'a ce jour le code de depot AARREL n'etait pas reconnu, et le
        -- libelle (labelLong) n'etait pas lu : un colis relais retire n'a
        -- pas de relais_depuis. dernier_label IS NULL designe exactement les
        -- colis lus avec l'ancien code — le nouveau ecrit labelLong — : une
        -- seule relecture, puis plus jamais. Deux cas, commande point
        -- relais seulement : la ligne est 'livre' (retrait lu dans la
        -- timeline), ou elle est restee en_cours parce que le plugin a dit
        -- lpc_delivered entre deux passages (la selection ci-dessus ne
        -- l'interroge plus) — la relecture la passe alors 'livre' avec la
        -- date du retrait. Commandes de moins de 35 jours, comme le reste.
        OR (r.relais AND c.relais_depuis IS NULL AND c.dernier_label IS NULL
            AND (c.statut = 'livre' OR (c.statut = 'en_cours' AND cmd.statut = 'lpc_delivered')))
       )
), ranges AS (
    -- Le rang DANS SON GROUPE (en attente de retrait / le reste), dans
    -- l'ordre de passage : jamais interroge, puis le plus anciennement
    -- verifie ; a egalite les commandes les plus RECENTES d'abord (c).
    SELECT k.*,
           row_number() OVER (PARTITION BY k.attente_retrait
                              ORDER BY k.dernier_check_le NULLS FIRST, k.date_commande DESC, k.colis_id) AS rang
      FROM candidats k
)
SELECT colis_id, commande_id, numero_suivi, statut_woo
  FROM ranges
 -- (d) *** 20 PLACES AU PLUS POUR LES COLIS EN ATTENTE DE RETRAIT. *** Les
 -- autres prennent le reste — et les 40 si aucun colis n'attend au relais.
 WHERE NOT attente_retrait OR rang <= 20
 -- Les colis au relais d'abord (ils ont ete interroges au passage
 -- precedent, l'ordre par dernier_check_le les mettrait derniers) — leurs
 -- 20 places au plus sont deja comptees au-dessus ; puis le reste, dans
 -- l'ordre de son rang.
 ORDER BY attente_retrait DESC, rang
 -- *** LE PLAFOND DUR. *** Une ligne = un appel. 40 x 2 passages = 80
 -- appels par jour au maximum absolu, quoi qu'il arrive en amont.
 LIMIT 40;
```

**Verifier.** Apres le premier passage :

```
SELECT c.numero_suivi, c.statut, c.relais_depuis, c.livre_le, c.dernier_code, c.dernier_label
  FROM colis c WHERE c.transporteur = 'colissimo' AND c.relais_depuis IS NOT NULL
 ORDER BY c.relais_depuis DESC;
```

Le colis de la 457916 doit avoir `relais_depuis` = 05/10 16:16 (heure de
Paris) et `livre_le` = 07/10 18:28. Et plus aucun `dernier_label` NULL sur
les colis interroges depuis :
`SELECT count(*) FROM colis WHERE transporteur = 'colissimo' AND dernier_label IS NULL AND dernier_check_le > '<heure du collage>';` → 0.

---

## Correctif du 25/10/2026 (execution 365176) — une reponse n'est rattachee que par son numero

**L'incident.** Execution 365176 : « Colis colissimo a verifier » rend
39 colis, le noeud HTTP 40 reponses. La reponse n°27 porte
6C21248068652 (`customerParcelReference` 457925, LIVCFM le 02/10 09:50),
un numero que personne n'a demande. Le noeud « Lire la timeline
Colissimo » ne l'a pas trouve parmi les colis demandes et s'est rabattu
sur `pairedItem` puis sur la POSITION : il l'a rattachee a l'item n°27,
9M01443811482 (commande 457973), qui a recu une fausse livraison. Sept
colis faux, corriges a la main par Karol.

**La regle, desormais.**

- **Noeud 5 « Lire la timeline Colissimo »** (code ENTIER du JSON du
  depot) : une reponse n'est rattachee que par `parcel.parcelNumber`
  (espaces retires, majuscules), compare au `numero_suivi` des colis
  demandes. Plus AUCUN repli : ni `pairedItem`, ni position. Numero absent
  ou non demande : rien ne sort pour cette reponse, le journal de
  l'execution dit « Reponse N ignoree : numero rendu ... ». Si
  `parcel.customerParcelReference` est rempli et differe du
  `commande_id` du colis : rien, et le journal le dit. Un colis ne recoit
  qu'une lecture par passage. Le 401/403 arrete toujours tout, AVANT la
  question d'origine.
- **Noeud 6 « Ecrire le colis »** (requete ci-dessous ; Query Parameters
  inchanges, en tableau) : une lecture dont une date (livraison, depot,
  premier ou dernier evenement) PRECEDE `commandes.date_commande` n'est
  pas celle de ce colis (mauvais rattachement, ou numero d'etiquette deja
  servi) : elle est ECARTEE EN ENTIER — seuls `dernier_check_le` et une
  marque dans `dernier_label` (si vide) s'ecrivent ; la sortie du noeud
  porte `lecture_ecartee = true`.

**Consequence a connaitre.** Une reponse d'ERREUR (104, 105, 107, 108)
sans `parcel.parcelNumber` ne peut plus etre rattachee : le colis n'est
ni clos ni marque « vu » et repasse au passage suivant, en tete de file
(jamais verifie). A verifier dans une execution reelle : un 105 porte-t-il
`parcel.parcelNumber` ? Le journal le dit (« aucun parcel.parcelNumber
(code 105) »).

**Noeud 6 — requete REMPLACEE par :**

```sql
-- CORRECTIF DU 05/10/2026 : la LIGNE COLIS d'abord (un numero = une
-- ligne), la commande ensuite (noeud suivant).
--   $1 colis_id   $2 livre_le   $3 expedie_le   $4 dernier_le
--   $5 code       $6 label      $7 erreur       $8 relais_le (031)
-- Query Parameters EN TABLEAU (25/10/2026) : $6 porte desormais labelLong,
-- qui peut contenir une virgule ; la forme « a, b, c » le couperait et
-- decalerait tous les parametres.
-- Les dates Colissimo N'ONT PAS DE FUSEAU (« 2026-08-18T15:03:09.994 ») :
-- `::timestamp AT TIME ZONE 'Europe/Paris'`, JAMAIS `::timestamptz`
-- (la session n8n est en UTC : deux heures de trop en ete).
--
-- CORRECTIF DU 25/10/2026 : UN COLIS DEJA 'livre' (retire) RECOIT SON
-- relais_depuis s'il ne l'a pas — avant ce jour, le code de depot AARREL
-- n'etait pas reconnu. Sur une telle ligne, SEULS relais_depuis, le
-- dernier evenement (code, libelle, date — jamais un code d'erreur) et
-- dernier_check_le bougent : ni statut, ni livre_le.
--
-- CORRECTIF DU 25/10/2026 (execution 365176) : UNE LECTURE DATEE D'AVANT
-- LA COMMANDE N'EST PAS CELLE DE CE COLIS. Une livraison, un depot, un
-- premier ou un dernier evenement anterieur a commandes.date_commande ne
-- peut pas appartenir a cette commande : reponse rattachee au mauvais
-- colis (7 colis faux ce jour-la), ou numero d'etiquette deja servi. La
-- lecture est alors ECARTEE EN ENTIER : ni statut, ni livre_le, ni
-- relais_depuis, ni expedie_le, ni dernier evenement — seuls
-- dernier_check_le et une marque dans dernier_label (si vide), et
-- `lecture_ecartee = true` dans la sortie du noeud.
WITH lu AS (
    SELECT c.id,
           -- Vrai si une date de la lecture precede la commande.
           (   ($2::text IS NOT NULL AND $2::timestamp AT TIME ZONE 'Europe/Paris' < cmd.date_commande)
            OR ($3::text IS NOT NULL AND $3::timestamp AT TIME ZONE 'Europe/Paris' < cmd.date_commande)
            OR ($4::text IS NOT NULL AND $4::timestamp AT TIME ZONE 'Europe/Paris' < cmd.date_commande)
            OR ($8::text IS NOT NULL AND $8::timestamp AT TIME ZONE 'Europe/Paris' < cmd.date_commande)
           ) AS ecartee
      FROM colis c
      JOIN commandes cmd ON cmd.id = c.commande_id
     WHERE c.id = $1
), v AS (
    -- Les valeurs lues, NULL si la lecture est ecartee.
    SELECT lu.id, lu.ecartee,
           CASE WHEN NOT lu.ecartee AND $2::text IS NOT NULL THEN $2::timestamp AT TIME ZONE 'Europe/Paris' END AS livre,
           CASE WHEN NOT lu.ecartee AND $3::text IS NOT NULL THEN $3::timestamp AT TIME ZONE 'Europe/Paris' END AS expedie,
           CASE WHEN NOT lu.ecartee AND $4::text IS NOT NULL THEN $4::timestamp AT TIME ZONE 'Europe/Paris' END AS dernier,
           CASE WHEN NOT lu.ecartee AND $8::text IS NOT NULL THEN $8::timestamp AT TIME ZONE 'Europe/Paris' END AS relais,
           CASE WHEN NOT lu.ecartee THEN $5::text END AS code,
           CASE WHEN NOT lu.ecartee THEN $6::text END AS label,
           $7::text AS erreur
      FROM lu
)
UPDATE colis
   SET statut = CASE
           WHEN colis.statut <> 'en_cours' THEN colis.statut
           WHEN v.livre IS NOT NULL THEN 'livre'
           -- 104, 105, 107, 108 : ce colis ne repondra jamais. Clos, avec le
           -- code en dernier_code : plus jamais interroge, visible au survol.
           WHEN v.erreur IS NOT NULL THEN 'clos'
           ELSE colis.statut
       END,
       livre_le = CASE WHEN colis.statut = 'en_cours' AND v.livre IS NOT NULL
                       THEN v.livre ELSE colis.livre_le END,
       -- Le premier scan, pose une fois, jamais reecrit.
       expedie_le = COALESCE(colis.expedie_le, v.expedie),
       dernier_evenement_le = COALESCE(v.dernier, colis.dernier_evenement_le),
       -- Le depot au point de retrait (031), pose une fois, jamais reecrit
       -- — y compris sur un colis deja retire (25/10/2026).
       relais_depuis = COALESCE(colis.relais_depuis, v.relais),
       -- Un code d'erreur ne s'ecrit que sur un colis en cours.
       dernier_code  = COALESCE(CASE WHEN colis.statut = 'en_cours' THEN v.erreur END, v.code, colis.dernier_code),
       -- Jamais NULL apres un passage (25/10/2026) : dernier_label NULL
       -- designe un colis lu avec l'ancien code (relecture (f) du noeud
       -- « Colis colissimo a verifier ») ; une reponse sans libelle, ou
       -- ecartee, laisse donc une marque, sinon le colis serait relu a
       -- chaque passage.
       dernier_label = COALESCE(CASE WHEN colis.statut = 'en_cours' AND v.erreur IS NOT NULL
                                     THEN 'Colissimo : code ' || v.erreur END,
                                v.label, colis.dernier_label,
                                CASE WHEN v.ecartee THEN '(lecture écartée : dates antérieures à la commande)'
                                     ELSE '(relu sans libellé)' END),
       -- « J'ai regarde » : pose a chaque reponse, livraison ou non.
       dernier_check_le = now(),
       -- maj_le ne bouge que si une donnee metier change.
       maj_le = CASE WHEN (colis.statut = 'en_cours'
                           AND (v.livre IS NOT NULL OR v.expedie IS NOT NULL OR v.code IS NOT NULL OR v.erreur IS NOT NULL))
                       OR (v.relais IS NOT NULL AND colis.relais_depuis IS NULL)
                     THEN now() ELSE colis.maj_le END
  FROM v
 WHERE colis.id = v.id
   -- Une livraison n'est jamais reecrite, un colis clos n'est pas rouvert.
   -- Seule exception : le depot manquant d'un colis retire (25/10/2026).
   AND (colis.statut = 'en_cours' OR (colis.statut = 'livre' AND colis.relais_depuis IS NULL))
RETURNING colis.id, colis.commande_id, colis.numero_suivi, colis.statut, colis.livre_le, colis.expedie_le,
          colis.relais_depuis, colis.dernier_code, v.ecartee AS lecture_ecartee;
```

**Verifier.** Dans l'execution : la sortie de « Lire la timeline
Colissimo » a AU PLUS autant d'items que « Colis colissimo a verifier » ;
le journal liste les reponses ignorees ; la sortie de « Ecrire le colis »
n'a aucun `lecture_ecartee = true`, sinon lire ce colis. En base, aucune
date de livraison avant la commande :

```
SELECT c.numero_suivi, c.commande_id, c.livre_le, c.relais_depuis, cmd.date_commande
  FROM colis c JOIN commandes cmd ON cmd.id = c.commande_id
 WHERE c.transporteur = 'colissimo'
   AND (c.livre_le < cmd.date_commande OR c.relais_depuis < cmd.date_commande);   -- 0 ligne
```
