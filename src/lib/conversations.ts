import { notifyConversationEvent } from "@/lib/events";
import { linkAttachmentToMessage } from "@/lib/attachments";
import { getAttachmentStorage } from "@/lib/attachment-storage";
import { sweepAutoCloseLazily } from "@/lib/autoclose";
import { sweepGraceRemindersLazily } from "@/lib/grace-reminders";
import { attachSnapshotInTransaction, purgeExpiredForProduct } from "@/lib/diagnostics/store";
import type { NormalizedSnapshot } from "@/lib/diagnostics/snapshot";
import type { Prisma } from "@/generated/prisma/client";
import { armAgentAlertTimer, sweepAgentAlertsLazily } from "@/lib/agent-alerts";
import { armEscalationTimer, sweepEscalationsLazily } from "@/lib/escalation";
import { MAX_TAG_NAME_LENGTH } from "@/lib/conversation-api";
import { failedOutboundWhere } from "@/lib/email/delivery";
import { prisma } from "@/lib/prisma";
import { allocateTicketNumber, formatTicketRef, parseTicketSearch } from "@/lib/ticket";
import { isServicePaused, REPLIES_PAUSED_MESSAGE } from "@/lib/service-pause";
import { notifyAllowanceInBackground } from "@/lib/usage-notifications";
import { enqueueWebhookEvents, kickWebhookDeliveries, sweepWebhooksLazily, type WebhookEvent } from "@/lib/webhooks/deliver";
import type { WorkspaceContext } from "@/lib/workspace";

export type ConversationStatus = "OPEN" | "PENDING" | "CLOSED";
export type ConversationChannel = "CHAT" | "EMAIL";
export type MessageKind = "CUSTOMER" | "AGENT" | "NOTE";

const MAX_BODY_LENGTH = 20_000;

/** Why a diagnostics snapshot was not stored (docs/design/diagnostics.md). */
export type CustomerMessageDiagnosticsOutcome =
  | { status: "attached" }
  | { status: "rejected"; reason: string };

export type ConversationListItem = {
  id: string;
  ticketNumber: number;
  status: ConversationStatus;
  channel: ConversationChannel;
  subject: string | null;
  lastMessageAt: Date;
  createdAt: Date;
  product: { id: string; name: string; primaryColor: string };
  contact: { id: string; email: string | null; name: string | null };
  preview: string | null;
  messageCount: number;
  tags: { id: string; name: string }[];
  /** The Conversation has an unsent draft reply or note (docs/design/draft-replies.md). */
  hasDraft: boolean;
};

/**
 * Create or update a Contact for a Workspace. Anonymous chat visitors start
 * without an email and can be enriched later (FR-CHAT-04).
 */
export async function upsertContact(input: {
  workspaceId: string;
  email?: string | null;
  name?: string | null;
}) {
  const email = input.email?.trim().toLowerCase() || null;
  const name = input.name?.trim() || null;

  if (!email) {
    return prisma.contact.create({ data: { workspaceId: input.workspaceId, name } });
  }
  return prisma.contact.upsert({
    where: { workspaceId_email: { workspaceId: input.workspaceId, email } },
    create: { workspaceId: input.workspaceId, email, name },
    update: {
      name: name ?? undefined,
      email,
    },
  });
}

export async function createConversation(input: {
  workspaceId: string;
  productId: string;
  contactId: string;
  channel: ConversationChannel;
  subject?: string | null;
}): Promise<
  | { ok: true; conversationId: string; ticketNumber: number }
  | { ok: false; error: string }
> {
  const product = await prisma.product.findFirst({
    where: {
      id: input.productId,
      workspaceId: input.workspaceId,
      archivedAt: null,
    },
    select: { id: true },
  });
  if (!product) {
    return { ok: false, error: "Product not found in this Workspace." };
  }

  const conversation = await prisma.$transaction(async (tx) =>
    tx.conversation.create({
      data: {
        workspaceId: input.workspaceId,
        ticketNumber: await allocateTicketNumber(tx, input.workspaceId),
        productId: input.productId,
        contactId: input.contactId,
        channel: input.channel,
        subject: input.subject?.trim() || null,
      },
    }),
  );
  // Hosted only, fire-and-forget: never blocks or fails intake (FR-USE-02).
  notifyAllowanceInBackground(input.workspaceId);
  return {
    ok: true,
    conversationId: conversation.id,
    ticketNumber: conversation.ticketNumber,
  };
}

