import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as getProductRoute } from "@/app/api/products/[id]/route";
import { POST as rotateRoute } from "@/app/api/v1/products/[productId]/rotate-identity-secret/route";
import { SCOPE_PRESETS, type ApiScope } from "@/lib/api-scopes";
import { startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { mintToken, v1Request } from "@/test/v1-harness";

/**
 * Identity secret through the API (VQ3 maintainer override, 2026-12-05):
 * opt-in `products:secrets`, secret returned once, refused while archived,
 * audit-logged without the secret, Workspace-scoped. The Alpha/Beta 404 probe
 * lives in v1-api.test.ts with every other v1 operation.
 */

let db: TestDb;

async function seed(name: string, scopes: readonly ApiScope[] = ["products:secrets"]) {
  const workspace = await db.prisma.workspace.create({ data: { name } });
  const product = await db.prisma.product.create({
    data: { workspaceId: workspace.id, name: `${name} App`, widgetPublicKey: `pk_${name}_${Date.now()}`, identitySecret: `is_${name}_old` },
  });
  const { token } = await mintToken(db.prisma, workspace.id, scopes);
  return { workspace, product, token };
}

const rotate = (token: string, productId: string, headers: Record<string, string> = {}) =>
  rotateRoute(v1Request("POST", `/api/v1/products/${productId}/rotate-identity-secret`, { token, headers }), {
    params: Promise.resolve({ productId }),
  });

const secretOf = async (productId: string) =>
  (await db.prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { identitySecret: true } })).identitySecret;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await stopTestDb(db);
});

describe("POST /api/v1/products/{productId}/rotate-identity-secret", () => {
  it("replaces the secret and returns the new one once, uncached", async () => {
    const alpha = await seed("Alpha");
    const response = await rotate(alpha.token, alpha.product.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({ productId: alpha.product.id, identitySecret: expect.stringMatching(/^is_[A-Za-z0-9_-]{43}$/u) });
    expect(await secretOf(alpha.product.id)).toBe(body.identitySecret);

    const again = await (await rotate(alpha.token, alpha.product.id)).json();
    expect(again.identitySecret).not.toBe(body.identitySecret);
    expect(await secretOf(alpha.product.id)).toBe(again.identitySecret);
  });

  it("creates a secret for a Product that never had one, and the Product then reports it as set", async () => {
    const alpha = await seed("Legacy", ["products:secrets", "products:read"]);
    await db.prisma.product.update({ where: { id: alpha.product.id }, data: { identitySecret: null } });
    const read = () =>
      getProductRoute(new Request(`http://localhost/api/products/${alpha.product.id}`, { headers: { authorization: `Bearer ${alpha.token}` } }), {
        params: Promise.resolve({ id: alpha.product.id }),
      });

    const before = await (await read()).json();
    expect(before.identityVerification).toEqual({ secretSet: false });

    const { identitySecret } = await (await rotate(alpha.token, alpha.product.id)).json();
    const after = await (await read()).text();
    expect(JSON.parse(after).identityVerification).toEqual({ secretSet: true });
    // The Product itself never carries the secret.
    expect(after).not.toContain(identitySecret);
  });

  it("needs products:secrets, which no preset (not even Full access) and no other scope grants", async () => {
    const full = SCOPE_PRESETS.find((preset) => preset.id === "full")!.scopes;
    expect(full).not.toContain("products:secrets");
    const alpha = await seed("NoSecrets", [...full]);
    const response = await rotate(alpha.token, alpha.product.id);
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe("insufficient_scope");
    expect(await secretOf(alpha.product.id)).toBe("is_NoSecrets_old");
  });

  it("refuses an archived Product with 409 and leaves the secret alone", async () => {
    const alpha = await seed("Archived");
    await db.prisma.product.update({ where: { id: alpha.product.id }, data: { archivedAt: new Date() } });
    const response = await rotate(alpha.token, alpha.product.id);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe("conflict");
    expect(await secretOf(alpha.product.id)).toBe("is_Archived_old");
  });

  it("answers another Workspace's Product with the uniform 404 and changes nothing there", async () => {
    const alpha = await seed("Owner");
    const beta = await seed("Intruder");
    const response = await rotate(beta.token, alpha.product.id);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain(alpha.product.id);
    expect(await secretOf(alpha.product.id)).toBe("is_Owner_old");
  });

  it("records each call in the audit log by id, never the secret", async () => {
    const alpha = await seed("Audited");
    const { identitySecret } = await (await rotate(alpha.token, alpha.product.id)).json();
    const rows = await db.prisma.apiAuditLog.findMany({ where: { workspaceId: alpha.workspace.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ operationId: "rotateProductIdentitySecret", resourceType: "product", resourceId: alpha.product.id, status: 200, denied: false });
    expect(JSON.stringify(rows)).not.toContain(identitySecret);
  });

  it("does not replay through Idempotency-Key, so no copy of the secret is stored", async () => {
    const alpha = await seed("Replay");
    const key = "rotate-once-0001";
    const first = await (await rotate(alpha.token, alpha.product.id, { "idempotency-key": key })).json();
    const second = await rotate(alpha.token, alpha.product.id, { "idempotency-key": key });
    expect(second.headers.get("idempotent-replayed")).toBeNull();
    expect((await second.json()).identitySecret).not.toBe(first.identitySecret);
    const stored = await db.prisma.idempotencyKey.findMany({ where: { workspaceId: alpha.workspace.id } });
    expect(JSON.stringify(stored)).not.toContain(first.identitySecret);
  });
});
