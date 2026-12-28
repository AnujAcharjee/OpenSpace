---
trigger: always_on
description: Strict safety rule requiring explicit user confirmation before committing code, pushing to git repositories, or deploying services.
---

# Git Commit & Deployment Safety Rule

> [!CAUTION]
> **Zero Autonomous Commits or Deploys**: The agent must **NEVER** autonomously create git commits, push to remote repositories, or trigger deployment workflows without explicit user instruction.

---

## 1. Git Commit & Push Restrictions

1. **Explicit User Instruction Only**:
   - Only execute `git commit`, `git push`, `git tag`, or stash/rebase operations when the user **explicitly asks** to commit or push (e.g., _"commit these changes"_, _"commit and push"_, _"make a commit"_).
   - If the user has not explicitly requested a commit, do **NOT** commit changes at the end of a task or implementation turn.

2. **Pre-Commit Confirmation & Transparency**:
   - Before executing a commit, clearly present:
     - The staged/modified files (`git status`).
     - The proposed commit message following Conventional Commits format.
   - If unsure whether the user wants changes committed, **ask first**.

3. **Mandatory Pre-Commit Quality Gate**:
   - **Always** run code quality and verification commands **before** creating any `git commit`:
     - Linting (`pnpm lint` or `pnpm --filter <pkg> lint`)
     - Type checking (`pnpm check-types` or `pnpm --filter <pkg> check-types`)
     - Automated tests (`pnpm test`)
     - Formatting (`pnpm format` or Prettier check) and builds (`pnpm build` or affected package builds) when relevant
   - Do **not** commit if linting, type checking, or tests fail.

4. **Branch Protection & Pushes**:
   - Never run force-pushes (`git push --force`) under any circumstance without explicit user confirmation.

5. **Skill & Architecture Doc Sync**:
   - When a commit changes service boundaries, ports, or core workflows (e.g., merging services or retiring workers), update the affected `.agents/skills/*/SKILL.md` files in the same or follow-up commit so agent instructions stay accurate.

6. **Commit Message Deployment Flags**:
   - **Default (`main` push)**: Runs tests and builds/pushes Docker images (`anuj304/openspace:<service>`), through the image publishing workflow.
   - **Deploy to EC2**: With explicit user authorization, dispatch the Deploy Backend workflow using the full commit SHA of a published API and WebSocket image pair.
   - **Skip Docker Build & Push**: Include `[skip deploy]`, `[skip-deploy]`, `[no deploy]`, or `[skip cd]`.
   - **Skip Entire CI/CD**: Include `[skip ci]` or `[ci skip]`.

---

## 2. Deployment & Production Safety

1. **Deployments Require Explicit Approval**:
   - Never trigger production builds, Docker image pushes (`docker push`), Caddy reload in production, or cloud deployments autonomously.
   - Always ask the user for confirmation before running any deployment script or production deployment step.

2. **Database Migrations on Production**:
   - Commands that modify production databases (such as `prisma migrate deploy`, `db:prod:migrate`, or database resets) must be explicitly confirmed with the user before execution.
   - Local prototyping commands (`prisma migrate dev` or `db:push` against local dev Docker Postgres) are permitted during development, but any command that targets a non-local or staging/production database requires prior user confirmation.
