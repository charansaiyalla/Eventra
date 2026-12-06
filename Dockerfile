# syntax=docker/dockerfile:1.7
#
# Eventra API and background worker (one image, two commands).
#
#   docker build -t eventra-server .
#   docker run --env-file server/.env -p 4000:4000 eventra-server                 # API
#   docker run --env-file server/.env eventra-server node dist/worker.js          # worker
#
# No secrets are baked in: configuration comes from the environment at runtime.
# The web client is a static build deployed separately (Vercel; see vercel.json).

ARG NODE_VERSION=22.20.0

FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable
WORKDIR /repo

# --- build: install the server's dependency graph, compile shared + server ------------
FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
# Scripts are skipped (the root postinstall needs sources); native modules used
# here ship prebuilt binaries.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts --filter @eventra/server...
COPY shared shared
COPY server server
RUN pnpm --filter @eventra/shared build \
 && pnpm --filter @eventra/server build \
 && pnpm --filter @eventra/server deploy --prod --legacy --ignore-scripts /out

# --- runtime: production dependencies and compiled JS only, non-root -----------------
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
# Liveness for the API container (workers use WORKER_HEALTH_PORT if the host probes them).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# node (not npm/pnpm) as PID 1 receives SIGTERM directly → graceful shutdown.
CMD ["node", "dist/server.js"]
