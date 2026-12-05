import { NextResponse, type NextRequest } from "next/server";

import { MAX_DRAFT_BODY, saveDraft } from "@/lib/drafts";
import { sameServiceOrigin } from "@/lib/same-origin";
import { getSessionUser } from "@/lib/session";
import { serviceOriginFrom } from "@/lib/widget";
import { getPrimaryMembership } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * The composer's autosave (docs/design/draft-replies.md): store the open
 * Conversation's draft, or delete it when the body is blank. A route rather
 * than a server action so the page can flush the last edit with a
 * `keepalive` fetch while the tab closes. Identity comes from the session
 * cookie; the Origin must be this service's; the Conversation must belong to
 * the member's Workspace.
 */
export async function PUT(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!sameServiceOrigin(request.headers.get("origin"), serviceOriginFrom(request.headers, request.nextUrl.origin))) {
    return NextResponse.json({ error: "origin_not_allowed" }, { status: 403 });
  }
  const membership = await getPrimaryMembership(user.id);
  if (!membership) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const input = (await request.json().catch(() => null)) as
    | { conversationId?: unknown; kind?: unknown; body?: unknown }
    | null;
  const { conversationId, kind, body } = input ?? {};
  if (
    typeof conversationId !== "string" ||
    !conversationId ||
    (kind !== "AGENT" && kind !== "NOTE") ||
    typeof body !== "string" ||
    body.length > MAX_DRAFT_BODY
  ) {
    return NextResponse.json(
      { error: `Expected conversationId, kind AGENT or NOTE, and a body of at most ${MAX_DRAFT_BODY} characters.` },
      { status: 400 },
    );
  }

  const result = await saveDraft({
    workspaceId: membership.workspaceId,
    conversationId,
    kind,
    body,
    author: { userId: user.id },
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json(
    { ok: true, saved: result.saved, updatedAt: result.updatedAt?.toISOString() ?? null },
    { headers: { "cache-control": "no-store" } },
  );
}
