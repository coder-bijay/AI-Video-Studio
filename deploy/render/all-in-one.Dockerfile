# syntax=docker/dockerfile:1.7
# Free-plan Render image: the API and all four workers in ONE container (Render has no free
# background workers). Start-up applies migrations, creates the first login if it is missing,
# then runs every process; if any process exits, the container exits and Render restarts it.
#   docker build -f deploy/render/all-in-one.Dockerfile .
ARG NODE_VERSION=22.23-bookworm-slim

FROM node:${NODE_VERSION} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@10.28.0
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@uvs/api... --filter=@uvs/content-worker... \
      --filter=@uvs/verification-worker... --filter=@uvs/video-worker... --filter=@uvs/publishing-worker...
# The API on its own; the four workers as ONE bundle (deploy/render/workers) so they load a single
# copy of Prisma, BullMQ and the shared packages: about half the memory of four separate copies.
RUN pnpm --filter=@uvs/api deploy --prod --legacy /out/api \
 && pnpm --filter=@uvs/render-workers deploy --prod --legacy /out/workers
# Migration tooling: the Prisma CLI with prisma.config.ts, which reads ../../prisma.
RUN pnpm --filter=@uvs/database deploy --legacy /out/packages/database \
 && cp -R prisma /out/prisma

FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    TEMP_STORAGE_PATH=/tmp/universal-video
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg espeak-ng ca-certificates fonts-noto-core fonts-noto-color-emoji fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/universal-video && chown node:node /tmp/universal-video
WORKDIR /srv
COPY --from=build --chown=node:node /out ./
COPY --chown=node:node deploy/render/start-all.sh deploy/render/workers.mjs ./
USER node
STOPSIGNAL SIGTERM
CMD ["bash", "/srv/start-all.sh"]
