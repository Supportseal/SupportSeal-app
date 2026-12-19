import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { addAgentMessage, countFailedOutboundDeliveries, upsertContact } from "@/lib/conversations";
import {
  countFailedReplies,
  outboundDeliveryState,
  PENDING_STALE_MS,
  recordOutboundOutcome,
  recordOutboundPending,
} from "@/lib/email/delivery";
import { deliverAgentReplyIfRouted } from "@/lib/email/routing";
import { createProduct } from "@/lib/products";
import { allocateTicketNumber } from "@/lib/ticket";
import { type WorkspaceContext } from "@/lib/workspace";

/**
 * Issue #103: a reply routed by email has a ledger row before anything can
 * fail, so a crash before the send is never read as "no email needed".
 */

const crash = vi.hoisted(() => ({ beforeSend: false }));

vi.mock("@/lib/email/outbound", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/outbound")>();
  return {
    ...actual,
    sendReplyEmail: async (...args: Parameters<typeof actual.sendReplyEmail>) => {
      if (crash.beforeSend) throw new Error("process died before the send");
      return actual.sendReplyEmail(...args);
    },
  };
});

let db: TestDb;
let ctx: WorkspaceContext;
let productId: string;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await stopTestDb(db);
});

beforeEach(async () => {
  crash.beforeSend = false;
  await db.prisma.emailDelivery.deleteMany();
  await db.prisma.message.deleteMany();
  await db.prisma.conversation.deleteMany();
  await db.prisma.contact.deleteMany();
  await db.prisma.product.deleteMany();
  await db.prisma.membership.deleteMany();
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();

  const user = await createTestUser(db.prisma, { email: "founder@example.com" });
  const ws = await db.prisma.workspace.create({
    data: { name: "Acme", memberships: { create: { userId: user.id, role: "ADMIN" } } },
  });
  ctx = { user, workspace: { id: ws.id, name: "Acme" }, role: "ADMIN" };
  const product = await createProduct({ ctx, name: "Alpha SaaS" });
  if (!product.ok) throw new Error(product.error);
  productId = product.product.id;
});

async function emailReply() {
  const contact = await upsertContact({ workspaceId: ctx.workspace.id, email: "kim@northstar.io" });
  const conversation = await db.prisma.conversation.create({
    data: {
      workspaceId: ctx.workspace.id,
      ticketNumber: await allocateTicketNumber(db.prisma, ctx.workspace.id),
      productId,
      contactId: contact.id,
      channel: "EMAIL",
      subject: "Invoice question",
    },
  });
  const added = await addAgentMessage({ ctx, conversationId: conversation.id, body: "We regenerated your invoice." });
  if (!added.ok) throw new Error(added.error);
  return { conversationId: conversation.id, messageId: added.messageId };
}

function outboxRow(conversationId: string, agentMessageId: string) {
  return { workspaceId: ctx.workspace.id, productId, conversationId, agentMessageId, toAddress: "kim@northstar.io" };
}

