import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { POST as inboundRoute } from "@/app/api/products/[id]/inbound-email/route";
import { PATCH as patchRoute } from "@/app/api/products/[id]/route";
import type { ApiErrorBody } from "@/lib/api-errors";
import { generateApiToken } from "@/lib/api-tokens";
import { startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";

/**
 * Product settings an agent manages through the Workspace API: archive,
 * unanswered-request alerts and the inbound address. The Workspace comes from
 * the token row alone; another Workspace's Product answers exactly like an
 * unknown id and is never changed.
 */

let db: TestDb;
let ipCounter = 0;
const freshIp = () => `198.51.100.${(ipCounter += 1)}`;

function headersFor(token: string | null) {
  const headers: Record<string, string> = { "x-forwarded-for": freshIp(), "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return headers;
}

function patch(token: string | null, id: string, body: unknown) {
  return patchRoute(
    new Request(`http://localhost:3000/api/products/${id}`, { method: "PATCH", headers: headersFor(token), body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
  );
}

function inbound(token: string | null, id: string) {
  return inboundRoute(
    new Request(`http://localhost:3000/api/products/${id}/inbound-email`, { method: "POST", headers: headersFor(token) }),
    { params: Promise.resolve({ id }) },
  );
}

async function seed(name: string, scopes: string[] = ["products:write"], inboundEmail: string | null = null) {
  const workspace = await db.prisma.workspace.create({ data: { name } });
  const product = await db.prisma.product.create({
    data: { workspaceId: workspace.id, name: `${name} App`, widgetPublicKey: `pk_${name.padEnd(32, "x")}`, inboundEmail },
  });
  const { token, tokenHash, lastFour } = generateApiToken();
  await db.prisma.apiToken.create({ data: { workspaceId: workspace.id, name: "agent", tokenHash, lastFour, scopes } });
  return { workspace, product, token };
}

async function errorCode(response: Response) {
  return ((await response.json()) as ApiErrorBody).error.code;
}

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await stopTestDb(db);
});
beforeEach(async () => {
  await db.prisma.apiToken.deleteMany();
  await db.prisma.product.deleteMany();
  await db.prisma.workspace.deleteMany();
});

describe("PATCH /api/products/{id}: archive and escalation", () => {
  it("returns the new settings fields and changes escalation partially", async () => {
    const acme = await seed("Acme");
    const response = await patch(acme.token, acme.product.id, { escalation: { afterMinutes: 45 } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ escalation: { enabled: true, afterMinutes: 45 }, diagnosticsEnabled: false, inboundEmail: null });

    const off = await (await patch(acme.token, acme.product.id, { escalation: { enabled: false } })).json();
    expect(off.escalation).toEqual({ enabled: false, afterMinutes: 45 });
  });

  it("refuses an out-of-range wait time and an empty escalation object, changing nothing", async () => {
    const acme = await seed("Acme");
    const tooShort = await patch(acme.token, acme.product.id, { name: "Renamed", escalation: { afterMinutes: 2 } });
    expect(tooShort.status).toBe(400);
    const body = (await tooShort.json()) as ApiErrorBody;
    expect(body.error.details?.[0]?.field).toBe("escalation.afterMinutes");
    expect((await patch(acme.token, acme.product.id, { escalation: {} })).status).toBe(400);
    expect((await patch(acme.token, acme.product.id, { escalation: { afterMinutes: 30.5 } })).status).toBe(400);
    const stored = await db.prisma.product.findUniqueOrThrow({ where: { id: acme.product.id } });
    expect(stored).toMatchObject({ name: "Acme App", escalationAfterMinutes: 20 });
  });

  it("archives and unarchives, keeping the first archive time", async () => {
    const acme = await seed("Acme");
    expect((await (await patch(acme.token, acme.product.id, { archived: true })).json()).archived).toBe(true);
    const first = (await db.prisma.product.findUniqueOrThrow({ where: { id: acme.product.id } })).archivedAt;
    expect(first).toBeInstanceOf(Date);
    // Sending the current state is accepted (200) and changes nothing, so a retry after a lost response is safe.
    expect((await patch(acme.token, acme.product.id, { archived: true })).status).toBe(200);
    expect((await db.prisma.product.findUniqueOrThrow({ where: { id: acme.product.id } })).archivedAt).toEqual(first);
    expect((await (await patch(acme.token, acme.product.id, { archived: false })).json()).archived).toBe(false);
    expect((await patch(acme.token, acme.product.id, { archived: false })).status).toBe(200);
  });

  it("cannot touch another Workspace's Product, and a read-only token cannot write", async () => {
    const acme = await seed("Acme");
    const beta = await seed("Beta");
    const cross = await patch(acme.token, beta.product.id, { archived: true, escalation: { enabled: false } });
    expect(cross.status).toBe(404);
    const unknown = await patch(acme.token, "00000000-0000-4000-8000-000000000000", { archived: true });
    expect(await cross.text()).toBe(await unknown.text());
    expect(await db.prisma.product.findUniqueOrThrow({ where: { id: beta.product.id } })).toMatchObject({
      archivedAt: null,
      escalationEnabled: true,
    });

    const reader = await seed("Reader", ["products:read"]);
    const denied = await patch(reader.token, reader.product.id, { archived: true });
    expect(denied.status).toBe(403);
    expect(await errorCode(denied)).toBe("insufficient_scope");
  });
});

describe("POST /api/products/{id}/inbound-email", () => {
  it("allocates an address once and then returns the same one", async () => {
    const acme = await seed("Acme");
    const first = await inbound(acme.token, acme.product.id);
    expect(first.status).toBe(200);
    const { inboundEmail } = (await first.json()) as { inboundEmail: string };
    expect(inboundEmail).toMatch(/@/u);
    const again = (await (await inbound(acme.token, acme.product.id)).json()) as { inboundEmail: string };
    expect(again.inboundEmail).toBe(inboundEmail);
  });

  it("answers another Workspace's Product like an unknown one and leaves it alone", async () => {
    const acme = await seed("Acme");
    const beta = await seed("Beta");
    const cross = await inbound(acme.token, beta.product.id);
    expect(cross.status).toBe(404);
    expect(await errorCode(cross)).toBe("not_found");
    expect((await db.prisma.product.findUniqueOrThrow({ where: { id: beta.product.id } })).inboundEmail).toBeNull();
  });

  it("needs a token with products:write", async () => {
    const acme = await seed("Acme", ["products:read"]);
    expect((await inbound(null, acme.product.id)).status).toBe(401);
    const denied = await inbound(acme.token, acme.product.id);
    expect(denied.status).toBe(403);
    expect(await errorCode(denied)).toBe("insufficient_scope");
  });
});
