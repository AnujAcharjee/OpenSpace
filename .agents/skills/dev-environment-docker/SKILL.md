---
name: dev-environment-docker
description: >-
  Use this skill when starting, stopping, configuring, or troubleshooting local development services,
  Docker containers (PostgreSQL, Redis), Docker Compose environments, Caddy TLS reverse proxy,
  or environment variable configuration across the OpenSpace project.
---

# Development Environment & Docker Operations

This guide covers local environment setup, running backing services (PostgreSQL & Redis) via Docker, configuring environment variables, and orchestrating production container deployments.

---

## 1. Quick Start Workflow

### Step 1: Environment Setup

Copy the template files into place:

```bash
# In project root (cd project)
cp .env.dev.example .env.dev
cp apps/web/.env.example apps/web/.env
```

Ensure `project/.env.dev` contains:

```env
DATABASE_URL=postgresql://postgres:password@localhost:5432/openspace
REDIS_URL=redis://localhost:6379
JWT_SECRET=dev_jwt_secret_change_me
GATEWAY_INTERNAL_SECRET=dev_gateway_secret_change_me
```

### Step 2: Start Backing Infrastructure (Docker)

Launch PostgreSQL 16 and Redis 7:

```bash
# In project root (cd project)
pnpm docker:dev
```

Verify the containers are healthy:

```bash
docker ps --filter "name=openspace_"
```

### Step 3: Run Database Migrations

```bash
# In project root (cd project)
pnpm --filter @repo/db db:migrate
pnpm --filter @repo/db db:generate
```

### Step 4: Start All Applications (Turborepo)

```bash
# In project root (cd project)
pnpm dev
```

Turbo will boot:

- `project/apps/web` (Next.js with Turbopack)
- `project/apps/api`
- `project/apps/api/src/outbox.ts` (separate worker using the API image in production)
- `project/apps/ws`

---

## 2. Local and production routing

Use [.env.dev.example](../../../.env.dev.example) for local ports. Production Caddy routes REST and WebSockets separately. Inspect [single-host override](../../../docker-compose.single.yml), [API host Compose](../../../docker-compose.api.yml), and [WebSocket host Compose](../../../docker-compose.ws.yml) for topology and variables.

## 3. Managing Docker Dev Infrastructure

| Action                   | Command                                                                | Details                                                 |
| :----------------------- | :--------------------------------------------------------------------- | :------------------------------------------------------ |
| **Start Dev Services**   | `pnpm docker:dev`                                                      | Starts Postgres & Redis in background with healthchecks |
| **Stop Dev Services**    | `pnpm docker:dev:down`                                                 | Stops containers without removing data volumes          |
| **Inspect Redis CLI**    | `docker exec -it openspace_redis_dev redis-cli`                        | Access interactive Redis shell                          |
| **Inspect Postgres SQL** | `docker exec -it openspace_postgres_dev psql -U postgres -d openspace` | Access interactive psql shell                           |
| **Wipe Dev DB Volumes**  | `docker compose -f project/docker-compose.dev.yml down -v`             | Resets Postgres & Redis data completely                 |

---

## 4. Multi-Stage Docker Builds (`project/Dockerfile`)

The root `project/Dockerfile` is parameterized using the `APP_NAME` build argument:

```bash
# Build specific service container (from project/)
docker build -t openspace:api --build-arg APP_NAME=api .
```

To run the complete production stack from published images:

```bash
# From project/
docker compose --env-file .env.production -f docker-compose.api.yml -f docker-compose.ws.yml -f docker-compose.single.yml up -d --wait
```

### Key Production Docker Characteristics:

- **Node Alpine Base**: Minimal image footprint.
- **Pruned Project Monorepo**: Uses `turbo prune --scope=${APP_NAME} --docker` to isolate only necessary packages.
- **Prisma Generation**: Generates client types during the build stage before compiling TypeScript.
- **Isolated Network**: All services communicate over internal bridge `openspace_net`. Caddy is the only exposed edge container.

---

## 5. Troubleshooting Common Issues

- **Port Collision**: If `5432` or `6379` is already in use by local services, stop existing local services (`net stop postgresql` / `brew services stop redis`) or change host port in `project/docker-compose.dev.yml`.
- **Prisma Connection Refused**: Ensure container healthcheck is green (`docker inspect --format='{{json .State.Health}}' openspace_postgres_dev`).
- **Caddy SSL Errors on Localhost**: Caddy is configured for production domains. For local testing without a domain, set `API_DOMAIN=localhost` in `project/.env`.
