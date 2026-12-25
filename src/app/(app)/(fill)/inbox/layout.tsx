import { headers } from "next/headers";

import { loadInboxPage } from "@/lib/inbox-list";
import { prisma } from "@/lib/prisma";
import { requireWorkspace } from "@/lib/workspace";

import { ListPane } from "./list-pane";
import { ThreadSlot } from "./thread-slot";

export default async function InboxLayout({ children }: { children: React.ReactNode }) {
  // Full page loads render the default list (Open, all Products) into the
  // HTML, so the first rows paint before the client bundle runs: on a phone
  // the list was the largest paint and waited about 3 s for hydration plus
  // the /api/inbox round trip. Only document requests run the query: client
  // navigations, prefetches and server-action refreshes are fetches
  // (Sec-Fetch-Dest: empty) that reuse the mounted list. Next hides its own
  // RSC header from headers(), so the fetch metadata header decides; a
  // browser that sends none falls back to the client fetch.
  const isFullLoad = (await headers()).get("sec-fetch-dest") === "document";
  const { workspace } = await requireWorkspace();
  const [initial, products] = await Promise.all([
    isFullLoad ? loadInitialPage(workspace.id) : null,
    // Names the product the list is filtered by.
    prisma.product.findMany({
      where: { workspaceId: workspace.id },
      select: { id: true, name: true, primaryColor: true },
    }),
  ]);
  return (
    <div className="flex h-full min-h-0">
      <ListPane initial={initial} products={products} />
      <ThreadSlot>{children}</ThreadSlot>
    </div>
  );
}

// The server-rendered page is only a head start: if the list query fails,
// render without it so the list's own fetch shows "Couldn't load
// conversations" with Retry, instead of failing the whole document.
async function loadInitialPage(workspaceId: string) {
  try {
    return JSON.parse(JSON.stringify(await loadInboxPage(workspaceId, { status: "OPEN" })));
  } catch (error) {
    console.error("inbox: server-rendered first page failed; falling back to the client fetch", error);
    return null;
  }
}
