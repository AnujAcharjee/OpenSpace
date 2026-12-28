# OpenSpace architecture

OpenSpace is an event-driven, distributed real-time messaging system for direct messages and group chats. I split the app into a Next.js web client, a REST API, and a WebSocket service in one monorepo. I use PostgreSQL for durable state and Redis for live events and short-lived coordination.

This is how I designed OpenSpace. I track implementation status in the local `AUDIT_REPORT.md`.

## System overview

![OpenSpace architecture showing Caddy routing HTTP to the Core API and WebSockets to the delivery service, with PostgreSQL for durable state and Redis for live events.](assets/openspace-architecture.png)

The diagram shows public ingress and service boundaries. The [message delivery diagram](#reliable-message-delivery) shows the outbox worker between PostgreSQL and Redis.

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

## Reliable message delivery

I designed message delivery around a PostgreSQL `RoomEvent` log so clients can recover changes they miss over WebSocket. The Core API confirms sends over HTTP after commit, and the outbox worker publishes live events through Redis Pub/Sub for WebSocket delivery. The Core API serves missed events from PostgreSQL. Presence and typing remain ephemeral.

The client sends `POST /api/v1/chat/messages`. The API validates the request and checks room membership, and only links a parent message from the same room. The client uploads attachments directly to Cloudinary and includes the metadata in the request. WebSocket instances subscribe to `room:{roomId}` for room traffic and `user:{userId}` for events such as membership changes and notifications. They track local sockets and update room subscriptions as memberships change.

### Writes and the outbox

![The browser sends a mutation to the Core API. PostgreSQL commits the message and its RoomEvent together. The outbox worker publishes the event to Redis for WebSocket delivery.](assets/message-write-and-delivery.svg)

1. **Safe send retries.** The browser generates a `clientMessageId` once per send and reuses it if the response is lost. A unique constraint scoped to the sender and room ensures retries return the existing message ID. The API saves a fingerprint of the original request with the ID so a retry still matches after the message is edited. Reusing the ID for different content returns a conflict.
2. **Atomic room events.** In one PostgreSQL transaction, the API applies the message create, edit, or delete, increments a per-room counter, and appends a `RoomEvent`. Each event has a unique `(roomId, sequence)`, event type, and message ID. The same path covers system messages that appear in chat history. Create and edit events carry the fields needed to apply the change. Delete events carry a content-free tombstone. Replay, live delivery, and snapshots use the same tombstone for deleted content, including quoted parents. The per-room counter and event row commit together, so a rolled-back write leaves no sequence gap. The API acknowledges the write after commit.
3. **Retryable publishing.** The `RoomEvent` row doubles as the outbox record. A worker claims due rows with short leases, publishes to `room:{roomId}`, and records `publishedAt` when Redis accepts the event. Failed publishes retry with backoff. A worker crash between publication and recording success can deliver the same event again. The client deduplicates by room sequence.

I run the [outbox worker](apps/api/src/outbox.ts) as a separate process using the API image so it can scale independently and have its own health check. Locally, `pnpm dev` starts both the API and the worker. In production, the API Compose file starts the worker and enables outbox publication. `ROOM_EVENT_RETENTION_DAYS` overrides the default retention window.

### Reconnect and catch-up

![For the active room, subscribe and buffer live events. Replay from a valid cursor or fetch a fresh snapshot if the cursor has expired. Merge buffered events in sequence, then resume live delivery.](assets/room-catch-up.svg)

1. **Per-room progress.** The client keeps a cursor for the last contiguous event it applied. It applies the next sequence, drops duplicates, and buffers anything that arrives above a gap. It reconciles the sender's optimistic message with the server message ID without skipping events.
2. **Subscribe before syncing.** On room open or reconnect, the client waits for the WebSocket subscription acknowledgement and starts buffering live events. It then calls `GET /api/v1/chat/rooms/:roomId/events?after=<cursor>&limit=<pageSize>` for the active room. The API rechecks current membership on every page and reads committed events in sequence order, including unpublished events.
3. **Replay to a fixed point.** The first page reports the room's latest committed sequence. The client passes it as `through` on later pages to keep replay bounded as new writes arrive. It then merges buffered events in order, drops duplicates, and requests another catch-up if a gap remains.
4. **Reset an expired cursor.** If the client has no cursor or pruning has removed an event it still needs, it calls `GET /api/v1/chat/rooms/:roomId/snapshot`. The API checks membership and returns the recent visible message state and the room's latest committed sequence from the same consistent PostgreSQL snapshot. The client replaces its cached room state before merging buffered events so old edits and deleted messages cannot survive the reset. It stops syncing if access is revoked. Older message history has its own pagination and is independent of the replay window.

Replay and delayed publication return a tombstone at each sequence that would otherwise expose a deleted message. The original sequences stay in place so redaction cannot create a gap.

### Active-room safety check

- I keep one timer per tab for the room open on screen. A room switch, close, or sign-out clears the previous timer and invalidates any in-flight response for that room. Opening a room triggers catch-up immediately. Sidebar rooms receive live updates as usual and catch up when opened.
- The client uses `visibilitychange` and `document.hidden` to cancel the timer when the tab is hidden. When the tab returns to the foreground, the client catches up the open room immediately and rearms the timer. Gap and reconnect triggers also use the active-room sync. If those triggers occur while the tab is hidden, catch-up waits until it returns to the foreground.
- Each completed check schedules a new one-shot timeout with a random **30–45 second** delay. Reconnect, visibility, gap, and timer triggers share one in-flight catch-up for the active room. The client backs off after failures. A periodic check covers a missed final event even when no later sequence arrives to expose the gap.

### `RoomEvent` retention

- I use a configurable **14-day** retention window measured from `publishedAt`. Cleanup deletes the oldest contiguous set of published events past the cutoff in bounded batches. An unpublished event or a newer publication stops the batch for that room.
- Cleanup advances the room's replay watermark to the highest pruned sequence in the same transaction as the deletion. A cursor below that watermark requires a snapshot reset. The API checks the watermark on every page, including when pruning overtakes an in-progress replay. The room sequence keeps increasing even if cleanup removes every retained event.
- I keep `ChatMessage` history independent of outbox retention. I track the oldest unpublished event and retention lag so a stuck publisher cannot quietly cause unbounded growth.

### Failure behavior and implementation order

| Failure                                       | Expected recovery                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Database write fails                          | The API returns an error. No successful send is acknowledged and no event is committed.          |
| Database commits but the API response is lost | Retrying with the same `clientMessageId` returns the original message ID.                        |
| Redis is unavailable or the worker stops      | The outbox retains the event for retry. Clients can already recover it through the catch-up API. |
| A WebSocket node dies before sending an event | The client reconnects, resubscribes, and replays the missed events from PostgreSQL.              |
| Live events arrive twice or out of order      | The client merges by room sequence and fetches gaps before advancing its cursor.                 |
| A cursor falls outside retention              | The client replaces cached room state with a consistent snapshot and resumes from its cursor.    |

I split the rollout into three stages. Safe send retries and the durable event log come first, including system messages and consistent tombstones. Replay and snapshots come next, once every API writer records events with the same sequence and payload it publishes. Pruning starts after snapshot reset works end to end. The outbox worker takes over live publication last.

My verification checklist covers lost HTTP responses, Redis downtime, WebSocket node loss, and a worker crash after publication. It also covers replaying more than 100 events with edits and deletes, pruning during replay, room switches, rapid tab visibility changes, and staggered polling across many clients.

## Durable data

| Model            | Purpose                                                                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `User`           | Local identity and profile. Email and username are unique.                                                                                         |
| `ChatRoom`       | Direct or group conversation. Group rooms support privacy and topics.                                                                              |
| `ChatRoomMember` | Unique room-user association with an `OWNER`, `ADMIN`, or `MEMBER` role.                                                                           |
| `ChatMessage`    | Author, room, content, attachment metadata, optional parent reply, and soft-delete state. A room and creation-time index supports history queries. |

See the [Prisma schema](packages/db/prisma/schema.prisma) and [versioned migrations](packages/db/prisma/migrations).

I capture `RoomEvent` rows in a PostgreSQL trigger so regular writes and bulk system-message inserts share the same transaction guarantee. Each room's replay watermark tracks the highest pruned sequence.

## Runtime and deployment

- **Local development.** [Docker Compose](docker-compose.dev.yml) provides PostgreSQL and Redis. `pnpm dev` starts the apps. The web client calls the API on port 3005 and connects to WebSockets on port 3002. See [.env.dev.example](.env.dev.example).
- **Backend deployment.** [Caddy](Caddyfile) terminates TLS. In a split-host setup I use [API Compose](docker-compose.api.yml) and [WebSocket Compose](docker-compose.ws.yml) on their respective hosts and point `REALTIME_SERVER_WS_URL` to the WebSocket host’s private HTTP address on the API host. In a single-host setup I combine both files with [the single-host override](docker-compose.single.yml). Both layouts use externally configured PostgreSQL and Redis.
- **Scaling and health.** Caddy checks upstream readiness separately for the HTTP and WebSocket routes. API instances share PostgreSQL and Redis. WebSocket instances hold their own local sockets and use shared Redis Pub/Sub for cross-instance delivery.
- **CI/CD.** [CI](.github/workflows/ci.yml) checks pull requests into `main`. [Image publishing](.github/workflows/publish-images.yml) reuses CI and publishes both backend images with commit SHA tags. I run [Deploy Backend](.github/workflows/deploy.yml) with a published SHA to verify both images, run Prisma migrations from that revision, and deploy those images to EC2.
