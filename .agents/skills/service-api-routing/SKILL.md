---
name: service-api-routing
description: Use for REST routes, authentication, request limits, Caddy ingress, and WebSocket upgrades.
---

# API routing

- Caddy proxies REST to `apps/api` and `/ws` directly to `apps/ws`. Production Caddy sets the private WebSocket proxy credential. Check `Caddyfile` and both production Compose layouts when changing ingress.
- The API derives user identity from the session cookie. Use the existing router, rate-limit middleware, and schemas from `@repo/validation` when adding endpoints. Keep resource authorization in the controller.
- The WebSocket service checks the proxy credential and browser origin, limits upgrades with Redis, and consumes a one-time ticket. Keep backend ports private in production.
- Verify affected routes with `pnpm test` and type-check the consuming apps. See [Architecture](../../../ARCHITECTURE.md).
