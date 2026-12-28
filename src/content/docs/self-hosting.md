# Self-hosting

One app container, one PostgreSQL database, no external service requirements.
A self-hosted installation serves **exactly one Workspace** with unlimited
Products and agents, and never needs Stripe, a hosted API or external telemetry.
The complete guide, including backups and maintenance scripts, is
[docs/self-hosting.md on GitHub](https://github.com/Supportseal/SupportSeal-app/blob/main/docs/self-hosting.md).

## Quick start

```bash
git clone https://github.com/Supportseal/SupportSeal-app.git
cd supportseal
cp .env.example .env        # then edit (see below)
docker compose up -d
```

| Service   | What it does |
| --------- | ------------ |
| `db`      | PostgreSQL 17 with a persistent volume |
| `migrate` | One-shot `prisma migrate deploy` before the app boots |
| `app`     | The Next.js standalone build on port 3000 (health: `/api/health`) |

Open `http://<host>:3000`. On a fresh install the first visit goes to
`/register`; the first account becomes the Workspace Admin. Registration then
closes: teammates join by invitation from **Settings → Team**.

## Environment

| Variable | Required | Notes |
| -------- | -------- | ----- |
| `DATABASE_URL` | yes | e.g. `postgresql://supportseal:pass@db:5432/supportseal`. Your own PostgreSQL must run with `timezone=UTC`. |
| `BETTER_AUTH_SECRET` | yes | Random private secret signing sessions. Generate with `openssl rand -base64 32`. Never put it in browser code. |
| `NEXT_PUBLIC_APP_URL` | yes | Public origin, e.g. `https://support.example.com`. Drives embed snippets, emails and auth. |
| `NEXT_PUBLIC_APP_NAME` | no | Brand name shown in the UI. |
| `STORAGE_DIR` | no | Attachment directory. Mount a volume. |
| `INBOUND_WEBHOOK_SECRET` | for email | Shared secret for the inbound-mail webhook. URL-safe: `openssl rand -hex 32`. |
| `INBOUND_EMAIL_DOMAIN` | for email | Domain receiving forwarded support mail, e.g. `inbound.example.com`. |
| `SMTP_URL` | for email | Outbound SMTP provider (Amazon SES SMTP works). Without it, replies are recorded but not delivered. |
| `TRUSTED_PROXY_HEADER` | no | Header your proxy sets with the real client IP (e.g. `cf-connecting-ip`). |

Never set `HOSTED_MODE` on a self-hosted install.

## Support email

1. **Settings → Products → your Product → Support address** shows the generated inbound
   address (`product_xxx@your-inbound-domain`).
2. Forward `support@yourproduct.com` to that address.
3. Point an inbound bridge at `https://<your-host>/api/email/inbound` with the
   header `x-supportseal-inbound-secret: <INBOUND_WEBHOOK_SECRET>`. It posts the
   raw message (`message/rfc822`) or parsed fields as JSON (no attachments). If you must use
   `?secret=` in the URL instead, keep it out of proxy and access logs. On a Cloudflare zone,
   use the Email Worker in `workers/inbound-email`.
4. Configure `SMTP_URL` so replies are delivered.

## HTTPS and reverse proxy

Terminate TLS in front of the app (Caddy, Traefik, nginx). Three requirements:

- **Do not buffer SSE.** The app sends `X-Accel-Buffering: no`; that is enough for stock nginx.
- **Never gzip `text/event-stream`.** Exclude it from `gzip_types` (nginx) or the `encode` matcher (Caddy).
- **Preserve `Host`** and pass `X-Forwarded-For`; the per-IP rate limits key on its last entry (the address your proxy saw) and ignore forged entries to its left.

If the app sits behind Cloudflare, set `TRUSTED_PROXY_HEADER=cf-connecting-ip`
and firewall the origin so only the proxy can reach it. Without any proxy
header (port 3000 exposed directly) per-IP limits are skipped and the app
logs a warning, so run it behind a reverse proxy.

## Upgrades

```bash
git pull
docker compose build
docker compose run --rm migrate
docker compose up -d
```

Migrations are idempotent. Check `GET /api/health` afterwards.

Coming from a SendGrid setup: SendGrid support is removed. Before upgrading, set
`SMTP_URL` (replies are otherwise recorded but not delivered) and move inbound
mail to a bridge that posts `message/rfc822` (JSON drops attachments). Inbound Parse posts now
get `415`.

## Backups

Back up the database (`pg_dump` on the `db` service) and the `STORAGE_DIR` volume.
