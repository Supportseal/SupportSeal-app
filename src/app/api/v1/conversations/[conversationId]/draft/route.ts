import { PRIVATE_NO_STORE, apiError } from "@/lib/api-errors";
import { v1Route } from "@/lib/api/v1-route";
import { draftBody, serializeDraft } from "@/lib/conversation-api";
import { notifyConversationEvent } from "@/lib/events";
import { parseBody } from "@/lib/product-api";

export const dynamic = "force-dynamic";

const draftSelect = {
  conversationId: true,
  kind: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  authorUser: { select: { id: true, name: true } },
  authorToken: { select: { id: true, name: true } },
} as const;

/**
 * The Conversation's draft reply or note (docs/design/draft-replies.md): the
 * text waiting in the dashboard composer. One shared draft per Conversation;
 * a Conversation without one answers 404 `not_found` with its own message.
 */
export const GET = v1Route<{ conversationId: string }>(
  { operationId: "getDraft", scope: "conversations:read" },
  async ({ db, params }) => {
    const conversation = await db.conversation.findUniqueOrThrow({ where: { id: params.conversationId }, select: { id: true } });
    const draft = await db.conversationDraft.findUnique({ where: { conversationId: conversation.id }, select: draftSelect });
    if (!draft) return apiError("not_found", "This Conversation has no draft.");
    return Response.json(serializeDraft(draft), { headers: PRIVATE_NO_STORE });
  },
);

/**
 * Write the draft, replacing any earlier one, so a human can review it in
 * the dashboard and send it (FR-API parity with the composer's autosave).
 * Nothing reaches the customer. The token becomes the draft's author.
 */
export const PUT = v1Route<{ conversationId: string }>(
  { operationId: "putDraft", scope: "conversations:write" },
  async ({ request, scope, db, params, auditResource }) => {
    const parsed = await parseBody(request, draftBody);
    if (!parsed.ok) return parsed.response;
    const conversation = await db.conversation.findUniqueOrThrow({ where: { id: params.conversationId }, select: { id: true } });
    auditResource("conversation", conversation.id);
    const data = {
      kind: parsed.body.kind === "note" ? ("NOTE" as const) : ("AGENT" as const),
      body: parsed.body.body,
      authorUserId: null,
      authorTokenId: scope.tokenId,
    };
    // A draft write counts as a change to the Conversation: `updatedAfter`
    // finds it, and dashboards served by another app process see it (their
    // stream's database tick compares updatedAt; this event never reaches
    // them). Both commit together, so neither can land without the other.
    const draft = await db.$transaction(async (tx) => {
      const saved = await tx.conversationDraft.upsert({
        where: { conversationId: conversation.id },
        create: { conversationId: conversation.id, ...data },
        update: data,
        select: draftSelect,
      });
      await tx.conversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
      return saved;
    });
    // Open inboxes refetch: the list shows the Draft marker, an open
    // composer without unsaved edits shows the new text.
    notifyConversationEvent({ conversationId: conversation.id, workspaceId: scope.workspaceId, kind: "draft" });
    return Response.json(serializeDraft(draft), { headers: PRIVATE_NO_STORE });
  },
);

/** Discard the draft. Answers 204 whether or not there was one; an unknown Conversation is 404. */
export const DELETE = v1Route<{ conversationId: string }>(
  { operationId: "deleteDraft", scope: "conversations:write" },
  async ({ scope, db, params, auditResource }) => {
    const conversation = await db.conversation.findUniqueOrThrow({ where: { id: params.conversationId }, select: { id: true } });
    auditResource("conversation", conversation.id);
    const count = await db.$transaction(async (tx) => {
      const deleted = await tx.conversationDraft.deleteMany({ where: { conversationId: conversation.id } });
      if (deleted.count > 0) {
        await tx.conversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
      }
      return deleted.count;
    });
    if (count > 0) {
      notifyConversationEvent({ conversationId: conversation.id, workspaceId: scope.workspaceId, kind: "draft" });
    }
    return new Response(null, { status: 204, headers: PRIVATE_NO_STORE });
  },
);
