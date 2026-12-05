import { createHmac } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as listRoute, POST as createRoute } from "@/app/api/v1/webhooks/route";
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from "@/app/api/v1/webhooks/[webhookId]/route";
import { POST as rotateRoute } from "@/app/api/v1/webhooks/[webhookId]/rotate-secret/route";
import type { ApiScope } from "@/lib/api-scopes";
import { addCustomerMessage, createConversationWithFirstMessage, deleteConversation } from "@/lib/conversations";
import {
  DELIVERY_LOG_RETENTION_MS,
  DISABLE_AFTER_MS,
  MAX_ATTEMPTS,
  resetWebhookPruneThrottle,
  sweepWebhookDeliveries,
} from "@/lib/webhooks/deliver";
import type { SendInput, SendResult } from "@/lib/webhooks/send";
import { startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { mintToken, snapshot, v1Request } from "@/test/v1-harness";

/**
 * Webhooks (FR-API-12/13): endpoint management through /api/v1 and the
 * delivery outbox. The sender is replaced so no test touches the network; it
 * records what would have been sent. Alpha and Beta are the two tenants.
 */

const sent: SendInput[] = [];
let reply: (input: SendInput) => SendResult = () => ({ ok: true, status: 200 });
vi.mock("@/lib/webhooks/send", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/webhooks/send")>()),
  sendWebhook: vi.fn(async (input: SendInput) => {
    sent.push(input);
    return reply(input);
  }),
}));

// Sends happen only when a test sweeps, at the time it chooses: no background runs.
vi.mock("@/lib/webhooks/deliver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/webhooks/deliver")>()),
  kickWebhookDeliveries: vi.fn(),
  sweepWebhooksLazily: vi.fn(),
}));

let db: TestDb;
const PUBLIC_URL = "https://93.184.215.14/hooks/supportseal";

type Tenant = Awaited<ReturnType<typeof seed>>;
async function seed(name: string, scopes: readonly ApiScope[] = ["webhooks:write"]) {
  const workspace = await db.prisma.workspace.create({ data: { name } });
  const product = await db.prisma.product.create({ data: { workspaceId: workspace.id, name: `${name} App`, widgetPublicKey: `pk_${name}_${Date.now()}` } });
  const contact = await db.prisma.contact.create({ data: { workspaceId: workspace.id, email: `${name.toLowerCase()}@example.com` } });
  const { token } = await mintToken(db.prisma, workspace.id, scopes);
  return { workspace, product, contact, token };
}

const call = {
  list: (t: string) => listRoute(v1Request("GET", "/api/v1/webhooks", { token: t }), { params: Promise.resolve({}) }),
  create: (t: string, body: unknown) => createRoute(v1Request("POST", "/api/v1/webhooks", { token: t, body }), { params: Promise.resolve({}) }),
  get: (t: string, id: string) => getRoute(v1Request("GET", `/api/v1/webhooks/${id}`, { token: t }), { params: Promise.resolve({ webhookId: id }) }),
  patch: (t: string, id: string, body: unknown) =>
    patchRoute(v1Request("PATCH", `/api/v1/webhooks/${id}`, { token: t, body }), { params: Promise.resolve({ webhookId: id }) }),
  remove: (t: string, id: string) => deleteRoute(v1Request("DELETE", `/api/v1/webhooks/${id}`, { token: t }), { params: Promise.resolve({ webhookId: id }) }),
  rotate: (t: string, id: string) =>
    rotateRoute(v1Request("POST", `/api/v1/webhooks/${id}/rotate-secret`, { token: t }), { params: Promise.resolve({ webhookId: id }) }),
};

async function subscribe(tenant: Tenant, events = ["message.received", "conversation.created"]) {
  const response = await call.create(tenant.token, { url: PUBLIC_URL, events });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; secret: string };
}

async function newConversation(tenant: Tenant, body = "My invoice is wrong") {
  const created = await createConversationWithFirstMessage({
    workspaceId: tenant.workspace.id,
    productId: tenant.product.id,
    contactId: tenant.contact.id,
    channel: "CHAT",
    body,
  });
  if (!created.ok) throw new Error(created.error);
  return created.conversationId;
}

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await stopTestDb(db);
});
beforeEach(async () => {
  sent.length = 0;
  reply = () => ({ ok: true, status: 200 });
  await db.prisma.workspace.deleteMany();
});

