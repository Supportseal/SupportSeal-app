# Hosted sign-up funnel analytics (Umami)

Status: shipped for the hosted tier (issue #65). This is marketing-and-funnel
analytics, which the PRD keeps outside the product: hosted-only, never a
source of support metrics. It is separate from the in-product support
reporting designed in [design/analytics.md](design/analytics.md).

## Why

`/register` had page loads but no completed sign-ups, and server logs cannot
tell a bot or link preview from a person who gave up. A page view needs only
a request; the funnel events below need a browser that runs JavaScript and a
visitor who types or clicks, so the gap between steps shows where real
people stop.

## Where it runs

- **Hosted dashboard** (`dashboard.supportseal.app`), only on the sign-up
  funnel pages: `/register`, `/login`, `/forgot-password`, `/reset-password`
  and the `/onboarding` wizard. The script is rendered by the auth layout and
  the onboarding wizard shell, and its before-send hook drops anything sent
  from another path (for example after a client-side move into `/inbox`).
- On only when the build sets `NEXT_PUBLIC_UMAMI_SCRIPT_URL` (https only) and
  `NEXT_PUBLIC_UMAMI_WEBSITE_ID`. Only `docker-compose.hosted.yml` passes
  them, defaulting to the marketing site's Umami website; setting the script
  URL to `off` disables it. `docker-compose.yml`, the Dockerfile defaults
  and `.env.example` leave them empty, so self-hosted images load no tracker (FR-HOST-01, pinned by
  `src/lib/__tests__/analytics.test.ts`). Values are inlined at build time
  because some of these pages are statically rendered, so a change needs a
  redeploy.
- **Never** inside the chat widget, the widget panel or the widget preview.

Use the **same Umami website as the marketing site**. Umami derives sessions
from the website, IP and browser without cookies, so a visitor moving from
the pricing page to sign-up stays one session and a funnel can span both
hosts. Filter by hostname when a report needs one site. If the marketing
script restricts hosts with `data-domains`, that applies only to its own tag.

## Privacy rules

- No names, emails, Workspace or Product names, ids or tokens. `track()`
  (`src/lib/analytics.ts`) only forwards short enum-like strings, numbers and
  booleans and drops anything else.
- Page views exclude query strings and hashes. Id-like path segments become
  `:id`, outside referrers are reduced to their origin.
- Do Not Track is honoured. Umami sets no cookies.

## Events

| Event | Data | Fired when |
| --- | --- | --- |
| page view `/register` | | sign-up page loaded (bots included) |
| `signup_form_started` | `plan` (pro, business, none), `ref` | first keystroke in the sign-up form |
| `signup_social_clicked` | `method` (github, google), `plan`, `ref` | a "Sign up with …" button |
| `signup_submitted` | `method` (email), `plan`, `ref` | the form was submitted |
| `signup_failed` | `method`, `reason` (exists, other) | sign-up rejected |
| `signup_completed` | `method` (email), `plan`, `ref` | account created |
| page view `/onboarding/product`, `…/domain`, `…/install` | | each wizard step (social sign-ups land on `/onboarding`, which forwards to the first incomplete step) |
| `login_completed` / `login_failed` | `method` (email) | password sign-in result |
| `plan_offer_clicked` | `plan` (pro, business) | on the install step, after the first test message: the checkout link for the plan picked at sign-up |

`ref` is the first-touch channel from marketing links (`?ref=hn`); only a
short lowercase slug is kept, anything else reports as `none`.

## Where a sign-up came from (stored on the account)

Umami counts channels in aggregate; two hosted-only fields on the account
say where one particular sign-up came from (`src/lib/signup-source.ts`):

- **`ref`**: the register page sends the same `?ref=` slug along with the
  sign-up (an extra field on email sign-up, OAuth `additionalData` on
  Google and GitHub), and the server stores it as `User.signupRef` after
  re-checking that it is a short slug. The owner's "New account" push names
  it as `Ref link`.
- **"How did you find us?"**: one optional question on the Product step of
  the setup wizard, a fixed list plus an optional one-line detail, stored as
  `User.signupSource` and `User.signupSourceDetail`. It is asked until it is
  answered once, only of the person who created the Workspace (never a
  teammate who joined it), and the answer goes to the owner as its own push,
  because the account push has already gone out by then.

The answer is never sent to Umami (the `ref` slug still is, as event data on
the sign-up events above), and a self-hosted install neither asks nor stores
anything. Read them with SQL:
`SELECT "signupSource", "signupRef", count(*) FROM users GROUP BY 1, 2`.

## Activation funnel (stored on the Workspace)

Umami stops at the setup wizard. The later steps the issue asked for are
dates on the Workspace, each set the first time it happens and never moved
or cleared, so one query answers the funnel even after Conversations are
deleted or a plan is cancelled:

| Step | Column | Set when |
| --- | --- | --- |
| signed up | `users."createdAt"` (Workspace creator) | account created |
| Workspace created | `workspaces."createdAt"` | setup wizard's first step |
| widget first seen | `workspaces."widgetFirstSeenAt"` | first widget load from an allowed domain (`src/lib/install-signals.ts`); the dashboard's test page does not count |
| first conversation | `workspaces."firstConversationAt"` | first Conversation from a customer through the widget, contact form or email (`allocateTicketNumber` in `src/lib/ticket.ts`, same transaction); the Admin's message from the onboarding test page does not count |
| checkout started | `workspaces."checkoutStartedAt"` | first Stripe Checkout Session created from the dashboard |
| subscribed | `workspaces."subscribedAt"` | first billing sync that writes a paid Stripe subscription; a plan that only a comp grants never counts |

They are dates only, with no visitor, host or customer data, and never sent
anywhere. Self-hosted installs record them too (they never reach checkout);
nothing reads them except a query like the one below. Workspaces that
existed before the columns were added (migration
`20261219090000_workspace_activation_funnel`) were backfilled from their
earliest stored Conversation and oldest loaded-host signal. Both can be later
than the real first event, and the Conversation backfill can be an old
onboarding test message, which was not marked. Checkout and subscription
dates start empty for them, and a Workspace that was already paying gets
`subscribedAt` only at its next subscription change (an upgrade, or a
resubscribe after cancelling), so time-to-step figures are only exact for
Workspaces created after that migration ran. To measure only those, add:

```sql
WHERE w."createdAt" >= (SELECT finished_at FROM _prisma_migrations
                        WHERE migration_name = '20261219090000_workspace_activation_funnel')
```

Funnel by sign-up channel, Workspace creators only:

```sql
SELECT coalesce(u."signupRef", '(none)') AS ref,
       count(*)                           AS workspaces,
       count(w."widgetFirstSeenAt")       AS widget_seen,
       count(w."firstConversationAt")     AS first_conversation,
       count(w."checkoutStartedAt")       AS checkout_started,
       count(w."subscribedAt")            AS subscribed
FROM workspaces w
JOIN LATERAL (
  SELECT m."userId" FROM memberships m
  WHERE m."workspaceId" = w.id ORDER BY m."createdAt" LIMIT 1
) owner ON true
JOIN users u ON u.id = owner."userId"
GROUP BY 1 ORDER BY 2 DESC;
```

Swap the `count`s for `percentile_cont(0.5) WITHIN GROUP (ORDER BY
w."firstConversationAt" - w."createdAt")` and the like for time to each step.

## Reading the funnel

In Umami, build a funnel on the website: `/register` →
`signup_form_started` → `signup_submitted` → `signup_completed` →
`/onboarding/product` → `/onboarding/install`. Many page views with no
`signup_form_started` means bots, previews or visitors leaving at first
sight; started but not submitted means the form puts people off; submitted
but not completed means sign-up errors (see `signup_failed` reasons).

The database stays the source of truth for completed sign-ups (`User.createdAt`)
and for anything past onboarding (see the activation funnel above).

## Adding an event

Add the name to `AnalyticsEvent` in `src/lib/analytics.ts`, call
`track(name, data)` from client code on a funnel page, and add a row above.
Data values must be enums or counts.
