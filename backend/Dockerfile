# syntax=docker/dockerfile:1.7

FROM node:24-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@12.23.0 --activate
WORKDIR /app

# Full dependency tree, needed to compile TypeScript.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm build

# Production-only dependency tree for the runtime image.
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# One image, two commands: `node dist/server.js` or `node dist/worker.js`.
# It also carries `dist/migrate.js` and the drizzle/ folder so a migration job
# can use the same tag.
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY public ./public
COPY package.json ./
COPY drizzle ./drizzle

RUN addgroup -S app && adduser -S -G app app
USER app

# 8080 is the API; 9464 is the worker's metrics endpoint.
EXPOSE 8080 9464
CMD ["node", "dist/server.js"]
