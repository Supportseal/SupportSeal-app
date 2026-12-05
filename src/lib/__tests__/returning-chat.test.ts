import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { createProduct } from "@/lib/products";
import type { WorkspaceContext } from "@/lib/workspace";
import { RETURNING_CHAT_WINDOW_DAYS } from "@/lib/returning-chat";
import {
  createVisitorSession,
  expectedIdentityUserHash,
  loadWidgetProduct,
  setVisitorEmail,
  setVisitorIdentityAndContext,
  visitorListMessages,
  visitorSendMessage,
  type VisitorSession,
  type WidgetProduct,
} from "@/lib/widget";

let db: TestDb;
let product: WidgetProduct;
let secret: string;

const DAY_MS = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await stopTestDb(db);
});

async function makeWorkspace(name: string, domain: string): Promise<{ product: WidgetProduct; secret: string }> {
  const user = { id: `u_${name}_${Date.now()}`, name, email: `${name.toLowerCase()}@example.com` };
  await db.prisma.user.create({ data: { ...user, emailVerified: false } });
  const workspace = await db.prisma.workspace.create({ data: { name } });
  await db.prisma.membership.create({ data: { userId: user.id, workspaceId: workspace.id, role: "ADMIN" } });
  const ctx: WorkspaceContext = { user, workspace: { id: workspace.id, name }, role: "ADMIN" };
  const created = await createProduct({ ctx, name: `${name} app`, domains: [domain] });
  if (!created.ok) throw new Error(created.error);
  const loaded = (await loadWidgetProduct(created.product.widgetPublicKey))!;
  const row = await db.prisma.product.findUniqueOrThrow({ where: { id: loaded.id } });
  return { product: loaded, secret: row.identitySecret! };
}

beforeEach(async () => {
  await db.prisma.attachment.deleteMany();
  await db.prisma.chatVisitor.deleteMany();
  await db.prisma.message.deleteMany();
  await db.prisma.conversation.deleteMany();
  await db.prisma.contact.deleteMany();
  await db.prisma.productDomain.deleteMany();
  await db.prisma.product.deleteMany();
  await db.prisma.membership.deleteMany();
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
  ({ product, secret } = await makeWorkspace("Acme", "app.acme.dev"));
});

async function newVisitor(p: WidgetProduct = product, origin = "https://app.acme.dev"): Promise<VisitorSession> {
  const { session } = await createVisitorSession(p, origin);
  return session;
}

async function verify(visitor: VisitorSession, userId: string, p = product, s = secret) {
  const result = await setVisitorIdentityAndContext({
    product: p,
    visitor,
    identity: { userId, userHash: expectedIdentityUserHash(s, userId) },
  });
  if (!result.ok) throw new Error(result.error);
  return result;
}

async function send(visitor: VisitorSession, body: string, p = product) {
  const sent = await visitorSendMessage({ product: p, visitor, body });
  if (!sent.ok) throw new Error(sent.error);
  return sent.conversationId;
}

/** A verified customer who chatted on one device, then closed. */
async function earlierChat(userId = "user-42") {
  const first = await newVisitor();
  await verify(first, userId);
  const conversationId = await send(first, "My export is broken");
  await db.prisma.conversation.update({
    where: { id: conversationId },
    data: { status: "CLOSED", closedAt: new Date() },
  });
  return conversationId;
}

