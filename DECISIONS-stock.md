# DÉCISIONS — chantier Stock SAV

Les défauts appliqués sans attendre (brief, section « Points ouverts »), et les
décisions prises en chemin. Chacune est réversible sauf mention contraire.
Karol relit, barre, corrige.

---

## D1. Les mouvements de vente ne sont pas dans ce chantier — le stock est faux tant qu'ils n'y sont pas

**Défaut du brief, appliqué.** La table `mouvements` porte une colonne `source`
(`sav` aujourd'hui, `export` plus tard) et la contrainte l'accepte déjà. Rien ne
l'écrit. La vue `vue_stock` additionne ce qu'elle a, c'est-à-dire **uniquement
les gestes du SAV** : elle ne dit pas ce qu'il y a en rayon, elle dit ce que le
SAV y a ajouté ou retiré. **Le chiffre est faux, et il le restera tant que les
sorties par commande exportée ne seront pas écrites dans la même table.** Le
commentaire de la vue le répète.

## D2. L'écran Mouvements lit `stock_cbdoo` en lecture seule, filtre Source = SAV

**Défaut du brief, appliqué.** C'est la seule exception à « le SAV ne lit jamais
le stock » : un écran de contrôle, pas une logique métier. L'appli reçoit un
rôle `stock_lecture` avec `SELECT` seul. Aucune route d'écriture n'existe vers
`stock_cbdoo` depuis l'appli, tout passe par le webhook n8n.

## D3. Le panneau de Saad est bloqué sur une commande exportée

**Défaut du brief, appliqué.** Garde serveur (409) et garde d'affichage, avec
un message qui renvoie vers la saisie Stock « Cadeau ou ajout ». Le reste du
panneau n'est pas touché. Quand l'état d'export est **inconnu** (webhook de
lecture injoignable, meta introuvable), le panneau reste utilisable avec un
avertissement : un webhook en panne ne doit pas empêcher Jay de modifier une
commande fraîche, qui est le cas courant, et le double comptage n'a pas
d'effet tant que les ventes ne sont pas dans le stock (D1).

## D4. La contre-passation est implémentée : type technique `contre_passation` + `annule_uuid`