describe("webhook endpoints API", () => {
  it("shows the secret only on creation and rotation, and stores it encrypted", async () => {
    const alpha = await seed("Alpha");
    const created = await subscribe(alpha);
    expect(created.secret).toMatch(/^whsec_/u);

    const listed = await (await call.list(alpha.token)).json();
    expect(JSON.stringify(listed)).not.toContain("whsec_");
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ url: PUBLIC_URL, events: ["conversation.created", "message.received"], enabled: true });
    const row = await db.prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.secretCiphertext).not.toContain(created.secret.slice(6));

    const rotated = await (await call.rotate(alpha.token, created.id)).json();
    expect(rotated.secret).toMatch(/^whsec_/u);
    expect(rotated.secret).not.toBe(created.secret);
  });

  it("refuses unsafe URLs and caps endpoints per Workspace", async () => {
    const alpha = await seed("Alpha");
    for (const url of ["http://93.184.215.14/x", "https://127.0.0.1/x", "https://localhost/x", "https://169.254.169.254/latest"]) {
      const response = await call.create(alpha.token, { url, events: ["message.received"] });
      expect(response.status).toBe(400);
      expect((await response.json()).error.details[0].field).toBe("url");
    }
    expect((await call.create(alpha.token, { url: PUBLIC_URL, events: ["message.deleted"] })).status).toBe(400);
    for (let i = 0; i < 10; i += 1) await subscribe(alpha);
    expect((await call.create(alpha.token, { url: PUBLIC_URL, events: ["message.received"] })).status).toBe(409);
    expect((await call.patch(alpha.token, (await subscribe(await seed("Gamma"))).id, { url: "https://10.0.0.1/x" })).status).toBe(404);
  });

  it("answers another Workspace's endpoint exactly like an unknown id, on every operation, and changes nothing", async () => {
    const alpha = await seed("Alpha");
    const beta = await seed("Beta");
    const betaHook = await subscribe(beta);
    const unknown = "00000000-0000-4000-8000-000000000000";
    const pairs: [() => Promise<Response>, () => Promise<Response>][] = [
      [() => call.get(alpha.token, betaHook.id), () => call.get(alpha.token, unknown)],
      [() => call.patch(alpha.token, betaHook.id, { enabled: false }), () => call.patch(alpha.token, unknown, { enabled: false })],
      [() => call.rotate(alpha.token, betaHook.id), () => call.rotate(alpha.token, unknown)],
      [() => call.remove(alpha.token, betaHook.id), () => call.remove(alpha.token, unknown)],
    ];
    for (const [foreign, missing] of pairs) {
      const a = await snapshot(await foreign());
      const b = await snapshot(await missing());
      expect(a.status).toBe(404);
      expect(a).toEqual(b);
    }
    const row = await db.prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: betaHook.id } });
    expect(row.enabled).toBe(true);
    expect((await (await call.list(alpha.token)).json()).items).toEqual([]);
  });

  it("needs webhooks:read to read and webhooks:write to change", async () => {
    const reader = await seed("Reader", ["webhooks:read"]);
    expect((await call.list(reader.token)).status).toBe(200);
    expect((await call.create(reader.token, { url: PUBLIC_URL, events: ["message.received"] })).status).toBe(403);
    const other = await seed("Other", ["conversations:read"]);
    expect((await call.list(other.token)).status).toBe(403);
  });

  it("re-enabling clears the switched-off reason; deleting twice is a 404", async () => {
    const alpha = await seed("Alpha");
    const hook = await subscribe(alpha);
    await db.prisma.webhookEndpoint.update({ where: { id: hook.id }, data: { enabled: false, disabledReason: "failing", failingSince: new Date() } });
    const on = await (await call.patch(alpha.token, hook.id, { enabled: true })).json();
    expect(on).toMatchObject({ enabled: true, disabledReason: null });
    expect((await call.remove(alpha.token, hook.id)).status).toBe(204);
    expect((await call.remove(alpha.token, hook.id)).status).toBe(404);
  });
});