describe("returning chat visitors (FR-CHAT-06)", () => {
  it("a verified login on a new device continues the closed chat and reopens it", async () => {
    const earlier = await earlierChat();
    const second = await newVisitor();
    const identified = await verify(second, "user-42");
    // Joined as soon as the login verifies, so the widget opens on the thread.
    expect(identified.joinedConversationId).toBe(earlier);

    const thread = await visitorListMessages({ product, visitor: second });
    expect(thread.messages.map((m) => m.body)).toEqual(["My export is broken"]);

    expect(await send(second, "Still broken after the update")).toBe(earlier);
    expect(await db.prisma.conversation.count()).toBe(1);
    const conversation = await db.prisma.conversation.findUniqueOrThrow({ where: { id: earlier } });
    expect(conversation.status).toBe("OPEN");
    expect(conversation.closedAt).toBeNull();
  });

  it("also joins at the first send when the login was verified earlier in the session", async () => {
    const earlier = await earlierChat();
    const second = await newVisitor();
    // Already stamped: the identify() transition happened before the earlier chat existed.
    await db.prisma.chatVisitor.update({
      where: { id: second.visitorId },
      data: { externalUserId: "user-42", identityVerifiedAt: new Date() },
    });
    expect(await send(second, "Hello again")).toBe(earlier);
  });

  it("starts a new conversation once the last message is older than the window", async () => {
    const earlier = await earlierChat();
    await db.prisma.conversation.update({
      where: { id: earlier },
      data: { lastMessageAt: new Date(Date.now() - (RETURNING_CHAT_WINDOW_DAYS + 1) * DAY_MS) },
    });
    const second = await newVisitor();
    expect((await verify(second, "user-42")).joinedConversationId).toBeUndefined();
    expect(await send(second, "New question")).not.toBe(earlier);
    expect(await db.prisma.conversation.count()).toBe(2);
  });

  it("continues the most recent of several chats in the window", async () => {
    const older = await earlierChat();
    // Push it out of the window so the next chat starts its own Conversation...
    await db.prisma.conversation.update({
      where: { id: older },
      data: { lastMessageAt: new Date(Date.now() - (RETURNING_CHAT_WINDOW_DAYS + 1) * DAY_MS) },
    });
    const newer = await earlierChat();
    expect(newer).not.toBe(older);
    expect(await db.prisma.conversation.count()).toBe(2);
    // ...then bring it back inside, older than the second one.
    await db.prisma.conversation.update({
      where: { id: older },
      data: { lastMessageAt: new Date(Date.now() - 5 * DAY_MS) },
    });
    const third = await newVisitor();
    expect((await verify(third, "user-42")).joinedConversationId).toBe(newer);
  });

  it("lets the joined device download files the customer sent from the earlier one, never note files", async () => {
    const earlier = await earlierChat();
    const first = await db.prisma.chatVisitor.findFirstOrThrow({ where: { conversationId: earlier } });
    const conversation = await db.prisma.conversation.findUniqueOrThrow({ where: { id: earlier } });
    const customerMessage = await db.prisma.message.findFirstOrThrow({ where: { conversationId: earlier, kind: "CUSTOMER" } });
    const note = await db.prisma.message.create({ data: { conversationId: earlier, kind: "NOTE", body: "internal" } });
    const base = { workspaceId: conversation.workspaceId, productId: product.id, conversationId: earlier, contentType: "image/png", size: 8 };
    const customerFile = await db.prisma.attachment.create({
      data: { ...base, messageId: customerMessage.id, visitorId: first.id, filename: "screenshot.png", storageKey: `k-${Date.now()}-1` },
    });
    const noteFile = await db.prisma.attachment.create({
      data: { ...base, messageId: note.id, visitorId: null, uploadedByUserId: null, filename: "note.png", storageKey: `k-${Date.now()}-2` },
    });

    const second = await newVisitor();
    await verify(second, "user-42");
    const { getAttachmentForDownload } = await import("@/lib/attachments");
    const asSecond = { visitorId: second.visitorId, visitorConversationId: earlier };
    expect((await getAttachmentForDownload({ attachmentId: customerFile.id, ...asSecond })).ok).toBe(true);
    expect((await getAttachmentForDownload({ attachmentId: noteFile.id, ...asSecond })).ok).toBe(false);
    // A visitor of another conversation still cannot fetch it.
    const stranger = await newVisitor();
    const own = await send(stranger, "Unrelated");
    expect(
      (await getAttachmentForDownload({ attachmentId: customerFile.id, visitorId: stranger.visitorId, visitorConversationId: own })).ok,
    ).toBe(false);
  });

  it("never joins on an unverified login or a typed email (spoof from the console)", async () => {
    const earlier = await earlierChat();
    const contact = await db.prisma.conversation.findUniqueOrThrow({ where: { id: earlier }, select: { contactId: true } });
    await db.prisma.contact.update({ where: { id: contact.contactId }, data: { email: "sam@example.com" } });

    const spoof = await newVisitor();
    const claimed = await setVisitorIdentityAndContext({
      product,
      visitor: spoof,
      identity: { userId: "user-42", email: "sam@example.com" },
    });
    expect(claimed.ok && claimed.joinedConversationId).toBeFalsy();
    const typed = await setVisitorEmail({ visitor: spoof, email: "sam@example.com" });
    expect(typed.ok).toBe(true);

    const own = await send(spoof, "Show me the earlier chat");
    expect(own).not.toBe(earlier);
    const thread = await visitorListMessages({ product, visitor: { ...spoof, conversationId: own } });
    expect(thread.messages.map((m) => m.body)).toEqual(["Show me the earlier chat"]);
  });

  it("never joins another user's chat, another Product's or another Workspace's", async () => {
    const earlier = await earlierChat("user-42");

    const otherUser = await newVisitor();
    expect((await verify(otherUser, "user-43")).joinedConversationId).toBeUndefined();

    // Same Workspace, second Product: its own secret signs the same user id.
    const ws = await db.prisma.product.findUniqueOrThrow({ where: { id: product.id }, select: { workspaceId: true } });
    const sibling = await db.prisma.product.create({
      data: {
        workspaceId: ws.workspaceId,
        name: "Sibling",
        widgetPublicKey: `pk_sibling_${Date.now()}`,
        identitySecret: "sibling-secret",
      },
    });
    const siblingProduct = (await loadWidgetProduct(sibling.widgetPublicKey))!;
    const onSibling = await newVisitor(siblingProduct);
    expect((await verify(onSibling, "user-42", siblingProduct, "sibling-secret")).joinedConversationId).toBeUndefined();

    // Another Workspace with the same user id.
    const other = await makeWorkspace("Globex", "app.globex.dev");
    const foreign = await newVisitor(other.product, "https://app.globex.dev");
    expect((await verify(foreign, "user-42", other.product, other.secret)).joinedConversationId).toBeUndefined();
    expect(await send(foreign, "Hi", other.product)).not.toBe(earlier);
  });

  it("never hands over a blocked customer's thread", async () => {
    const earlier = await earlierChat();
    const conversation = await db.prisma.conversation.findUniqueOrThrow({ where: { id: earlier } });
    await db.prisma.contact.update({ where: { id: conversation.contactId }, data: { blockedAt: new Date() } });
    const second = await newVisitor();
    expect((await verify(second, "user-42")).joinedConversationId).toBeUndefined();
  });

  it("leaves email-channel threads alone", async () => {
    const earlier = await earlierChat();
    await db.prisma.conversation.update({ where: { id: earlier }, data: { channel: "EMAIL" } });
    const second = await newVisitor();
    expect((await verify(second, "user-42")).joinedConversationId).toBeUndefined();
  });

  it("does not move a visitor that already has its own conversation", async () => {
    const earlier = await earlierChat();
    const second = await newVisitor();
    const own = await send(second, "Anonymous first");
    expect((await verify(second, "user-42")).joinedConversationId).toBeUndefined();
    expect(own).not.toBe(earlier);
    expect(await send(second, "Second message")).toBe(own);
  });
});