/**
 * Create a Conversation and its first customer message in ONE interactive
 * transaction (issue #154 review): a failure between the two inserts must
 * not leave a permanent empty Conversation behind — one that usage metering
 * already counted (notifyAllowanceInBackground fires at creation) and that
 * shows in the inbox with no message. Side effects after the transaction
 * match createConversation + addCustomerMessage. Only for a first message:
 * no attachments, diagnostics or reopen semantics apply to a new row.
 */
export async function createConversationWithFirstMessage(input: {
  workspaceId: string;
  productId: string;
  contactId: string;
  channel: ConversationChannel;
  subject?: string | null;
  body: string;
  /**
   * Form key the caller authenticated with (issue #154): re-checked inside
   * the transaction so a rotation committed after the lookup still rejects
   * the in-flight request (no overlap window, KQ2).
   */
  formPublicKey?: string;
}): Promise<
  | { ok: true; conversationId: string; ticketNumber: number }
  | { ok: false; error: string; productGone?: true }
> {
  const body = input.body.trim();
  if (!body || body.length > MAX_BODY_LENGTH) {
    return { ok: false, error: "Message body is empty or too long." };
  }

  const outcome = await prisma.$transaction(async (tx) => {
    if (input.formPublicKey) {
      // Row lock, not just a predicate: a plain read can still see the old
      // key while a rotation commits before our inserts. FOR SHARE makes
      // rotation (an UPDATE of this row) wait for this transaction, or
      // makes us wait for it and then fail the key match (KQ2).
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM products
        WHERE id = ${input.productId}
          AND "workspaceId" = ${input.workspaceId}
          AND "archivedAt" IS NULL
          AND "formPublicKey" = ${input.formPublicKey}
        FOR SHARE`;
      if (locked.length === 0) return { ok: false as const };
    }
    const product = await tx.product.findFirst({
      where: {
        id: input.productId,
        workspaceId: input.workspaceId,
        archivedAt: null,
      },
      select: { escalationEnabled: true, escalationAfterMinutes: true },
    });
    if (!product) return { ok: false as const };

    const created = await tx.conversation.create({
      data: {
        workspaceId: input.workspaceId,
        ticketNumber: await allocateTicketNumber(tx, input.workspaceId),
        productId: input.productId,
        contactId: input.contactId,
        channel: input.channel,
        subject: input.subject?.trim() || null,
      },
    });
    const message = await tx.message.create({
      data: {
        conversationId: created.id,
        kind: "CUSTOMER",
        body,
        channel: input.channel,
      },
    });
    await tx.conversation.update({
      where: { id: created.id },
      data: { lastMessageAt: new Date() },
    });
    const webhooks = await enqueueWebhookEvents(tx, input.workspaceId, ["conversation.created", "message.received"], () =>
      customerMessageEvents({ conversation: { ...created, status: "OPEN" }, message, isFirst: true }),
    );
    return { ok: true as const, conversation: created, escalation: product, webhooks };
  });
  if (!outcome.ok) {
    return { ok: false, error: "Product not found in this Workspace.", productGone: true };
  }

  // Hosted only, fire-and-forget: never blocks or fails intake (FR-USE-02).
  notifyAllowanceInBackground(input.workspaceId);
  notifyConversationEvent({
    conversationId: outcome.conversation.id,
    workspaceId: input.workspaceId,
    kind: "message",
  });
  if (outcome.escalation.escalationEnabled) {
    armEscalationTimer(
      outcome.conversation.id,
      new Date(
        outcome.conversation.createdAt.getTime() +
          outcome.escalation.escalationAfterMinutes * 60_000,
      ),
    );
  }
  armAgentAlertTimer(outcome.conversation.id);
  // The kick sends this event's first attempts; the throttled sweep still runs
  // so retries a restart left without a timer are picked up.
  if (outcome.webhooks > 0) kickWebhookDeliveries();
  sweepWebhooksLazily();
  sweepEscalationsLazily();
  sweepAgentAlertsLazily();
  sweepAutoCloseLazily();
  sweepGraceRemindersLazily();
  return {
    ok: true,
    conversationId: outcome.conversation.id,
    ticketNumber: outcome.conversation.ticketNumber,
  };
}

async function loadConversationForWorkspace(workspaceId: string, conversationId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          primaryColor: true,
          escalationEnabled: true,
          escalationAfterMinutes: true,
        },
      },
      contact: true,
      tags: { include: { tag: true } },
    },
  });
}

/**
 * Webhook events for a customer message (docs/api-quickstart.md, step 12): every one is
 * `message.received`; the first of a Conversation is also
 * `conversation.created`. Ids and text only, never attachment URLs (AA12).
 */
function customerMessageEvents(input: {
  conversation: {
    id: string;
    ticketNumber: number;
    productId: string;
    contactId: string;
    status: string;
    channel: string;
    subject: string | null;
    createdAt: Date;
  };
  message: { id: string; body: string; channel: string | null; createdAt: Date };
  isFirst: boolean;
  attachments?: number;
}): WebhookEvent[] {
  const conversation = {
    id: input.conversation.id,
    ticket: formatTicketRef(input.conversation.ticketNumber),
    productId: input.conversation.productId,
    contactId: input.conversation.contactId,
    status: input.conversation.status,
    channel: input.conversation.channel,
    subject: input.conversation.subject,
    createdAt: input.conversation.createdAt.toISOString(),
  };
  const message = {
    id: input.message.id,
    body: input.message.body,
    channel: input.message.channel,
    attachmentCount: input.attachments ?? 0,
    createdAt: input.message.createdAt.toISOString(),
  };
  const conversationId = input.conversation.id;
  const received: WebhookEvent = { type: "message.received", data: { conversation, message }, conversationId };
  return input.isFirst ? [{ type: "conversation.created", data: { conversation, message }, conversationId }, received] : [received];
}

export type CustomerMessageSource =
  | { kind: "visitor"; visitorId: string }
  | { kind: "email"; fromEmail: string };

/** Append a customer-side message; the Conversation is left OPEN (reopens Pending and Closed ones, FR-INBOX-02). */
export async function addCustomerMessage(input: {
  workspaceId: string;
  conversationId: string;
  body: string;
  source: CustomerMessageSource;
  attachmentIds?: string[];
  diagnostics?: NormalizedSnapshot;
  /**
   * Runs inside the message transaction so callers can commit a marker
   * atomically with the Message insert (e.g. the inbound delivery
   * completion marker, issue #102): the marker and the message either
   * commit together or not at all.
   */
  inTransaction?: (tx: Prisma.TransactionClient, messageId: string) => Promise<void>;
}): Promise<
  | { ok: true; diagnostics?: CustomerMessageDiagnosticsOutcome }
  | { ok: false; error: string }
> {
  const body = input.body.trim();
  if (!body || body.length > MAX_BODY_LENGTH) {
    return { ok: false, error: "Message body is empty or too long." };
  }
  const conversation = await loadConversationForWorkspace(input.workspaceId, input.conversationId);
  if (!conversation) return { ok: false, error: "Conversation not found." };

  let diagnostics: CustomerMessageDiagnosticsOutcome | undefined;
  let webhooks = 0;
  await prisma.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        conversationId: conversation.id,
        kind: "CUSTOMER",
        body,
        // The source is the channel (issue #128): widget visitors write
        // CHAT, inbound mail writes EMAIL.
        channel: input.source.kind === "email" ? "EMAIL" : "CHAT",
      },
    });
    let linkedAttachments = 0;
    if (input.attachmentIds && input.attachmentIds.length > 0) {
      // Inside the transaction (issue #102 follow-up): the message, its
      // attachment links and the caller's marker commit together — a crash
      // can no longer leave a completed message with unlinked attachments.
      linkedAttachments = await linkAttachmentToMessage({
        workspaceId: input.workspaceId,
        attachmentIds: input.attachmentIds,
        conversationId: conversation.id,
        messageId: message.id,
        tx,
      });
    }
    if (input.inTransaction) {
      await input.inTransaction(tx, message.id);
    }
    const snapshot = input.diagnostics;
    if (snapshot) {
      // Same transaction as the Message it belongs to; the per-Conversation
      // cap can still reject (limit) without failing the message.
      const attach = await attachSnapshotInTransaction(tx, {
        snapshot,
        messageId: message.id,
        conversationId: conversation.id,
        productId: conversation.productId,
        workspaceId: input.workspaceId,
      });
      diagnostics = attach.attached
        ? { status: "attached" }
        : { status: "rejected", reason: attach.reason };
    }
    await tx.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        status: "OPEN",
        closedAt: conversation.status === "CLOSED" ? null : undefined,
      },
    });
    webhooks = await enqueueWebhookEvents(tx, input.workspaceId, ["conversation.created", "message.received"], async () => {
      // Inbound email creates its Conversation first and adds the first message here.
      const earlier = await tx.message.count({ where: { conversationId: conversation.id, kind: "CUSTOMER", id: { not: message.id } } });
      return customerMessageEvents({ conversation: { ...conversation, status: "OPEN" }, message, isFirst: earlier === 0, attachments: linkedAttachments });
    });
  });
  notifyConversationEvent({
    conversationId: conversation.id,
    workspaceId: conversation.workspaceId,
    kind: "message",
  });
  if (!conversation.firstAgentReplyAt && conversation.product.escalationEnabled) {
    armEscalationTimer(
      conversation.id,
      new Date(conversation.createdAt.getTime() + conversation.product.escalationAfterMinutes * 60_000),
    );
  }
  armAgentAlertTimer(conversation.id);
  if (webhooks > 0) kickWebhookDeliveries();
  sweepWebhooksLazily();
  sweepEscalationsLazily();
  sweepAgentAlertsLazily();
  sweepAutoCloseLazily();
  sweepGraceRemindersLazily();
  if (diagnostics?.status === "attached") {
    // Bounded purge, outside the message transaction (see store.ts): a
    // purge failure must never roll back the visitor's message, but it is
    // surfaced, not swallowed.
    await purgeExpiredForProduct(conversation.productId).catch((error: unknown) => {
      console.warn(
        `[diagnostics] purge failed product=${conversation.productId}:`,
        error instanceof Error ? error.message : error,
      );
    });
  }
  return { ok: true, ...(diagnostics ? { diagnostics } : {}) };
}

export const ATTACHMENT_UNAVAILABLE_MESSAGE = "An attachment is unavailable.";

class AttachmentUnavailableError extends Error {}

/** Who wrote an agent message: a signed-in agent, or an API token (docs/agent-api-plan.md, slice 1d). */
export type MessageActor = { workspace: Pick<WorkspaceContext["workspace"], "id"> } &
  ({ user: Pick<WorkspaceContext["user"], "id"> } | { token: { id: string } });

/** Agent reply (agents + admins, or an API token). Sets status PENDING awaiting the customer. */
export async function addAgentMessage(input: {
  ctx: MessageActor;
  conversationId: string;
  body: string;
  kind?: "AGENT" | "NOTE";
  attachmentIds?: string[];
  /** The composer sent its draft (docs/design/draft-replies.md): delete it with the send. */
  clearDraft?: boolean;
}): Promise<{ ok: true; messageId: string; draftClearedAt?: string } | { ok: false; error: string }> {
  const body = input.body.trim();
  if (!body || body.length > MAX_BODY_LENGTH) {
    return { ok: false, error: "Message body is empty or too long." };
  }
  const kind = input.kind ?? "AGENT";
  const conversation = await loadConversationForWorkspace(
    input.ctx.workspace.id,
    input.conversationId,
  );
  if (!conversation) return { ok: false, error: "Conversation not found." };
  // Free plan cutoff: replies pause, internal notes keep working.
  if (kind === "AGENT" && (await isServicePaused(conversation.workspaceId))) {
    return { ok: false, error: REPLIES_PAUSED_MESSAGE };
  }

  // Taken just before the draft is deleted (clearDraft): every draft the
  // delete removed is older than this, every draft written after it is newer.
  let draftClearedAt: string | undefined;
  const messageId = await prisma.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: {
        conversationId: conversation.id,
        kind,
        body,
        agentUserId: "user" in input.ctx ? input.ctx.user.id : null,
        authorTokenId: "token" in input.ctx ? input.ctx.token.id : null,
        // No channel at insert (issue #128): an AGENT reply's channel is
        // wherever reply routing actually delivers it, decided after the
        // message is durable (deliverAgentReplyIfRouted). Until then — and
        // forever for NOTEs — the channel stays unknown/NULL.
        channel: null,
      },
    });
    // Link in the same transaction: an attachment that was claimed or removed
    // since the caller looked must fail the send, not vanish from it.
    const wanted = [...new Set(input.attachmentIds ?? [])];
    if (wanted.length > 0) {
      const linked = await linkAttachmentToMessage({
        workspaceId: input.ctx.workspace.id,
        attachmentIds: wanted,
        conversationId: conversation.id,
        messageId: message.id,
        tx,
      });
      if (linked !== wanted.length) throw new AttachmentUnavailableError();
    }
    if (input.clearDraft) {
      draftClearedAt = new Date().toISOString();
      const { count } = await tx.conversationDraft.deleteMany({ where: { conversationId: conversation.id } });
      // A Note skips the Conversation update below, so touch updatedAt here:
      // other app processes' inbox streams notice the cleared draft by it.
      if (count > 0 && kind === "NOTE") {
        await tx.conversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
      }
    }
    return message.id;
  }).catch((error: unknown) => {
    if (error instanceof AttachmentUnavailableError) return null;
    throw error;
  });
  if (messageId === null) return { ok: false, error: ATTACHMENT_UNAVAILABLE_MESSAGE };
  if (kind === "AGENT") {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        status: "PENDING",
        closedAt: null,
        firstAgentReplyAt: conversation.firstAgentReplyAt ?? new Date(),
      },
    });
  }
  notifyConversationEvent({
    conversationId: conversation.id,
    workspaceId: conversation.workspaceId,
    kind: "message",
  });
  return { ok: true, messageId, draftClearedAt };
}

export async function setConversationStatus(input: {
  ctx: WorkspaceContext;
  conversationId: string;
  status: ConversationStatus;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const conversation = await loadConversationForWorkspace(
    input.ctx.workspace.id,
    input.conversationId,
  );
  if (!conversation) return { ok: false, error: "Conversation not found." };

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      status: input.status,
      closedAt: input.status === "CLOSED" ? new Date() : null,
    },
  });
  notifyConversationEvent({
    conversationId: conversation.id,
    workspaceId: conversation.workspaceId,
    kind: "status",
  });
  return { ok: true };
}

const normalizeTagName = (name: string) => name.trim().toLowerCase().slice(0, MAX_TAG_NAME_LENGTH);

export type ConversationUpdate = { status?: ConversationStatus; addTags?: string[]; removeTags?: string[] };

/**
 * Status and tag changes in one transaction (Workspace API `updateConversation`):
 * all of them apply or none do. Same rules as the dashboard's three separate
 * actions: a status change sets or clears `closedAt`, adding a tag creates it
 * on first use and is a no-op when already present, removing a tag that is not
 * on the Conversation is a no-op.
 */
export async function updateConversation(input: {
  workspaceId: string;
  conversationId: string;
  changes: ConversationUpdate;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const add = [...new Set((input.changes.addTags ?? []).map(normalizeTagName))];
  const remove = [...new Set((input.changes.removeTags ?? []).map(normalizeTagName))];
  if (add.includes("") || remove.includes("")) return { ok: false, error: "Tag names must not be empty." };
  if (add.some((name) => remove.includes(name))) {
    return { ok: false, error: "A tag cannot be in both addTags and removeTags." };
  }
  const conversation = await loadConversationForWorkspace(input.workspaceId, input.conversationId);
  if (!conversation) return { ok: false, error: "Conversation not found." };

  await prisma.$transaction(async (tx) => {
    if (input.changes.status !== undefined) {
      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          status: input.changes.status,
          closedAt: input.changes.status === "CLOSED" ? new Date() : null,
        },
      });
    }
    for (const name of add) {
      const tag = await tx.tag.upsert({
        where: { workspaceId_name: { workspaceId: input.workspaceId, name } },
        create: { workspaceId: input.workspaceId, name },
        update: {},
      });
      await tx.conversationTag.upsert({
        where: { conversationId_tagId: { conversationId: conversation.id, tagId: tag.id } },
        create: { conversationId: conversation.id, tagId: tag.id },
        update: {},
      });
    }
    if (remove.length > 0) {
      await tx.conversationTag.deleteMany({
        where: { conversationId: conversation.id, tag: { workspaceId: input.workspaceId, name: { in: remove } } },
      });
    }
  });
  if (input.changes.status !== undefined) {
    notifyConversationEvent({
      conversationId: conversation.id,
      workspaceId: conversation.workspaceId,
      kind: "status",
    });
  }
  return { ok: true };
}

/**
 * Delete a Conversation for good (FR-SEC-02, D6: Admins and
 * `conversations:delete` tokens; callers check the role). Messages, tags,
 * read receipts and diagnostics cascade; attachment rows go in the same
 * transaction and their files right after it. Email ledger rows keep only
 * their provider ids, so a retried inbound webhook still deduplicates instead
 * of recreating the thread, but no address or subject survives. A Contact
 * left with no Conversation is deleted too, so no personal data is orphaned,
 * unless it is blocked: then its email is what keeps the block in force.
 * The ticket number is never handed out again (FR-INBOX-06).
 */
export async function deleteConversation(input: {
  workspaceId: string;
  conversationId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, workspaceId: input.workspaceId },
    select: { id: true, contactId: true },
  });
  if (!conversation) return { ok: false, error: "Conversation not found." };

  const storageKeys = await prisma.$transaction(async (tx) => {
    const attachments = await tx.attachment.findMany({
      where: {
        workspaceId: input.workspaceId,
        OR: [{ conversationId: conversation.id }, { message: { conversationId: conversation.id } }],
      },
      select: { id: true, storageKey: true },
    });
    await tx.attachment.deleteMany({ where: { id: { in: attachments.map((a) => a.id) } } });
    await tx.emailDelivery.updateMany({
      where: { workspaceId: input.workspaceId, conversationId: conversation.id },
      data: { conversationId: null, fromAddress: null, toAddress: null, subject: null, reason: null },
    });
    const removed = await tx.conversation.deleteMany({
      where: { id: conversation.id, workspaceId: input.workspaceId },
    });
    if (removed.count === 0) return null;
    await tx.contact.deleteMany({
      // A blocked Contact stays, or deleting the spam would lift the block.
      where: { id: conversation.contactId, workspaceId: input.workspaceId, blockedAt: null, conversations: { none: {} } },
    });
    return attachments.map((a) => a.storageKey);
  });
  if (storageKeys === null) return { ok: false, error: "Conversation not found." };

  // After commit: a failed file delete leaves an unreferenced file, never a
  // row pointing at nothing. Logged by key only, so it can be cleaned up.
  const storage = getAttachmentStorage();
  for (const key of storageKeys) {
    await storage.delete(key).catch((error: unknown) => {
      console.warn(
        `[attachments] file delete failed key=${key}:`,
        error instanceof Error ? error.message : error,
      );
    });
  }
  notifyConversationEvent({ conversationId: conversation.id, workspaceId: input.workspaceId, kind: "status" });
  return { ok: true };
}

/**
 * OPEN Conversations in a Workspace, ignoring any inbox Product filter.
 * This is the signed-in page-title prefix (FR-INBOX-04), not a per-agent count.
 */
export async function countOpenConversations(workspaceId: string): Promise<number> {
  return prisma.conversation.count({ where: { workspaceId, status: "OPEN" } });
}

export type ListConversationsInput = {
  workspaceId: string;
  status?: ConversationStatus | "ALL";
  productId?: string;
  search?: string;
  limit?: number;
  cursor?: string | null;
};

export async function listConversations(
  input: ListConversationsInput,
): Promise<{ items: ConversationListItem[]; nextCursor: string | null }> {
  sweepEscalationsLazily(); // inbox loads keep the escalation sweep warm
  sweepAutoCloseLazily();
  sweepGraceRemindersLazily();
  const limit = Math.min(input.limit ?? 50, 100);
  const search = input.search?.trim();
  const ticketNumber = search ? parseTicketSearch(search) : null;

  const position = input.cursor ? parseInboxCursor(input.cursor) : null;
  const where = {
    workspaceId: input.workspaceId,
    // Keyset, not a row cursor: a new message moves a row later, and a row
    // cursor would resume from its new position and skip the rows between.
    ...(position
      ? {
          AND: [
            {
              OR: [
                { lastMessageAt: { gt: position.lastMessageAt } },
                { lastMessageAt: position.lastMessageAt, id: { gt: position.id } },
              ],
            },
          ],
        }
      : {}),
    ...(input.status && input.status !== "ALL" ? { status: input.status } : {}),
    ...(input.productId ? { productId: input.productId } : {}),
    ...(search
      ? {
          OR: [
            { subject: { contains: search, mode: "insensitive" as const } },
            ...(ticketNumber !== null ? [{ ticketNumber }] : []),
            { contact: { email: { contains: search, mode: "insensitive" as const } } },
            { contact: { name: { contains: search, mode: "insensitive" as const } } },
            {
              messages: {
                some: { body: { contains: search, mode: "insensitive" as const } },
              },
            },
          ],
        }
      : {}),
  };

  const rows = await prisma.conversation.findMany({
    where,
    // Oldest last message first on every tab (OQ1): the row times read
    // top-down in order and the longest-waiting thread leads; a new message
    // moves its row to the bottom. The id tiebreak keeps the cursor
    // pagination deterministic when lastMessageAt ties.
    orderBy: [{ lastMessageAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    include: {
      product: { select: { id: true, name: true, primaryColor: true } },
      contact: { select: { id: true, email: true, name: true } },
      tags: { include: { tag: { select: { id: true, name: true } } } },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        where: { kind: { in: ["CUSTOMER", "AGENT"] as MessageKind[] } },
        select: { body: true },
      },
      _count: { select: { messages: { where: { kind: { not: "NOTE" as MessageKind } } } } },
      // Primary-key lookup per row: the list's "Draft" marker.
      draft: { select: { kind: true } },
    },
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: page.map((row) => ({
      id: row.id,
      ticketNumber: row.ticketNumber,
      status: row.status,
      channel: row.channel,
      subject: row.subject,
      lastMessageAt: row.lastMessageAt,
      createdAt: row.createdAt,
      product: row.product,
      contact: row.contact,
      preview: row.messages[0]?.body.slice(0, 140) ?? null,
      messageCount: row._count.messages,
      tags: row.tags.map((t) => t.tag),
      hasDraft: row.draft !== null,
    })),
    nextCursor: hasMore ? inboxCursor(page[page.length - 1]) : null,
  };
}

/** The dashboard list's cursor: the sort keys of the last row shown. */
function inboxCursor(row: { lastMessageAt: Date; id: string }) {
  return `${row.lastMessageAt.toISOString()}_${row.id}`;
}

/** `null` for a malformed (or pre-keyset) cursor, which then reads page one. */
function parseInboxCursor(cursor: string): { lastMessageAt: Date; id: string } | null {
  const split = cursor.indexOf("_");
  if (split < 1) return null;
  const lastMessageAt = new Date(cursor.slice(0, split));
  const id = cursor.slice(split + 1);
  if (Number.isNaN(lastMessageAt.getTime()) || !id) return null;
  return { lastMessageAt, id };
}

export async function getConversationDetail(input: {
  workspaceId: string;
  conversationId: string;
}) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, workspaceId: input.workspaceId },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          primaryColor: true,
          archivedAt: true,
          diagnosticsEnabledAt: true,
        },
      },
      contact: true,
      tags: { include: { tag: true } },
      chatVisitors: {
        orderBy: { lastSeenAt: "desc" },
        take: 1,
        select: { devContext: true, externalUserId: true, email: true, identityVerifiedAt: true },
      },
      messages: {
        orderBy: { createdAt: "asc" },
        include: {
          author: { select: { id: true, name: true } },
          authorToken: { select: { id: true, name: true } },
          attachments: {
            select: { id: true, filename: true, contentType: true, size: true },
          },
        },
      },
    },
  });
  if (!conversation) return null;
  return conversation;
}

/** Failed outbound deliveries for a conversation (FR-EMAIL-03 visibility). */
export async function countFailedOutboundDeliveries(conversationId: string): Promise<number> {
  return prisma.emailDelivery.count({
    where: { conversationId, ...failedOutboundWhere() },
  });
}

// --- Tags -------------------------------------------------------------------

export async function listTags(workspaceId: string) {
  return prisma.tag.findMany({
    where: { workspaceId },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

export async function ensureTag(input: {
  ctx: WorkspaceContext;
  name: string;
}): Promise<{ ok: true; tagId: string } | { ok: false; error: string }> {
  const name = normalizeTagName(input.name);
  if (!name) return { ok: false, error: "Tag name is required." };
  const tag = await prisma.tag.upsert({
    where: { workspaceId_name: { workspaceId: input.ctx.workspace.id, name } },
    create: { workspaceId: input.ctx.workspace.id, name },
    update: {},
  });
  return { ok: true, tagId: tag.id };
}

export async function tagConversation(input: {
  ctx: WorkspaceContext;
  conversationId: string;
  name: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const ensured = await ensureTag({ ctx: input.ctx, name: input.name });
  if (!ensured.ok) return ensured;

  const conversation = await loadConversationForWorkspace(
    input.ctx.workspace.id,
    input.conversationId,
  );
  if (!conversation) return { ok: false, error: "Conversation not found." };

  try {
    await prisma.conversationTag.create({
      data: { conversationId: conversation.id, tagId: ensured.tagId },
    });
  } catch {
    // already tagged — treat as success
  }
  return { ok: true };
}

export async function untagConversation(input: {
  ctx: WorkspaceContext;
  conversationId: string;
  tagId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const conversation = await loadConversationForWorkspace(
    input.ctx.workspace.id,
    input.conversationId,
  );
  if (!conversation) return { ok: false, error: "Conversation not found." };

  const removed = await prisma.conversationTag.deleteMany({
    where: { conversationId: conversation.id, tagId: input.tagId },
  });
  if (removed.count === 0) return { ok: false, error: "Tag not on this conversation." };
  return { ok: true };
}

// --- Contacts ----------------------------------------------------------------

/**
 * Block or unblock a sender (spam control). Blocking marks the Contact and
 * every widget visitor that wrote in one of its Conversations; from then on
 * their email, form and widget messages are dropped silently (no bounce, no
 * error), see `isEmailBlocked` and `isVisitorBlocked`. Idempotent: blocking
 * twice keeps the first time.
 */
export async function setContactBlocked(input: {
  workspaceId: string;
  contactId: string;
  blocked: boolean;
}): Promise<{ ok: true; deleted?: true } | { ok: false; error: string }> {
  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, workspaceId: input.workspaceId },
    select: { id: true, blockedAt: true },
  });
  if (!contact) return { ok: false, error: "Contact not found." };
  const blockedAt = input.blocked ? (contact.blockedAt ?? new Date()) : null;
  await prisma.$transaction([
    prisma.contact.updateMany({
      where: { id: contact.id, workspaceId: input.workspaceId },
      data: { blockedAt },
    }),
    // By Conversation, and by the recorded Contact for visitors whose
    // Conversation was deleted after the block (conversationId is null).
    prisma.chatVisitor.updateMany({
      where: {
        product: { workspaceId: input.workspaceId },
        OR: [
          { conversation: { contactId: contact.id, workspaceId: input.workspaceId } },
          { blockedContactId: contact.id },
        ],
      },
      data: { blockedAt, blockedContactId: input.blocked ? contact.id : null },
    }),
  ]);
  if (!input.blocked) {
    // The block was all that kept a Contact whose Conversations were
    // deleted meanwhile; without it, the usual cleanup applies (FR-SEC-02).
    const removed = await prisma.contact.deleteMany({
      where: { id: contact.id, workspaceId: input.workspaceId, blockedAt: null, conversations: { none: {} } },
    });
    if (removed.count > 0) return { ok: true, deleted: true };
  }
  return { ok: true };
}

/** True when a blocked Contact of this Workspace has one of these addresses. */
export async function isEmailBlocked(workspaceId: string, emails: Array<string | null | undefined>): Promise<boolean> {
  const list = [...new Set(emails.map((e) => e?.trim().toLowerCase()).filter((e): e is string => Boolean(e)))];
  if (list.length === 0) return false;
  const hit = await prisma.contact.findFirst({
    where: { workspaceId, email: { in: list }, blockedAt: { not: null } },
    select: { id: true },
  });
  return hit !== null;
}

/**
 * A widget visitor is blocked when its own row is (this survives deleting
 * the Conversation), when its Conversation's Contact is, or when the email
 * it gave belongs to a blocked Contact.
 */
export async function isVisitorBlocked(input: {
  workspaceId: string;
  visitorId: string;
  email: string | null;
  conversationId: string | null;
}): Promise<boolean> {
  const visitor = await prisma.chatVisitor.findFirst({
    where: { id: input.visitorId, product: { workspaceId: input.workspaceId } },
    select: { blockedAt: true },
  });
  if (visitor?.blockedAt) return true;
  if (input.conversationId) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: input.conversationId, workspaceId: input.workspaceId },
      select: { contact: { select: { blockedAt: true } } },
    });
    if (conversation?.contact.blockedAt) return true;
  }
  return isEmailBlocked(input.workspaceId, [input.email]);
}

export async function listContacts(workspaceId: string) {
  return prisma.contact.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
    select: { id: true, email: true, name: true, createdAt: true },
  });
}
