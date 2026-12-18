import { NextResponse, type NextRequest } from "next/server";

import { loadInboxPage } from "@/lib/inbox-list";
import { requireWorkspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const ctx = await requireWorkspace();
  const params = request.nextUrl.searchParams;

  return NextResponse.json(
    await loadInboxPage(ctx.workspace.id, {
      status: params.get("status"),
      productId: params.get("product") || undefined,
      search: params.get("q") || undefined,
      cursor: params.get("cursor") || undefined,
    }),
  );
}
