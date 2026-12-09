# syntax=docker/dockerfile:1.7
# Video worker: FFmpeg, Chromium (for Remotion rendering) and fonts incl. Devanagari for Nepali.
ARG NODE_VERSION=22.23-bookworm-slim

FROM node:${NODE_VERSION} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@10.28.0
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@uvs/video-worker...
RUN pnpm --filter=@uvs/video-worker deploy --prod --legacy /out

FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    REMOTION_CHROME_EXECUTABLE=/usr/bin/chromium \
    TEMP_STORAGE_PATH=/tmp/universal-video
# Security updates first; npm and corepack are not needed at runtime (see node-service.Dockerfile).
RUN apt-get update && apt-get upgrade -y --no-install-recommends \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    && apt-get install -y --no-install-recommends \
      ffmpeg espeak-ng chromium ca-certificates \
      fonts-noto-core fonts-noto-color-emoji fonts-noto-cjk \
      libnss3 libatk-bridge2.0-0 libgbm1 libxkbcommon0 libasound2 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/universal-video && chown node:node /tmp/universal-video
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
STOPSIGNAL SIGTERM
CMD ["node", "dist/main.js"]
