-- Activation funnel dates (issue #65, docs/analytics.md). Nullable and set
-- once by the app; existing Workspaces are backfilled where the data allows.
ALTER TABLE "workspaces" ADD COLUMN "widgetFirstSeenAt" TIMESTAMP(3);
ALTER TABLE "workspaces" ADD COLUMN "firstConversationAt" TIMESTAMP(3);
ALTER TABLE "workspaces" ADD COLUMN "checkoutStartedAt" TIMESTAMP(3);
ALTER TABLE "workspaces" ADD COLUMN "subscribedAt" TIMESTAMP(3);

-- Earliest Conversation still stored (deleted ones are gone, so this can be
-- later than the real first one).
UPDATE "workspaces" w
SET "firstConversationAt" = c.first_at
FROM (
  SELECT "workspaceId", MIN("createdAt") AS first_at
  FROM "conversations"
  GROUP BY "workspaceId"
) c
WHERE c."workspaceId" = w.id;

-- Install signals keep only the latest load per host, so the oldest one is
-- an upper bound for the first load.
UPDATE "workspaces" w
SET "widgetFirstSeenAt" = s.first_at
FROM (
  SELECT p."workspaceId", MIN(s."lastSeenAt") AS first_at
  FROM "widget_host_signals" s
  JOIN "products" p ON p.id = s."productId"
  WHERE s."outcome" = 'LOADED'
  GROUP BY p."workspaceId"
) s
WHERE s."workspaceId" = w.id;
