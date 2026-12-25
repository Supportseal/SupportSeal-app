# SupportSeal

One support inbox for everything you build. Give each product its own chat
widget and support email address, and answer all of them from one shared
inbox, with the account details your app sends beside each message.
Open source under AGPLv3: use the hosted service or run it yourself from
this repository.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/inbox-dark.png">
  <img src="docs/readme/inbox-light.png" alt="SupportSeal inbox: conversations from three products in one list, a chat thread, and the customer's app context beside it">
</picture>

Screenshot of the running app with fictional demo data.

## Get started

- **Hosted:** [create a free account](https://dashboard.supportseal.app/register)
  at dashboard.supportseal.app. The Free plan covers 100 new conversations a
  month and needs no card. Plans and prices: [supportseal.app/pricing](https://supportseal.app/pricing).
- **Self-hosted:** `docker compose up`, free with no licence fee. See
  [Self-hosting](#self-hosting) below.
- **Website and docs:** [supportseal.app](https://supportseal.app).

## What it does

- A chat widget per product, installed with one script tag. Customers chat
  without creating an account.
- Support email per product in the same inbox. A chat can continue by email
  when the customer leaves.
- Your app's context beside the conversation: send the customer's account,
  plan or version with `identify()` and `context()`
  ([widget integration](docs/widget-integration.md)).
- Statuses, internal notes, tags, saved replies, attachments, contacts with
  earlier conversations, business hours and email alerts for your team.
- An API and webhooks, built for scripts
  and AI agents ([API quickstart](docs/api-quickstart.md)).
- Unlimited products on every plan. Hosted plans are priced by monthly
  conversations, with no per-seat or per-product charge.

Why it exists and what is in scope: [docs/PRD.md](docs/PRD.md).

## Quickstart

Requires Node.js 22–24 (see `.nvmrc`) and npm.

```bash
git clone https://github.com/Supportseal/SupportSeal-app.git
cd SupportSeal-app
cp .env.example .env
npm install        # also runs prisma generate
npm run db:dev     # migrate the local PGlite database (.dev-data/)
npm run dev        # http://localhost:3000 — no DATABASE_URL needed
```

With a real Postgres instead: set `DATABASE_URL` and run `npm run db:migrate`.

## Self-hosting

`docker compose up` runs Postgres, applies migrations, and serves the app on
http://localhost:3000 (health: `/api/health`). Set `BETTER_AUTH_SECRET` in
`.env` first (`openssl rand -hex 32`). The full guide — environment
reference, email setup, HTTPS proxy, backups, upgrades — is
[docs/self-hosting.md](docs/self-hosting.md). Widget installation:
[docs/widget-integration.md](docs/widget-integration.md). API:
[docs/api-quickstart.md](docs/api-quickstart.md), API tokens:
[docs/api-tokens.md](docs/api-tokens.md), and the live OpenAPI spec at
`GET /api/openapi.json`.

## Development

| Command | Meaning |
| --- | --- |
| `npm run verify:fast` | lint + typecheck + tests |
| `npm run verify` | lint + build (includes the typecheck) + tests |
| `npm run verify:full` | verify + hosted and self-hosted Playwright E2E |

E2E installs Chromium with `npx playwright install chromium` and boots its
own dev servers and throwaway databases.

## Docs

[PRD](docs/PRD.md) and [FRD](docs/FRD.md) are the **canonical** product
requirements. [docs/open-questions.md](docs/open-questions.md) records
decisions taken and maintainer-overridable defaults;
[docs/architecture.md](docs/architecture.md) covers technical direction and
[docs/adr/](docs/adr) the accepted decisions. [AGENTS.md](AGENTS.md)
lists the commands, the safety rules no check catches and the checks that
enforce the rest, for coding agents and contributors.

## Contributing

Open an issue for bugs or proposed changes; submit pull requests against
`main`. Setup, verification and PR expectations live in
[CONTRIBUTING.md](CONTRIBUTING.md); small starter tasks are in the
[contribute view](https://github.com/Supportseal/SupportSeal-app/contribute).
Run `npm run verify` before submitting, and verify important user-facing
flows in the browser (see [AGENTS.md](AGENTS.md)).

## Licence

AGPLv3 — see [LICENSE](LICENSE).
