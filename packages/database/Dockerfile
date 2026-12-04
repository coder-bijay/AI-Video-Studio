# syntax=docker/dockerfile:1.7
# One-shot migration image: `prisma migrate deploy`, then (SEED_ON_START=true) the idempotent
# owner/rules seed. Runs to completion before the API and workers start.
#   docker build -f packages/database/Dockerfile -t avs-migrate .
FROM node:22.12-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN pnpm dlx turbo@2 prune @avs/database --docker

FROM base AS runner
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
# Dev dependencies are kept on purpose: the prisma CLI runs the migrations.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm --filter @avs/database build && chown -R node:node /repo
ENV NODE_ENV=production
USER node
WORKDIR /repo/packages/database
# No package manager at runtime: the container has no internet route (corepack would try to fetch pnpm).
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && if [ \"$SEED_ON_START\" = true ]; then node dist/seed.js; fi"]
