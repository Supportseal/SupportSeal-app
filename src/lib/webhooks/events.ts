/**
 * Event types a webhook endpoint can subscribe to (FR-API-12). Only events
 * the app emits are listed, so a subscription never waits for something that
 * cannot happen. More join as they are emitted.
 */
export const WEBHOOK_EVENT_TYPES = [
  "conversation.created",
  "message.received",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export function isWebhookEventType(value: string): value is WebhookEventType {
  return (WEBHOOK_EVENT_TYPES as readonly string[]).includes(value);
}

/** Pinned in every payload so receivers can tell shapes apart if one ever changes. */
export const WEBHOOK_API_VERSION = "2026-12-05";
