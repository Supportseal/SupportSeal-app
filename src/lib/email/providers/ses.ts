import { createHash, createHmac } from "node:crypto";

import type { OutboundPayload, OutboundTransport } from "@/lib/email/outbound";

/**
 * Amazon SES (API v2) outbound adapter for the hosted service (ADR-0004 provider
 * boundary). Selected with EMAIL_PROVIDER=ses; plain fetch + SigV4, no AWS SDK.
 * Env names use the SES_ prefix (SES_REGION, SES_ACCESS_KEY_ID,
 * SES_SECRET_ACCESS_KEY, SES_CONFIGURATION_SET). The configuration set has open
 * and click tracking off: support replies and system mail are never tracked.
 *
 * SES sets Message-ID, Date and Reply-To itself, so those are not passed as
 * custom headers. Reply-To goes in ReplyToAddresses, and the returned
 * Message-ID is the one SES puts on the mail (`<id@region.amazonses.com>`), so
 * replies that quote it in In-Reply-To still match. The reply+token address
 * remains the primary threading key.
 */

const SES_DISALLOWED_HEADERS = new Set([
  "bcc",
  "cc",
  "content-disposition",
  "content-type",
  "date",
  "from",
  "message-id",
  "mime-version",
  "reply-to",
  "return-path",
  "subject",
  "to",
]);

type SesConfig = {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  configurationSet: string;
};

type SesSend = (payload: OutboundPayload) => Promise<{ messageId: string | null }>;

const globalForSes = globalThis as unknown as { __supportsealSesSend?: SesSend };

/** Test seam: inject an SES sender (or null to fall back to env config). */
export function setSesSendForTest(send: SesSend | null): void {
  globalForSes.__supportsealSesSend = send ?? undefined;
}

export function sesSelected(env: Record<string, string | undefined> = process.env): boolean {
  return env.EMAIL_PROVIDER?.trim().toLowerCase() === "ses";
}

/** True when every SES setting is present, so readiness checks don't report a transport that cannot send. */
export function sesConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return ["SES_REGION", "SES_ACCESS_KEY_ID", "SES_SECRET_ACCESS_KEY", "SES_CONFIGURATION_SET"].every((name) => env[name]?.trim());
}

function readSesConfig(env: Record<string, string | undefined>): SesConfig {
  const read = (name: string) => env[name]?.trim() || "";
  const config = {
    region: read("SES_REGION"),
    accessKeyId: read("SES_ACCESS_KEY_ID"),
    secretAccessKey: read("SES_SECRET_ACCESS_KEY"),
    configurationSet: read("SES_CONFIGURATION_SET"),
  };
  if (!config.region || !config.accessKeyId || !config.secretAccessKey || !config.configurationSet) {
    throw new Error(
      "ses send failed: set SES_REGION, SES_ACCESS_KEY_ID, SES_SECRET_ACCESS_KEY and SES_CONFIGURATION_SET",
    );
  }
  return config;
}

const sha256Hex = (data: string) => createHash("sha256").update(data, "utf8").digest("hex");
const hmac = (key: Buffer | string, data: string) => createHmac("sha256", key).update(data, "utf8").digest();

/** AWS's x-amz-date format, e.g. 20150830T123600Z. */
export function toAmzDate(now: Date): string {
  return now.toISOString().replace(/[:-]|\.\d{3}/gu, "");
}

