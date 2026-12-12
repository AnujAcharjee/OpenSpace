# OpenSpace Architecture Update Plan

> **Execution Mode**: Step-by-step on explicit user instruction. Do not start any phase or edit code without user confirmation for that step.

---

## Target Architecture Summary (Baseline Decisions)

| Decision Area | Agreed Direction | Default Assumption (Override Anytime) |
| :--- | :--- | :--- |
| **Q1. Topology** | Consolidate stateless APIs + private internal network | Merge `chat-service` and `http-service` into `apps/api-service` (Phase 4); keep `api-gateway`, `api-service`, and `ws-service`; no public ports on `ec2-realtime` |
| **Q2. WS Ingress** | Gateway-fronted WebSockets (Ticket + Edge checks) | Route all client WS connections through `Caddy -> api-gateway (/ws) -> ws-service`; gateway validates `Origin`, rate limits, and injects `x-gateway-secret` on `upgrade`; `ws-service` validates `req.user`-minted `?ticket=` |
| **Q3. Write Path** | Single canonical synchronous write + Pub/Sub | Standardize on `POST /api/v1/chat/messages`; retire `publishMessage` + `StreamWorker` (re-add Stream consumer only when async side-effects exist) |
| **Q4. Schema & Auth** | Formalize room privacy/topics & strict authZ | Add `isPrivate` + `topics` to `ChatRoom`; adopt `prisma migrate`; enforce ownership/membership checks; scrub `email` from user search |
| **Q5. Realtime Scope** | Presence & typing indicators | Add TTL-backed presence + ephemeral typing Pub/Sub; defer DB-persisted read receipts |
| **Q6. Ops & CI/CD** | Full production hardening | Atomic Lua rate limiter, Redis resilience, real `/ready` probes, `turbo prune` Node 22 Dockerfiles, rolling deploys |

---

## Phase 1: Critical Security & Authorization Fixes (Non-Breaking)

- [x] **1.1 Fix WebSocket ticket impersonation (`issueTicket`)**
  - **File**: `apps/http-service/src/controllers/user/issueTicket.ts`
  - **Change**: Mint `ws-ticket:<uuid>` strictly from `req.user` (`x-user-id`, `x-user-username`, `x-user-email` injected by `api-gateway`), ignoring `req.body`. Reject with `401` if `req.user?.id` is missing.
  - **Schema**: Update `issueTicketSchema` in `packages/validation/src/schemas/user.ts` so `body` is optional/empty (keeping backward compatibility during rollout if needed).

- [x] **1.2 Enforce room membership on WS `join_room`**
  - **Files**: `apps/ws-service/src/wss.ts`, `apps/ws-service/src/subscriptionManager.ts`
  - **Change**: Before calling `subscriptionManager.joinRoom(ws, roomId)` on client `join_room` messages, verify `ws.user.id` is a member of `roomId` (check Redis `room:<roomId>:members` set, fallback/heal from `prisma.chatRoomMember`). Return a structured WS error frame on unauthorized join attempts.

- [x] **1.3 Enforce authorship & room membership in `chat-service`**
  - **Files**: `apps/chat-service/src/controllers/editMessageText.ts`, `deleteMessage.ts`, `publishMessage.ts`
  - **Changes**:
    - `editMessageText`: Require `req.user?.id` (`401` otherwise), verify `existing.userId === req.user.id` (`403`), verify room membership, and publish a message-updated event to `room:<roomId>`.
    - `deleteMessage`: Require `req.user?.id` (`401` otherwise); allow delete only for message author or room `OWNER`/`ADMIN`.
    - `publishMessage` (interim fix before Phase 4 removal): Force `sender = req.user.id` instead of trusting `req.body.sender`.

- [x] **1.4 Lock down `http-service` room/user authorization & scrub PII**
  - **Files**: `apps/http-service/src/controllers/user/createUser.ts`, `getUser.ts`, `searchUsers.ts`, `apps/http-service/src/controllers/room/getRoom.ts`, `addRoomMembers.ts`, `leaveRoom.ts`
  - **Changes**:
    - Restrict or remove public `POST /api/v1/users` (`createUser`) if user creation only happens via OAuth callback.
    - Omit `email` from `GET /api/v1/users/search` responses (`toPublicUserRecord`).
    - Require room membership (or `isPrivate === false` once Phase 2 lands) on `GET /api/v1/rooms/:id` (`getRoom`).
    - Require `OWNER` or `ADMIN` role on `POST /api/v1/rooms/:id/members` (`addRoomMembers`).
    - Remove `req.body?.userId` fallback in `leaveRoom.ts` (use `req.user.id` only).

