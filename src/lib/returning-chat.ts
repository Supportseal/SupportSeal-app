import { prisma } from "@/lib/prisma";

/**
 * Returning chat visitors (FR-CHAT-06): a widget visitor whose identify()
 * login is verified (FR-CTX-03) and who has no Conversation of their own
 * yet continues the chat Conversation that another verified visitor with the
 * same user id had in the same Product, when its last message is at most
 * this many days old. Customers who switch device or browser, or whose
 * widget storage was cleared, keep one thread instead of starting over.
 *
 * Only a verified login counts (maintainer decision, 2026-12-05): an email
 * typed into the widget or passed to identify() is unproven, and joining on
 * it would show the earlier thread to whoever typed the address.
 */
export const RETURNING_CHAT_WINDOW_DAYS = 14;
const WINDOW_MS = RETURNING_CHAT_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/**
 * The Conversation a verified returning visitor should continue, or null.
 * Scoped to the visitor's own Product (and so its Workspace), chat only,
 * never a blocked Contact's thread, newest activity first.
 */
export async function findReturningChat(input: {
  workspaceId: string;
  productId: string;
  visitorId: string;
  now?: Date;
}): Promise<string | null> {
  const visitor = await prisma.chatVisitor.findFirst({
    where: { id: input.visitorId, productId: input.productId },
    select: { externalUserId: true, identityVerifiedAt: true, blockedAt: true },
  });
  if (!visitor?.externalUserId || !visitor.identityVerifiedAt || visitor.blockedAt) return null;
  const cutoff = new Date((input.now ?? new Date()).getTime() - WINDOW_MS);
  const conversation = await prisma.conversation.findFirst({
    where: {
      workspaceId: input.workspaceId,
      productId: input.productId,
      channel: "CHAT",
      lastMessageAt: { gte: cutoff },
      contact: { blockedAt: null },
      chatVisitors: {
        some: {
          productId: input.productId,
          externalUserId: visitor.externalUserId,
          identityVerifiedAt: { not: null },
          id: { not: input.visitorId },
        },
        // A blocked visitor's thread is never handed to anyone else.
        none: { blockedAt: { not: null } },
      },
    },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  return conversation?.id ?? null;
}

/**
 * Attach a verified returning visitor that has no Conversation yet to its
 * recent chat. Conditional on conversationId still being null, so a
 * concurrent first send cannot be overwritten. Returns the joined
 * Conversation id, or null when nothing was joined.
 */
export async function joinReturningChat(input: {
  workspaceId: string;
  productId: string;
  visitorId: string;
  now?: Date;
}): Promise<string | null> {
  const conversationId = await findReturningChat(input);
  if (!conversationId) return null;
  const joined = await prisma.chatVisitor.updateMany({
    where: { id: input.visitorId, productId: input.productId, conversationId: null },
    data: { conversationId },
  });
  return joined.count === 1 ? conversationId : null;
}
