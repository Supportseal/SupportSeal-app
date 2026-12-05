import { PRIVATE_NO_STORE, apiError } from "@/lib/api-errors";
import { v1Route } from "@/lib/api/v1-route";
import { parseBody } from "@/lib/product-api";
import { MAX_WEBHOOK_ENDPOINTS, normalizeEvents, serializeWebhook, webhookCreateBody, webhookSelect } from "@/lib/webhooks/api";
import { encryptWebhookSecret, generateWebhookSecret } from "@/lib/webhooks/secret";
import { checkWebhookUrl } from "@/lib/webhooks/url-guard";

export const dynamic = "force-dynamic";

/**
 * The Workspace's webhook endpoints (FR-API-12), oldest first. At most
 * MAX_WEBHOOK_ENDPOINTS exist, so the list is one page: `nextCursor` is
 * always null. Secrets are never listed.
 */
export const GET = v1Route({ operationId: "listWebhooks", scope: "webhooks:read" }, async ({ db }) => {
  const rows = await db.webhookEndpoint.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: webhookSelect });
  return Response.json({ items: rows.map(serializeWebhook), nextCursor: null }, { headers: PRIVATE_NO_STORE });
});

/**
 * Subscribe an HTTPS endpoint. The response is the only time the signing
 * secret is shown, so it is not idempotent-replayable (a replay store would
 * have to keep the secret); retry by listing and deleting a duplicate.
 */
export const POST = v1Route({ operationId: "createWebhook", scope: "webhooks:write" }, async ({ request, scope, db, auditResource }) => {
  const parsed = await parseBody(request, webhookCreateBody);
  if (!parsed.ok) return parsed.response;
  const checked = await checkWebhookUrl(parsed.body.url);
  if (!checked.ok) return apiError("invalid_request", checked.error, { details: [{ field: "url", message: checked.error }] });
  if ((await db.webhookEndpoint.count()) >= MAX_WEBHOOK_ENDPOINTS) {
    return apiError("conflict", `This Workspace already has ${MAX_WEBHOOK_ENDPOINTS} webhook endpoints, the most allowed. Delete one first.`);
  }

  const secret = generateWebhookSecret();
  const created = await db.webhookEndpoint.create({
    data: {
      workspaceId: scope.workspaceId,
      url: checked.url.toString(),
      events: normalizeEvents(parsed.body.events),
      description: parsed.body.description || null,
      secretCiphertext: encryptWebhookSecret(secret),
    },
    select: webhookSelect,
  });
  auditResource("webhook", created.id);
  return Response.json(
    { ...serializeWebhook(created), secret },
    { status: 201, headers: { ...PRIVATE_NO_STORE, location: `/api/v1/webhooks/${created.id}` } },
  );
});
