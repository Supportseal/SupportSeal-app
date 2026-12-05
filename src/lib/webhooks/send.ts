import { createHmac } from "node:crypto";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { isIP, type LookupFunction } from "node:net";

import { resolvePublicAddresses, type Resolver } from "@/lib/webhooks/url-guard";

/**
 * One signed POST to a webhook endpoint (FR-API-13). The connection goes to
 * an address the SSRF guard just approved: the guard runs inside the socket's
 * own DNS lookup, so no second resolution can swap in an internal address
 * (DNS rebinding). Redirects are never followed, and the response body is
 * read only up to 4 KiB for the delivery log.
 */

/** Header names are protocol constants, not branding: they stay the same on a rebranded install. */
export const SIGNATURE_HEADER = "supportseal-signature";
/** Documented limits (docs/agent-api-plan.md): 5 s to connect (TCP + TLS), 10 s more for the response headers, 15 s in all. */
export const WEBHOOK_TIMEOUTS = { connectMs: 5_000, headersMs: 10_000, totalMs: 15_000 };
const MAX_RESPONSE_EXCERPT = 4 * 1024;

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, the documented scheme. */
export function signPayload(secret: string, body: string, timestamp: number): string {
  const digest = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${digest}`;
}

export type SendResult = { ok: true; status: number } | { ok: false; status: number | null; error: string };

export type SendInput = {
  url: string;
  body: string;
  secret: string;
  eventType: string;
  deliveryId: string;
  now?: Date;
  /** Tests only: a resolver and TLS trust for a local receiver. */
  resolve?: Resolver;
  tls?: Pick<RequestOptions, "ca">;
  timeouts?: typeof WEBHOOK_TIMEOUTS;
};

function guardedLookup(resolve: Resolver | undefined): LookupFunction {
  return (hostname, options, callback) => {
    resolvePublicAddresses(hostname, resolve).then(
      (result) => {
        if (!result.ok) {
          callback(Object.assign(new Error(result.error), { code: "EWEBHOOKBLOCKED" }), "", 4);
          return;
        }
        const wanted = typeof options === "object" && options.family ? result.addresses.filter((a) => a.family === options.family) : result.addresses;
        const usable = wanted.length > 0 ? wanted : result.addresses;
        if (typeof options === "object" && options.all) {
          (callback as unknown as (err: null, addresses: { address: string; family: number }[]) => void)(null, usable);
        } else {
          callback(null, usable[0].address, usable[0].family);
        }
      },
      (error: unknown) => callback(error as NodeJS.ErrnoException, "", 4),
    );
  };
}

export async function sendWebhook(input: SendInput): Promise<SendResult> {
  // Node skips `lookup` for an IP-literal host, so check those here, against
  // the current WEBHOOK_ALLOWED_HOSTS: removing an allowance takes effect at once.
  const host = new URL(input.url).hostname.replace(/^\[|\]$/gu, "");
  if (isIP(host)) {
    const checked = await resolvePublicAddresses(host, input.resolve);
    if (!checked.ok) return { ok: false, status: null, error: checked.error };
  }
  return post(input);
}

function post(input: SendInput): Promise<SendResult> {
  const timestamp = Math.floor((input.now ?? new Date()).getTime() / 1000);
  const limits = input.timeouts ?? WEBHOOK_TIMEOUTS;
  const seconds = (ms: number) => `${ms / 1000} seconds`;
  return new Promise((resolve) => {
    let settled = false;
    let phase: ReturnType<typeof setTimeout> | undefined;
    const done = (result: SendResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(total);
      clearTimeout(phase);
      resolve(result);
    };
    let responded: number | null = null;
    const fail = (error: string) => {
      req.destroy();
      // A status already received (a non-2xx whose body stalled) is kept.
      done({ ok: false, status: responded, error: responded === null ? error : "The endpoint did not answer 2xx." });
    };
    const req = httpsRequest(
      input.url,
      {
        method: "POST",
        // A fresh connection every time: a pooled socket would skip the guarded lookup below.
        agent: false,
        lookup: guardedLookup(input.resolve),
        headers: {
          "content-type": "application/json",
          "user-agent": "supportseal-webhooks/1",
          "supportseal-event": input.eventType,
          "supportseal-delivery": input.deliveryId,
          [SIGNATURE_HEADER]: signPayload(input.secret, input.body, timestamp),
        },
        ...input.tls,
      },
      (res) => {
        clearTimeout(phase);
        const status = res.statusCode ?? 0;
        responded = status;
        if (status >= 200 && status < 300) {
          // Acknowledged once the headers arrive; a slow or endless body cannot undo that.
          done({ ok: true, status });
          res.destroy();
          return;
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          if (size < MAX_RESPONSE_EXCERPT) chunks.push(chunk.subarray(0, MAX_RESPONSE_EXCERPT - size));
          size += chunk.length;
          if (size >= MAX_RESPONSE_EXCERPT) res.destroy();
        });
        const finish = () => {
          const excerpt = Buffer.concat(chunks).toString("utf8").replace(/\s+/gu, " ").trim().slice(0, 200);
          const kind = status >= 300 && status < 400 ? "Redirects are not followed" : "The endpoint did not answer 2xx";
          done({ ok: false, status, error: excerpt ? `${kind}: ${excerpt}` : `${kind}.` });
        };
        res.on("end", finish);
        res.on("close", finish);
        res.on("error", finish);
      },
    );
    const total = setTimeout(() => fail(`No answer within ${seconds(limits.totalMs)}.`), limits.totalMs);
    // Phase timers, not the socket idle timeout: that one would also cut off a
    // receiver that connected at once but takes a few seconds to answer.
    phase = setTimeout(() => fail(`Could not connect within ${seconds(limits.connectMs)}.`), limits.connectMs);
    req.on("socket", (socket) => {
      socket.once("secureConnect", () => {
        clearTimeout(phase);
        phase = setTimeout(() => fail(`No response within ${seconds(limits.headersMs)} of connecting.`), limits.headersMs);
      });
    });
    req.on("error", (error: NodeJS.ErrnoException) => {
      const message = error.code === "EWEBHOOKBLOCKED" ? error.message : `Connection failed (${error.code ?? "error"}).`;
      done({ ok: false, status: null, error: message });
    });
    req.end(input.body);
  });
}
