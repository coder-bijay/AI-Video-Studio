# syntax=docker/dockerfile:1.7
# Build:  docker build -f infrastructure/docker/node-service.Dockerfile --build-arg APP=api .
ARG NODE_VERSION=22.23-bookworm-slim

FROM node:${NODE_VERSION} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@10.28.0
WORKDIR /repo

FROM base AS build
# Which app to build (api, content-worker, ...). Render passes service env vars as build args.
ARG APP
RUN test -n "$APP" || { echo "Set the APP build arg (api, content-worker, ...)"; exit 1; }
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@uvs/${APP}...
RUN pnpm --filter=@uvs/${APP} deploy --prod --legacy /out

FROM node:${NODE_VERSION} AS runtime
ARG APP
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
STOPSIGNAL SIGTERM
CMD ["node", "dist/main.js"]
