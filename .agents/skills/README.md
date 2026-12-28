# Workspace Skills Catalog

This directory contains specialized Antigravity skills for the **OpenSpace** project. Each skill acts as an on-demand procedural runbook and architectural cheatsheet for the agent.

---

## Available Skills

| Skill                          | Directory                                                                  | Primary Triggers & Scenarios                                                                                                                                                              |
| :----------------------------- | :------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`db-prisma-workflow`**       | [`db-prisma-workflow/SKILL.md`](./db-prisma-workflow/SKILL.md)             | Prisma schema updates, client generation (`db:generate`), migrations (`db:migrate`), push (`db:push`), database reset, and `@repo/db` queries.                                            |
| **Realtime chat**              | [Realtime](./realtime-chat-architecture/SKILL.md)                          | Message persistence, Redis Pub/Sub, WebSocket delivery, and presence.                                                                                                                     |
| **API routing**                | [Routing](./service-api-routing/SKILL.md)                                  | Caddy ingress, session verification, rate limits, and REST routes.                                                                                                                        |
| **`dev-environment-docker`**   | [`dev-environment-docker/SKILL.md`](./dev-environment-docker/SKILL.md)     | Starting dev backing services (`pnpm docker:dev` for Postgres + Redis), port allocations, environment variables, multi-stage Docker builds, and production Docker Compose with Caddy TLS. |
| **`monorepo-quality-testing`** | [`monorepo-quality-testing/SKILL.md`](./monorepo-quality-testing/SKILL.md) | Running Vitest test suites, Turbo pipelines (`build`, `lint`, `check-types`, `format`), unit testing patterns, mocking Prisma/Redis, and pre-PR verification.                             |
| **`web2-workflow`**            | [Frontend](./web2-workflow/SKILL.md)                                       | Next.js, Zustand, WebSockets and uploads.                                                                                                                                                 |
| **`openspace-ui`**             | [UI](./openspace-ui/SKILL.md)                                              | Landing page, dashboard, themes and responsive layout.                                                                                                                                    |
