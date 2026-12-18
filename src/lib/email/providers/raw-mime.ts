import PostalMime, { type Address } from "postal-mime";

import { headersFromBody, parseAddress, parseAddressList, type InboundEmail } from "@/lib/email/inbound";

/** Content type of a raw RFC 5322 message posted by a mail bridge (e.g. the Cloudflare Email Worker). */
export const RAW_MIME_CONTENT_TYPE = "message/rfc822";

/** Largest inbound post accepted: a 30 MB message plus encoding headroom. */
export const MAX_INBOUND_BYTES = 35 * 1024 * 1024;

/** Header carrying the SMTP envelope recipient, which the message headers may not name (Bcc, forwarding). */
export const ENVELOPE_TO_HEADER = "x-supportseal-envelope-to";
/** Header carrying the SMTP envelope sender, the fallback when From is unusable. */
export const ENVELOPE_FROM_HEADER = "x-supportseal-envelope-from";

/** The Worker percent-encodes envelope addresses (header values must be Latin-1). */
export function decodeEnvelopeHeader(value: string | null): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

const MAX_FILES = 10;
// Routing looks each recipient up in turn; a mail stuffed with thousands of
// Cc addresses must not turn into thousands of queries.
const MAX_RECIPIENTS = 50;
const PERMANENT_PARSE_ERRORS = new Set(["EMAXNESTINGDEPTH", "EMAXHEADERSIZE", "EMAXPARTCOUNT", "EMAXFORWARDEDADDRESSES"]);

/**
 * A message that will never parse, so the sender should get a bounce rather
 * than a retry. Every other parse failure is treated as ours and retried.
 */
export class UnprocessableMailError extends Error {}

function mailboxes(list: Address[] | undefined): string[] {
  return (list ?? []).flatMap((entry) => (entry.group ? entry.group : [entry])).map((m) => m.address ?? "");
}

/**
 * Normalise a raw MIME message into the provider-neutral InboundEmail shape.
 * Everything is untrusted: fields degrade to null; only a message with no
 * usable sender is rejected.
 */
export async function parseRawMimeInbound(
  raw: Uint8Array,
  envelope: { to: string | null; from?: string | null },
): Promise<InboundEmail> {
  let parsed: Awaited<ReturnType<typeof PostalMime.parse>>;
  try {
    parsed = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer" });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code && PERMANENT_PARSE_ERRORS.has(code)) throw new UnprocessableMailError(`message exceeds parser limits (${code})`);
    throw error;
  }
  // Use the parser's address as is: re-parsing "name <addr>" would let a
  // display name such as `boss <ceo@acme.com>` stand in for the sender.
  const fromAddress = parseAddress(parsed.from?.address ?? null) ?? parseAddress(envelope.from ?? null);
  if (!fromAddress) throw new UnprocessableMailError("invalid from");
  const sender = { email: fromAddress.email, name: parsed.from?.name?.trim() || null };

  // Envelope recipient (the address that actually reached us) first, then
  // To/Cc (a Product may be Cc'd); de-duplicated in order.
  const to = [
    ...new Set([
      ...parseAddressList(envelope.to),
      ...mailboxes(parsed.to).flatMap((a) => parseAddressList(a)),
      ...mailboxes(parsed.cc).flatMap((a) => parseAddressList(a)),
    ]),
  ].slice(0, MAX_RECIPIENTS);

  // Last occurrence wins when a header repeats.
  const headers = Object.fromEntries(parsed.headers.map((header) => [header.key, header.value]));

  const attachments: InboundEmail["attachments"] = [];
  for (const file of parsed.attachments) {
    if (attachments.length >= MAX_FILES) break;
    const data = typeof file.content === "string" ? new TextEncoder().encode(file.content) : new Uint8Array(file.content);
    if (data.length === 0) continue;
    attachments.push({
      filename: file.filename?.trim() || "attachment",
      contentType: (file.mimeType || "application/octet-stream").split(";")[0].trim(),
      data,
    });
  }

  return {
    from: sender,
    to,
    subject: parsed.subject?.trim() ? parsed.subject : null,
    text: parsed.text?.trim() ? parsed.text : null,
    html: parsed.html?.trim() ? parsed.html : null,
    headers: headersFromBody({ headers }),
    attachments,
  };
}
