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

## D3. Le CRM ne modifie JAMAIS les produits ni le total d'une commande Woo ; « Modifier » = une note + les mouvements, directement

**Décision de Karol, 27/09/2026 — définitive. Remplace la D3 du 23/09**
(qui laissait le panneau de Saad réécrire les lignes WooCommerce en
avertissant sur une commande exportée). Test sur 457668 : le panneau
changeait le **total** de la commande (61,50 € au lieu du montant payé).
Interdit.

- **Seule écriture Woo autorisée : ajout de texte dans `customer_note`**,
  par `crm-commande-modifier`, qui ne reçoit plus aucune ligne et ignore
  tout `line_items`.
- **Un seul panneau, « Modifier »** (le bouton « Notes » a disparu : les
  deux faisaient doublon, Jay n'utilisait les notes que pour ajouter ou
  enlever des produits). Pour chaque produit, Jay choisit **Ajouter** (motif
  Ajout, Échantillon ou Échange : sortie de stock) ou **Enlever**
  (Annulation : entrée de stock), avec la quantité, plus un commentaire
  libre facultatif. « Renvoi colis perdu » et « Retour revendable » restent
  dans l'onglet Stock SAV.
- **Enregistrer fait tout en une fois** : la note générée
  (`redigerNoteModification`, « Ajouter 10 g WHITE WIDOW V3 ; échantillon
  1 g X ; retirer 4 g Y — commentaire. ») vers `customer_note` ; les
  mouvements Stock SAV **écrits directement** (`mouvements_sav` +
  `crm-stock-mouvement`), plus d'écran prérempli à valider ; `notes_commande`
  et `journal_actions` ; **rien dans `lignes_commande`** — la commande
  affichée reste celle qui a été payée.
- **Exportée ou non, toujours** : les lignes Woo ne changent plus, donc
  l'export compte toujours la commande d'origine, et chaque écart doit être
  dans le stock. La garde « annulation seulement si exportée » (D11) reste
  vraie pour l'onglet Stock SAV, pas pour ce panneau.
- **Idempotence par uuid** : le navigateur donne un uuid à la saisie et le
  garde jusqu'au succès complet ; chaque ligne de stock en dérive le sien.
  Un échec Woo ou stock est écrit à l'écran avec sa raison ; « Réessayer »
  ne recrée rien et ne refait que ce qui a échoué. Jamais silencieux, jamais
  de doublon.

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

**Validé par Karol le 23/09/2026** : « produit non envoyé » = annulation
partielle d'une commande exportée, sens **+** (le produit est remis en stock).
Depuis le 27/09 (D3), c'est le panneau « Modifier » qui écrit cette
annulation directement quand Jay **enlève** un produit du colis, exportée ou
non ; le formulaire de l'onglet Stock SAV reste pour les autres cas.

**12/11/2026 (Karol)** : à l'écran, ce type s'appelle **« Retrait »**
(libellé court) ; le code `annulation_export` ne change pas (base Stock, n8n,
lignes existantes). Un retrait du panneau porte sur une ligne de la commande
(`ligne_id`), jamais sur le catalogue : un cadeau à un grammage non vendu
(2 g) se retire tel qu'il est dans la commande.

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

**Le texte de promotion est retiré aussi** (relevé Store API du 23/09/2026) :
« 🎁 – SMALL BUD OG (2 grammes achetés = 1 gramme offert ; 15 g max) - 10
grammes » est compté en **SMALL BUD OG, 10 g**, avec les identifiants boutique
du vrai produit SMALL BUD OG. Sans ce nettoyage, le stock aurait deux variétés
pour une seule fleur. Cinq cadeaux portent cette parenthèse sur la boutique,
toujours en fin de nom ; les autres noms à plusieurs nombres (gummies
« 60MG – POT DE 6 ») sont des produits simples sans grammage, jamais comptés.
À confirmer par Karol : si le stock cadeau est tenu à part chez Lukasz, il
faudra garder le préfixe.

## D11. L'état d'export se lit EN DIRECT chez WooCommerce ; la meta est `woe_order_exported`

**Relevé par Karol en production le 23/09/2026** (`evenements_woo`) : la
commande exportée 457166 porte `woe_order_exported = 1` ; une commande
Processing non exportée ne porte **pas** la meta. Plugin : *Advanced Order
Export for WooCommerce* (préfixe `woe_`), pas SkyVerge. Défauts du code :
`CRM_EXPORT_META_CLES=woe_order_exported`, exportée si `1`,
`CRM_EXPORT_META_ABSENTE=non_exportee`. Rien à poser dans l'environnement.

**La lecture est toujours en direct**, par le webhook n8n `crm-commande-lire`
(`GET /wc/v3/orders/{id}`), **jamais depuis `evenements_woo`** : la meta n'y
apparaît que si un webhook est arrivé après l'export, et une commande
exportée restée en Processing peut ne pas l'avoir dans son dernier webhook.
Si la lecture en direct échoue (n8n ou WooCommerce injoignable, commande
inconnue), l'état est **inconnu** : une annulation est refusée avec « Réessayez
dans un instant, votre saisie est conservée », le panneau de Saad l'écrit et
laisse faire.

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

## D16. Migration 018 : `UPDATE` sur `commandes` ramené aux colonnes

