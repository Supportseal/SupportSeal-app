# Hosted email through Amazon SES

SendGrid shuts down on 2026-12-20. The hosted service moves outbound mail to
Amazon SES. Self-hosted installs are unaffected: they keep `SMTP_URL` (any
provider, SES SMTP included) and never need SES or SendGrid.

## Outbound

`EMAIL_PROVIDER=ses` makes `src/lib/email/providers/ses.ts` the transport for
every send (agent replies, bounces, system mail, password resets): one SES v2
`SendEmail` request signed with SigV4, no AWS SDK. It wins over
`SENDGRID_API_KEY` and `SMTP_URL`, with no fallback.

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
The replacement is a separate change: Cloudflare Email Routing with an Email
Worker that posts each message to `/api/email/inbound` (no S3, SNS or extra
IAM), or SES receiving in ap-southeast-2 as the fallback option. Move the MX a
day or two before the SendGrid cancellation and test with real replies from
Gmail and Outlook. If inbound is not ready in time, keep SendGrid open for
inbound only.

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

0. Before the switch, the published subprocessor list on `supportseal.app`
   names Amazon Web Services (Amazon SES, Sydney) for outbound email and keeps
   SendGrid for inbound email until inbound moves off it, and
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
2. Set `EMAIL_PROVIDER=ses`, `SES_ACCESS_KEY_ID`, `SES_SECRET_ACCESS_KEY`
   (`SES_REGION` and `SES_CONFIGURATION_SET` default in
   `docker-compose.hosted.yml`) and redeploy.
3. Send one of each to an owner address: an agent reply with an attachment,
   a password reset, and an allowance notice. Check DKIM `pass`,
   `amazonses.com` in the headers, plain links, and that replying to the agent
   reply lands in the same conversation.
4. Search the logs for `ses send failed`.
5. Follow-up PR: remove the SendGrid provider and `SENDGRID_API_KEY` (and
   update the self-hosting docs and their marketing mirror).
