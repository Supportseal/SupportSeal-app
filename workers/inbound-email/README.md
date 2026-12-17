# Inbound email through Cloudflare Email Routing

Optional bridge for an instance whose inbound mail domain is a Cloudflare
zone (hosted: `supportseal.app`). Email Routing receives the mail and this
Worker posts it, unparsed, to `/api/email/inbound` as `message/rfc822`, with
the envelope recipient in `x-supportseal-envelope-to`. No S3, SNS or
mail-provider account is needed.

Setup (Cloudflare dashboard or API, on the inbound domain's zone):

1. Deploy: `npx wrangler deploy` from this folder, then
   `npx wrangler secret put INBOUND_WEBHOOK_SECRET` (the app's
   `INBOUND_WEBHOOK_SECRET`). Change `INBOUND_URL` in `wrangler.toml` for a
   self-hosted instance.
2. Email Routing: enable it on the zone. Cloudflare replaces the MX records
   with `route1/2/3.mx.cloudflare.net`. Merge its SPF include into the existing
   SPF record rather than adding a second one.
3. Routing rules: catch-all → Send to a Worker → `supportseal-inbound-email`.
   The catch-all also covers `reply+token@` and `product_…@` addresses.
4. Optional aliases: no Product can claim an address on the instance's own
   domain, so to have e.g. `support@supportseal.app` open tickets in one
   Product, map it to that Product's generated address:
   `npx wrangler secret put INBOUND_ALIASES` with
   `support@supportseal.app=product_…@supportseal.app` (comma-separate more
   pairs). A secret, not a `[vars]` entry, so the instance's addresses stay
   out of this public repo and survive `wrangler deploy`. A malformed value
   fails every message temporarily (senders retry) rather than dropping mail.
5. Send a test from Gmail and Outlook, including a reply to an agent's mail,
   and check it threads.

Limits: Cloudflare accepts mail only for its own zones, so customer domains
whose MX points at the instance can't use this path; they forward to the
Product's generated address instead. Messages over 25 MiB are refused.