**Défaut du brief, appliqué.** Le brief demandait de soumettre avant
d'implémenter, puis a tranché dans « Points ouverts ». Forme retenue : un
**septième type, technique**, `contre_passation`, qui porte obligatoirement
`annule_uuid`. La base Stock recopie produit, grammes et référence de la ligne
annulée et pose le sens opposé ; une ligne ne se contre-passe qu'une fois, une
contre-passation ne se contre-passe pas. Elle est visible dans l'écran
Mouvements (ligne d'origine barrée, lien vers la contre-passation).

Pourquoi un type et non un simple champ : `types_mouvement` reste la liste
exhaustive de ce qui peut entrer, et « la base refuse ce qui n'est pas dans la
liste » reste vrai sans exception.

## D5. Les grammes sont toujours positifs ; le sens vient du type, côté Stock

Recommandation du brief, appliquée. `grammes > 0` est une contrainte de la base
Stock. Le sens n'est **jamais** dans le payload : il est posé par un trigger
depuis `types_mouvement`. Un émetteur ne peut donc pas inverser un mouvement en
envoyant un signe.

## D6. « Produit non envoyé » = une annulation partielle de la commande exportée

Le SAV envoie aujourd'hui des grammes négatifs pour un produit d'une commande
qui n'est finalement pas parti. Dans les six types, c'est **l'annulation d'une
commande exportée**, limitée aux lignes concernées : l'export a compté le
produit comme sorti, il ne l'est pas, il revient (+). Le formulaire
d'annulation propose donc les lignes de la commande **une par une, cochées**,
et Jay décoche ce qui est bien parti. Une annulation totale est le cas où il ne
décoche rien.

**Ceci ne change le sens d'aucun mouvement** (le produit non envoyé revient au
stock, comme dans l'annulation), mais c'est une lecture du brief, pas une
règle écrite par le boss : à confirmer.

## D7. Pas de ticket SAV aujourd'hui : le CRM génère `SAV-<n°>` pour un échantillon sans commande

Vérifié : aucun numéro de ticket n'existe dans le CRM. Plutôt que d'inventer
une table de tickets, la référence d'un échantillon sans commande est
`SAV-<numéro de la saisie>` (l'`id` de `mouvements_sav`, donc unique et
croissant). Jay le voit dans le tableau et peut le donner au client. Le jour où
un vrai ticket SAV existera, la colonne `reference` l'accueillera sans
migration.

## D8. « Saisi par » = l'utilisateur connecté = `CRM_UTILISATEUR_SAV`, défaut `Jay`

L'appli n'a qu'un utilisateur et la session ne porte aucun nom. Une variable
d'environnement facultative donne le nom ; sans elle, `Jay`. Le jour où un
second utilisateur existera, c'est la session qui portera le nom, pas la
variable.

## D9. Une ligne de mouvement = une variation du site × une quantité

Brief, point 8 : « grammes d'une ligne = grammage de la variation × quantité,
réutiliser le catalogue ». Appliqué tel quel. Depuis le catalogue, Jay choisit
la variété, **un palier réel** (1, 4, 10 g…) et une quantité ; les grammes se
calculent, ne se tapent pas. Pour 15 g d'une variété, il saisit deux lignes
(10 g et 4 g + 1 g, ou ce qu'il a réellement mis dans le colis). Pas de
composition automatique en paliers comme dans le panneau de Saad : ici, ce
qui compte est **ce qui est physiquement parti**, et c'est Jay qui le sait.

`produit` porte la référence telle qu'elle est écrite sur le site
(« WHITE WIDOW V3 - 10 grammes »), plus `product_id` / `variation_id` (publics,
lus sur la Store API) pour que le futur CRM Stock de Lukasz n'ait pas à faire
correspondre des noms.

## D10. Les lignes cadeau d'une commande sont de la fleur

Sur une annulation, un renvoi ou un retour, une ligne « 🎁 - GORILLA GLUE - 10
grammes » est proposée comme les autres, avec la variété **débarrassée du
paquet-cadeau** (`GORILLA GLUE`) : dix grammes de fleur sont partis ou revenus,
peu importe qu'ils aient été facturés zéro. Cochée par défaut, décochable.
À confirmer par Karol : si le stock cadeau est tenu à part chez Lukasz, il
faudra garder le préfixe.

## D11. L'état d'export se lit en direct chez WooCommerce, par un webhook n8n de lecture

Pas par `evenements_woo` (purgé à 30 jours, et rien ne garantit que le plugin
d'export déclenche un webhook en posant sa meta). Le nom de la meta est en
configuration (`CRM_EXPORT_META_CLES`), défaut
`_wc_customer_order_csv_export_is_exported` (plugin SkyVerge « Customer/Order
CSV Export », qui ajoute exactement la colonne « Export Status » et le filtre
Oui / Non décrits dans le brief), avec la variante v5
`_wc_customer_order_export_csv_is_exported` en second. **Non vérifié sur la
boutique** — aucun accès WooCommerce d'ici. Requête de vérification dans
`infra/stock.md`.

Conséquence pour l'annulation : le serveur **refuse** une annulation dont
l'export n'est pas confirmé (`false` ou inconnu). Un refus garde la saisie à
l'écran ; Jay réessaie quand le webhook répond. Pour le panneau de Saad, c'est
l'inverse (D3) : l'inconnu laisse passer.

## D12. Un doublon d'uuid est un succès pour le SAV

La base Stock refuse un uuid déjà reçu (index unique) et n8n répond 409
`doublon`. Le CRM marque alors la saisie **envoyée** : la ligne est bien dans
le stock, c'est l'accusé qui s'était perdu. Renvoyer une ligne ne peut donc
jamais la compter deux fois.

## D13. Aucun `DELETE` sur `mouvements_sav`, ni sur `mouvements`

Un journal ne s'efface pas. Une erreur se corrige par contre-passation (D4).
`stock_app` (n8n) n'a ni `UPDATE` ni `DELETE` sur `mouvements` ; `crm_web` n'a
que `UPDATE` sur `mouvements_sav`, pour l'état d'envoi.

## D14. Les workflows n8n sont livrés en fichiers, pas importés

Brief, méthode, point 6. `infra/n8n-stock-mouvement.*` et
`infra/n8n-commande-lire.*`, à importer par Karol. La credential
**Postgres Stock** (base `stock_cbdoo`, rôle `stock_app`) est à créer dans
n8n ; le JSON porte `A-SELECTIONNER` comme les autres.

## D15. Les fichiers n8n suivent la convention du dépôt, pas `infra/n8n/`

Le brief suggérait `infra/n8n/`. Le dépôt range déjà chaque workflow en
`infra/n8n-<nom>.md` + `infra/n8n-<nom>.workflow.json`, avec
`outils/synchroniser-workflows.mjs` qui vérifie que le JSON dérive de la spec.
Les nouveaux suivent cette convention pour être vérifiés par le même outil.
