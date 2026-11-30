-- Opening a Conversation reads its latest visitor (by lastSeenAt), and a
-- Conversation delete SET NULLs its visitors. Both scanned all of
-- chat_visitors, the largest table, since conversationId had no index.
CREATE INDEX "chat_visitors_conversationId_lastSeenAt_idx" ON "chat_visitors"("conversationId", "lastSeenAt");
