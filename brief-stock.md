# Brief : liaison CRM SAV vers base Stock

Brief pour Claude Code. À lire en entier avant de toucher au code.

## Contexte

- Dépôt : crm-cbdoo (Node/Express + Vite, Postgres `crm-postgres`, n8n auto-hébergé, WooCommerce cbdoo.fr). Le fichier CLAUDE.md du dépôt fait foi pour l'infra.
- Saad vient de livrer la modification de commande par Jay (commit « Commandes : Jay modifie les produits d'une commande » : `composition-commande.js`, `catalogue-boutique.js`, `server.js`, `src/`, `db/`).
- Lukasz n'a **pas encore de stock**. C'est à nous de créer la base Stock, qui sera ensuite reliée à sa base à lui.
- Utilisateur du SAV : Jay. Les tests peuvent partir au nom de Jay, ce n'est pas un problème.

## Le principe (demande du boss)

La base Stock ne calcule rien : elle additionne des lignes de mouvements. Chaque action de Jay qui touche à la fleur envoie une ligne. Le SAV envoie, il ne lit jamais le stock et ne le modifie jamais directement.

### Les 6 types de mouvement SAV

| Type | Sens | Règle |
|---|---|---|
| Annulation d'une commande déjà exportée | + | Uniquement si la commande est exportée. Avant l'export : rien. |
| Échantillon envoyé à un client | - | |
| Cadeau ou ajout dans une commande | - | Plus jamais en note de commande WooCommerce. |
| Échange (produit envoyé en remplacement) | - | Sur le produit envoyé. |
| Renvoi d'un colis perdu | - | Une ligne par produit renvoyé. |
| Retour d'un colis revendable | + | Non revendable : rien. |

Hors saisie : un produit remis en promo (reconditionnement) ne génère rien.

### Contenu d'une ligne

Type, produit (Réf. CBDOO telle que sur le site), grammes, référence (n° commande ou n° ticket SAV), saisi par (utilisateur connecté), date.

### Liaison

Un webhook n8n par saisie validée, du CRM SAV vers la base Stock. La base Stock refuse la ligne si le type n'est pas un des 6.

### Point de contrôle

Jay voit ses propres lignes dans un écran Mouvements (filtre Source = SAV).

## Faits établis

- **« Exportée »** : les préparateurs exportent la commande depuis WordPress. Un plugin ajoute une colonne « Export Status » dans la liste des commandes WooCommerce, avec un filtre « Commande exportée : Oui / Non ». C'est donc très probablement une meta de commande, lisible par l'API REST (`meta_data`). **À identifier : le nom exact de la meta et ses valeurs.**
- Le SAV envoie parfois des grammes négatifs aujourd'hui (cas d'un produit non envoyé).

## Problèmes à régler (ne pas les ignorer)

