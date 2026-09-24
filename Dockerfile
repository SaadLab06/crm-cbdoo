# =====================================================================
# CRM SAV CBDOO — image unique : API Express + appli React compilee
# =====================================================================
#
# CONSTRUITE SUR LE VPS, jamais sur le Mac : le Mac est ARM, le VPS x86.
# Construire sur place supprime la question de l'architecture croisee.
#
# Node 24.18.1 « Krypton ». Verifie le 31/07/2026 sur le calendrier officiel :
# ligne 24 en Active LTS jusqu'au 20/10/2026, puis maintenance jusqu'au
# 30/04/2028. La ligne 22 est en maintenance depuis le 21/10/2025 : ne pas y
# revenir. Tag complet avec le patch, jamais « node:24 » ni « node:lts » —
# une image qui change sous les pieds est une panne qu'on ne reproduit pas.
#
# trixie-slim = Debian 13, la stable courante. Pas d'alpine : la musl n'apporte
# rien ici — express et pg sont du JavaScript pur, sans compilation native — et
# les quelques dizaines de megaoctets economises ne valent pas une variante de
# libc de moins sur laquelle chercher un jour de panne.
#
# ORDRE DES COUCHES : du plus stable au plus volatil. package.json et le
# verrou d'abord, npm ci ensuite, le code source en dernier. Un deploiement
# ordinaire ne touche que src/ : seul le build Vite est refait, npm ci reste
# en cache. Voir aussi .dockerignore, qui garde db/, infra/ et reference/ hors
# du contexte pour qu'une modification de CLAUDE.md n'invalide rien.
# =====================================================================


# ---------------------------------------------------------------------
# Etage 1 — construction du front. Jete a la fin.
# ---------------------------------------------------------------------
FROM node:24.18.1-trixie-slim AS build

WORKDIR /app

# npm ci — et non npm install — exige package-lock.json et installe
# exactement ce qu'il decrit. C'est ce qui rend le build reproductible : deux
# constructions du meme commit donnent les memes dependances.
COPY package.json package-lock.json ./
RUN npm ci

# LES MODULES PARTAGES DE LA RACINE SE COPIENT UN PAR UN, ET C'EST LE
# PIEGE. src/ importe `../sms-segments.js` et `../composition-commande.js` :
# ils sont hors de src/, donc `COPY src ./src` ne les emporte pas. Un module
# ajoute a la racine et oublie ici casse le build a `npm run build`, avec un
# UNRESOLVED_IMPORT — et seulement dans l'image, jamais sur le poste, ou le
# fichier est la. Arrive le 22/09/2026 avec composition-commande.js.
COPY vite.config.js index.html sms-segments.js composition-commande.js mouvements-stock.js \
     libelles-commande.js config-metier.js statut-commande.js ./
COPY src ./src
RUN npm run build


# ---------------------------------------------------------------------
# Etage 2 — image d'execution. C'est celle qui tourne.
# ---------------------------------------------------------------------
FROM node:24.18.1-trixie-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app

# --omit=dev : ni Vite, ni React, ni leurs dependances transitives dans
# l'image finale. Elles ont servi a produire dist/ et n'ont plus rien a y
# faire. Le processus Node n'a besoin que d'express et de pg.
# C'est aussi pourquoi react et react-dom sont en devDependencies dans
# package.json : ils sont empaquetes dans dist/ par Vite, jamais charges par
# Node a l'execution. La convention habituelle les mettrait en dependencies ;
# ici la definition retenue est stricte — « dependencies = ce dont le
# processus Node a besoin pour tourner ».
# --chmod=644 N'EST PAS DECORATIF, il repare une panne reelle du 01/08/2026.
#
# COPY, sans drapeau, PRESERVE les bits de permission du disque source. Or git
# ecrit les fichiers d'un `git pull` avec le umask de la session qui le lance :
# un `umask 077` encore actif dans le shell a produit un server.js en 600
# root:root sur le VPS, et COPY l'a fidelement recopie tel quel. Le conteneur
# tourne en `node` (uid 1000), qui ne pouvait donc pas lire son propre point
# d'entree. EACCES au demarrage, sans un mot sur git ni sur le umask.
#
# --chmod ECRASE les bits de la source : l'image ne depend plus des
# permissions du disque qui l'a construite. C'est ce drapeau qui fait le
# travail. --chown=node:node est defensif : il suffirait a lui seul ici — node
# deviendrait proprietaire, et 600 accorde rw au proprietaire — mais il ne
# corrigerait rien si la source etait en 000, et il cesserait de proteger le
# jour ou USER changerait. On garde les deux, en sachant lequel porte quoi.
#
# package.json DOIT etre lisible a l'execution, pas seulement server.js : Node
# le lit pour resoudre "type": "module" et decider comment charger le .js.
# Illisible, `import` echouerait avec une erreur qui parle de modules, pas de
# permissions.
#
# --chmod exige BuildKit, actif par defaut avec Compose v2. Si un jour le
# build echoue sur « Unknown flag: chmod », remplacer par --chown seul plus un
# `RUN chmod 644 package.json package-lock.json server.js`, qui marche partout.
COPY --chown=node:node --chmod=644 package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# sms-segments.js est a la RACINE et non dans src/, parce qu'il sert des deux
# cotes : le front pour avertir Jay en direct, le serveur pour refuser le « | ».
# server.js ne peut pas importer depuis src/, ce repertoire n'entre pas dans
# l'image d'execution. Le module doit donc etre copie explicitement ici.
# --chmod=644 comme les autres : les fichiers du VPS sont en 600 depuis
# l'incident du umask, c'est ce drapeau qui les rattrape.
# composition-commande.js et catalogue-boutique.js suivent la meme regle que
# sms-segments.js, pour « Modifier la commande » : le premier est partage
# avec src/Commandes.jsx (l'apercu montre a Jay ce que le serveur va
# construire, parce que c'est le meme code), le second lit le catalogue de la
# boutique. server.js importe les deux au CHARGEMENT : les oublier ici ne
# casse pas le build, ca casse le demarrage du conteneur, en boucle.
COPY --chown=node:node --chmod=644 server.js sms-segments.js \
     composition-commande.js catalogue-boutique.js mouvements-stock.js \
     libelles-commande.js config-metier.js statut-commande.js ./

# PAS de --chmod ici, et c'est deliberé : --chmod s'applique aussi aux
# REPERTOIRES, et un repertoire en 644 perd son bit d'execution, donc ne peut
# plus etre traverse. dist/ deviendrait illisible pour une autre raison.
# Ce n'est de toute facon pas necessaire : ces fichiers sont produits par
# l'etage de build A L'INTERIEUR de l'image, avec le umask de l'image, jamais
# avec celui du disque du VPS. Ils sortent deja en 644 et 755.
COPY --from=build --chown=node:node /app/dist ./dist

# UTILISATEUR NON ROOT. L'image node fournit deja l'utilisateur « node »
# (uid 1000). L'appli ne fait que lire ces fichiers, elle n'ecrit jamais dans
# son image.
USER node

# Documentaire : Traefik joint le conteneur par le reseau root_default, aucun
# port n'est publie sur l'hote.
EXPOSE 3000

# Forme exec, sans shell : le processus Node est PID 1 et recoit donc SIGTERM
# directement. Avec la forme shell, le signal irait au shell et l'arret propre
# du pool ne se ferait jamais — ce qui saturerait le CONNECTION LIMIT au
# redeploiement. Voir server.js, section 5.
CMD ["node", "server.js"]
