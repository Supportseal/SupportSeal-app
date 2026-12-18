# Hosted email through Amazon SES

SendGrid shuts down on 2026-12-20. The hosted service sends through Amazon SES
(since 2026-12-17) and receives through Cloudflare Email Routing (since
2026-12-17). The SendGrid adapter and the SendGrid Inbound Parse format are
removed. Self-hosted installs send through `SMTP_URL` (any provider, SES SMTP
included) and never need SES.

## Outbound

`EMAIL_PROVIDER=ses` makes `src/lib/email/providers/ses.ts` the transport for
every send (agent replies, bounces, system mail, password resets): one SES v2
`SendEmail` request signed with SigV4, no AWS SDK. It wins over
`SMTP_URL`, with no fallback.

- Configuration set `supportseal`: open and click tracking off. Nothing
  SupportSeal sends is marketing, so there is no tracked set or contact list.
- SES owns `Message-ID`, `Date` and `Reply-To`. The adapter sends Reply-To
  (`reply+token@supportseal.app`, the main threading key) as
  `ReplyToAddresses`, keeps `In-Reply-To`, `References` and `X-SupportSeal`,
  and stores the Message-ID SES puts on the mail
  (`<id@ap-southeast-2.amazonses.com>`) as the delivery's provider id, so a
  reply quoting it still threads. SES ids have a shape every SES customer
  shares, so the inbound loop guard recognises a returning copy of our own mail
  by looking its Message-ID up among our outbound deliveries.
- Header values SES would refuse (non-ASCII, over 870 characters) are dropped,
  and long `References` keep their newest ids, so an odd inbound Message-ID
  cannot fail an agent reply. AWS account ids and ARNs are redacted from
  failure reasons shown to agents.
- Attachments go as base64 parts. The SES API v2 limit is 40 MB per message
  after base64 encoding, so about 30 MB of files (SendGrid allowed 30 MB).

## Inbound

SendGrid Inbound Parse (MX for `supportseal.app`) stops on the same day.
Hosted inbound is on Cloudflare Email Routing, because `supportseal.app` is
already a Cloudflare zone: a catch-all rule sends every message to the Email
Worker in [`workers/inbound-email`](../workers/inbound-email/README.md), which
posts it unparsed to `/api/email/inbound` as `message/rfc822`. The app parses
it (postal-mime) into the same shape the old SendGrid fields had, so routing,
threading, attachments and the loop guard work as before. Cloudflare runs the
Worker once per recipient: two addresses of one Product still dedupe by
Message-ID, but a mail sent to two different Products now opens a conversation
in each. The app answers 422 only for mail it can never process (no usable
sender, over the parser's limits), which the Worker bounces; any other failure
is thrown, and Cloudflare answers the sender with a temporary error (421) so
it retries; this was confirmed at cutover with a wrong secret.

`ADDRESS_ALIASES` (a Worker secret) passes published addresses to a Product:
hosted sets `support@supportseal.app` to the SupportSeal Product's generated
address, because the legal pages give support@ as the contact address.

Why not SES receiving: it needs a receipt rule set, an S3 bucket, an SNS topic
with signature checks and S3 read keys in the app, and an extra AWS
verification per receiving domain. Cloudflare needs none of that.

Neither option accepts mail for a customer's own domain without per-domain
work: Cloudflare only receives for its own zones, and SES only for domains
verified in the account. A Product with a verified custom mail domain whose MX
points at `mx.sendgrid.net` must forward to its generated `product_…@`
address instead.

Done on 2026-12-17, in this order: Worker deployed, Email Routing enabled (MX
`route1/2/3.mx.cloudflare.net`, SPF include merged into the existing record),
a test address checked for retry on a thrown failure, then the catch-all rule.
To rebuild it elsewhere, keep that order. The `sendgrid.net` SPF include and
the `em.supportseal.app` CNAME go once SendGrid is cancelled.

## AWS setup (shared account, ap-southeast-2)

- Domain identity `supportseal.app`, Easy DKIM RSA 2048; 3 CNAMEs, DNS only.
  SPF and DMARC stay.
- Feedback forwarding off; account-level suppression for bounces and
  complaints.
- Configuration set `supportseal` (VDM engagement metrics disabled, no event
  destination publishing `OPEN` or `CLICK`). Every send names it, so every
  send fails until it exists.
- IAM user `supportseal-ses-sender` (`ses:SendEmail`, `ses:SendRawEmail`),
  key in bws as `SUPPORTSEAL_SES_ACCESS_KEY_ID` /
  `SUPPORTSEAL_SES_SECRET_ACCESS_KEY`.

## Cutover (Coolify, hosted only)

Done on 2026-12-17 (outbound) with these steps; keep them to rebuild the setup.

0. The published subprocessor list on `supportseal.app` names Amazon Web
   Services (Amazon SES, Sydney) and Cloudflare (Email Routing), and
   [open-questions.md](open-questions.md) section 8 records the change.
1. `aws sesv2 get-email-identity --email-identity supportseal.app --region ap-southeast-2`
   shows `VerifiedForSendingStatus: true`, and
   `aws sesv2 get-configuration-set --configuration-set-name supportseal --region ap-southeast-2`
   succeeds,
   `aws sesv2 get-configuration-set-event-destinations --configuration-set-name supportseal --region ap-southeast-2`
   lists no enabled destination with `OPEN` or `CLICK`, and
   `aws sesv2 get-account --region ap-southeast-2` shows
   `ProductionAccessEnabled: true` and `SendingEnabled: true` (the sandbox only
   sends to verified addresses).
2. Set `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` (`EMAIL_PROVIDER`,
   `SES_REGION` and `SES_CONFIGURATION_SET` default in
   `docker-compose.hosted.yml`) and redeploy.
3. Send one of each to an owner address: an agent reply with an attachment,
   a password reset, and an allowance notice. Check DKIM `pass`,
   `amazonses.com` in the headers, plain links, and that replying to the agent
   reply lands in the same conversation.
4. Search the logs for `ses send failed`.
5. Hosted no longer passes `SENDGRID_API_KEY`. The maintainer chose
   (2026-12-17) to remove SendGrid for self-hosters too: the adapter, the
   Inbound Parse format (now answered with 415) and its docs are gone.
