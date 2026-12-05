import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PUT as autosaveRoute } from "@/app/api/inbox/draft/route";
import { GET as listConversationsRoute } from "@/app/api/v1/conversations/route";
import { DELETE as deleteDraftRoute, GET as getDraftRoute, PUT as putDraftRoute } from "@/app/api/v1/conversations/[conversationId]/draft/route";
import { addAgentMessage, getConversationDetail, listConversations } from "@/lib/conversations";
import { getDraftView, saveDraft } from "@/lib/drafts";
import { subscribeToConversationEvents, type ConversationEvent } from "@/lib/events";
import { getSessionUser } from "@/lib/session";
import { startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { seedTenant, type TenantRows } from "@/test/tenant-fixtures";
import { mintToken, v1Request } from "@/test/v1-harness";

vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  getSessionUser: vi.fn(),
}));
vi.mock("@/lib/service-pause", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/service-pause")>()),
  isServicePaused: vi.fn(async () => false),
}));

const sessionUser = vi.mocked(getSessionUser);

let db: TestDb;
let alpha: TenantRows;
let beta: TenantRows;
let conversationId: string;
let betaConversationId: string;
let writer: { token: string; id: string };
let readOnly: string;
let replyOnly: string;

const params = (id: string) => ({ params: Promise.resolve({ conversationId: id }) });
const draftRow = (id = conversationId) => db.prisma.conversationDraft.findUnique({ where: { conversationId: id } });

beforeAll(async () => {
  db = await startTestDb();
  alpha = await seedTenant(db.prisma, "alpha");
  beta = await seedTenant(db.prisma, "beta");
  conversationId = (alpha.where.Conversation as { id: string }).id;
  betaConversationId = (beta.where.Conversation as { id: string }).id;
  const minted = await mintToken(db.prisma, alpha.workspaceId, ["conversations:write"], { name: "Drafting agent" });
  writer = { token: minted.token, id: minted.row.id };
  readOnly = (await mintToken(db.prisma, alpha.workspaceId, ["conversations:read"])).token;
  replyOnly = (await mintToken(db.prisma, alpha.workspaceId, ["conversations:reply"])).token;
});

afterAll(async () => {
  await stopTestDb(db);
});

beforeEach(async () => {
  // The tenant fixture seeds a draft; each test starts from none.
  await db.prisma.conversationDraft.deleteMany({});
  sessionUser.mockResolvedValue({ id: alpha.userId, name: "Alpha", email: "alpha@example.test" });
});

describe("saveDraft (the composer's autosave)", () => {
  it("stores, replaces and, on a blank body, deletes the Conversation's one draft", async () => {
    const author = { userId: alpha.userId };
    expect(await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "AGENT", body: "Hi th", author })).toMatchObject({ ok: true, saved: true });
    expect(await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "NOTE", body: "Hi there", author })).toMatchObject({ ok: true, saved: true });
    expect(await db.prisma.conversationDraft.count({ where: { conversationId } })).toBe(1);
    expect(await draftRow()).toMatchObject({ kind: "NOTE", body: "Hi there", authorUserId: alpha.userId, authorTokenId: null });

    expect(await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "AGENT", body: "  \n", author })).toEqual({ ok: true, saved: false, updatedAt: null });
    expect(await draftRow()).toBeNull();
  });

  it("refuses another Workspace's Conversation", async () => {
    const result = await saveDraft({ workspaceId: alpha.workspaceId, conversationId: betaConversationId, kind: "AGENT", body: "x", author: { userId: alpha.userId } });
    expect(result).toEqual({ ok: false, error: "Conversation not found." });
    expect(await draftRow(betaConversationId)).toBeNull();
  });

  it("is restored with the Conversation and marked in the inbox list", async () => {
    await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "AGENT", body: "Restored text", author: { userId: alpha.userId } });
    expect(await getDraftView(alpha.workspaceId, conversationId)).toMatchObject({ kind: "AGENT", body: "Restored text", authorName: alpha.canary, byToken: false });
    // Scoped: another Workspace never reads it, and the widget's thread read does not load it.
    expect(await getDraftView(beta.workspaceId, conversationId)).toBeNull();
    const detail = await getConversationDetail({ workspaceId: alpha.workspaceId, conversationId });
    expect(detail && "draft" in detail).toBe(false);
    const list = await listConversations({ workspaceId: alpha.workspaceId, status: "ALL" });
    expect(list.items.find((item) => item.id === conversationId)?.hasDraft).toBe(true);
  });
});

