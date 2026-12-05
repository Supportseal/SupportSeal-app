import { PRIVATE_NO_STORE } from "@/lib/api-errors";
import { v1Route } from "@/lib/api/v1-route";
import { serializeWebhook, webhookSelect } from "@/lib/webhooks/api";
import { encryptWebhookSecret, generateWebhookSecret } from "@/lib/webhooks/secret";

export const dynamic = "force-dynamic";

/**
 * Replace the endpoint's signing secret and show the new one once. The
 * switch is immediate: deliveries sent from now on are signed with the new
 * secret only, so update the receiver straight after. Not replayable, for the
 * same reason as creation.
 */
export const POST = v1Route<{ webhookId: string }>(
  { operationId: "rotateWebhookSecret", scope: "webhooks:write" },
  async ({ db, params, auditResource }) => {
    const existing = await db.webhookEndpoint.findUniqueOrThrow({ where: { id: params.webhookId }, select: { id: true } });
    auditResource("webhook", existing.id);
    const secret = generateWebhookSecret();
    await db.webhookEndpoint.update({ where: { id: existing.id }, data: { secretCiphertext: encryptWebhookSecret(secret) } });
    const row = await db.webhookEndpoint.findUniqueOrThrow({ where: { id: existing.id }, select: webhookSelect });
    return Response.json({ ...serializeWebhook(row), secret }, { headers: PRIVATE_NO_STORE });
  },
);
