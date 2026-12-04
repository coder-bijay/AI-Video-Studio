# syntax=docker/dockerfile:1.7
# Video worker image: FFmpeg + Unicode fonts (English & Nepali). Templates are plain FFmpeg (no Remotion/Chromium).
#   docker build -f apps/video-worker/Dockerfile -t avs-video-worker .
FROM node:22.12-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate \
 && apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM base AS pruner
WORKDIR /repo
COPY . .
RUN pnpm dlx turbo@2 prune @avs/video-worker --docker

FROM base AS builder
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
RUN pnpm turbo run build --filter=@avs/video-worker... \
 && pnpm --filter @avs/video-worker deploy --prod /app \
 && for d in /app/node_modules/.pnpm/@prisma+client@*/node_modules; do \
      cp -R /repo/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma "$d/"; done
# ↑ `pnpm deploy` installs @prisma/client without the client `prisma generate` built above
#   (engine included, for this platform); without it every service crashes on start.

FROM base AS runner
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg \
      fonts-noto-core fonts-noto-color-emoji fontconfig \
 && fc-cache -f && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FONT_FILE=/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf \
    FONT_FILE_DEVANAGARI=/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf \
    TEMP_STORAGE_PATH=/tmp/universal-video
COPY --from=builder --chown=node:node /app .
USER node
HEALTHCHECK --interval=30s --timeout=5s CMD ffmpeg -version >/dev/null || exit 1
CMD ["node", "dist/main.js"]
