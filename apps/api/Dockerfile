# Build context: repository root (pnpm workspace).
FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# All workspace manifests: the shared lockfile must match the whole workspace.
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
# Needed by the api's postinstall (prisma generate).
COPY apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --filter api...
COPY apps/api apps/api
RUN pnpm --filter api build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /repo /repo
WORKDIR /repo/apps/api
EXPOSE 3000
USER node
# Apply pending migrations, seed an empty database (demo data, skipped when there is any user), then start.
# `migrate deploy` only runs committed migrations (never generates SQL).
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node dist/scripts/seed.js --if-empty && exec node dist/main.js"]