1. **Double comptage avec la modification de commande de Saad.** Si le stock décompte les ventes à partir des commandes exportées, un produit ajouté par Jay via le panneau **avant** l'export sera déjà dans l'export : aucune ligne SAV à envoyer. Après l'export, l'ajout doit passer par une saisie SAV. Vérifier ce que fait le panneau aujourd'hui sur une commande exportée, et proposer une règle : bloquer la modification après export, ou envoyer automatiquement la ligne de mouvement.
2. **Signe des grammes.** Une seule convention. Recommandation : grammes toujours positifs, le sens vient du type côté Stock. Le cas « produit non envoyé » (grammes négatifs aujourd'hui) doit être rattaché à un des 6 types, probablement l'annulation, ou faire l'objet d'une décision explicite.
3. **Idempotence.** Chaque saisie porte un UUID. La base Stock refuse un UUID déjà reçu (n8n peut rejouer un webhook).
4. **Correction d'erreur.** Aucun des 6 types ne permet de corriger une mauvaise saisie. Proposer une contre-passation par UUID (7e type technique, ou champ `annule_uuid`) et la soumettre avant de l'implémenter, car elle sort de la règle des 6 types.
5. **Échec d'envoi.** Le SAV conserve chaque saisie localement avec un statut (envoyée / en échec) et peut la renvoyer. Le SAV reçoit l'accusé HTTP, mais ne lit jamais le stock.
6. **Cas composés.** Échange = produit envoyé (-) puis, si l'ancien revient revendable, un retour (+). Colis perdu qui revient à l'expéditeur = renvoi (-) puis retour (+). L'interface doit le rendre clair à Jay.
7. **Référence ticket SAV.** Un échantillon hors commande a besoin d'un n° de ticket. Vérifier si le CRM en génère un aujourd'hui.
8. **Produit et grammes.** Les produits sont des variations en grammes (meta `pa_quantite`). Grammes d'une ligne = grammage de la variation x quantité. Réutiliser le catalogue de `catalogue-boutique.js` pour le choix du produit (utile aussi pour le remplacement, point « LU-18 » du boss, dont le sens est inconnu).

## Décisions de Karol

- La base Stock est une **base séparée** de celle du CRM SAV. Proposer la solution la plus simple : une deuxième base (`CREATE DATABASE`) dans le même serveur Postgres `crm-postgres`, plutôt qu'un nouveau conteneur. Le SAV n'y accède jamais directement : tout passe par le webhook n8n.
- Lukasz n'a aucune base. La base Stock créée ici sera **la sienne**, et il l'utilisera plus tard via un CRM Stock. Il n'y a pas de synchronisation vers une base tierce à prévoir.
- « LU-18 » est une indication interne, à ignorer.

## Points ouverts : défauts à appliquer sans attendre

Karol veut que tu avances en autonomie. Pour ces points, applique le défaut indiqué, note-le dans DECISIONS-stock.md, et continue.

- **Mouvements de vente** (sorties par commande exportée) : hors périmètre de ce chantier. Le schéma Stock doit pouvoir les accueillir plus tard (colonne `source` : `sav` aujourd'hui, `export` plus tard), sans les implémenter. Écrire noir sur blanc dans DECISIONS-stock.md que le stock sera faux tant que les ventes n'y sont pas.
- **Écran Mouvements** : dans l'appli actuelle, en lecture seule sur la base Stock, filtré sur Source = SAV. Seule exception à « le SAV ne lit jamais le stock » : c'est un écran de contrôle, pas une logique métier.
- **Modification d'une commande exportée via le panneau de Saad** : défaut = bloquer la modification quand la commande est exportée, avec un message qui renvoie Jay vers la saisie SAV « Cadeau ou ajout ». C'est le choix le plus sûr et il est réversible. Ne pas réécrire le reste du panneau de Saad.
- **Contre-passation** : implémenter l'annulation d'une saisie par UUID, visible dans l'écran Mouvements.

## Méthode de travail (autonome)

1. **Lire d'abord.** CLAUDE.md, `db/`, `server.js`, `composition-commande.js`, `catalogue-boutique.js`, `src/`, et le dernier commit de Saad. Écrire PLAN-stock.md : ce que fait le panneau de modification, les écrans existants, le schéma actuel, puis ton plan (schéma Stock, payload du webhook, écran / champs / moment d'envoi pour chacun des 6 cas, écran Mouvements).
2. **Enchaîner sans attendre de validation**, sauf pour les points d'arrêt ci-dessous.
3. Trouver la meta « Export Status » via l'API WooCommerce, en lecture seule. Si l'accès n'est pas disponible en local, isoler sa lecture dans une fonction avec un nom de meta en configuration, et le signaler.
4. Branche `stock-sav`, commits petits et lisibles. Pousser la branche sur `origin` est autorisé. **Jamais de commit ni de push sur `main`.**
5. Migrations numérotées à la suite des existantes. Tester en local : chaque type de saisie, le refus d'un type inconnu, le refus d'un UUID en double, la contre-passation, l'échec d'envoi puis le renvoi.
6. Livrer le workflow n8n sous forme de fichier JSON importable dans le dépôt (par exemple `infra/n8n/`). Ne pas l'importer toi-même dans l'instance n8n de production.
7. En fin de travail : un résumé dans PLAN-stock.md (fait, testé, pas fait), et la liste de ce que Karol doit faire à la main pour mettre en production.

## Points d'arrêt : s'arrêter et demander à Karol

- Toute action sur le VPS, la base de production, WooCommerce en écriture, ou l'instance n8n de production.
- Ne jamais redémarrer ni modifier les blocs traefik et n8n du compose VPS : cela fait perdre des webhooks WooCommerce.
- Aucun déploiement.
- Supprimer ou réécrire en profondeur du code de Saad.
- Un doute sur une règle métier qui changerait le sens d'un mouvement (plus ou moins).
