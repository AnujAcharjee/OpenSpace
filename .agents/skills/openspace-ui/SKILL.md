---
name: openspace-ui
description: Design or review OpenSpace landing pages, chat views, and shared UI in apps/web2.0. Use for layout, typography, colors, theme switching, and responsive fixes.
---

# OpenSpace UI

1. Read the [theme rule](../../rules/ui-theme.md). Check the nearest component in `apps/web2.0/app/(pages)/(home)` and reuse primitives from `components/ui`.
2. For visual changes, preserve routes, keyboard controls, Zustand state and WebSocket behavior. Use real presence and unread data.
3. Check the affected screen on desktop and mobile in both themes. Try long names, long previews, replies and empty states where relevant. Verify the landing preview and its enlarged view switch together.
4. Run `pnpm --filter web2.0 typecheck` and lint touched components. Report any unverified states.
