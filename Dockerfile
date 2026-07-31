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

COPY vite.config.js index.html ./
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
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js ./
COPY --from=build /app/dist ./dist

# UTILISATEUR NON ROOT. L'image node fournit deja l'utilisateur « node »
# (uid 1000). Les fichiers copies appartiennent a root et restent lisibles :
# l'appli ne fait que les lire, elle n'ecrit jamais dans son image.
USER node

# Documentaire : Traefik joint le conteneur par le reseau root_default, aucun
# port n'est publie sur l'hote.
EXPOSE 3000

# Forme exec, sans shell : le processus Node est PID 1 et recoit donc SIGTERM
# directement. Avec la forme shell, le signal irait au shell et l'arret propre
# du pool ne se ferait jamais — ce qui saturerait le CONNECTION LIMIT au
# redeploiement. Voir server.js, section 5.
CMD ["node", "server.js"]
