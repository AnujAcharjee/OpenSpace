---
name: web2-workflow
description: >-
  Use this skill when developing UI components, pages, feature flows (Explore Channels,
  Channel Creation, Settings/Profile), Zustand state management, WebSocket client
  interactions, or Cloudinary uploads in the Next.js frontend (project/apps/web2.0).
---

# Frontend Web Workflow (`project/apps/web2.0`)

Architecture, state management, WebSocket lifecycles, and feature specs for the Next.js 16 chat app (1-on-1 DMs and Group/Channel messaging).

---

## 1. Technical Stack & Commands

- **Framework**: Next.js 16 (App Router, Turbopack, React 19)
- **Styling**: Tailwind CSS v4 (`@tailwindcss/postcss`), Radix UI primitives, `class-variance-authority` (CVA), `tw-animate-css`
- **Icons**: `@tabler/icons-react` (match ink stroke weights from the UI design rule)
- **State**: Zustand (`project/apps/web2.0/stores/app-store.ts`)
- **Toasts**: Sonner (`toast`) | **Theme**: `next-themes`
- **Real-Time**: Singleton WebSocket manager (`project/apps/web2.0/ws/index.ts`)

```bash
# Run from project/
pnpm --filter web2.0 dev
pnpm --filter web2.0 typecheck
pnpm --filter web2.0 lint
pnpm --filter web2.0 format