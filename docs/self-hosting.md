# Self-hosting SupportSeal

SupportSeal is designed to be genuinely pleasant to self-host: one app
container, one PostgreSQL database, no external service requirements. A
self-hosted installation serves **exactly one Workspace** with unlimited
Products and agents (ADR-0001) and never requires Stripe, the hosted API or
external telemetry (FR-HOST-01).

This guide is also published on the website at
[supportseal.app/docs/self-hosting](https://supportseal.app/docs/self-hosting).

## Quick start

```bash
git clone https://github.com/Supportseal/SupportSeal-app.git
cd SupportSeal-app
cp .env.example .env        # then edit (see the reference below)
sed -i.bak "s/^BETTER_AUTH_SECRET=$/&$(openssl rand -hex 32)/" .env
docker compose up -d
```

The `sed` line fills in `BETTER_AUTH_SECRET`, which production refuses to run
without: until it is set, every page answers with an error and
`/api/health` reports `misconfigured`.

`docker compose up` starts three services:

| Service  | What it does |
| -------- | ------------ |
| `db`     | PostgreSQL 17 with a persistent volume |
| `migrate`| One-shot `prisma migrate deploy` before the app boots |
| `app`    | The Next.js standalone build on port 3000 (health: `/api/health`, which also checks the database; the container's own probe uses the database-free `/api/health/live`) |

Open `http://<host>:3000`. On a fresh install the root page redirects to
`/register`; the first account becomes the Workspace Admin. Create that
account before you expose port 3000 publicly, and put a reverse proxy in front
(see [HTTPS / reverse proxy](#https--reverse-proxy)): a directly exposed port
skips the per-IP rate limits. Once the
Workspace exists, public registration closes automatically — further users
join by invitation from Settings → Team.

## Environment reference

Copy `.env.example` and fill in at least the required values:

| Variable | Required | Notes |
| -------- | -------- | ----- |
| `DATABASE_URL` | yes | e.g. `postgresql://supportseal:pass@db:5432/supportseal`. If you point this at your own PostgreSQL instead of the compose `db` service, it must run with `timezone=UTC` (and a clock in sync with the app host) — the app logs a `[db-alignment]` error at boot otherwise, because message-stream cursors depend on it. |
| `BETTER_AUTH_SECRET` | yes | A random private server secret that signs login sessions **and** widget test-page links. Generate it with `openssl rand -base64 32`, then save the output as this environment variable. Never put it in browser code. |
| `NEXT_PUBLIC_APP_URL` | yes | Public origin, e.g. `https://support.example.com` (drives embed snippets, emails, auth). |
| `NEXT_PUBLIC_APP_NAME` | no | Brand name shown in the UI (defaults to SupportSeal). |
| `STORAGE_DIR` | no | Attachment storage directory (default `.dev-data/uploads`; mount a volume). |
| `INBOUND_WEBHOOK_SECRET` | for email | Shared secret for the inbound-mail webhook. Use a URL-safe value (`openssl rand -hex 32`) — a bridge that can only set a URL embeds it as `?secret=`. |
| `INBOUND_EMAIL_DOMAIN` | for email | Domain that receives forwarded support mail, e.g. `inbound.example.com`. |
| `SMTP_URL` | for email | `smtps://user:pass@smtp.provider:465` — your outbound provider (any SMTP service, Amazon SES SMTP included). Without it, replies are recorded but not delivered. |
| `OUTBOUND_EMAIL_LOCAL` | no | Local part of the managed sender (default `no-reply`). |
| `CRON_SECRET` | no | Enables `POST /api/internal/escalations/sweep` (Bearer auth) so a scheduler can trigger the unanswered-request alert sweep and webhook retries every minute. Alerts also fire from in-app activity and timers without it; see [design/escalation.md](design/escalation.md). |
| `WEBHOOK_ALLOWED_HOSTS` | no | Comma-separated host names on your own network that webhooks may be sent to. Without it, webhooks only reach public addresses; see [api-quickstart.md](api-quickstart.md#12-get-notified-with-webhooks). |
| `WEBHOOK_SECRET_KEY` | no | Key that encrypts stored webhook signing secrets. Defaults to a key derived from `BETTER_AUTH_SECRET`. Changing whichever is in use means rotating every webhook's secret. |
| `HOSTED_MODE` | no | Leave unset for self-hosting. `1` enables multi-Workspace SaaS modules (billing). Never set this on a self-hosted install. |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | no | Turn on "Sign in with GitHub". Both must be set; see [GitHub sign-in](#github-sign-in-optional). |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | no | Turn on "Sign in with Google". Both must be set; see [Google sign-in](#google-sign-in-optional). |
| `TRUSTED_PROXY_HEADER` | no | Header your proxy sets with the real client IP (e.g. `cf-connecting-ip`), used by the per-IP rate limits instead of `X-Forwarded-For`. See [HTTPS / reverse proxy](#https--reverse-proxy) for the precondition. |
| `REALTIME_DB_POLL` | no | Default on: every open chat stream also polls the database (every 2 s for the widget, 10 s for the inbox) so updates written by *another* app process still arrive. With a single app process — the shipped `docker compose` setup — set `off`: realtime updates still arrive instantly in-process, and idle open tabs then cost no queries (useful with a scale-to-zero database such as Neon). Keep it on when you run several app replicas. |
| `SUPPORT_WIDGET_KEY` | no | A Product widget key (`pk_…`) to show your own support chat on the dashboard's settings and sign-in pages, so your team can reach whoever runs the install. Add this install's hostname to that Product's allowed domains. Unset = no widget. `SUPPORT_WIDGET_ORIGIN` sets the widget server when the Product lives on another installation (default: `NEXT_PUBLIC_APP_URL`). |

Stripe variables are hosted-mode only and are never needed here. For
reference, the hosted tier reads `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
and one price id per paid plan and billing interval:
`STRIPE_PRO_MONTHLY_PRICE_ID`, `STRIPE_PRO_ANNUAL_PRICE_ID`,
`STRIPE_BUSINESS_MONTHLY_PRICE_ID` and `STRIPE_BUSINESS_ANNUAL_PRICE_ID`.
`STRIPE_PRO_PRICE_ID` is retired. All of them must come from the same Stripe
mode (all test or all live): a key of one mode with a price or webhook secret
of the other makes billing refuse with `billing_misconfigured` instead of
failing confusingly at runtime (issue #25).

## GitHub sign-in (optional)

Sign-in and sign-up with GitHub appear only when both `GITHUB_CLIENT_ID` and
`GITHUB_CLIENT_SECRET` are set. Without them the app uses email and password
only.

1. On GitHub open **Settings → Developer settings → OAuth Apps → New OAuth
   App** (<https://github.com/settings/applications/new>, or your
   organisation's settings).
2. **Homepage URL**: your `NEXT_PUBLIC_APP_URL`, e.g. `https://support.example.com`.
3. **Authorization callback URL**:
   `https://support.example.com/api/auth/callback/github` (your
   `NEXT_PUBLIC_APP_URL` followed by `/api/auth/callback/github`).
4. Register the app, copy the **Client ID**, then **Generate a new client
   secret**. Put both into `.env` and restart the app.

## Google sign-in (optional)

Sign-in and sign-up with Google appear only when both `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` are set. It works for Gmail and Google Workspace
accounts.

1. In the [Google Cloud console](https://console.cloud.google.com/) pick or
   create a project, then open **Google Auth Platform → Branding** (older
   consoles: **APIs & Services → OAuth consent screen**). Set the app name,
   support email, your `NEXT_PUBLIC_APP_URL` as the home page and your domain
   under authorised domains.
2. Under **Audience** choose **External** and **Publish app** (moving it out
   of *Testing*), otherwise only listed test users can sign in. The app asks
   only for `openid`, `email` and `profile`, which need no Google review.
3. Under **Clients → Create client** choose **Web application**. Add your
   `NEXT_PUBLIC_APP_URL` (e.g. `https://support.example.com`) under
   **Authorised JavaScript origins** and
   `https://support.example.com/api/auth/callback/google` under
   **Authorised redirect URIs**.
4. Copy the **Client ID** and **Client secret** into `.env` and restart the
   app.

## How sign-in accounts are matched

These rules are the same for Google and GitHub:

- A new account is created only from **Sign up with Google/GitHub** on the
  register page, and only when the provider reports the email as verified. On
  a self-hosted install that already has its Workspace, this sign-up is
  closed like email sign-up; teammates still join by invitation.
- An existing email-and-password account is never taken over silently. When
  someone signs in with Google or GitHub using the same email, they are asked
  to sign in with their password once; the provider is then connected to
  that account.

## Email setup

1. In the app: Settings → Products → your Product → Support address shows the
   generated inbound address (`product_xxx@your-inbound-domain`).
2. Forward `support@yourproduct.com` to that address with your mail provider.
3. Point an inbound bridge at `https://<your-host>/api/email/inbound` with
   the header `x-supportseal-inbound-secret: <INBOUND_WEBHOOK_SECRET>` (or
   embed `?secret=` in the destination URL if headers are unavailable). The
   webhook accepts the raw message as `message/rfc822` with the recipient in
   `x-supportseal-envelope-to`, or parsed fields as JSON (JSON carries no
   attachments; post `message/rfc822` to keep them). Prefer the header:
   a secret in the URL is the webhook's only protection, so if you use
   `?secret=`, keep the query string out of proxy and access logs. If your inbound
   domain is a Cloudflare zone, use the ready-made
   [Cloudflare Email Routing bridge](#cloudflare-email-routing-inbound-bridge).
4. Configure an outbound provider with `SMTP_URL` so agent replies
   are delivered from `"{Product} Support" <no-reply@…>` with a reply-to
   that threads back into the same conversation.

### Recovering recorded-only replies

When a reply is routed to email and no outbound provider is configured, it
is stored in the conversation but never leaves the server: the delivery log
(`email_deliveries` table) records it as `SENT` with the reason
`no email provider configured — recorded only`. Configuring a provider
(step 4) only covers replies sent from then on — each reply gets exactly
one delivery attempt, and the recorded send already used it.

To deliver such a reply, send it again as a new reply in the same
conversation: it goes out through the configured provider and threads
into the same exchange (same subject and ticket reference). Routing is
decided per reply, so a chat-started conversation whose visitor is back
delivers the new reply in chat — the visitor sees it live. The original
stays in the thread — a chat-started conversation may have shown it to a
returning visitor — so a short "resending" note reads better than an exact
duplicate. No view lists these replies; to find the affected conversations,
query the delivery log:

```bash
docker compose exec db psql -U supportseal -d supportseal -c \
  "SELECT \"conversationId\", \"createdAt\" FROM email_deliveries
   WHERE direction = 'OUTBOUND' AND status = 'SENT'
   AND reason LIKE 'no email provider configured%';"
```

With your own PostgreSQL instead of the compose `db` service, run the same
query against it — export `DATABASE_URL` (`.env` is not read automatically)
and invoke `psql` directly:

```bash
psql "$DATABASE_URL" -c \
  "SELECT \"conversationId\", \"createdAt\" FROM email_deliveries
   WHERE direction = 'OUTBOUND' AND status = 'SENT'
   AND reason LIKE 'no email provider configured%';"
```

### Custom inbound mail domain (optional)

Besides forwarding, a Product can own a mail domain (Settings → Products →
your Product → Mail domain): the customer points MX of a
dedicated (sub)domain at your mail host and publishes a TXT ownership token,
and **Verify** checks both with plain DNS lookups from the app server. Mail to
any address at a verified domain lands in that Product's inbox. Set
`INBOUND_MX_HOSTS` to the host(s) your inbound provider/bridge listens on (if
unset the live MX records of `INBOUND_EMAIL_DOMAIN` are used). Your mail
provider must also accept the domain (the Cloudflare bridge cannot: Cloudflare
accepts mail only for its own zones); verification proves the customer's DNS, not your provider config.

### Advanced: support address and mail loops (optional)

Nothing here needs configuring. Optionally set a Product's **Support address**
(Settings → Products → your Product), the address customers write to. It is shown in
the chat widget and used only as a guard: SupportSeal never sends mail to it,
to the generated forwarding address or to its own sender, stamps every mail it
sends with `X-SupportSeal`, and ignores inbound mail that is an auto-response
(`Auto-Submitted`, `Precedence: bulk|auto_reply`), carries that stamp, reuses
a Message-ID it issued, or comes from one of those addresses. Ignored mail is
listed in the delivery log with the reason. If your own mail system
auto-replies to everything, turning that off for the forwarded mailbox is
optional. If a relay strips unknown `X-` headers from your outbound mail, the
Message-ID and sender checks still apply.

### Cloudflare Email Routing (inbound bridge)

When `INBOUND_EMAIL_DOMAIN` is a Cloudflare zone, the Email Worker in
[`workers/inbound-email`](../workers/inbound-email/README.md) replaces step 3:
Email Routing receives the mail and the Worker posts it unparsed to the
webhook. Its README has the setup. Customer domains outside your Cloudflare
account can't use it; they forward to the Product's generated address. The
hosted service runs this bridge (see [email-ses.md](email-ses.md)).

## HTTPS / reverse proxy

Terminate TLS in front of the app (Caddy, Traefik, nginx). Three requirements:

- **SSE must not be buffered** — the app already sends
  `X-Accel-Buffering: no`, which measured sufficient through a stock
  nginx config (no extra directives required); `proxy_buffering off;`
  and a raised `proxy_read_timeout` for `/api/` are harmless extra
  headroom.
- **Never gzip `text/event-stream`** — compressing the event stream at
  the proxy holds messages back even when buffering is disabled
  (measured in the ADR-0003 spike). Exclude `text/event-stream` from
  `gzip_types` (nginx) or the `encode` matcher (Caddy). The app's 15 s
  heartbeats keep idle streams alive past default 60 s proxy read
  timeouts on their own.
- Preserve the `Host` header and pass `X-Forwarded-For` (used by the
  widget's per-IP rate limiter, which also caps how many anonymous chat
  sessions one IP may start per minute). See
  [Trusted client-IP header](#trusted-client-ip-header-trusted_proxy_header).

### Trusted client-IP header (`TRUSTED_PROXY_HEADER`)

The per-IP limits (widget sessions and sends, failed API-token attempts,
self-hosted sign-up) need a client IP. Next.js route handlers do not expose
the socket address, so the app takes it from proxy headers:

| Deployment | `TRUSTED_PROXY_HEADER` unset | `TRUSTED_PROXY_HEADER` set |
| --- | --- | --- |
| One proxy that overwrites or appends `X-Forwarded-For` (nginx `$proxy_add_x_forwarded_for`, Caddy, Traefik) | Keys on the **last** `X-Forwarded-For` entry, the address the proxy saw. Entries a client forges to its left are ignored. No action needed. | Only that header is read. Needed only if the proxy offers a dedicated one. |
| Cloudflare in front of a proxy | The last entry is the Cloudflare/proxy hop, so many visitors share a bucket. Set the header. | `TRUSTED_PROXY_HEADER=cf-connecting-ip` keys on the visitor. |
| No proxy (port 3000 published directly) | No `X-Forwarded-For`, so no IP: the limits are **skipped** (fail open) and the app logs a one-time warning. A client that sends its own `X-Forwarded-For` picks its own bucket. | Requests without the header share one `unknown` bucket. |

Before #219 the app keyed on the **first** `X-Forwarded-For` entry, which any
caller can set. That let one caller lock out another IP's API-token calls for
60 seconds (20 failed tokens as the victim's address) or dodge the limit by
rotating the value. Run the app behind a reverse proxy; a directly exposed
instance has no trustworthy client IP and is not rate limited per IP.

When `TRUSTED_PROXY_HEADER` is set, only that header is read and
`X-Forwarded-For` is ignored. **Precondition: the origin must accept traffic
only from that proxy** (firewall the app port, or use authenticated origin
pulls / a Cloudflare Tunnel). Otherwise an attacker reaches the origin
directly and sets the header, which is as spoofable as `X-Forwarded-For`.
Requests missing the header all share one bucket, so a misconfiguration
limits more, never less.

A Cloudflare → your proxy → app chain adds a second layer to that
precondition. Firewalling the app port stops direct traffic to the app, but
not to the intermediate proxy: a client that reaches the proxy directly —
bypassing Cloudflare — can set `cf-connecting-ip` itself, and a stock proxy
forwards the value unchanged. The intermediate proxy must therefore
**accept traffic only from Cloudflare**, or **overwrite the header with a
trusted value on every request**. In nginx terms: `allow` only Cloudflare's
[published IP ranges](https://www.cloudflare.com/ips/) and `deny all`, or
set `proxy_set_header CF-Connecting-IP $remote_addr;` — the address the
proxy itself saw, so a forged value never survives the hop.

The overwrite trades granularity for safety: for traffic that legitimately
arrives via Cloudflare, `$remote_addr` is a Cloudflare edge, so all visitors
through one edge share a single rate-limit bucket — the state the
[Troubleshooting](#troubleshooting) entry *Many visitors share one rate-limit
bucket* describes. Restricting the proxy to Cloudflare's ranges keeps the
per-visitor keying; the overwrite is the fallback when the proxy cannot be
restricted.

The app logs a one-time warning when it cannot determine an IP, and when
`X-Forwarded-For` carries several entries while `TRUSTED_PROXY_HEADER` is
unset. The first means no proxy header reached the app. The second is normal
if a visitor's own proxy added an entry, but it also appears behind a
multi-proxy chain such as Cloudflare in front of your proxy, where the limits
key on the outer hop. If that is your setup, set `TRUSTED_PROXY_HEADER`
under the precondition above. When `X-Forwarded-For` is absent the app falls
back to `X-Real-IP`, which a client can set itself unless your proxy
overwrites it.

## Add Products from scripts or coding agents

Besides the dashboard ([add-product.md](add-product.md)), a Workspace admin can
create an [API token](api-tokens.md) and onboard Products over HTTP: the
[API quickstart](api-quickstart.md) walks through it with `SUPPORTSEAL_URL` set to
your `NEXT_PUBLIC_APP_URL`, and [openapi.json](openapi.json) is the machine-readable
contract, served live by your installation at `/api/openapi.json` (public, with
your own address as the server default). It needs no Stripe, hosted API or external service.

## Backups

- **Database**: standard `pg_dump`/`pg_dumpall` on the `db` service (or a
  managed snapshot). This holds every Workspace, Product, conversation,
  message and the delivery ledger.
- **Attachments**: back up the volume mounted at `STORAGE_DIR` (or your
  S3-compatible bucket if you swap the storage adapter).

## Maintenance: purge stale anonymous chat visitors

A widget visitor gets a chat-visitor row on their first chat action (a
message, email, upload or `identify` call; older releases created one on
every widget boot). Rows that never started a conversation and were never
identified would otherwise accumulate forever (the visitor cookie lasts a
year). Run this manual script when
cleanup is needed (issue #82); it has no scheduler or guaranteed physical
purge deadline. Export `DATABASE_URL` in the shell for Postgres; the script
does not load `.env` automatically.

```bash
# dry run (default; --dry-run also accepted): reports the count only
npm run db:purge-visitors
# delete, keeping the default 30-day unseen window
npm run db:purge-visitors -- --apply
# lengthen the retention window (--days cannot go below 30)
npm run db:purge-visitors -- --apply --days 60
# docker compose deployment (the migrate image carries the source and deps)
docker compose run --rm --entrypoint npx migrate tsx scripts/purge-stale-visitors.ts --apply
```

A row is deleted only when it is **anonymous** (no email, name or external
user id), **never linked to a conversation** (and never created one — a
deleted conversation leaves a marker on its visitor) and **not seen for the
retention window** (default 30 days, `lastSeenAt` strictly before the
cutoff). Identified visitors, current and past conversation participants
and recent visitors are never touched, and every condition is re-checked
at deletion time, so a visitor who returns or identifies themselves while
the script runs is spared. The script is idempotent, prints aggregate
counts only, and is safe to run alongside the live app or concurrently
with itself. It needs `DATABASE_URL`; without it (development only) it
targets the local PGlite database instead.
Returning browsers whose anonymous rows were purged receive fresh sessions
at widget boot. This does not delete Conversations, Messages or diagnostics,
or change their separate retention rules or backup retention.

## Upgrades

```bash
git pull
docker compose build
docker compose run --rm migrate   # applies pending prisma migrations
docker compose up -d
```

The migrate step is idempotent. Check `GET /api/health` after upgrading.

**Upgrading from a SendGrid setup (December 2026 and later):** SendGrid
support is removed. Before you pull, if `SENDGRID_API_KEY` is set:

- Set `SMTP_URL` to a relay you have approved for support mail and password
  resets (SendGrid's own SMTP works until your account closes). If it is
  already set, SendGrid no longer takes precedence, so check that relay.
  Without a provider, replies are recorded but not delivered, and setting
  `SMTP_URL` later does not resend them (see
  [Recovering recorded-only replies](#recovering-recorded-only-replies)).
- Move inbound mail off SendGrid Inbound Parse to a bridge that posts raw
  `message/rfc822` (JSON works too but drops attachments), such as the
  [Cloudflare Email Routing bridge](#cloudflare-email-routing-inbound-bridge).
  Inbound Parse posts now get `415` and are not processed.

## Troubleshooting

The most common setup failures, symptom first. Each entry only points back to
the section that explains the topic in full.

**Setup and database**

- **Every page answers with an error and `/api/health` reports `misconfigured`.**
  Cause: `BETTER_AUTH_SECRET` is not set, and production refuses to run
  without it. Fix: fill it in (the `sed` line in the quick start does this)
  and run `docker compose up -d` again. See [Quick start](#quick-start).
- **The app cannot reach the database (`/api/health`, which also checks the
  database, fails).**
  Cause: `DATABASE_URL` points at a PostgreSQL the app cannot reach, or the
  `migrate` one-shot has not run (the app boots only after it). Fix: in the
  shipped compose file `app` and `migrate` set their own `DATABASE_URL`
  (pointing at the `db` service), so a value in `.env` does not apply to them;
  with your own PostgreSQL, both services need its URL. Check that the
  database is reachable, then run `docker compose run --rm migrate` and
  `docker compose up -d`. See [Quick start](#quick-start),
  [Environment reference](#environment-reference) and [Upgrades](#upgrades).
- **The app logs a `[db-alignment]` error at boot.**
  Cause: your own PostgreSQL (not the compose `db` service) is not running
  with `timezone=UTC`, or its clock is out of sync with the app host. Fix: run
  it with `timezone=UTC` and keep the clocks in sync. See
  [Environment reference](#environment-reference).
- **Something misbehaves after an upgrade.**
  Cause: the migrate step was skipped, so pending Prisma migrations were not
  applied. Fix: run `docker compose run --rm migrate` (idempotent, safe to
  repeat), then `docker compose up -d` and check `GET /api/health`. See
  [Upgrades](#upgrades).

**Reverse proxy**

- **Live chat messages arrive late or are held back.**
  Cause: the proxy compresses (or, less likely, buffers) the
  `text/event-stream` responses. Fix: exclude `text/event-stream` from
  compression (`gzip_types` in nginx, the `encode` matcher in Caddy); the app
  already sends `X-Accel-Buffering: no`, and `proxy_buffering off;` is harmless
  extra headroom. See [HTTPS / reverse proxy](#https--reverse-proxy).
- **The app logs a one-time warning that it cannot determine a client IP.**
  Cause: no proxy header reached the app, for example port 3000 is published
  directly (the per-IP limits are then skipped). Fix: run the app behind a
  reverse proxy that passes `X-Forwarded-For`. See
  [HTTPS / reverse proxy](#https--reverse-proxy) and
  [Trusted client-IP header](#trusted-client-ip-header-trusted_proxy_header).
- **Many visitors share one rate-limit bucket.**
  Cause: Cloudflare sits in front of your proxy, so the last
  `X-Forwarded-For` entry is the Cloudflare hop. Fix: set
  `TRUSTED_PROXY_HEADER=cf-connecting-ip`, and make sure the origin accepts
  traffic only from Cloudflare (the proxy that sets that header), not
  directly from the internet. See
  [Trusted client-IP header](#trusted-client-ip-header-trusted_proxy_header).

**Email**

- **Inbound mail never shows up in the inbox.**
  Cause: a link in the chain is missing: the forward to the Product's inbound
  address, the webhook to `/api/email/inbound` with the correct
  `INBOUND_WEBHOOK_SECRET`, or (custom domain) the MX and TXT records, which
  **Verify** checks with plain DNS lookups from the app server. Your mail
  provider must also accept the domain. Fix: complete each step in order. See
  [Email setup](#email-setup),
  [Custom inbound mail domain](#custom-inbound-mail-domain-optional) and
  [Cloudflare Email Routing](#cloudflare-email-routing-inbound-bridge).
- **A customer's mail arrived at the provider but not in the conversation.**
  Cause: SupportSeal ignores auto-responses and mail that looks like its own
  (loop guards). Fix: open the delivery log, which lists ignored mail with the
  reason. See
  [Advanced: support address and mail loops](#advanced-support-address-and-mail-loops-optional).
- **Agent replies are recorded but not delivered.**
  Cause: no outbound provider is configured. Fix: set `SMTP_URL` in `.env` and run `docker compose up -d` again so future
  replies are delivered; replies recorded earlier are never re-sent
  automatically. See
  [Email setup](#email-setup) (step 4),
  [Recovering recorded-only replies](#recovering-recorded-only-replies) and
  [Environment reference](#environment-reference).

## Security notes

- Keep `BETTER_AUTH_SECRET`, `INBOUND_WEBHOOK_SECRET` and, when set,
  `WEBHOOK_SECRET_KEY` secret; rotate by setting a new value and restarting
  (sessions invalidate; widgets re-issue visitor cookies automatically). If
  `WEBHOOK_SECRET_KEY` is unset, rotating `BETTER_AUTH_SECRET` also means
  rotating every API webhook's signing secret afterwards.
- The widget key in the embed snippet is public by design — it only works on
  the domains you allowlisted for that Product.
- Registration closes itself once the Workspace exists; users join by
  invitation only.
- Attachments are validated (type-sniffed, size-capped) and served with
  `nosniff` + authorized access only.

## Uninstall

`docker compose down -v` removes containers, network and volumes (all data).