describe("sending from the composer", () => {
  it("deletes the draft in the same write as the message; other sends leave it", async () => {
    const ctx = { workspace: { id: alpha.workspaceId }, user: { id: alpha.userId } };
    await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "AGENT", body: "Draft", author: { userId: alpha.userId } });
    expect((await addAgentMessage({ ctx, conversationId, body: "A note", kind: "NOTE" })).ok).toBe(true);
    expect(await draftRow()).not.toBeNull();
    expect((await addAgentMessage({ ctx, conversationId, body: "Draft", kind: "AGENT", clearDraft: true })).ok).toBe(true);
    expect(await draftRow()).toBeNull();
  });

  it("reports a clear time that orders the deleted draft before it and any later draft after it", async () => {
    const ctx = { workspace: { id: alpha.workspaceId }, user: { id: alpha.userId } };
    const before = await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "AGENT", body: "Old", author: { userId: alpha.userId } });
    const sent = await addAgentMessage({ ctx, conversationId, body: "Old", kind: "NOTE", clearDraft: true });
    if (!sent.ok) throw new Error(sent.error);
    expect(sent.draftClearedAt).toBeDefined();
    const clearedAt = sent.draftClearedAt!;
    // A read from before the send carries a draft older than the fence...
    expect(before.ok && before.updatedAt!.toISOString() <= clearedAt).toBe(true);
    // ...and a draft written after the delete is newer, so the composer adopts it.
    await new Promise((resolve) => setTimeout(resolve, 2)); // timestamps have millisecond resolution
    const after = await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "AGENT", body: "New", author: { userId: alpha.userId } });
    expect(after.ok && after.updatedAt!.toISOString() > clearedAt).toBe(true);
    // A send that leaves the draft alone reports no clear time.
    const plain = await addAgentMessage({ ctx, conversationId, body: "Plain", kind: "NOTE" });
    expect(plain.ok && plain.draftClearedAt).toBeUndefined();
  });
});

describe("PUT /api/inbox/draft (autosave route)", () => {
  const put = (body: unknown, origin: string | null = "http://localhost:3000") =>
    autosaveRoute(
      new NextRequest("http://localhost:3000/api/inbox/draft", {
        method: "PUT",
        headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
        body: JSON.stringify(body),
      }),
    );

  it("saves as the signed-in member", async () => {
    const response = await put({ conversationId, kind: "AGENT", body: "From the composer" });
    expect(response.status).toBe(200);
    const row = await draftRow();
    expect(row).toMatchObject({ body: "From the composer", authorUserId: alpha.userId });
    // The composer orders later refreshes against this server time.
    expect(await response.json()).toEqual({ ok: true, saved: true, updatedAt: row!.updatedAt.toISOString() });
  });

  it("needs a session, a same-service Origin and a valid body", async () => {
    sessionUser.mockResolvedValueOnce(null);
    expect((await put({ conversationId, kind: "AGENT", body: "x" })).status).toBe(401);
    expect((await put({ conversationId, kind: "AGENT", body: "x" }, null)).status).toBe(403);
    expect((await put({ conversationId, kind: "AGENT", body: "x" }, "https://evil.example")).status).toBe(403);
    expect((await put({ conversationId, kind: "CUSTOMER", body: "x" })).status).toBe(400);
    expect((await put({ conversationId, kind: "AGENT", body: "x".repeat(20_001) })).status).toBe(400);
    expect(await draftRow()).toBeNull();
  });

  it("cannot write another Workspace's Conversation", async () => {
    const response = await put({ conversationId: betaConversationId, kind: "AGENT", body: "x" });
    expect(response.status).toBe(404);
    expect(await draftRow(betaConversationId)).toBeNull();
  });
});