describe("webhook delivery", () => {
  it("sends conversation.created and message.received for a new chat, signed with the endpoint's secret", async () => {
    const alpha = await seed("Alpha");
    const hook = await subscribe(alpha);
    const conversationId = await newConversation(alpha);
    await sweepWebhookDeliveries();

    expect(sent.map((s) => s.eventType).sort()).toEqual(["conversation.created", "message.received"]);
    const payload = JSON.parse(sent[0].body);
    expect(payload).toMatchObject({ workspaceId: alpha.workspace.id, data: { conversation: { id: conversationId }, message: { body: "My invoice is wrong" } } });
    expect(sent[0].secret).toBe(hook.secret);
    const rows = await db.prisma.webhookDelivery.findMany();
    expect(rows.every((r) => r.status === "SUCCEEDED")).toBe(true);
  });

  it("sends only message.received for a follow-up, and only to subscribed endpoints", async () => {
    const alpha = await seed("Alpha");
    await subscribe(alpha, ["conversation.created"]);
    const conversationId = await newConversation(alpha);
    await sweepWebhookDeliveries();
    sent.length = 0;
    await addCustomerMessage({ workspaceId: alpha.workspace.id, conversationId, body: "Any news?", source: { kind: "email", fromEmail: "alpha@example.com" } });
    await sweepWebhookDeliveries();
    expect(sent).toEqual([]);
  });

  it("never delivers one Workspace's events to another Workspace's endpoint", async () => {
    const alpha = await seed("Alpha");
    const beta = await seed("Beta");
    const betaHook = await subscribe(beta);
    await newConversation(alpha, "alpha secret text");
    await sweepWebhookDeliveries();
    expect(sent).toEqual([]);
    expect(await db.prisma.webhookDelivery.count({ where: { endpointId: betaHook.id } })).toBe(0);

    // A forged outbox row pointing at Beta's endpoint with Alpha's Workspace is refused before signing.
    await db.prisma.webhookDelivery.create({
      data: { workspaceId: alpha.workspace.id, endpointId: betaHook.id, eventId: "evt_forged", eventType: "message.received", payload: "{}" },
    });
    await sweepWebhookDeliveries();
    expect(sent).toEqual([]);
    expect((await db.prisma.webhookDelivery.findFirstOrThrow({ where: { eventId: "evt_forged" } })).status).toBe("FAILED");
  });

  it("retries with backoff, gives up after the last attempt, and switches off an endpoint failing for 3 days", async () => {
    const alpha = await seed("Alpha");
    const hook = await subscribe(alpha, ["message.received"]);
    reply = () => ({ ok: false, status: 500, error: "The endpoint did not answer 2xx." });
    await newConversation(alpha);
    let now = new Date();
    await sweepWebhookDeliveries({ now });
    let row = await db.prisma.webhookDelivery.findFirstOrThrow();
    expect(row).toMatchObject({ status: "PENDING", attempts: 1, lastStatusCode: 500 });
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime());

    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt += 1) {
      now = new Date(row.nextAttemptAt.getTime() + 1000);
      await sweepWebhookDeliveries({ now });
      row = await db.prisma.webhookDelivery.findFirstOrThrow();
    }
    expect(row).toMatchObject({ status: "FAILED", attempts: MAX_ATTEMPTS });

    await newConversation(alpha, "second");
    await sweepWebhookDeliveries({ now: new Date(Date.now() + DISABLE_AFTER_MS + 60_000) });
    const endpoint = await db.prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: hook.id } });
    expect(endpoint.enabled).toBe(false);
    expect(endpoint.disabledReason).toMatch(/3 days/u);
  });

  it("a failure that raced a success does not switch the endpoint off on the old streak", async () => {
    const alpha = await seed("Alpha");
    const hook = await subscribe(alpha, ["message.received"]);
    await db.prisma.webhookEndpoint.update({ where: { id: hook.id }, data: { failingSince: new Date(Date.now() - DISABLE_AFTER_MS - 60_000) } });
    await newConversation(alpha);
    reply = () => ({ ok: false, status: 500, error: "down" });
    // While this send is in flight, another delivery to the endpoint succeeds and resets the streak.
    const send = async () => {
      await db.prisma.webhookEndpoint.update({ where: { id: hook.id }, data: { failingSince: null } });
      return { ok: false as const, status: 500, error: "down" };
    };
    await sweepWebhookDeliveries({ send });
    const endpoint = await db.prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: hook.id } });
    expect(endpoint.enabled).toBe(true);
    expect(endpoint.failingSince).toBeInstanceOf(Date);
    expect((await db.prisma.webhookDelivery.findFirstOrThrow()).status).toBe("PENDING");
  });

  it("a success resets the failure streak", async () => {
    const alpha = await seed("Alpha");
    const hook = await subscribe(alpha, ["message.received"]);
    reply = () => ({ ok: false, status: 503, error: "down" });
    await newConversation(alpha);
    await sweepWebhookDeliveries();
    expect((await db.prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: hook.id } })).failingSince).toBeInstanceOf(Date);
    reply = () => ({ ok: true, status: 204 });
    await sweepWebhookDeliveries({ now: new Date(Date.now() + 60 * 60_000) });
    expect((await db.prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: hook.id } })).failingSince).toBeNull();
  });
});

