# OpenSpace

OpenSpace is a distributed, distraction-free real-time messaging application for 1-to-1 direct messaging and group chats. Built with a distinctive illustrated stationery & colored-pencil design system on warm tactile paper.

---

## Architecture

OpenSpace is structured as a **pnpm + Turborepo** monorepo separating an API gateway, a message-persisting Core API, and dedicated WebSocket delivery servers:

![OpenSpace Architecture Flow](./assets/architecture-flow.jpg)

- **`apps/web2.0`** — Next.js 16 mobile-first web app with Tailwind CSS, Zustand, and Cloudinary media uploads.
- **`apps/api-gateway`** — Single reverse proxy entry point managing route dispatching, JWT verification, atomic Redis rate limiting, Origin/upgrade checks, health-aware round-robin balancing, and CORS.
- **`apps/api-service`** — Consolidated stateless REST API handling Pramaan & Google OAuth, users, direct & group rooms (with privacy & topics), memberships, and synchronous PostgreSQL message persistence + Redis Pub/Sub fan-out.
- **`apps/ws-service`** — High-concurrency WebSocket delivery server handling ticket-authenticated connections, room subscription reference counting, TTL-backed presence, and typing indicators.
- **`packages/@repo/db`** — Prisma schema & versioned migrations with PostgreSQL (`ChatRoom`, `ChatRoomMember`, `ChatMessage`, `User`).
- **`packages/@repo/validation`** — Shared Zod validation schemas and TypeScript types across services and frontend.
- **`packages/@repo/auth` & `@repo/redis` & `@repo/env`** — Shared JWT/OIDC verification, resilient Redis client wrappers, and strict environment validation.

---

## Benchmarks & Failover Verification

Verified using [scripts/benchmark-chat.cjs](file:///d:/Products/OpenSpace/project/scripts/benchmark-chat.cjs) against live PostgreSQL, Redis, `api-gateway`, `api-service`, and `ws-service` nodes:

- **Burst Fan-Out Load Test**: Load-tested **100 concurrent WebSocket clients** at a **20 msg/sec** burst, delivering **33,000 fan-out events** with all **500 messages** verified in PostgreSQL.
- **Two-Node WebSocket Failover**: Verified two-node WebSocket failover under load, reconnecting all **50 affected clients** in **2.48s (p95)** while preserving outage messages through the history API.

Run locally (requires Node 22, pnpm, and Docker):

```bash
# Single-node burst fan-out benchmark
node scripts/benchmark-chat.cjs

# Two-node WebSocket failover benchmark
node scripts/benchmark-chat.cjs --failover
```

---

## Features

- **1-to-1 Direct Messaging**: Search users by username or name to immediately start private conversations.
- **Group Chats & Explore**: Create public or invite-only channels with topics, member invitations, and roles (`OWNER`, `ADMIN`, `MEMBER`).
- **Real-Time Delivery**: Low-latency instant message broadcasting, live presence, and typing indicators powered by WebSockets and Redis Pub/Sub.
- **Media & File Attachments**: Share images and PDF documents with inline previews and lightbox viewer.
- **Threaded Replies & Soft Deletes**: Reply directly to messages and manage message lifecycles.
- **Mobile-First Stationery UI**: Responsive dual-pane on desktop, single-pane sliding view on mobile, with colored-pencil aesthetics.
- **Pramaan & Google Authentication**: Secure OAuth authentication and session management.

---

## Quick Start

### 1. Setup

```bash
pnpm install
cp .env.dev.example .env.dev
cp apps/web2.0/.env.example apps/web2.0/.env
```

The frontend connects to WebSockets through the API gateway at `ws://localhost:3005/ws`.
Set `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` and `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` in `apps/web2.0/.env` for uploads. The frontend uses a Cloudinary cloud name and unsigned upload preset.

### 2. Database

```bash
pnpm --filter @repo/db exec prisma generate
pnpm --filter @repo/db db:prod:migrate
```

### 3. Run

```bash
# Run all services concurrently in dev mode
pnpm dev
```

---

## Deployment Database Migrations

Set `DATABASE_URL` to the target PostgreSQL database and run the same command used by the deployment workflow:

```bash
pnpm --filter @repo/db db:prod:migrate
```

The command runs Prisma migrations on empty or managed databases. For an existing OpenSpace database created with `db push`, it checks the schema against the original migration, applies the room privacy and topic fields if that is the only missing change, and records the baseline. An unrecognized schema stops the deployment for review.

---

## License

MIT © [Anuj Acharjee](https://github.com/AnujAcharjee)
