# syntax=docker/dockerfile:1.7
# Independent image for @avs/verification-worker. Build from the repo root:
#   docker build -f apps/verification-worker/Dockerfile -t avs-verification-worker .
FROM node:22.12-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN pnpm dlx turbo@2 prune @avs/verification-worker --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@avs/verification-worker... \
 && pnpm --filter @avs/verification-worker deploy --prod /app \
 && for d in /app/node_modules/.pnpm/@prisma+client@*/node_modules; do \
      cp -R /repo/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma "$d/"; done
# ↑ `pnpm deploy` installs @prisma/client without the client `prisma generate` built above
#   (engine included, for this platform); without it every service crashes on start.

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app .
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "process.exit(0)"
CMD ["node", "dist/main.js"]
