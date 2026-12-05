import { prisma } from "@/lib/prisma";

/**
 * Draft replies (docs/design/draft-replies.md): one shared, unsent reply or
 * note per Conversation. The dashboard composer autosaves it while an agent
 * types and the send that uses it deletes it; an API token (an AI agent) can
 * write one for a human to review and send.
 */

/** Same cap as a sent reply or note, so every draft can be sent as written. */
export const MAX_DRAFT_BODY = 20_000;

export type DraftKind = "AGENT" | "NOTE";

export type DraftAuthor = { userId: string } | { tokenId: string };

export type DraftView = {
  kind: DraftKind;
  body: string;
  updatedAt: Date;
  /** Who last wrote it: a member's name, or "<token name> (API)". */
  authorName: string | null;
  byToken: boolean;
};

export const draftSelect = {
  kind: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  authorUser: { select: { id: true, name: true } },
  authorToken: { select: { id: true, name: true } },
} as const;

type DraftRow = {
  kind: "CUSTOMER" | "AGENT" | "NOTE";
  body: string;
  updatedAt: Date;
  authorUser: { name: string | null } | null;
  authorToken: { name: string } | null;
};

export function toDraftView(row: DraftRow): DraftView {
  return {
    kind: row.kind === "NOTE" ? "NOTE" : "AGENT",
    body: row.body,
    updatedAt: row.updatedAt,
    authorName: row.authorToken ? `${row.authorToken.name} (API)` : (row.authorUser?.name ?? null),
    byToken: row.authorToken !== null,
  };
}

/**
 * The Conversation's draft for the dashboard composer, or null. A separate
 * primary-key read so the widget's thread reads (which share
 * getConversationDetail) never pay for it. Scoped to the Workspace.
 */
export async function getDraftView(workspaceId: string, conversationId: string): Promise<DraftView | null> {
  const row = await prisma.conversationDraft.findFirst({
    where: { conversationId, conversation: { workspaceId } },
    select: draftSelect,
  });
  return row ? toDraftView(row) : null;
}

/**
 * Store the Conversation's draft, replacing any earlier one. A blank body
 * deletes it instead (the agent cleared the composer). The Conversation must
 * belong to the Workspace; a foreign or unknown id is "not found".
 *
 * Emits no conversation event, unlike an API write: the typing agent's own
 * tab already knows, and an event per pause in typing would make every open
 * dashboard refetch its list.
 */
export async function saveDraft(input: {
  workspaceId: string;
  conversationId: string;
  kind: DraftKind;
  body: string;
  author: DraftAuthor;
}): Promise<{ ok: true; saved: boolean; updatedAt: Date | null } | { ok: false; error: string }> {
  if (input.body.length > MAX_DRAFT_BODY) return { ok: false, error: "Draft is too long." };
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, workspaceId: input.workspaceId },
    select: { id: true },
  });
  if (!conversation) return { ok: false, error: "Conversation not found." };

  const author =
    "userId" in input.author
      ? { authorUserId: input.author.userId, authorTokenId: null }
      : { authorUserId: null, authorTokenId: input.author.tokenId };
  if (input.body.trim() === "") {
    await prisma.conversationDraft.deleteMany({ where: { conversationId: conversation.id } });
    return { ok: true, saved: false, updatedAt: null };
  }
  const data = { kind: input.kind, body: input.body, ...author };
  const draft = await prisma.conversationDraft.upsert({
    where: { conversationId: conversation.id },
    create: { conversationId: conversation.id, ...data },
    update: data,
    select: { updatedAt: true },
  });
  return { ok: true, saved: true, updatedAt: draft.updatedAt };
}