- [x] **1.5 Harden OAuth verification & error responses**
  - **Files**: `apps/http-service/src/controllers/auth/authentication.ts`, error middlewares across `api-gateway`, `http-service`, `chat-service`
  - **Changes**:
    - In `oauthCallBack`, fail closed if `auth.verifyIdToken` fails (do not catch and continue).
    - In `loadStoredTransaction`, validate and atomically consume (`redis.getdel`) state from Redis rather than trusting the client cookie payload first.
    - Sanitize 500 error responses in production so raw internal/Prisma `error.message` strings are logged server-side and never leaked to clients.

- **Phase 1 Verification**: Run `pnpm turbo run check-types --filter=!web2.0` and `pnpm test`, adding unit/integration tests for ticket auth, `join_room` authorization, and message edit/delete ownership.

---

## Phase 2: Database Schema Evolution & Versioned Migrations

- [ ] **2.1 Align `ChatRoom` schema with Explore & seed requirements**
  - **Files**: `packages/db/prisma/schema.prisma`, `packages/db/src/seed-rooms.ts`, `packages/validation/src/schemas/room.ts`
  - **Changes**:
    - Add `isPrivate Boolean @default(false)` and `topics String[] @default([])` (plus index on `isPrivate`) to `ChatRoom` in `schema.prisma`.
    - Update `seed-rooms.ts` to write `isPrivate` and `topics` directly via Prisma instead of probing `information_schema.columns`.
    - Align `createGroupRoomSchema`, `editRoomSchema`, `searchRoomsSchema`, and `roomResponseSchema` in `@repo/validation`.

- [ ] **2.2 Initialize versioned Prisma migrations**
  - **Directory**: `packages/db/prisma/migrations/`
  - **Change**: Create baseline migration (`prisma migrate dev --name init_and_room_privacy_topics`) and replace `db push` workflows with `prisma migrate deploy` for staging/production.

- [ ] **2.3 Harden `searchRooms` & `hydrateUser` queries**
  - **Files**: `apps/http-service/src/controllers/room/searchRooms.ts`, `apps/http-service/src/controllers/user/hydrateUser.ts`
  - **Changes**:
    - Restrict `GET /api/v1/rooms/search` (Explore) to `type: 'GROUP'` and `isPrivate: false`, add optional `topic` filter and `page`/`limit` pagination (default `limit: 10`, max `50`).
    - Cap/paginate or replace full nested `members` + `user` eager-loading in `hydrateUser.ts` and `searchRooms.ts` with member counts + bounded preview avatars so large public rooms (`world chat`, `Football`, `AI chat`) do not cause unbounded payloads.

- **Phase 2 Verification**: `pnpm --filter @repo/db exec prisma generate`, `pnpm --filter @repo/db exec prisma migrate status`, `pnpm turbo run build check-types --filter=!web2.0`, and `pnpm test`.

---

## Phase 3: Gateway-Fronted WebSockets (`/ws`)

- [ ] **3.1 Enforce edge checks on `api-gateway` WebSocket upgrades**
  - **Files**: `apps/api-gateway/src/index.ts`, `apps/api-gateway/src/proxy/createServiceProxy.ts`
  - **Changes**:
    - Replace bare `server.on('upgrade', wsProxy.upgrade)` with an explicit `upgrade` handler that:
      1. Verifies `req.url` starts with `/ws`.
      2. Validates `Origin` against `getAllowedCorsOrigins()`.
      3. Runs the Redis rate limiter for WS upgrades.
      4. Injects `x-gateway-secret` and `x-request-id` headers, then invokes `wsProxy.upgrade(req, socket, head)`.
    - Clean up the redundant Express `app.use('/ws', ...)` middleware chain or share the same rate-limit/origin helper cleanly.

- [ ] **3.2 Enforce `x-gateway-secret` & HTTP server wrapper in `ws-service`**
  - **Files**: `apps/ws-service/src/wss.ts`, `apps/ws-service/src/index.ts`
  - **Changes**:
    - Wrap `WebSocketServer({ noServer: true })` with Node `http.createServer(...)` so `ws-service` handles HTTP routes (`/health`, `/ready`) and `upgrade` on the same port (`3002`).
    - On `upgrade` / `verifyClient`, require `x-gateway-secret === env.GATEWAY_INTERNAL_SECRET` before checking `?ticket=` via `redis.getdel`.

