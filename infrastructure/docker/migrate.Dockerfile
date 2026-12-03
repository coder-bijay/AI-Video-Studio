# syntax=docker/dockerfile:1.7
# One-shot job: applies Prisma migrations before api/workers start.
FROM node:22.12-bookworm-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install -g pnpm@10.28.0
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter=@uvs/database...
USER node
CMD ["pnpm", "--filter=@uvs/database", "db:deploy"]
