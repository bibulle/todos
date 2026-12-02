# ── build : appli Angular + backend TypeScript ──────────────────────────────
FROM node:24-slim AS build
WORKDIR /src
# pas de téléchargement de mongod (outil de test uniquement)
ENV MONGOMS_DISABLE_POSTINSTALL=1
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --no-audit --no-fund
COPY backend backend
COPY frontend frontend
COPY VERSION .
RUN npm run build

# ── dépendances de production du backend uniquement ─────────────────────────
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --omit=dev --workspace=backend --include-workspace-root=false --no-audit --no-fund

# ── image finale ────────────────────────────────────────────────────────────
FROM node:24-slim
ENV NODE_ENV=production \
    DB_PATH=/data/todos.db \
    PORT=8000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /src/backend/dist ./dist
COPY --from=build /src/frontend/dist/frontend/browser ./public
COPY backend/package.json ./package.json
COPY VERSION .

RUN mkdir -p /data && chown node /data
USER node
VOLUME /data
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server.js"]