describe("webhook outbox housekeeping", () => {
  it("deleting a Conversation deletes its queued and logged deliveries, so no copy of its messages survives", async () => {
    const alpha = await seed("Alpha");
    await subscribe(alpha);
    const doomed = await newConversation(alpha, "my card number is in here");
    const kept = await newConversation(alpha, "unrelated");
    await sweepWebhookDeliveries();
    await addCustomerMessage({ workspaceId: alpha.workspace.id, conversationId: doomed, body: "still pending", source: { kind: "email", fromEmail: "alpha@example.com" } });
    expect(await db.prisma.webhookDelivery.count({ where: { conversationId: doomed } })).toBe(3);

    expect(await deleteConversation({ workspaceId: alpha.workspace.id, conversationId: doomed })).toEqual({ ok: true });
    expect(await db.prisma.webhookDelivery.count({ where: { conversationId: doomed } })).toBe(0);
    expect(await db.prisma.webhookDelivery.count({ where: { payload: { contains: "card number" } } })).toBe(0);
    expect(await db.prisma.webhookDelivery.count({ where: { conversationId: kept } })).toBe(2);
  });

  it("prunes finished deliveries older than the 14-day log, never pending ones", async () => {
    const alpha = await seed("Alpha");
    const hook = await subscribe(alpha);
    const old = new Date(Date.now() - DELIVERY_LOG_RETENTION_MS - 60_000);
    const row = (eventId: string, status: "SUCCEEDED" | "FAILED" | "PENDING", createdAt: Date) =>
      db.prisma.webhookDelivery.create({
        data: { workspaceId: alpha.workspace.id, endpointId: hook.id, eventId, eventType: "message.received", payload: "{}", status, createdAt, nextAttemptAt: new Date(Date.now() + 3_600_000) },
      });
    await row("evt_old_ok", "SUCCEEDED", old);
    await row("evt_old_failed", "FAILED", old);
    await row("evt_old_pending", "PENDING", old);
    await row("evt_recent", "SUCCEEDED", new Date());
    resetWebhookPruneThrottle();
    await sweepWebhookDeliveries();
    const left = (await db.prisma.webhookDelivery.findMany({ select: { eventId: true } })).map((r) => r.eventId).sort();
    expect(left).toEqual(["evt_old_pending", "evt_recent"]);
  });

  it("a sweep leaves a delivery another sender has leased alone until the lease ends", async () => {
    const alpha = await seed("Alpha");
    await subscribe(alpha, ["message.received"]);
    await newConversation(alpha);
    const leaseEnds = new Date(Date.now() + 60_000);
    await db.prisma.webhookDelivery.updateMany({ data: { claimedUntil: leaseEnds } });
    expect(await sweepWebhookDeliveries()).toEqual({ sent: 0, failed: 0, retrying: 0 });
    expect(sent).toEqual([]);
    expect(await sweepWebhookDeliveries({ now: new Date(leaseEnds.getTime() + 1_000) })).toEqual({ sent: 1, failed: 0, retrying: 0 });
    expect(sent).toHaveLength(1);
  });

  it("intake still runs the throttled sweep when it enqueues, so a stranded retry is picked up", async () => {
    const deliver = await import("@/lib/webhooks/deliver");
    const alpha = await seed("Alpha");
    await subscribe(alpha, ["message.received"]);
    vi.mocked(deliver.kickWebhookDeliveries).mockClear();
    vi.mocked(deliver.sweepWebhooksLazily).mockClear();
    await newConversation(alpha);
    expect(deliver.kickWebhookDeliveries).toHaveBeenCalledTimes(1);
    expect(deliver.sweepWebhooksLazily).toHaveBeenCalledTimes(1);
  });

  it("a kick after intake sends only first attempts, not the retry backlog", async () => {
    const alpha = await seed("Alpha");
    await subscribe(alpha, ["message.received"]);
    reply = () => ({ ok: false, status: 500, error: "down" });
    await newConversation(alpha, "first");
    await sweepWebhookDeliveries();
    reply = () => ({ ok: true, status: 200 });
    await newConversation(alpha, "second");
    sent.length = 0;
    const later = new Date(Date.now() + 3_600_000);
    expect(await sweepWebhookDeliveries({ now: later, freshOnly: true })).toEqual({ sent: 1, failed: 0, retrying: 0 });
    expect(JSON.parse(sent[0].body).data.message.body).toBe("second");
  });
});

describe("signature scheme", () => {
  it("matches the documented HMAC over `<t>.<body>`", async () => {
    const { signPayload } = await vi.importActual<typeof import("@/lib/webhooks/send")>("@/lib/webhooks/send");
    const expected = createHmac("sha256", "whsec_test").update('1733360000.{"a":1}').digest("hex");
    expect(signPayload("whsec_test", '{"a":1}', 1733360000)).toBe(`t=1733360000,v1=${expected}`);
  });
});
