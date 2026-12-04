# ---------- FixNexus AI: one container = React UI (static) + Express API + SQLite ----------
# Build stage: install everything, build the UI, then drop dev dependencies.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# Runtime stage: small image, non-root user.
FROM node:22-slim
ENV NODE_ENV=production \
    PORT=8080 \
    DB_PATH=/tmp/fixnexus.db \
    RESEED_ON_BOOT=true \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/server ./server
COPY --from=build --chown=node:node /app/tsconfig.server.json ./
USER node
EXPOSE 8080
# The synthetic database (about 1 s to build) is created on every cold start in /tmp.
CMD ["node", "--import", "tsx", "server/index.ts"]
