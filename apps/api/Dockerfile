# syntax=docker/dockerfile:1.7
# Independent image for @avs/api. Build from the repo root:
#   docker build -f apps/api/Dockerfile -t avs-api .
FROM node:22.12-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN pnpm dlx turbo@2 prune @avs/api --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@avs/api... \
 && pnpm --filter @avs/api deploy --prod /app \
 && for d in /app/node_modules/.pnpm/@prisma+client@*/node_modules; do \
      cp -R /repo/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma "$d/"; done
# ↑ `pnpm deploy` installs @prisma/client without the client `prisma generate` built above
#   (engine included, for this platform); without it every service crashes on start.

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder --chown=node:node /app .
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
EXPOSE 4000
CMD ["node", "dist/main.js"]
