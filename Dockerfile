# ─── Stage 1: Base ────────────────────────────────────────────────────────────
FROM node:22-alpine AS base
WORKDIR /app
RUN npm install -g pnpm@10.33.0

# ─── Stage 2: Pruner ──────────────────────────────────────────────────────────
FROM base AS pruner
ARG APP_NAME
WORKDIR /app
COPY . .
RUN pnpm dlx turbo@2.9.6 prune ${APP_NAME} --docker

# ─── Stage 3: Builder ─────────────────────────────────────────────────────────
FROM base AS builder
ARG APP_NAME
WORKDIR /app

COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN pnpm install --frozen-lockfile

COPY --from=pruner /app/out/full/ .
RUN pnpm --filter @repo/db exec prisma generate
RUN pnpm turbo run build --filter=${APP_NAME}...

# ─── Stage 4: Production Runner ──────────────────────────────────────────────
FROM node:22-alpine AS runner
WORKDIR /app

ARG APP_NAME
ENV APP_NAME=${APP_NAME}
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/${APP_NAME} ./apps/${APP_NAME}

WORKDIR /app/apps/${APP_NAME}

CMD ["node", "dist/index.js"]
