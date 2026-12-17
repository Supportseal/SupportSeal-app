/**
 * Cloudflare Email Worker: hands every message Email Routing receives to the
 * SupportSeal inbound webhook as raw MIME. Parsing happens in the app (one
 * parser, tested there), so this Worker stays within the free plan's CPU limit
 * even for large attachments.
 *
 * Outcomes: 2xx accepted; 422 (the app can never process this message)
 * rejects it permanently; anything else throws, which Cloudflare should answer
 * with a temporary SMTP error so the sending server retries later (a wrong
 * secret, a parser bug or an outage loses no mail). docs/email-ses.md has the
 * cutover check that confirms this.
 */

/** The parts of Cloudflare's ForwardableEmailMessage this Worker uses. */
export type InboundEmailMessage = {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array>;
  readonly rawSize: number;
  setReject(reason: string): void;
};

export type Env = {
  /** e.g. https://dashboard.supportseal.app/api/email/inbound */
  INBOUND_URL: string;
  /** Same value as the app's INBOUND_WEBHOOK_SECRET (wrangler secret). */
  INBOUND_WEBHOOK_SECRET: string;
  /**
   * Optional "public@domain=product_address@domain" pairs, comma-separated, so a published
   * address such as support@ reaches a Product's generated inbound address. A secret, so
   * the generated address stays out of the repository.
   */
  ADDRESS_ALIASES?: string;
};

/** The envelope recipient after ADDRESS_ALIASES; addresses compare case-insensitively. */
export function resolveRecipient(to: string, aliases: string | undefined): string {
  for (const pair of (aliases ?? "").split(",")) {
    const [from, target] = pair.split("=").map((part) => part.trim());
    if (from && target && from.toLowerCase() === to.trim().toLowerCase()) return target;
  }
  return to;
}

// Email Routing accepts up to 25 MiB; the app caps posts at 35 MiB.
const MAX_BYTES = 25 * 1024 * 1024;

export async function handleEmail(message: InboundEmailMessage, env: Env, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!env.INBOUND_URL || !env.INBOUND_WEBHOOK_SECRET) throw new Error("INBOUND_URL or INBOUND_WEBHOOK_SECRET not set");
  if (message.rawSize > MAX_BYTES) {
    message.setReject("Message too large.");
    return;
  }
  // Buffered so the post carries a Content-Length.
  const body = await new Response(message.raw).arrayBuffer();
  const response = await fetchImpl(env.INBOUND_URL, {
    method: "POST",
    headers: {
      "content-type": "message/rfc822",
      "x-supportseal-inbound-secret": env.INBOUND_WEBHOOK_SECRET,
      // Header values must be Latin-1; SMTPUTF8 addresses are percent-encoded.
      "x-supportseal-envelope-to": encodeURIComponent(resolveRecipient(message.to, env.ADDRESS_ALIASES)),
      "x-supportseal-envelope-from": encodeURIComponent(message.from),
    },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  if (response.ok) return;
  if (response.status === 422) {
    message.setReject("This message could not be processed.");
    return;
  }
  throw new Error(`inbound webhook answered ${response.status}`);
}

const worker = {
  email: (message: InboundEmailMessage, env: Env) => handleEmail(message, env),
};

export default worker;
