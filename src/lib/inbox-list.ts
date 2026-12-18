import { listConversations, type ConversationListItem } from "@/lib/conversations";
import { prisma } from "@/lib/prisma";

const STATUSES = ["OPEN", "PENDING", "CLOSED"] as const;

export type InboxListPage = {
  items: ConversationListItem[];
  nextCursor: string | null;
  statusCounts: Record<string, number>;
};

/**
 * One page of the inbox list plus the per-status tab counts, scoped to the
 * caller's Workspace. Shared by `GET /api/inbox` and the inbox layout, which
 * renders the first page into the HTML on full page loads.
 */
export async function loadInboxPage(
  workspaceId: string,
  filters: { status?: string | null; productId?: string; search?: string; cursor?: string },
): Promise<InboxListPage> {
  const statusParam = (filters.status ?? "OPEN").toUpperCase();
  const status = STATUSES.includes(statusParam as (typeof STATUSES)[number])
    ? (statusParam as (typeof STATUSES)[number])
    : "OPEN";
  const { productId, search, cursor } = filters;

  const [page, counts] = await Promise.all([
    listConversations({
      workspaceId,
      status: search ? "ALL" : status,
      productId,
      search,
      cursor,
      limit: 30,
    }),
    prisma.conversation.groupBy({
      by: ["status"],
      where: {
        workspaceId,
        ...(productId ? { productId } : {}),
      },
      _count: { _all: true },
    }),
  ]);

  const statusCounts = { OPEN: 0, PENDING: 0, CLOSED: 0 } as Record<string, number>;
  for (const row of counts) statusCounts[row.status] = row._count._all;

  return { items: page.items, nextCursor: page.nextCursor, statusCounts };
}
