import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { createProductAction } from "../actions";

/**
 * The Product step's form posts the "How did you find us?" answer along
 * with the first Product (src/lib/signup-source.ts). This pins the wiring:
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
  data.set("primaryColor", "#2563eb");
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

describe("Product step action and the sign-up source", () => {
  it("stores the answer and its detail, then creates the Product", async () => {
    await expect(
      createProductAction(
        form({ name: "Acme Analytics", signupSource: "reddit", signupSourceDetail: "a thread on r/selfhosted" }),
      ),
    ).rejects.toThrow("REDIRECT:/onboarding/domain");
    const user = await storedUser();
    expect(user.signupSource).toBe("reddit");
    expect(user.signupSourceDetail).toBe("a thread on r/selfhosted");
    expect(await db.prisma.product.count({ where: { workspaceId: current.workspaceId } })).toBe(1);
  });

  it("creates the Product when the question is skipped", async () => {
    await expect(createProductAction(form({ name: "Acme Analytics", signupSource: "" }))).rejects.toThrow(
      "REDIRECT:/onboarding/domain",
    );
    expect((await storedUser()).signupSource).toBeNull();
    expect(await db.prisma.product.count({ where: { workspaceId: current.workspaceId } })).toBe(1);
  });

  it("keeps the answer when the Product name is rejected", async () => {
    await expect(createProductAction(form({ name: "", signupSource: "hn" }))).rejects.toThrow(
      /REDIRECT:\/onboarding\/product\?error=/u,
    );
    expect((await storedUser()).signupSource).toBe("hn");
    expect(await db.prisma.product.count({ where: { workspaceId: current.workspaceId } })).toBe(0);
  });
});
