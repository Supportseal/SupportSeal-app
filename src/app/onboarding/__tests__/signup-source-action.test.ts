import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { saveDomainsAction } from "../actions";

/**
 * The Domain step's form posts the "How did you find us?" answer along
 * with the domains (src/lib/signup-source.ts). This pins the wiring:
 * the field names the action reads are the ones the form sends.
 */

let db: TestDb;
const current = vi.hoisted(() => ({ workspaceId: "", userId: "" }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));
vi.mock("@/lib/session", () => ({
  getSessionUser: async () => ({ id: current.userId, name: "Jane", email: "founder@acme.io" }),
}));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  requireWorkspace: async () => ({
    user: { id: current.userId, name: "Jane", email: "founder@acme.io" },
    workspace: { id: current.workspaceId, name: "Acme" },
    role: "ADMIN",
  }),
}));

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await stopTestDb(db);
});
beforeEach(async () => {
  vi.stubEnv("HOSTED_MODE", "1");
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
  const user = await createTestUser(db.prisma, { email: "founder@acme.io" });
  const workspace = await db.prisma.workspace.create({ data: { name: "Acme" } });
  await db.prisma.membership.create({
    data: { userId: user.id, workspaceId: workspace.id, role: "ADMIN" },
  });
  current.userId = user.id;
  current.workspaceId = workspace.id;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const storedUser = () => db.prisma.user.findUniqueOrThrow({ where: { id: current.userId } });

describe("Domain step action and the sign-up source", () => {
  beforeEach(async () => {
    await db.prisma.product.create({
      data: { workspaceId: current.workspaceId, name: "Acme Analytics", primaryColor: "#2563eb", widgetPublicKey: "pk_signup_source" },
    });
  });

  it("stores the answer and its detail along with the domains", async () => {
    await expect(
      saveDomainsAction(
        form({ domains: "acme.io", signupSource: "reddit", signupSourceDetail: "a thread on r/selfhosted" }),
      ),
    ).rejects.toThrow("REDIRECT:/onboarding/install");
    const user = await storedUser();
    expect(user.signupSource).toBe("reddit");
    expect(user.signupSourceDetail).toBe("a thread on r/selfhosted");
    expect(await db.prisma.productDomain.count()).toBe(1);
  });

  it("continues when the question is skipped", async () => {
    await expect(saveDomainsAction(form({ domains: "acme.io", signupSource: "" }))).rejects.toThrow(
      "REDIRECT:/onboarding/install",
    );
    expect((await storedUser()).signupSource).toBeNull();
  });

  it("keeps the answer when the domains are rejected", async () => {
    await expect(saveDomainsAction(form({ domains: "not a host", signupSource: "hn" }))).rejects.toThrow(
      "REDIRECT:/onboarding/domain?error=invalid",
    );
    expect((await storedUser()).signupSource).toBe("hn");
  });

  it("continues when the saved domains are submitted again unchanged", async () => {
    const submit = () => saveDomainsAction(form({ domains: "acme.io", allowLocalhost: "on" }));
    await expect(submit()).rejects.toThrow("REDIRECT:/onboarding/install");
    await expect(submit()).rejects.toThrow("REDIRECT:/onboarding/install");
    expect(await db.prisma.productDomain.count()).toBe(2);
  });
});