- [ ] **3.3 Update `web2.0` WS client & environment config**
  - **Files**: `apps/web2.0/ws/index.ts`, `.env.dev.example`, `.env.production.example`
  - **Changes**:
    - Point `NEXT_PUBLIC_WS_SRV_URL` through `api-gateway` (`ws://localhost:3005/ws` in dev, `wss://<API_DOMAIN>/ws` in prod).
    - Simplify `POST /api/v1/users/ws-ticket` call in `ws/index.ts` to rely on the session cookie rather than needing user fields in the request body.

- **Phase 3 Verification**: Verify WS connection succeeds through `api-gateway /ws`, direct connection to `ws-service` without `x-gateway-secret` fails with `401`/`403`, and invalid/reused tickets fail with `401`.

---

## Phase 4: Consolidate `http-service` & `chat-service` into `apps/api-service` & Unify Write Path

- [ ] **4.1 Merge `apps/http-service` and `apps/chat-service` into `apps/api-service`**
  - **Files**: `apps/api-service/src/routes/*`, `apps/api-service/src/controllers/*`, `apps/api-service/src/index.ts`, `apps/api-service/package.json`
  - **Changes**:
    - Rename/consolidate `apps/http-service` into `apps/api-service` and port `createMessage`, `editMessageText`, `deleteMessage`, and `getRoomMessages` from `apps/chat-service` under `/api/v1/chat`.
    - Unify `room:<roomId>:members` Redis cache helpers (`defaultRoom.ts` + `@helpers.ts`) into one shared module inside `api-service`.

- [ ] **4.2 Retire divergent write-behind `StreamWorker` & dead code**
  - **Changes**:
    - Standardize on synchronous PostgreSQL write + Redis `PUBLISH room:<roomId>` (`createMessage.ts`).
    - Remove `publishMessage.ts`, `streamWorker.ts`, `streamRedis` client setup, and dead `getRoomHistory.ts` completely.
    - *(Re-introduce a Redis Stream consumer only when a concrete async feature like push notifications or search indexing needs it.)*

- [ ] **4.3 Remove `apps/chat-service` & `apps/http-service` references from Gateway, Env, Compose, and CI**
  - **Files**: `apps/api-gateway/src/index.ts`, `apps/api-gateway/src/proxy/targets.ts`, `packages/env/src/index.ts`, `docker-compose.full.yml`, `docker-compose.ec2-api.yml`, `docker-compose.ec2-realtime.yml`, `.github/workflows/deploy.yml`, `turbo.json`
  - **Changes**:
    - Route `/api/v1/auth`, `/api/v1/users`, `/api/v1/rooms`, and `/api/v1/chat` to `API_SERVICE_URLS` / `API_SERVICE_URL` (supporting `HTTP_SERVICE_URL` fallback during transition if needed) in `api-gateway`.
    - Update Docker Compose services and `.github/workflows/deploy.yml` matrix to build/deploy `api-gateway`, `api-service`, and `ws-service` (`anuj304/openspace:api-service`), removing `chat-service` and `http-service`.

- **Phase 4 Verification**: Full build (`pnpm build`), typecheck (`pnpm check-types`), tests (`pnpm test`), and end-to-end REST auth/user/room/chat flow via `api-gateway -> api-service`.

---

## Phase 5: Real-Time Presence, Typing & Performance Cleanup

- [ ] **5.1 Fix WS session keys, heartbeats & graceful shutdown**
  - **File**: `apps/ws-service/src/wss.ts`
  - **Changes**:
    - Remove the TTL-less `ws-map:<userId>` key; rely solely on `ws:user:<userId>:sessions` hash with TTL refreshed on every heartbeat `pong`.
    - On `SIGTERM`/`SIGINT`, unregister active local sockets from Redis session hashes and close `redis`, `redisSub`, and `prisma` cleanly before exit.

- [ ] **5.2 Pipeline Redis operations in `ws-service` & `http-service`**
  - **Files**: `apps/ws-service/src/subscriptionManager.ts`, `apps/http-service/src/controllers/room/addRoomMembers.ts`, `createGroupRoom.ts`, `deleteRoom.ts`
  - **Changes**:
    - Batch/pipeline `redisSub.subscribe(...)` calls in `SubscriptionManager.registerClient` instead of sequential `await` per room.
    - Replace per-user sequential `prisma.chatMessage.create` and `redis.publish` loops in `addRoomMembers`, `createGroupRoom`, and `deleteRoom` with `createMany` + `redis.pipeline()`.