describe("reply delivery outbox (issue #103)", () => {
  it("a crash before the send leaves a FAILED row naming the crash, and the delivery still throws", async () => {
    const { conversationId, messageId } = await emailReply();
    crash.beforeSend = true;

    await expect(
      deliverAgentReplyIfRouted({ workspaceId: ctx.workspace.id, conversationId, messageId }),
    ).rejects.toThrow("process died before the send");

    const row = await db.prisma.emailDelivery.findUniqueOrThrow({ where: { agentMessageId: messageId } });
    expect(row.status).toBe("FAILED");
    expect(row.direction).toBe("OUTBOUND");
    expect(row.toAddress).toBe("kim@northstar.io");
    expect(row.reason).toContain("process died before the send");
    expect(await countFailedOutboundDeliveries(conversationId)).toBe(1);
    expect(await countFailedReplies(ctx.workspace.id, productId)).toBe(1);
  });

  it("a successful send turns the PENDING row into SENT", async () => {
    const { conversationId, messageId } = await emailReply();
    const result = await deliverAgentReplyIfRouted({ workspaceId: ctx.workspace.id, conversationId, messageId });
    expect(result.sent).toBe(true);
    const rows = await db.prisma.emailDelivery.findMany({ where: { agentMessageId: messageId } });
    expect(rows.map((row) => row.status)).toEqual(["SENT"]);
  });

  it("retries the SENT write after a database blip, so a delivered reply never goes stale", async () => {
    const { conversationId, messageId } = await emailReply();
    const { prisma } = await import("@/lib/prisma");
    const { setTransportForTest } = await import("@/lib/email/outbound");
    setTransportForTest({
      sendMail: () => Promise.resolve({ messageId: "<reply@provider>", response: "ok" }),
    } as never);
    const upsert = vi.spyOn(prisma.emailDelivery, "upsert").mockRejectedValueOnce(new Error("connection reset"));
    try {
      const result = await deliverAgentReplyIfRouted({ workspaceId: ctx.workspace.id, conversationId, messageId });
      expect(result.sent).toBe(true);
      expect(upsert).toHaveBeenCalledTimes(2);
    } finally {
      upsert.mockRestore();
      setTransportForTest(null);
    }
    const rows = await db.prisma.emailDelivery.findMany({ where: { agentMessageId: messageId } });
    expect(rows.map((row) => row.status)).toEqual(["SENT"]);
  });

  it("logs the accepted send when every SENT write fails, leaving the row PENDING", async () => {
    const { conversationId, messageId } = await emailReply();
    const { prisma } = await import("@/lib/prisma");
    const { setTransportForTest } = await import("@/lib/email/outbound");
    setTransportForTest({
      sendMail: () => Promise.resolve({ messageId: "<lost@provider>", response: "ok" }),
    } as never);
    const upsert = vi.spyOn(prisma.emailDelivery, "upsert").mockRejectedValue(new Error("database down"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const result = await deliverAgentReplyIfRouted({ workspaceId: ctx.workspace.id, conversationId, messageId });
      expect(result.sent).toBe(true);
      expect(upsert).toHaveBeenCalledTimes(4);
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining("SENT ledger write failed"),
        expect.objectContaining({ agentMessageId: messageId, providerMessageId: "<lost@provider>", error: "database down" }),
      );
    } finally {
      upsert.mockRestore();
      logged.mockRestore();
      setTransportForTest(null);
    }
    const rows = await db.prisma.emailDelivery.findMany({ where: { agentMessageId: messageId } });
    expect(rows.map((row) => row.status)).toEqual(["PENDING"]);
  }, 15_000);

  it("a PENDING row left open reads queued, then failed once stale", async () => {
    const { conversationId, messageId } = await emailReply();
    await recordOutboundPending(outboxRow(conversationId, messageId));
    const row = await db.prisma.emailDelivery.findUniqueOrThrow({ where: { agentMessageId: messageId } });

    expect(outboundDeliveryState(row, row.createdAt)).toBe("queued");
    expect(await countFailedOutboundDeliveries(conversationId)).toBe(0);

    const later = new Date(row.createdAt.getTime() + PENDING_STALE_MS + 1);
    expect(outboundDeliveryState(row, later)).toBe("failed");
    await db.prisma.emailDelivery.update({ where: { id: row.id }, data: { createdAt: new Date(Date.now() - PENDING_STALE_MS - 1000) } });
    expect(await countFailedOutboundDeliveries(conversationId)).toBe(1);
    expect(await countFailedReplies(ctx.workspace.id, productId)).toBe(1);
  });

  it("never lets a later FAILED or PENDING write hide a SENT reply", async () => {
    const { conversationId, messageId } = await emailReply();
    const row = outboxRow(conversationId, messageId);
    await recordOutboundOutcome(row, { status: "SENT", providerMessageId: "<sent@managed>", reason: null });
    await recordOutboundOutcome(row, { status: "FAILED", providerMessageId: null, reason: "duplicate attempt failed" });
    await recordOutboundPending(row);

    const stored = await db.prisma.emailDelivery.findUniqueOrThrow({ where: { agentMessageId: messageId } });
    expect(stored.status).toBe("SENT");
    expect(stored.providerMessageId).toBe("<sent@managed>");
    expect(outboundDeliveryState(stored)).toBe("sent");
  });

  it("a FAILED outcome without an earlier PENDING row is still recorded", async () => {
    const { conversationId, messageId } = await emailReply();
    await recordOutboundOutcome(outboxRow(conversationId, messageId), { status: "FAILED", providerMessageId: null, reason: "blocked" });
    const stored = await db.prisma.emailDelivery.findUniqueOrThrow({ where: { agentMessageId: messageId } });
    expect(stored.status).toBe("FAILED");
    expect(stored.reason).toBe("blocked");
  });

  it("a chat-only reply writes no ledger row", async () => {
    const contact = await upsertContact({ workspaceId: ctx.workspace.id, email: null });
    const conversation = await db.prisma.conversation.create({
      data: {
        workspaceId: ctx.workspace.id,
        ticketNumber: await allocateTicketNumber(db.prisma, ctx.workspace.id),
        productId,
        contactId: contact.id,
        channel: "CHAT",
      },
    });
    const added = await addAgentMessage({ ctx, conversationId: conversation.id, body: "Hi" });
    if (!added.ok) throw new Error(added.error);
    const result = await deliverAgentReplyIfRouted({ workspaceId: ctx.workspace.id, conversationId: conversation.id, messageId: added.messageId });
    expect(result.routed).toBe("chat-only");
    expect(await db.prisma.emailDelivery.count()).toBe(0);
  });
});
