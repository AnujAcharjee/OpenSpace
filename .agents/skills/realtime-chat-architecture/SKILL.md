---
name: realtime-chat-architecture
description: Use for message delivery, Redis Pub/Sub, WebSocket subscriptions, typing, presence, or reconnect behavior.
---

# Realtime chat

- Message writes and system messages append ordered `RoomEvent` rows through the PostgreSQL trigger in `packages/db/prisma/migrations`. The separate `apps/api/src/outbox.ts` process leases, publishes, and retries them. Keep Redis Pub/Sub as the live transport.
- The room replay and snapshot endpoints in `apps/api/src/controllers/chat/syncRoom.ts` check current membership. The client in `apps/web/ws/roomSync.ts` tracks contiguous sequences and polls only the visible active room at a jittered interval. Prune published prefixes and advance the replay watermark atomically so expired cursors can reset safely.
- `apps/ws/src/subscriptionManager.ts` tracks sockets and subscriptions. Use `room:{roomId}` for room events and `user:{userId}` for user-specific membership events. Validate event schemas in `@repo/validation` and update handlers in `apps/web/ws`.
- Use Redis-backed sessions for multi-tab presence. Validate room access before accepting subscription or typing events.
- See [Architecture](../../../ARCHITECTURE.md) for the ticket flow and [the benchmark](../../../scripts/benchmark-chat.cjs) for live fan-out and node failover tests.
