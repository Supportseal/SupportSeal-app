# SupportSeal agent guide

Open-source (AGPLv3) customer support platform for people building several
products. Rules a check can enforce live in the checks (listed at the end);
this file keeps only what they cannot catch.

## Where the truth lives

- docs/PRD.md (why/scope) and docs/FRD.md (observable V1 behaviour,
  requirement IDs) are canonical. Undecided items live in
  docs/open-questions.md: never guess an answer to an open question, and
  when another doc conflicts with PRD/FRD, resolve it there explicitly.
  Deferred specs are GitHub issues (pointers in open-questions).
- Decisions: docs/adr/. Hosting decision: docs/architecture.md.

## Commands

- Node ≥22 <25, npm. `cp .env.example .env`, `npm install` (runs
  `prisma generate`), `npm run db:dev` (file-backed PGlite in `.dev-data/`),
  `npm run dev`. With a real Postgres: set `DATABASE_URL`,
  `npm run db:migrate`.
- `npm run verify:fast` = lint + typecheck + unit/integration tests (in-memory
  PGlite). `npm run verify` swaps the typecheck for the build, which
  typechecks the same files, and is what CI runs.
  `npm run verify:full` adds Playwright E2E, which CI does **not** run.
  Single file: `npm run test:run -- <path>`.
- Keep compute low while iterating: lint the files you changed, run
  `npx vitest related --run <changed files>`, and run only the E2E specs for
  the flows you touched. Run `npm run verify:fast` once, before marking the PR
  ready; after a failure rerun only what failed. Never run two of tests, build
  and E2E at once: E2E alone needs 3 to 5 GB of memory.
- E2E boots its own `next dev` servers (3100 hosted, 3200 self-hosted) on
  throwaway PGlite; needs `npx playwright install chromium` once and free
  ports 3100/3101/3102/3103/3200/1025. Where the pinned Chromium cannot run, set
  `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. In Claude Code cloud sessions,
  `.claude/hooks/session-start.sh` installs dependencies, creates `.env` and
  sets that variable.
- Schema change: edit `prisma/schema.prisma`, `npx prisma generate`, and add
  a migration (`npx prisma migrate dev` against a real Postgres, or
  hand-write `prisma/migrations/<ts>_name/` and replay with `npm run db:dev`
  plus tests).

## Judgment rules (no check catches these)

- **Run it.** Browser-verify every important user-facing flow; unit tests
  and compilation are not acceptance. Because CI skips E2E, run the specs
  for flows you touch. References: the V1 acceptance path and the
  two-Workspace cross-tenant check in docs/FRD.md. Visual PRs include
  screenshots with realistic data.
- **Workspace isolation is a security boundary** (FR-SEC-01, ADR-0001):
  every tenant-aware operation proves Workspace ownership and
  cross-Workspace attempts must fail. Lint stops v1 API files from touching
  Prisma directly, but not helpers they import (for example from
  `src/lib/products.ts`), and nothing outside v1: review those yourself and
  extend `src/lib/__tests__/cross-tenant.test.ts`. A self-hosted deployment
  serves exactly one Workspace.
- **Agent-first API** (ADR-0005): the tenant comes only from the token; new
  API behaviour follows docs/agent-api-plan.md, and every UI action needs an
  API counterpart or a recorded exemption.
- **Self-hosted never needs** Stripe, the hosted API or external telemetry
  (FR-HOST-01; `tests/e2e/selfhosted/` covers the core flow).
- **Marketing is another repo.** The public site is the private
  `supportseal-marketing` repository on `supportseal.app`; this app runs on
  `dashboard.supportseal.app`. Change these together with their marketing
  mirrors: `src/config/pricing.ts` (billing enforces it),
  `src/config/session-lifetimes.ts`, the `operative` flag in
  `src/config/legal.ts`, docs/self-hosting.md, docs/add-product.md and
  `.env.example`.
- **Origins come from the request** in widget, webhook and email code:
  apex `/widget.js`, `/widget`, `/widget-diagnostics.js` and `/api/*` also
  reach this app (legacy routers in `docker-compose.hosted.yml`). Lint bans
  `NEXT_PUBLIC_APP_URL` there; a hard-coded origin is still on you.
- Route protection lives in `src/proxy.ts`; auth is better-auth in-process
  (`src/lib/auth.ts`, ADR-0002).

## PRs and deploy

- Open a PR as a draft and mark it ready when the work is done: the OpenCode
  review runs once, on ready, not on every push
  (`.github/workflows/opencode-review.yml`). To have later fixes reviewed,
  convert the PR to draft and mark it ready again.
- Evaluate every review finding, human or automated, against requirements,
  tests and runtime behaviour; do not blindly apply suggestions.
- Agent merge policy (set by Pete 2026-12-16, both repos): an agent merges
  its own PR once all CI checks are green, the OpenCode review has run on
  the PR's final commit, each finding is fixed or answered on the PR with
  the reason, and no review threads are unresolved.
- One coherent idea per PR, under ~600 meaningful changed lines (over 1,000
  needs a reason). Stacked PRs base on the parent, never duplicate its
  changes, and retarget when it merges.
- PRs only; a merge to `main` is the deploy trigger, so never push `main`.
  Self-hosting is `docker compose up` (docs/self-hosting.md).

## Enforced by checks

`npm run verify:fast` fails when one of these breaks, so the rule needs no
prose here:

- Product name rendered from `siteConfig.name`/`brand.name`, no app route
  with a marketing path, Node version in sync, Markdown links and the paths
  in this file exist, and UI copy says what things do (no
  "stays", "untouched", "won't affect" reassurances): `src/__tests__/repo-guards.test.ts`.
- Design rules in `.tsx` files: no all caps labels, words joined with a middle
  dot, colored left borders, gradients or `IconSparkles`, and every component
  in `src/components` is imported somewhere (`timeline.tsx` is exempt while
  the marketing site mirrors it): same file.
- v1 API files import no Prisma and no raw SQL (only `scopedDb`); widget,
  email and billing-webhook route files neither import `appConfig` nor read
  `process.env.NEXT_PUBLIC_APP_URL` directly (helpers they import are not
  checked): `eslint.config.mjs`.
- `docs/openapi.json` matches the routes:
  `src/lib/__tests__/openapi-drift.test.ts`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
