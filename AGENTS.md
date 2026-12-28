# OpenSpace Workspace Directives

## Git and production safety

Require explicit user authorization for commits, pushes, deployments, and production database migrations. Before committing, pass lint, type checks, tests, and applicable formatting and build checks. Read the [Git and deployment rule](.agents/rules/deploy-and-commit-safety.md) for Git or production operations and the [image publishing](.github/workflows/publish-images.yml) and [deployment](.github/workflows/deploy.yml) workflows for release triggers.

## Task references

- Service boundaries, data flow, and deployment topology → [Architecture](ARCHITECTURE.md).
- Prisma, realtime messaging, API routing, Docker, testing, and frontend development → [Workspace skill catalog](.agents/skills/README.md). Load the skills relevant to the change and verify paths and commands against the current checkout.
- Visual changes in `apps/web` → [OpenSpace UI skill](.agents/skills/openspace-ui/SKILL.md). Preserve existing features, routes, APIs, WebSocket contracts, and Zustand logic during redesigns.
