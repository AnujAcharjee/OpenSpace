# OpenSpace

OpenSpace is an event-driven, distributed real-time messaging system for direct messages and group chats.

## Features

- One-to-one messaging and public or invite-only group chats
- Group discovery, topics, and member roles
- Live presence and typing indicators
- Message replies and image or PDF attachments
- Sign-in with [Pramaan](https://github.com/AnujAcharjee/pramaan) or Google

## Architecture

OpenSpace separates the Next.js web client, REST API, and WebSocket service. Caddy routes backend traffic, PostgreSQL stores messages, and Redis Pub/Sub distributes live updates. The [Architecture Guide](ARCHITECTURE.md) covers these services, the message flow, and the design for recovering missed updates.

## Quick Start

The local setup uses Node.js 24.11+ on the 24 release line or Node.js 26+, pnpm 12, and Docker.

```bash
pnpm install
cp .env.dev.example .env.dev
cp apps/web/.env.example apps/web/.env

pnpm docker:dev
pnpm --filter @repo/db db:generate
DATABASE_URL='postgresql://postgres:password@localhost:5432/openspace?schema=public' \
  pnpm --filter @repo/db db:migrate

pnpm dev
```

- The web app runs at `http://localhost:3004`. It connects to the API on port 3005 and WebSockets on port 3002.
- If you change the local database settings, use the corresponding `DATABASE_URL` from `.env.dev`.
- Add OAuth credentials there for sign-in.
- Uploads use `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME` and `NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET` in `apps/web/.env`.

Prisma 8 reads the existing schema and emits its contract with `db:generate`. When you change the schema, run `pnpm --filter @repo/db db:plan --name <change>` and review the migration before applying it. On first use, `db:migrate` applies the historical SQL, including the room-event trigger, and signs the database against the Prisma 8 baseline. Subsequent runs apply Prisma 8 migrations.

## License

MIT © [Anuj Acharjee](https://github.com/AnujAcharjee)
