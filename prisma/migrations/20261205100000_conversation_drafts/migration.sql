-- Draft replies (docs/design/draft-replies.md): one shared, autosaved draft
-- per Conversation, written by a member or an API token.
CREATE TABLE "conversation_drafts" (
    "conversationId" TEXT NOT NULL,
    "kind" "MessageKind" NOT NULL,
    "body" TEXT NOT NULL,
    "authorUserId" TEXT,
    "authorTokenId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversation_drafts_pkey" PRIMARY KEY ("conversationId")
);

ALTER TABLE "conversation_drafts" ADD CONSTRAINT "conversation_drafts_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "conversation_drafts" ADD CONSTRAINT "conversation_drafts_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "conversation_drafts" ADD CONSTRAINT "conversation_drafts_authorTokenId_fkey" FOREIGN KEY ("authorTokenId") REFERENCES "api_tokens"("id") ON DELETE SET NULL ON UPDATE CASCADE;
