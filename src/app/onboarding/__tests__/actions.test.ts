import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PLAN_INTENT_COOKIE } from "@/lib/plan-intent";
import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { createProductAction } from "../actions";

/**
 * The first wizard step creates the Workspace together with the Product
 * (docs/design/onboarding.md): there is no separate Workspace step.
 */

let db: TestDb;
const current = vi.hoisted(() => ({
  user: null as { id: string; name: string; email: string } | null,
  cookie: undefined as string | undefined,
  deleted: [] as string[],
  hosted: true,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === PLAN_INTENT_COOKIE && current.cookie ? { value: current.cookie } : undefined),
    delete: (name: string) => current.deleted.push(name),
  }),
}));
vi.mock("@/lib/session", () => ({ getSessionUser: async () => current.user }));
vi.mock("@/lib/hosting", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hosting")>()),
  isHostedMode: () => current.hosted,
}));

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await stopTestDb(db);
});
beforeEach(async () => {
  await db.prisma.product.deleteMany();
  await db.prisma.membership.deleteMany();
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
  const user = await createTestUser(db.prisma, { email: "thandi@example.com" });
  current.user = { id: user.id, name: "Thandi Mokoena", email: user.email };
  current.cookie = undefined;
  current.deleted = [];
  current.hosted = true;
});

describe("createProductAction (first wizard step)", () => {
  it("creates the Workspace and the Product in one submit", async () => {
    await expect(
      createProductAction(form({ workspaceName: "Thandi's Workspace", name: "Fernway Bookings", primaryColor: "#2563eb" })),
    ).rejects.toThrow("REDIRECT:/onboarding/domain");

    const membership = await db.prisma.membership.findFirstOrThrow({
      where: { userId: current.user!.id },
      include: { workspace: { include: { products: true } } },
    });
    expect(membership.role).toBe("ADMIN");
    expect(membership.workspace.name).toBe("Thandi's Workspace");
    expect(membership.workspace.products.map((p) => p.name)).toEqual(["Fernway Bookings"]);
  });

  it("adds the Product to an existing Workspace when the form has no Workspace field", async () => {
    await db.prisma.workspace.create({
      data: { name: "Kept", memberships: { create: { userId: current.user!.id, role: "ADMIN" } } },
    });
    await expect(createProductAction(form({ name: "Fernway Bookings" }))).rejects.toThrow(
      "REDIRECT:/onboarding/domain",
    );
    expect((await db.prisma.workspace.findMany()).map((w) => w.name)).toEqual(["Kept"]);
    expect(await db.prisma.product.count()).toBe(1);
  });

  it("refuses a bad Workspace name without creating anything, keeping a picked plan", async () => {
    await expect(
      createProductAction(form({ workspaceName: " ", name: "Fernway Bookings", plan: "pro", interval: "year" })),
    ).rejects.toThrow(/^REDIRECT:\/onboarding\/product\?plan=pro&interval=year&error=Workspace%20name/u);
    expect(await db.prisma.workspace.count()).toBe(0);
    expect(await db.prisma.product.count()).toBe(0);
    expect(current.deleted).toEqual([]);
  });

  it("resumes setup when a first-run form arrives after the account got a Workspace", async () => {
    // A double submit, or an invite accepted in another tab after the form was shown.
    await db.prisma.workspace.create({
      data: { name: "Invited", memberships: { create: { userId: current.user!.id, role: "ADMIN" } } },
    });
    await expect(
      createProductAction(form({ workspaceName: "Thandi's Workspace", name: "Fernway Bookings" })),
    ).rejects.toThrow("REDIRECT:/onboarding");
    expect(await db.prisma.workspace.count()).toBe(1);
    expect(await db.prisma.product.count()).toBe(0);
  });

  it("refuses a bad Product name before creating the Workspace", async () => {
    await expect(
      createProductAction(form({ workspaceName: "Thandi's Workspace", name: "   " })),
    ).rejects.toThrow(/^REDIRECT:\/onboarding\/product\?error=Product%20name/u);
    expect(await db.prisma.workspace.count()).toBe(0);
  });

  it("refuses a member who is not an Admin", async () => {
    await db.prisma.workspace.create({
      data: { name: "Kept", memberships: { create: { userId: current.user!.id, role: "AGENT" } } },
    });
    await expect(createProductAction(form({ name: "Fernway Bookings" }))).rejects.toThrow(
      /^REDIRECT:\/onboarding\/product\?error=/u,
    );
    expect(await db.prisma.product.count()).toBe(0);
  });

  it("refuses a second Workspace on a self-hosted installation", async () => {
    current.hosted = false;
    await db.prisma.workspace.create({ data: { name: "The one" } });
    await expect(
      createProductAction(form({ workspaceName: "Second", name: "Fernway Bookings" })),
    ).rejects.toThrow(/^REDIRECT:\/onboarding\/product\?error=This%20self-hosted/u);
    expect(await db.prisma.workspace.count()).toBe(1);
    expect(await db.prisma.product.count()).toBe(0);
  });

  it("saves a picked plan as the Workspace's offer and continues setup", async () => {
    current.cookie = "pro.month";
    await expect(
      createProductAction(form({ workspaceName: "Thandi's Workspace", name: "Fernway Bookings" })),
    ).rejects.toThrow("REDIRECT:/onboarding/domain");
    expect(current.deleted).toEqual([PLAN_INTENT_COOKIE]);
    const workspace = await db.prisma.workspace.findFirstOrThrow();
    expect(workspace.pendingPlanOffer).toBe("pro.month");
    expect(workspace.plan).toBe("FREE");
    expect(await db.prisma.product.count()).toBe(1);
  });

  it("lets the hidden plan fields beat an older cookie", async () => {
    current.cookie = "pro.month";
    await expect(
      createProductAction(
        form({ workspaceName: "Thandi's Workspace", name: "Fernway Bookings", plan: "business", interval: "year" }),
      ),
    ).rejects.toThrow("REDIRECT:/onboarding/domain");
    expect((await db.prisma.workspace.findFirstOrThrow()).pendingPlanOffer).toBe("business.year");
  });

  it("never saves a plan offer on a self-hosted first run", async () => {
    current.hosted = false;
    current.cookie = "pro.month";
    await expect(
      createProductAction(form({ workspaceName: "Team", name: "Fernway Bookings" })),
    ).rejects.toThrow("REDIRECT:/onboarding/domain");
    expect((await db.prisma.workspace.findFirstOrThrow()).pendingPlanOffer).toBeNull();
  });

  it("sends a signed-out caller to sign in", async () => {
    current.user = null;
    await expect(createProductAction(form({ name: "X" }))).rejects.toThrow("REDIRECT:/login?next=%2Fonboarding");
  });
});
