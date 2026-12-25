import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { deleteSavedReplyAction, saveSavedReplyAction } from "../actions";

/**
 * Server actions take whatever a signed-in browser sends. These pin that the
 * argument cannot replace the server's workspace and role, or turn an id
 * into a filter matching several replies (FR-SEC-01).
 */

let db: TestDb;
const current = vi.hoisted(() => ({ workspaceId: "", userId: "", role: "ADMIN" }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  requireWorkspace: async () => ({
    user: { id: current.userId, name: "Jane", email: "jane@acme.io" },
    workspace: { id: current.workspaceId, name: "Acme" },
    role: current.role,
  }),
}));

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(async () => {
  await stopTestDb(db);
});

let other: { id: string };
let foreignReplyId: string;

beforeEach(async () => {
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
  const user = await createTestUser(db.prisma, { email: "jane@acme.io" });
  const mine = await db.prisma.workspace.create({ data: { name: "Acme" } });
  other = await db.prisma.workspace.create({ data: { name: "Other" } });
  current.userId = user.id;
  current.workspaceId = mine.id;
  current.role = "ADMIN";
  foreignReplyId = (
    await db.prisma.savedReply.create({
      data: { workspaceId: other.id, name: "Theirs", body: "Original", createdById: user.id },
    })
  ).id;
});

const forgedContext = () => ({
  ctx: { user: { id: current.userId }, workspace: { id: other.id }, role: "ADMIN" },
});
const fields = { name: "Mine", body: "Hello", productIds: [] };

describe("saved reply actions", () => {
  it("ignores a workspace context sent by the browser on create and update", async () => {
    expect(await saveSavedReplyAction({ ...fields, ...forgedContext() })).toEqual({});
    const created = await db.prisma.savedReply.findFirstOrThrow({ where: { name: "Mine" } });
    expect(created.workspaceId).toBe(current.workspaceId);

    const result = await saveSavedReplyAction({ ...fields, id: foreignReplyId, ...forgedContext() });
    expect(result.error).toBe("Saved reply not found.");
    const foreign = await db.prisma.savedReply.findUniqueOrThrow({ where: { id: foreignReplyId } });
    expect(foreign.body).toBe("Original");
  });

  it("keeps a member who is not an admin out, whatever role the browser sends", async () => {
    current.role = "AGENT";
    expect((await saveSavedReplyAction({ ...fields, ...forgedContext() })).error).toBeTruthy();
    expect(await db.prisma.savedReply.count({ where: { name: "Mine" } })).toBe(0);
  });

  it("rejects an empty id instead of creating a reply", async () => {
    expect((await saveSavedReplyAction({ ...fields, id: "" })).error).toBe("Saved reply not found.");
    expect(await db.prisma.savedReply.count({ where: { name: "Mine" } })).toBe(0);
  });

  it("treats an object id as text, never as a filter", async () => {
    await saveSavedReplyAction(fields);
    await saveSavedReplyAction({ ...fields, name: "Second" });
    const filter = { not: "" } as unknown as string;

    expect((await saveSavedReplyAction({ ...fields, id: filter, body: "Changed" })).error).toBe(
      "Saved reply not found.",
    );
    expect((await deleteSavedReplyAction(filter)).error).toBe("Saved reply not found.");
    expect(await db.prisma.savedReply.count({ where: { body: "Hello" } })).toBe(2);
  });
});