Demande de Karol du 23/09/2026. La migration 016 accordait `UPDATE` de toute
la table `commandes` ; la 014 avait posé la doctrine inverse (colonne par
colonne, pour que n8n reste seul écrivain de `statut`, `primo`, `client_id`,
`tracking`, `pays`). La 018 fait `REVOKE UPDATE ON TABLE commandes` puis
`GRANT UPDATE (total_cts, maj_le, suivi_ecarte_le)` — les deux colonnes que
le panneau écrit, plus celle de la 014. `grants.sql` et `verif-crm-web.sql`
suivent. Vérifié : l'UPDATE du panneau passe en `crm_web`, un UPDATE de
`statut` est refusé, le banc de Saad passe.

## D17. Un produit hors catalogue s'annule seulement s'il vient d'une ligne de commande

Un produit qu'on **enlève** d'une commande peut ne plus être au catalogue
(retiré de la vente, cadeau simple). Depuis le 27/09, le panneau « Modifier »
envoie ces lignes avec le grammage lu dans le nom du produit, et le serveur
(`preparerLigneCatalogue`, hors catalogue autorisé pour un retrait) les
accepte sans identifiant boutique, comme pour une ligne de commande. Un
**ajout**, lui, se fait toujours au catalogue. Tapée à la main dans l'onglet
Stock SAV sans le drapeau `hors_catalogue`, une variété inconnue reste
refusée : le catalogue protège de la faute de frappe, pas du produit disparu.

## D18. Une commande « Non validée » ou « En attente » n'a jamais de mouvement de stock

Brief du 29/09/2026 (partie 0). Rien n'est parti pour une commande annulée,
remboursée, en attente de paiement ou dont l'attente a expiré : le panneau
« Modifier » n'y écrit que la note (message court « Commande non validée :
note seule, stock inchangé »), un renvoi n'y écrit pas de mouvement, et le
serveur refuse (409) ce que l'écran n'aurait pas dû proposer — dans
`/api/commandes/:id/modifier` comme dans la saisie manuelle de Stock SAV.
La règle vit dans `statut-commande.js` (`STATUTS_CRM_SANS_STOCK`,
`stockAutorise`, `messageNoteSeule`), une seule fois pour les deux côtés.

**Exception** : « Retour revendable » (+), qui rend de la fleur au stock — une
commande remboursée est justement le cas normal d'un retour. La
contre-passation, qui ne fait qu'annuler, passe toujours.

**Signalement, jamais de contre-passation automatique.** Une commande qui a
des sorties de stock SAV vivantes et passe « Non validée » après coup, ou une
note écrite pendant « En attente » (`notes_commande.statut_crm`, migration
026) sur une commande payée depuis sans mouvement postérieur : le serveur les
calcule à la lecture (`GET /api/stock/alertes`), les affiche en tête de Stock
SAV avec « Ignorer », et écrit leur première apparition dans
`journal_actions` (action `alerte_stock`, motif = clé) — c'est la ligne de
l'Historique. Vérification toutes les 15 minutes, comme la collecte des avis.
Jay décide ; le CRM ne contre-passe rien tout seul.

**12/11/2026 (Karol)** : l'alerte « commande annulée » compte aussi les
**retraits** (+, `annulation_export`) vivants : un retrait compense un export
qui n'aura pas lieu si la commande est annulée avant. Grammes sortis et
grammes retirés sont affichés à part, jamais additionnés.

## D19. Les renvois et les retours créent leurs mouvements eux-mêmes

Brief du 29/09/2026 (parties 3 et 4, migration 028). Jay ne saisit plus
« Renvoi colis perdu » ni « Retour revendable » à la main dans Stock SAV :
les mouvements naissent de ses gestes, et la saisie manuelle reste pour les
exceptions.

**Renvoi.** Quand la commande est connue du CRM, les produits se choisissent
au catalogue (`ChoixProduits`, le même composant que le panneau Modifier —
produit, palier ou poids libre, quantité, « reprendre les produits de la
commande »). Le texte « Produits renvoyés » du Google Sheet est **généré**
(« 2 × 4 g GORILLA GLUE ; 3 g WHITE WIDOW V3 ») ; le corps envoyé aux
webhooks n8n (`corpsRenvoiSheet`) ne change pas. Enregistrer écrit le renvoi
ET ses mouvements « Renvoi colis perdu » (−) dans la même transaction (uuid
de saisie, uuid dérivés, `ON CONFLICT DO NOTHING` : un nouvel essai ne
recrée rien), puis le Sheet et le stock après COMMIT. Modifier les produits
contre-passe les mouvements vivants et en crée de nouveaux ; supprimer
contre-passe. `mouvements_sav.renvoi_id` porte le lien, sans FK. Une
commande inconnue du CRM garde le texte libre, sans mouvement.

**Retour.** Le n° de commande remplit le client et propose les produits de
la commande (quantité ajustable, poids libre pour un retour partiel).
**Aucun mouvement à la création**, quel que soit le statut. Au passage à
« Reçu à l'entrepôt », Jay confirme par produit la quantité **revendable** :
mouvement « Retour revendable » (+) pour celle-ci seulement ; le reste va au
journal (`retour_recu`). `retours.recu_le` fige la réception : une seule
fois. Supprimer un retour reçu contre-passe. Un retour sur une commande
remboursée est autorisé (exception de D18).

**Rien de rétroactif** : renvois et retours existants ont `lignes` NULL, ils
ne bougent pas.

**12/11/2026** : les lignes d'un renvoi ou d'un retour ne repassent plus
toutes au catalogue à chaque étape. Une ligne dont la variété est dans la
commande (cadeau compris, grammage quelconque) ou déjà enregistrée sur ce
renvoi / ce retour passe telle quelle ; le catalogue ne lui donne que ses
identifiants et peut être injoignable. Les autres lignes restent contrôlées
au catalogue, comme un ajout. Banc : `outils/bancs/route-retours-renvois.mjs`.
