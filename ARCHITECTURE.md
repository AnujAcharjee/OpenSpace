# OpenSpace architecture

OpenSpace is an event-driven, distributed real-time messaging system for direct messages and group chats. The pnpm and Turborepo monorepo separates the web client, REST API, and WebSocket delivery. PostgreSQL owns durable state. Redis distributes live events and holds short-lived coordination state.

## System overview

```mermaid
flowchart LR
    Web["Next.js browser client"] -->|"HTTPS and WSS"| Edge["Caddy (production)"]
    Edge -->|"/api/v1 REST"| API["Core API"]
    Edge <-->|"/ws upgrade and frames"| WS["WebSocket service"]
    API -->|"Prisma queries and writes"| DB[("PostgreSQL")]
    WS -->|"Room membership checks"| DB
    API -->|"Publish events and issue tickets"| Redis[("Redis")]
    Redis -->|"Room and user events"| WS
    WS -->|"Consume tickets and track presence"| Redis
    API -->|"REST rate limits"| Redis
    WS -->|"Upgrade rate limits"| Redis
    API <-->|"OAuth / OIDC"| Identity["Pramaan and Google"]
    Web -->|"Direct media uploads"| Cloudinary["Cloudinary"]
```

| Component  | Responsibility                                                                                                                                          | Entry point                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `apps/web` | Next.js App Router UI. Zustand holds client-side chat state. REST hooks load sessions, rooms, and history, while WebSocket handlers apply live updates. | [App](apps/web/app), [store](apps/web/stores/app-store.ts), [WebSocket client](apps/web/ws/index.ts) |
| Caddy      | Public TLS ingress. Routes REST requests and WebSocket upgrades to separate upstreams and checks readiness.                                             | [Caddyfile](Caddyfile)                                                                               |
| `apps/api` | Consolidated Express API for sign-in, user profiles, room discovery, membership and roles, and message writes and history.                              | [API](apps/api/src/index.ts), [routes](apps/api/src/routes)                                          |
| `apps/ws`  | Authenticates and holds sockets, subscribes to Redis, and fans out room and user events to local connections.                                           | [WebSocket server](apps/ws/src/wss.ts), [subscription manager](apps/ws/src/subscriptionManager.ts)   |

Shared packages provide the [Prisma client and migrations](packages/db), [Zod REST and WebSocket contracts](packages/validation), [session token helpers](packages/auth), [Redis clients](packages/redis), [environment loading](packages/env), and [structured logging](packages/logger).

## Request and session flow

1. The Core API handles Pramaan and Google sign-in, finds or creates the local user, and sets an HTTP-only application session cookie. Redis stores short-lived OAuth transaction state. See the [auth routes](apps/api/src/routes/auth.ts) and [auth controllers](apps/api/src/controllers/auth).
2. The Core API verifies the session cookie for protected REST routes and derives the user identity from it. It applies Redis-backed rate limits, validates payloads, and enforces room membership, role, and ownership rules where applicable. See [API middleware](apps/api/src/middleware).
3. The browser requests a one-time ticket from `POST /api/v1/users/ws-ticket`. The API stores the ticket in Redis for 30 seconds. Caddy forwards the upgrade directly to the WebSocket service, which checks the proxy credential, browser origin, and upgrade rate limit before consuming the ticket. See [ticket issuance](apps/api/src/controllers/user/issueTicket.ts) and the [WebSocket server](apps/ws/src/wss.ts).

## Message delivery and recovery

1. The client sends `POST /api/v1/chat/messages`. The Core API validates the request, checks room membership, and inserts the message into PostgreSQL synchronously. If a parent message is supplied, the API only links it when it belongs to the same room.
2. After persistence, the API publishes a `chat_message` event to `room:{roomId}` in Redis. Edits and soft deletes also update PostgreSQL and publish room events. Browser clients can upload attachments directly to Cloudinary, then include the attachment metadata in the message request.
3. Each WebSocket instance forwards events to its matching local sockets. It subscribes to `room:{roomId}` for room traffic and `user:{userId}` for events such as membership changes and notifications. It loads room memberships when a socket connects and updates room subscriptions as membership changes. Redis also coordinates expiring presence sessions across tabs. Typing events are transient.
4. If live publish fails after a successful insert, the API logs the publish failure and still returns the saved message. Redis Pub/Sub has no replay. The client reconnects with a fresh ticket after an abnormal close. The separate history endpoint returns up to 100 recent, non-deleted messages to room members, and the web client fetches history when the room opens.

See the [chat controllers](apps/api/src/controllers/chat), [subscription manager](apps/ws/src/subscriptionManager.ts), [history hook](apps/web/hooks/useChatSection.ts), and [attachment upload code](apps/web/utils/cloudinary.ts). The current message path uses synchronous Prisma persistence followed by Pub/Sub. The Redis Streams worker and dead-letter queue described in older runbooks were retired.

## Durable data

| Model            | Purpose                                                                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User`           | Local identity and profile. Email and username are unique.                                                                                         |
| `ChatRoom`       | Direct or group conversation. Group rooms support privacy and topics.                                                                              |
| `ChatRoomMember` | Unique room-user association with an `OWNER`, `ADMIN`, or `MEMBER` role.                                                                           |
| `ChatMessage`    | Author, room, content, attachment metadata, optional parent reply, and soft-delete state. A room and creation-time index supports history queries. |

See the [Prisma schema](packages/db/prisma/schema.prisma) and [versioned migrations](packages/db/prisma/migrations).

## Runtime and deployment

- **Local development.** [Docker Compose](docker-compose.dev.yml) provides PostgreSQL and Redis. `pnpm dev` starts the apps. The web client calls the API on port 3005 and connects to WebSockets on port 3002. See [.env.dev.example](.env.dev.example).
- **Backend deployment.** [Caddy](Caddyfile) terminates TLS and proxies both REST and WebSocket traffic. The [full stack](docker-compose.full.yml) runs Caddy, Core API, and WebSocket service together with externally configured PostgreSQL and Redis. The repo also provides [API host](docker-compose.ec2-api.yml) and [WebSocket host](docker-compose.ec2-ws.yml) Compose files for split hosts.
- **Scaling and health.** Caddy checks upstream readiness separately for the HTTP and WebSocket routes. API instances share PostgreSQL and Redis. WebSocket instances hold their own local sockets and use shared Redis Pub/Sub for cross-instance delivery.
- **CI/CD.** The [backend workflow](.github/workflows/deploy.yml) builds and tests the backend, publishes service images to Docker Hub, and uses the full Compose stack when EC2 deployment is triggered. Deployment runs the repository's Prisma migration command against the configured database.
