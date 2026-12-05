import { PRIVATE_NO_STORE, apiError } from "@/lib/api-errors";
import { v1Route } from "@/lib/api/v1-route";
import { parseBody } from "@/lib/product-api";
import { normalizeEvents, serializeWebhook, webhookPatchBody, webhookSelect } from "@/lib/webhooks/api";
import { checkWebhookUrl } from "@/lib/webhooks/url-guard";

export const dynamic = "force-dynamic";

/** One webhook endpoint. An unknown id and one from another Workspace answer the same 404. */
export const GET = v1Route<{ webhookId: string }>(
  { operationId: "getWebhook", scope: "webhooks:read" },
  async ({ db, params }) => {
    const row = await db.webhookEndpoint.findUniqueOrThrow({ where: { id: params.webhookId }, select: webhookSelect });
    return Response.json(serializeWebhook(row), { headers: PRIVATE_NO_STORE });
  },
);

/**
 * Change the URL, events, description or on/off state. A new URL passes the
 * same checks as on creation. Turning an endpoint back on clears the reason it
 * was switched off and its failure streak.
 */
export const PATCH = v1Route<{ webhookId: string }>(
  { operationId: "updateWebhook", scope: "webhooks:write", idempotent: true },
  async ({ request, db, params, auditResource }) => {
    const parsed = await parseBody(request, webhookPatchBody);
    if (!parsed.ok) return parsed.response;
    const existing = await db.webhookEndpoint.findUniqueOrThrow({ where: { id: params.webhookId }, select: { id: true } });
    auditResource("webhook", existing.id);

    const { url, events, description, enabled } = parsed.body;
    let checkedUrl: string | undefined;
    if (url !== undefined) {
      const checked = await checkWebhookUrl(url);
      if (!checked.ok) return apiError("invalid_request", checked.error, { details: [{ field: "url", message: checked.error }] });
      checkedUrl = checked.url.toString();
    }
    await db.webhookEndpoint.update({
      where: { id: existing.id },
      data: {
        url: checkedUrl,
        events: events === undefined ? undefined : normalizeEvents(events),
        description: description === undefined ? undefined : description || null,
        ...(enabled === undefined ? {} : enabled ? { enabled, disabledReason: null, failingSince: null } : { enabled }),
      },
    });
    const updated = await db.webhookEndpoint.findUniqueOrThrow({ where: { id: existing.id }, select: webhookSelect });
    return Response.json(serializeWebhook(updated), { headers: PRIVATE_NO_STORE });
  },
);

/** Unsubscribe for good; pending deliveries go with it. Deleting again answers 404. */
export const DELETE = v1Route<{ webhookId: string }>(
  { operationId: "deleteWebhook", scope: "webhooks:write" },
  async ({ db, params, auditResource }) => {
    const existing = await db.webhookEndpoint.findUniqueOrThrow({ where: { id: params.webhookId }, select: { id: true } });
    auditResource("webhook", existing.id);
    await db.webhookEndpoint.delete({ where: { id: existing.id } });
    return new Response(null, { status: 204, headers: PRIVATE_NO_STORE });
  },
);
