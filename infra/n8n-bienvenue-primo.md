# Bienvenue — vérification de `primo` et archivage — workflow n8n

Fichier à importer : `infra/n8n-bienvenue-primo.workflow.json`.
Nom dans n8n : **« CRM CBDOO - Bienvenue - Verification primo et archivage »**.
Migrations requises : **022** (statut de tâche `archivee`) et **025**
(`commandes.primo_verifie_le` / `primo_motif`, table `exclusions_bienvenue`).
**Le Lot 1 n'est pas modifié. Les deux nœuds de tâches (livraison, filet
J+7) ne sont pas modifiés.**

> ### Pourquoi ce workflow existe
>
> Diagnostic du 24/09/2026 (partie 4). L'équipe voit des « Appel de
> bienvenue » pour des clients qui commandent depuis des mois, et des
> tâches qui restent ouvertes quand le client recommande avant d'être
> appelé.
>
> - Le Lot 1 calcule `primo` à la création par une recherche WooCommerce
>   **sur l'e-mail de facturation seul**. Une faute de frappe
>   (`gmail.con`, `hotmail.frr`, `aol.com9`, `leclre`...) fait une fiche
>   différente, donc un « nouveau client » qui ne l'est pas. Le
>   téléphone, lui, est le même (Q4 du diagnostic : confirmé en prod).
> - Rien ne fermait une tâche de bienvenue quand une commande suivante
>   arrivait (4 cas ouverts au 24/09).
> - Pas d'historique hors WooCommerce : les virements sont des commandes
>   Woo (`wait-transfert`) validées à la main.
>
> Le Lot 1 reçoit les webhooks : c'est le workflow le plus sensible du
> système, il ne bouge pas. Son `primo` devient **provisoire**, et ce
> workflow, planifié, le **confirme ou le corrige** dans le quart d'heure
> qui suit, sur trois clés au lieu d'une. Le compromis : `primo` peut
> être faux pendant 15 minutes au plus. Sans conséquence — les deux seuls
> consommateurs de `primo` créent leur tâche des jours plus tard (à la
> livraison, ou à J+7), et si une tâche passait quand même entre deux, le
> passage suivant l'archive.

---

## Ce qu'il écrit, et ce qu'il n'écrit jamais

| Écrit | Où | Quand |
|---|---|---|
| `primo`, `primo_verifie_le = now()`, `primo_motif` | `commandes` | mode écriture, pour chaque commande vérifiée qui a un verdict |
| statut `archivee` sur la tâche `appeler_nouveau` ouverte | `taches` | quand `primo` devient faux (client connu, commande interne) ou quand le client a recommandé |
| une ligne par archivage, action `archivage_auto`, utilisateur `n8n`, motif = le verdict | `journal_actions` | avec l'archivage, dans la même instruction |

**Il n'écrit jamais** : chez WooCommerce (lecture seule) ; une tâche
(aucune création, jamais) ; dans `sms_sortants` (le rapport le prouve à
chaque passage : `count(*)` et `max(id)` avant et après) ; dans
`clients`, `colis`, `interactions`. Une tâche archivée n'est pas
supprimée : Jay la voit dans Historique › Tâches archivées, avec
« Remettre dans la file ».

---

## La règle

**`primo` = aucune commande antérieure du même client, trouvée par
e-mail, par téléphone normalisé ou par compte WooCommerce.**

Ce qui vaut « commande » (décision de Karol, 24/09/2026), pour
l'antériorité **et** pour « a recommandé » :
`processing`, `completed`, `lpc_transit`, `lpc_delivered`,
`lpc_anomaly`, `wait-transfert`, `refunded` (un remboursé a payé :
client connu). Exclus : `failed`, `cancelled`, `pending`, `on-hold`
(panier non payé) et tout statut inconnu. La liste est dans deux
endroits, à tenir ensemble : le SQL de sélection (CTE `statuts`) et le
nœud « Lire Woo » (`STATUTS_COMMANDE`).

**Jamais d'appel de bienvenue pour une commande interne** : e-mail dont
le domaine est dans `exclusions_bienvenue` (`cbdoo.fr`, `cbdoo.shop`) ou
téléphone qui y figure (`+33640124133`, `+33767034635`). Une seule
source, dans DBeaver :

```sql
INSERT INTO exclusions_bienvenue (type, valeur, motif)
VALUES ('telephone', '+33600000000', 'qui / pourquoi');   -- ou ('domaine_email', 'exemple.fr', ...)
```

