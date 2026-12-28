---
name: realtime-chat-architecture
description: Use for message delivery, Redis Pub/Sub, WebSocket subscriptions, typing, presence, or reconnect behavior.
---

# Realtime chat

- Persist message writes in PostgreSQL before publishing from `apps/api/src/controllers/chat`. History queries recover persisted messages when live delivery is missed.
- `apps/ws/src/subscriptionManager.ts` tracks sockets and subscriptions. Use `room:{roomId}` for room events and `user:{userId}` for user-specific membership events. Validate event schemas in `@repo/validation` and update handlers in `apps/web/ws`.
- Use Redis-backed sessions for multi-tab presence. Validate room access before accepting subscription or typing events.
- See [Architecture](../../../ARCHITECTURE.md) for the ticket flow and [the benchmark](../../../scripts/benchmark-chat.cjs) for live fan-out and node failover tests.
