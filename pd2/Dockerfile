# Potato Dungeons 2.0 — statische Dateien + WebSocket-Server in einem Container
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY index.html sw.js manifest.webmanifest CREDITS.md ./
COPY server ./server
COPY src ./src
COPY css ./css
COPY vendor ./vendor
COPY assets ./assets
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null || exit 1
CMD ["node", "server/server.js"]