Une fiche interne ne sert jamais de pont téléphonique entre deux
clients : le rapprochement par téléphone ignore ces numéros.

**Un nouveau client découvert trop tard ne reçoit pas de bienvenue.** Le
Lot 1 a pu dire `primo = false` à tort (une commande antérieure
`failed`/`pending`/`on-hold` comptait). La vérification peut remettre
`true` — seulement si la commande a moins de **14 jours**
(`JOURS_ARCHIVAGE_TACHES.appeler_nouveau`, config-metier.js). Au-delà,
le filet J+7 créerait un appel pour une commande ancienne : le verdict
est `confirme_tardif`, `primo` reste `false`.

---

## Les verdicts (`commandes.primo_motif`)

| Verdict | `primo` | D'où |
|---|---|---|
| `interne_telephone`, `interne_email` | false | `exclusions_bienvenue` |
| `anterieure_crm` | false | une commande antérieure dans le CRM : même fiche, fiche partageant le téléphone, ou même `woo_customer_id` — **aucun appel Woo** |
| `anterieure_woo_client` | false | `GET /orders?customer=<id>` (comptes seulement) |
| `anterieure_woo_email` | false | `GET /orders?search=<e-mail>`, résultats filtrés sur `billing.email` exact |
| `anterieure_woo_telephone` | false | `GET /orders?search=<numéro>` en deux formes (`612345678`, `06 12 34 56 78`), résultats filtrés sur `billing.phone` **normalisé** = le nôtre |
| `confirme` | true | rien trouvé nulle part |
| `confirme_tardif` | false (inchangé) | rien trouvé, mais commande de plus de 14 jours et `primo` était faux |
| `non_primo_lot1` | false (inchangé) | `primo` était faux et la commande a plus de 14 jours : le verdict ne pourrait rien changer, **Woo n'est pas interrogé** (allègement du 27/09) |
| *(aucun)* | inchangé | une réponse Woo en erreur et rien de décisif ailleurs : la commande reste non vérifiée et repasse au prochain passage |

Le téléphone chez Woo est du meilleur effort : Woo n'a pas de filtre
téléphone, seulement une recherche texte sur l'index d'adresse. Les deux
formes couvrent `0612345678`, `+33612345678`, `06 12 34 56 78` ; un
numéro saisi `06.12.34.56.78` échappe à la recherche. Le CRM, lui,
compare des E.164 : dès que les deux commandes sont en base, il tranche
sans Woo.

---

## Les paramètres

Quatre constantes en tête du nœud **« Parametres »** :

| Constante | Valeurs | Effet |
|---|---|---|
| `MODE` | `'blanc'` (défaut) / `'ecriture'` | À blanc : tout est calculé et compté, **rien n'est écrit**. |
| `PORTEE` | `'recentes'` / `'taches_ouvertes'` | Récentes : commandes **non vérifiées** de moins de 30 jours, **les plus récentes d'abord, 100 par passage** (`PLAFOND_RECENTES`). Tâches ouvertes : les commandes qui portent une tâche de bienvenue `a_faire` (le nettoyage), sans plafond. |
| `IDS` | `''` ou `'453474 453341'` | Seulement ces commandes. |
| `LIMITE` | `0` ou n | 0 = le plafond (récentes) ou tout (autres portées) ; n = les n premières. |

