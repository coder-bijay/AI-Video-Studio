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
# Security updates for the base system; npm and corepack are not needed to run the service,
# and their bundled packages carry known vulnerabilities, so they are removed.
# Changes daily in CI/deploy (build-arg), so the security-update layer below is rebuilt instead of
# reused from the build cache with packages that have known fixes since.
ARG SECURITY_UPDATES_DATE=unset
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ARG APP
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
STOPSIGNAL SIGTERM
CMD ["node", "dist/main.js"]