- [ ] **5.3 Implement ephemeral Presence & Typing indicators**
  - **Files**: `packages/validation/src/schemas/ws-messages.ts`, `apps/ws-service/src/wss.ts`, `apps/ws-service/src/subscriptionManager.ts`, `apps/web2.0/ws/index.ts`, `apps/web2.0/ws/handlers.ts`, `apps/web2.0/stores/app-store.ts`
  - **Changes**:
    - Define `presence_update` and `typing` schemas in `@repo/validation`.
    - Broadcast online/offline transitions when `ws:user:<userId>:sessions` transitions `0 <-> 1` (and hydrate initial online member IDs on room join/connect).
    - Forward throttled `typing` (`isTyping: boolean`) events to `room:<roomId>` after verifying socket room membership.

- **Phase 5 Verification**: Multi-tab WS test (closing 1 of 2 tabs keeps user online; closing last tab or killing node expires/clears presence), typing indicator round-trip, and `pnpm check-types && pnpm test`.

---

## Phase 6: Operational Resilience, Docker & Zero-Downtime CI/CD

- [ ] **6.1 Atomic route-scoped rate limiter & Redis resilience**
  - **Files**: `apps/api-gateway/src/middleware/rateLimit.ts`, `packages/redis/src/redis.ts`
  - **Changes**:
    - Namespace Redis keys per route group (`rate-limit:api-gateway:<bucket>:<identity>`) so `/auth` traffic does not exhaust `/chat` limits.
    - Replace non-atomic `INCR` + `PEXPIRE` + `PTTL` with a single atomic Lua script.
    - Add configurable `failOpen` mode (default `true` for read/chat routes with error logging, `false` optional for sensitive `/auth` endpoints).
    - Enable `connectTimeout`, `maxRetriesPerRequest`, `enableReadyCheck`, and TLS handling in `packages/redis/src/redis.ts`; wire `redisShutdown()` into every service.

- [ ] **6.2 Readiness probes & health-aware load balancing**
  - **Files**: `apps/api-gateway/src/index.ts`, `apps/api-service/src/index.ts`, `apps/ws-service/src/wss.ts`, `apps/api-gateway/src/proxy/roundRobin.ts`
  - **Changes**:
    - Keep `/health` as fast liveness (`200`) and add `/ready` probing PostgreSQL (`SELECT 1`) and/or Redis (`PING`), returning `503` if degraded.
    - Add passive/active health tracking to `roundRobin.ts` so unreachable downstream URLs are temporarily skipped.

- [ ] **6.3 Slim Node 22 Docker builds, private EC2 networking & zero-downtime deploy**
  - **Files**: `Dockerfile`, `docker-compose.ec2-realtime.yml`, `docker-compose.full.yml`, `.github/workflows/deploy.yml`, `apps/web2.0/constants/env.ts`, `apps/web2.0/next.config.mjs`
  - **Changes**:
    - Upgrade `Dockerfile` from `node:20-alpine` to `node:22-alpine` (matching CI) and use `turbo prune <app> --docker` so each service image contains only its pruned dependencies and build artifacts.
    - Remove exposed public `3000:3000` / `3002:3002` bindings in `docker-compose.ec2-realtime.yml` (bind to private VPC/WireGuard IP or private network only).
    - Make `NEXT_PUBLIC_GA_MEASUREMENT_ID` and `NEXT_PUBLIC_GTM_ID` optional in `apps/web2.0/constants/env.ts`, and remove unused `@repo/auth` from `transpilePackages` in `apps/web2.0/next.config.mjs`.
    - Update `.github/workflows/deploy.yml` to run `prisma migrate deploy` prior to rollout, remove `PRAMAAN_SECRET`/`OPENSPACE_SECRET` duplication if unused, and replace `docker compose down` + `up -d` with rolling `docker compose up -d --remove-orphans`.

- **Phase 6 Verification**: Build slim Docker images locally (`docker build --build-arg APP_NAME=api-gateway .`), verify `/ready` returns `503` when Redis/DB is stopped and `200` when restored, and verify `pnpm --filter web2.0 build` succeeds without GA/GTM env vars.