> ### Allègement du 27/09/2026
>
> Premier passage `recentes` à blanc en prod : ~1 000 commandes, 4 734
> requêtes Woo à 1/s — trop long, et des recherches en continu sur la
> boutique. Deux choses ont changé, la logique de verdict non :
>
> 1. **Woo n'est interrogé que si le verdict peut changer quelque chose** :
>    `primo = true` (un appel de bienvenue à tort est possible), ou
>    `primo = false` depuis moins de 14 jours (il peut encore repasser à
>    true — règle `confirme_tardif`). Les autres reçoivent
>    `non_primo_lot1` sans appel et ne sont plus reprises. Colonne
>    `woo_requis` de la sélection.
> 2. **Plafond de 100 commandes par passage**, les plus récentes d'abord :
>    au pire 4 appels × 100 à 1/s = 7 minutes, sous les 15 minutes du
>    déclencheur. Le stock se résorbe passage après passage.
>
> Pour compter ce qui reste et estimer les appels, avant / après, dans
> DBeaver :
>
> ```sql
> WITH statuts (s) AS (VALUES ('processing'), ('completed'), ('lpc_transit'), ('lpc_delivered'),
>                             ('lpc_anomaly'), ('wait-transfert'), ('refunded')),
>      tel_internes AS (SELECT valeur FROM exclusions_bienvenue WHERE type = 'telephone'),
>      dom_internes AS (SELECT lower(valeur) AS valeur FROM exclusions_bienvenue WHERE type = 'domaine_email'),
>      a AS (
>        SELECT o.id, o.primo,
>               ((c.telephone IS NOT NULL AND c.telephone IN (SELECT valeur FROM tel_internes))
>                OR lower(split_part(coalesce(c.email, ''), '@', 2)) IN (SELECT valeur FROM dom_internes)) AS interne,
>               EXISTS (SELECT 1 FROM commandes p
>                        WHERE p.id <> o.id AND p.date_commande < o.date_commande
>                          AND p.statut IN (SELECT s FROM statuts)
>                          AND (p.client_id = o.client_id
>                               OR (c.telephone IS NOT NULL AND c.telephone NOT IN (SELECT valeur FROM tel_internes)
>                                   AND p.client_id IN (SELECT id FROM clients WHERE telephone = c.telephone))
>                               OR (c.woo_customer_id > 0
>                                   AND p.client_id IN (SELECT id FROM clients WHERE woo_customer_id = c.woo_customer_id)))) AS anterieure_crm,
>               (o.primo OR o.date_commande > now() - interval '14 days') AS woo_requis,
>               (CASE WHEN c.woo_customer_id > 0 THEN 1 ELSE 0 END
>                + CASE WHEN coalesce(c.email, '') <> '' THEN 1 ELSE 0 END
>                + CASE WHEN c.telephone IS NOT NULL THEN 2 ELSE 0 END) AS appels
>          FROM commandes o JOIN clients c ON c.id = o.client_id
>         WHERE o.primo_verifie_le IS NULL AND o.date_commande > now() - interval '30 days')
> SELECT count(*)                                                              AS a_verifier,
>        count(*) FILTER (WHERE NOT interne AND NOT anterieure_crm)             AS avec_woo_avant,
>        sum(appels) FILTER (WHERE NOT interne AND NOT anterieure_crm)          AS appels_woo_avant,
>        count(*) FILTER (WHERE NOT interne AND NOT anterieure_crm AND woo_requis)      AS avec_woo_apres,
>        sum(appels) FILTER (WHERE NOT interne AND NOT anterieure_crm AND woo_requis)   AS appels_woo_apres,
>        count(*) FILTER (WHERE NOT interne AND NOT anterieure_crm AND NOT woo_requis)  AS non_primo_lot1,
>        ceil(count(*)::numeric / 100)                                          AS passages_de_100
>   FROM a;
> ```
>
> `appels` compte 2 pour le téléphone (deux formes) : une estimation
> haute, la seconde forme est parfois identique à la première.

Le déclencheur planifié (toutes les 15 min, à :07 :22 :37 :52 — décalé
du rattrapage des statuts) force `ecriture` / `recentes`. **Désactivé à
l'import.**

Le nœud « A recommande » ne dépend pas de la portée : à chaque passage
il regarde **toutes** les tâches de bienvenue ouvertes.

---

## Les nœuds

```
Lancement manuel ──┐
Toutes les 15 min ─┴─> Parametres -> SMS avant -> Commandes a verifier
        -> Requetes Woo -> Woo -> Lire Woo -> Ecriture ?
             vrai  -> Ecrire -> Une fois -> A recommande - archiver ──┐
             faux  -> Une fois -> A recommande - candidats ───────────┴─> Une fois
        -> SMS apres -> Bilan -> Rapport
```

1. **Commandes a verifier** (Postgres) — la sélection, avec `interne_*`,
   `anterieure_crm` et `tache_ouverte` calculés en base.
2. **Requetes Woo** (Code) — un item par requête, pour les commandes qui
   n'ont pas déjà leur verdict (internes et antérieures CRM ne coûtent
   rien) : compte, e-mail, téléphone × 2. libphonenumber, comme dans le
   Lot 1.
