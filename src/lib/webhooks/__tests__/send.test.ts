import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { sendWebhook } from "@/lib/webhooks/send";

/**
 * A real HTTPS round trip to a local receiver (self-signed certificate,
 * reached only because the test allow-lists it): headers and signature as
 * documented, redirects not followed, private addresses refused.
 */

let dir: string;
let cert: Buffer;
let server: Server;
let port = 0;
let handler: (req: import("node:http").IncomingMessage, body: string, res: import("node:http").ServerResponse) => void;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "ss-webhook-"));
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=receiver.test",
    "-addext", "subjectAltName=DNS:receiver.test", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"),
  ], { stdio: "ignore" });
  cert = readFileSync(join(dir, "cert.pem"));
  server = createServer({ key: readFileSync(join(dir, "key.pem")), cert }, (req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => handler(req, body, res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  delete process.env.WEBHOOK_ALLOWED_HOSTS;
});

const toLoopback = async () => [{ address: "127.0.0.1", family: 4 }];

function send(path = "/hook", timeouts?: { connectMs: number; headersMs: number; totalMs: number }) {
  return sendWebhook({
    timeouts,
    url: `https://receiver.test:${port}${path}`,
    body: '{"type":"message.received"}',
    secret: "whsec_test",
    eventType: "message.received",
    deliveryId: "del_1",
    now: new Date(1_733_360_000_000),
    resolve: toLoopback,
    tls: { ca: cert },
  });
}

describe("sendWebhook", () => {
  it("posts the body with event, delivery and signature headers a receiver can verify", async () => {
    process.env.WEBHOOK_ALLOWED_HOSTS = "receiver.test";
    let seen: { headers: import("node:http").IncomingHttpHeaders; body: string } | undefined;
    handler = (req, body, res) => {
      seen = { headers: req.headers, body };
      res.writeHead(204).end();
    };
    expect(await send()).toEqual({ ok: true, status: 204 });
    expect(seen?.body).toBe('{"type":"message.received"}');
    expect(seen?.headers["supportseal-event"]).toBe("message.received");
    expect(seen?.headers["supportseal-delivery"]).toBe("del_1");
    const expected = createHmac("sha256", "whsec_test").update(`1733360000.${seen?.body}`).digest("hex");
    expect(seen?.headers["supportseal-signature"]).toBe(`t=1733360000,v1=${expected}`);
  });

  it("does not follow a redirect", async () => {
    process.env.WEBHOOK_ALLOWED_HOSTS = "receiver.test";
    let hits = 0;
    handler = (_req, _body, res) => {
      hits += 1;
      res.writeHead(302, { location: "https://169.254.169.254/latest/meta-data" }).end();
    };
    const result = await send();
    expect(result).toMatchObject({ ok: false, status: 302 });
    expect(hits).toBe(1);
  });

  it("refuses to connect when the host resolves to a private address", async () => {
    handler = () => {
      throw new Error("must not be reached");
    };
    const result = await send();
    expect(result).toEqual({ ok: false, status: null, error: "The URL must point to a public address." });
  });

  it("reports a non-2xx answer with an excerpt", async () => {
    process.env.WEBHOOK_ALLOWED_HOSTS = "receiver.test";
    handler = (_req, _body, res) => res.writeHead(500).end("boom");
    expect(await send()).toEqual({ ok: false, status: 500, error: "The endpoint did not answer 2xx: boom" });
  });

  it("waits past the connect limit for a receiver that connected and is still answering", async () => {
    process.env.WEBHOOK_ALLOWED_HOSTS = "receiver.test";
    handler = (_req, _body, res) => setTimeout(() => res.writeHead(200).end(), 300);
    expect(await send("/hook", { connectMs: 100, headersMs: 1_000, totalMs: 2_000 })).toEqual({ ok: true, status: 200 });
  });

  it("gives up when the response headers do not come within the limit after connecting", async () => {
    process.env.WEBHOOK_ALLOWED_HOSTS = "receiver.test";
    handler = (_req, _body, res) => setTimeout(() => res.writeHead(200).end(), 500);
    expect(await send("/hook", { connectMs: 1_000, headersMs: 100, totalMs: 2_000 })).toEqual({
      ok: false,
      status: null,
      error: "No response within 0.1 seconds of connecting.",
    });
  });

  it("counts a 2xx as delivered when its headers arrive, even if the body never ends", async () => {
    process.env.WEBHOOK_ALLOWED_HOSTS = "receiver.test";
    handler = (_req, _body, res) => {
      res.writeHead(200);
      res.write("partial");
    };
    expect(await send("/hook", { connectMs: 1_000, headersMs: 1_000, totalMs: 500 })).toEqual({ ok: true, status: 200 });
  });

  it("refuses a private IP-literal URL unless it is allowed right now", async () => {
    handler = () => {
      throw new Error("must not be reached");
    };
    const toIp = () =>
      sendWebhook({ url: `https://127.0.0.1:${port}/hook`, body: "{}", secret: "whsec_test", eventType: "message.received", deliveryId: "del_2", tls: { ca: cert } });
    expect(await toIp()).toEqual({ ok: false, status: null, error: "The URL must point to a public address." });
  });
});
