# syntax=docker/dockerfile:1.7
# Render image for @avs/api: the normal API image plus the migration tooling, because Render
# runs `preDeployCommand` (prisma migrate deploy + idempotent seed) inside the service's image.
# Build from the repo root:  docker build -f deploy/render/api.Dockerfile .
FROM node:22.12-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN pnpm dlx turbo@2 prune @avs/api --docker
RUN mkdir /db && cd /repo && pnpm dlx turbo@2 prune @avs/database --docker --out-dir /db

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@avs/api... \
 && pnpm --filter @avs/api deploy --prod /app \
 && for d in /app/node_modules/.pnpm/@prisma+client@*/node_modules; do \
      cp -R /repo/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma "$d/"; done

FROM base AS migrator
WORKDIR /migrate
COPY --from=pruner /db/json/ .
# Dev dependencies kept on purpose: the prisma CLI runs the migrations.
RUN pnpm install --frozen-lockfile
COPY --from=pruner /db/full/ .
RUN pnpm --filter @avs/database build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app .
COPY --from=migrator --chown=node:node /migrate /migrate
USER node
CMD ["node", "dist/main.js"]