3. **Woo** (HTTP, Basic Auth Woo, 1 appel/s, réponse complète, jamais
   d'erreur levée) — un item par requête, dans l'ordre. Une réponse
   non-200 = pas de verdict pour cette commande. ~45 commandes/jour × 3
   à 4 appels : trivial.
4. **Lire Woo** (Code) — le verdict, une ligne par commande.
5. **Ecrire** (Postgres, une instruction atomique par commande) —
   `UPDATE commandes` ; si `primo` est faux, archive la tâche ouverte de
   cette commande et journalise. Sans verdict : rien.
6. **A recommande - archiver / candidats** (Postgres) — même CTE : les
   tâches ouvertes dont le client (même fiche ou même téléphone) a une
   commande **postérieure** à celle de la tâche. En écriture : archive +
   journal (motif `a_recommande`, détail « a recommandé (commande X du
   JJ/MM) »). À blanc : la liste.
7. **SMS avant / après**, **Bilan**, **Rapport** — le champ `texte` en
   sortie du dernier nœud.

Les nœuds « Une fois » ramènent N items à un seul : une requête sans
paramètre ne doit tourner qu'une fois, pas une fois par item reçu.

---

## Les marqueurs à remplir à l'import

| Où | Quoi | Où le trouver |
|---|---|---|
| Les 6 nœuds Postgres (SMS avant, Commandes a verifier, Ecrire, A recommande - archiver, A recommande - candidats, SMS apres) | le credential Postgres du CRM (`crm_app`) | le même que les workflows colis et le rattrapage des statuts |
| Le nœud HTTP « Woo » | le credential WooCommerce Basic Auth | le même que « Lire la commande » de crm-commande-lire |
| Nœud « Requetes Woo », constante `SITE` | `https://cbdoo.fr`, prérempli | à confirmer d'un coup d'œil |

---

## Mise en service, dans l'ordre

1. **Migration 025** — vérif : `2 | 4 | t | f`. (022 est déjà en prod.)
2. **Import** du JSON, marqueurs remplis — vérif : inactif, déclencheur
   grisé, `MODE = 'blanc'`.
3. **À blanc, `PORTEE = 'taches_ouvertes'`** — c'est le nettoyage des 55,
   en lecture. Lire le rapport : les verdicts par motif, les « a
   recommandé » (les 4 de Q2 doivent y être), les exemples. Un verdict
   surprenant se vérifie dans DBeaver avant d'aller plus loin :
   ```sql
   SELECT id, numero_affiche, date_commande, statut, primo, client_id
     FROM commandes WHERE id = '<id>';
   SELECT id, nom, email, telephone, woo_customer_id FROM clients
    WHERE telephone = (SELECT telephone FROM clients WHERE id = <client_id>);
   ```
4. **À blanc, `PORTEE = 'recentes'`** — les 100 commandes les plus
   récentes non vérifiées (au plus 7 minutes). Lire « primo qui
   changent », `confirme_tardif` et `non_primo_lot1` : des corrections
   silencieuses (aucune tâche créée), mais autant les connaître.
5. **Écriture sur une commande de test** (`IDS`, la commande de test du
   rattrapage fait l'affaire) — vérif : `primo_verifie_le` posé,
   `primo_motif`, `sms_sortants` inchangé.
6. **Écriture `PORTEE = 'taches_ouvertes'`** — vérif : Historique › Tâches
   archivées (les détails commencent par « Appel de bienvenue archivé »),
   Historique › Actions (utilisateur `n8n`, action Archivage auto), la
   File du jour de Jay allégée des cas injustifiés, `sms_sortants`.
7. **Écriture `PORTEE = 'recentes'`** — 100 commandes, les plus récentes.
   Le reste du stock se résorbe tout seul après l'activation, 100 par
   passage.
8. **Activation** : le déclencheur, puis le workflow. Surveiller deux
   jours :
   ```sql
   SELECT primo_motif, count(*), min(primo_verifie_le), max(primo_verifie_le)
     FROM commandes WHERE primo_verifie_le > now() - interval '2 days'
    GROUP BY 1 ORDER BY 2 DESC;
   SELECT cree_le, commande_numero, motif, detail FROM journal_actions
    WHERE utilisateur = 'n8n' ORDER BY cree_le DESC LIMIT 50;
   ```

Retour arrière : désactiver le workflow. Les colonnes ne gênent rien,
les `primo` corrigés sont justes, les tâches archivées se remettent dans
la file à la main si un cas est discutable.

---

## Le nettoyage des 55, vu de DBeaver

Le workflow en `taches_ouvertes` **est** le nettoyage. Pour le voir en
SQL avant de lui faire confiance :

```sql
-- Les tâches ouvertes dont le client a recommandé (même fiche ou même
-- téléphone, hors numéros internes) — ce que le nœud « A recommande »
-- archivera.
WITH statuts (s) AS (VALUES ('processing'), ('completed'), ('lpc_transit'), ('lpc_delivered'),
                            ('lpc_anomaly'), ('wait-transfert'), ('refunded')),
     tel_internes AS (SELECT valeur FROM exclusions_bienvenue WHERE type = 'telephone')
SELECT t.id AS tache, t.commande_id, cmd.numero_affiche, c.nom, n.id AS nouvelle, n.date_commande::date AS le
  FROM taches t
  JOIN commandes cmd ON cmd.id = t.commande_id
  JOIN clients c ON c.id = t.client_id
  CROSS JOIN LATERAL (
      SELECT n.id, n.date_commande FROM commandes n
       WHERE n.id <> cmd.id AND n.date_commande > cmd.date_commande
         AND n.statut IN (SELECT s FROM statuts)
         AND (n.client_id = t.client_id
              OR (c.telephone IS NOT NULL AND c.telephone NOT IN (SELECT valeur FROM tel_internes)
                  AND n.client_id IN (SELECT id FROM clients WHERE telephone = c.telephone)))
       ORDER BY n.date_commande LIMIT 1) n
 WHERE t.type = 'appeler_nouveau' AND t.statut = 'a_faire'
 ORDER BY n.date_commande;

-- Les tâches ouvertes dont le client est connu du CRM (autre fiche, même
-- téléphone) ou interne — ce que le nœud « Ecrire » archivera sans Woo.
WITH statuts (s) AS (VALUES ('processing'), ('completed'), ('lpc_transit'), ('lpc_delivered'),
                            ('lpc_anomaly'), ('wait-transfert'), ('refunded')),
     tel_internes AS (SELECT valeur FROM exclusions_bienvenue WHERE type = 'telephone'),
     dom_internes AS (SELECT lower(valeur) AS valeur FROM exclusions_bienvenue WHERE type = 'domaine_email')
SELECT t.id AS tache, t.commande_id, c.nom, c.email, c.telephone,
       (c.telephone IN (SELECT valeur FROM tel_internes)) AS interne_tel,
       (lower(split_part(coalesce(c.email, ''), '@', 2)) IN (SELECT valeur FROM dom_internes)) AS interne_email,
       EXISTS (SELECT 1 FROM commandes p
                WHERE p.id <> cmd.id AND p.date_commande < cmd.date_commande
                  AND p.statut IN (SELECT s FROM statuts)
                  AND (p.client_id = cmd.client_id
                       OR (c.telephone IS NOT NULL AND c.telephone NOT IN (SELECT valeur FROM tel_internes)
                           AND p.client_id IN (SELECT id FROM clients WHERE telephone = c.telephone))
                       OR (c.woo_customer_id > 0
                           AND p.client_id IN (SELECT id FROM clients WHERE woo_customer_id = c.woo_customer_id)))) AS anterieure_crm
  FROM taches t
  JOIN commandes cmd ON cmd.id = t.commande_id
  JOIN clients c ON c.id = cmd.client_id
 WHERE t.type = 'appeler_nouveau' AND t.statut = 'a_faire'
 ORDER BY anterieure_crm DESC, interne_tel DESC, interne_email DESC;
```

Le reste des 55 — clients connus seulement de WooCommerce, avant fin
juillet — n'est décidable que par Woo : c'est le workflow qui le fait.

---

## Ce qui n'est pas fait, et pourquoi

- **Pas de correction rétroactive de `primo`** sur les commandes de plus
  de 30 jours sans tâche ouverte (décision du 24/09 : les stats Lot 8
  attendront). Le jour venu : `IDS` ou une portée de plus.
- **Pas de rapprochement des fiches en double** (`marie@test.fr` et
  `marie@test.con` restent deux fiches). Le workflow les traite comme un
  seul client pour la bienvenue ; la fusion des fiches est un autre
  chantier (`numeros_partages` dans `/api/sante` en est le témoin).
- **Le Lot 1 continue de poser son `primo` par e-mail** : c'est voulu,
  il ne bouge pas.