/** AWS Signature Version 4 for one request. Header names must be lower case. */
export function signAwsRequest(input: {
  method: string;
  host: string;
  path: string;
  query?: string;
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  now: Date;
}): string {
  const amzDate = toAmzDate(input.now);
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...input.headers, host: input.host, "x-amz-date": amzDate };
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headers[name].trim()}\n`).join("");
  const signedHeaders = names.join(";");
  const canonicalRequest = [
    input.method,
    input.path,
    input.query ?? "",
    canonicalHeaders,
    signedHeaders,
    sha256Hex(input.body),
  ].join("\n");
  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), input.region), input.service),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

// The failure text is stored on the delivery and shown to agents. AWS auth
// errors name the account and IAM user ARNs, which agents have no use for.
function redactAwsIdentifiers(detail: string): string {
  return detail.replace(/arn:aws[\w-]*:[^\s,;]+/gu, "[arn]").replace(/\b\d{12}\b/gu, "[account]");
}

// SES rejects the whole send for a non-ASCII or over-long custom header value.
// In-Reply-To/References carry Message-IDs from inbound mail we don't control,
// so drop what SES would refuse instead of failing the agent's reply.
// SES MessageHeader: value up to 995 characters, name and value together up to 996.
function sesHeaderValue(name: string, value: string): string {
  const max = Math.min(995, 996 - name.length);
  const flat = value.replace(/[\r\n]+/gu, " ").trim();
  if (!/^[\x20-\x7e]*$/u.test(flat)) return "";
  if (flat.length <= max) return flat;
  // Space-separated id lists (References) keep the newest ids, which matter most for threading.
  const ids = flat.split(" ");
  let length = -1;
  let first = ids.length;
  while (first > 0 && length + 1 + ids[first - 1].length <= max) {
    length += 1 + ids[first - 1].length;
    first -= 1;
  }
  return ids.slice(first).join(" ");
}

/** Builds the SES v2 SendEmail JSON body. Exported for tests. */
export function buildSesSendEmailBody(payload: OutboundPayload, configurationSet: string) {
  const utf8 = (data: string) => ({ Data: data, Charset: "UTF-8" });
  const replyTo = Object.entries(payload.headers).find(([name]) => name.toLowerCase() === "reply-to")?.[1];
  const headers = Object.entries(payload.headers)
    .filter(([name]) => !SES_DISALLOWED_HEADERS.has(name.toLowerCase()))
    .map(([Name, Value]) => ({ Name, Value: sesHeaderValue(Name, Value) }))
    .filter((header) => header.Value.length > 0);
  const attachments = (payload.attachments ?? []).map((a) => ({
    RawContent: a.content.toString("base64"),
    FileName: a.filename,
    ContentType: a.contentType,
    ContentDisposition: "ATTACHMENT",
    ContentTransferEncoding: "BASE64",
  }));
  return {
    FromEmailAddress: payload.from,
    Destination: { ToAddresses: [payload.to] },
    ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
    Content: {
      Simple: {
        Subject: utf8(payload.subject.replace(/[\r\n]+/gu, " ")),
        Body: {
          Text: utf8(payload.text || " "),
          ...(payload.html ? { Html: utf8(payload.html) } : {}),
        },
        ...(headers.length > 0 ? { Headers: headers } : {}),
        ...(attachments.length > 0 ? { Attachments: attachments } : {}),
      },
    },
    ConfigurationSetName: configurationSet,
  };
}

/** The Message-ID header SES puts on a mail it accepted. */
export function sesMessageIdHeader(sesMessageId: string, region: string): string {
  const domain = region === "us-east-1" ? "email.amazonses.com" : `${region}.amazonses.com`;
  return `<${sesMessageId}@${domain}>`;
}

async function sendWithSes(
  payload: OutboundPayload,
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch,
): Promise<{ messageId: string | null }> {
  const config = readSesConfig(env);
  const body = JSON.stringify(buildSesSendEmailBody(payload, config.configurationSet));
  const host = `email.${config.region}.amazonaws.com`;
  const path = "/v2/email/outbound-emails";
  const now = new Date();
  const headers = { "content-type": "application/json" };
  const authorization = signAwsRequest({
    method: "POST",
    host,
    path,
    headers,
    body,
    region: config.region,
    service: "ses",
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    now,
  });
  let response: Response;
  try {
    response = await fetchImpl(`https://${host}${path}`, {
      method: "POST",
      headers: { ...headers, "x-amz-date": toAmzDate(now), authorization },
      body,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    // Outages and timeouts name the provider too, so agents and the runbook's log search see them.
    throw new Error(`ses send failed: ${error instanceof Error ? error.message : "network error"}`);
  }
  const answer = (await response.json().catch(() => ({}))) as { MessageId?: string; message?: string; Message?: string };
  if (!response.ok) {
    const type = response.headers.get("x-amzn-errortype")?.split(":")[0];
    const detail = redactAwsIdentifiers(answer.message ?? answer.Message ?? response.statusText);
    throw new Error(`ses send failed (${response.status}${type ? ` ${type}` : ""}): ${detail}`);
  }
  return { messageId: answer.MessageId ? sesMessageIdHeader(answer.MessageId, config.region) : null };
}

/** The SES transport when EMAIL_PROVIDER=ses, else null. */
export function sesTransport(
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): OutboundTransport | null {
  const injected = globalForSes.__supportsealSesSend;
  if (injected) return { send: injected };
  if (!sesSelected(env)) return null;
  return { send: (payload) => sendWithSes(payload, env, fetchImpl) };
}
