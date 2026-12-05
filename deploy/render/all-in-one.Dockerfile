# syntax=docker/dockerfile:1.7
# Free-plan Render image: the API and all four workers in ONE container (Render has no free
# background workers). Start-up runs migrations + the idempotent seed, then every process;
# if any process exits the container exits and Render restarts it.
#   docker build -f deploy/render/all-in-one.Dockerfile .
FROM node:22.12-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN pnpm dlx turbo@2 prune @avs/api @avs/content-worker @avs/verification-worker @avs/video-worker @avs/publishing-worker @avs/database --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@avs/api... --filter=@avs/content-worker... --filter=@avs/verification-worker... \
      --filter=@avs/video-worker... --filter=@avs/publishing-worker... --filter=@avs/database \
 && for a in api content-worker verification-worker video-worker publishing-worker; do \
      pnpm --filter @avs/$a deploy --prod /out/$a \
      && for d in /out/$a/node_modules/.pnpm/@prisma+client@*/node_modules; do \
           cp -R /repo/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma "$d/"; done; \
    done
# ↑ `pnpm deploy` installs @prisma/client without the generated client; copy it in.

FROM base AS runner
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fontconfig \
 && fc-cache -f && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FONT_FILE=/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf \
    FONT_FILE_DEVANAGARI=/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf \
    TEMP_STORAGE_PATH=/tmp/universal-video
COPY --from=builder --chown=node:node /out /srv
# Migration tooling (prisma CLI is a dev dependency, so keep the built database package).
COPY --from=builder --chown=node:node /repo /repo
COPY --chown=node:node deploy/render/start-all.sh /srv/start-all.sh
USER node
CMD ["bash", "/srv/start-all.sh"]