describe("/api/v1/conversations/{id}/draft", () => {
  const putDraft = (token: string, body: unknown, id = conversationId) =>
    putDraftRoute(v1Request("PUT", `/api/v1/conversations/${id}/draft`, { token, body }), params(id));
  const getDraft = (token: string, id = conversationId) =>
    getDraftRoute(v1Request("GET", `/api/v1/conversations/${id}/draft`, { token }), params(id));
  const deleteDraft = (token: string, id = conversationId) =>
    deleteDraftRoute(v1Request("DELETE", `/api/v1/conversations/${id}/draft`, { token }), params(id));

  it("writes a draft as the token, reads it back and discards it", async () => {
    const events: ConversationEvent[] = [];
    const unsubscribe = subscribeToConversationEvents((event) => events.push(event));
    try {
      const put = await putDraft(writer.token, { kind: "reply", body: "Suggested answer" });
      expect(put.status).toBe(200);
      const stored = await put.json();
      expect(stored).toMatchObject({
        conversationId,
        kind: "reply",
        body: "Suggested answer",
        author: { type: "token", id: writer.id, name: "Drafting agent" },
      });
      expect(events).toContainEqual({ conversationId, workspaceId: alpha.workspaceId, kind: "draft" });
      // Other app processes see it through the Conversation's updatedAt.
      const touched = await db.prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { updatedAt: true } });
      expect(touched.updatedAt.getTime()).toBeGreaterThanOrEqual(new Date(stored.updatedAt).getTime());

      const got = await getDraft(readOnly);
      expect(got.status).toBe(200);
      expect(await got.json()).toEqual(stored);

      expect((await deleteDraft(writer.token)).status).toBe(204);
      expect(await draftRow()).toBeNull();
      // Idempotent: nothing left to delete is still 204.
      expect((await deleteDraft(writer.token)).status).toBe(204);
      const none = await getDraft(readOnly);
      expect(none.status).toBe(404);
      expect((await none.json()).error.message).toBe("This Conversation has no draft.");
    } finally {
      unsubscribe();
    }
  });

  it("replaces a member's draft and shows up in the dashboard as the token's", async () => {
    await saveDraft({ workspaceId: alpha.workspaceId, conversationId, kind: "AGENT", body: "Mine", author: { userId: alpha.userId } });
    await putDraft(writer.token, { kind: "note", body: "Agent's note" });
    expect(await getDraftView(alpha.workspaceId, conversationId)).toMatchObject({ kind: "NOTE", body: "Agent's note", authorName: "Drafting agent (API)", byToken: true });
  });

  it("needs conversations:write to write and refuses a blank body", async () => {
    expect((await putDraft(readOnly, { kind: "reply", body: "x" })).status).toBe(403);
    expect((await putDraft(replyOnly, { kind: "reply", body: "x" })).status).toBe(403);
    expect((await deleteDraft(readOnly)).status).toBe(403);
    expect((await putDraft(writer.token, { kind: "reply", body: "   " })).status).toBe(400);
    expect((await putDraft(writer.token, { kind: "reply", body: "x", extra: 1 })).status).toBe(400);
    expect(await draftRow()).toBeNull();
  });

  it("lists Conversations by whether they have a draft", async () => {
    await putDraft(writer.token, { kind: "reply", body: "x" });
    const list = async (query: string) => {
      const response = await listConversationsRoute(v1Request("GET", `/api/v1/conversations${query}`, { token: readOnly }), { params: Promise.resolve({}) });
      expect(response.status).toBe(200);
      return ((await response.json()) as { items: { id: string; hasDraft: boolean }[] }).items;
    };
    expect((await list("?hasDraft=true")).map((item) => [item.id, item.hasDraft])).toEqual([[conversationId, true]]);
    expect((await list("?hasDraft=false")).some((item) => item.id === conversationId)).toBe(false);
    expect((await list("")).find((item) => item.id === conversationId)?.hasDraft).toBe(true);
  });
});
