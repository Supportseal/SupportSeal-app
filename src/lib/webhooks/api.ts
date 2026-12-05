import { z } from "zod";

import { WEBHOOK_EVENT_TYPES } from "@/lib/webhooks/events";
import { MAX_WEBHOOK_URL_LENGTH } from "@/lib/webhooks/url-guard";

/** Abuse guard for leaked tokens (each endpoint multiplies outbound traffic); applied on self-hosted too. */
export const MAX_WEBHOOK_ENDPOINTS = 10;
export const MAX_WEBHOOK_DESCRIPTION = 200;

const url = z.string().min(1).max(MAX_WEBHOOK_URL_LENGTH);
const events = z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1).max(WEBHOOK_EVENT_TYPES.length);
const description = z.string().trim().max(MAX_WEBHOOK_DESCRIPTION).nullable();

export const webhookCreateBody = z.strictObject({
  url,
  events,
  description: description.optional(),
});

export const webhookPatchBody = z
  .strictObject({
    url: url.optional(),
    events: events.optional(),
    description: description.optional(),
    enabled: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: "Send at least one of: url, events, description, enabled.",
  });

/** Never selects `secretCiphertext`: the secret leaves the server only at creation and rotation. */
export const webhookSelect = {
  id: true,
  url: true,
  description: true,
  events: true,
  enabled: true,
  disabledReason: true,
  createdAt: true,
  updatedAt: true,
} as const;

type WebhookRow = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  enabled: boolean;
  disabledReason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export function serializeWebhook(row: WebhookRow) {
  return {
    id: row.id,
    url: row.url,
    description: row.description,
    events: [...row.events].sort(),
    enabled: row.enabled,
    disabledReason: row.disabledReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Event list in registry order, deduplicated, so the stored value is stable. */
export function normalizeEvents(list: readonly string[]): string[] {
  return WEBHOOK_EVENT_TYPES.filter((type) => list.includes(type));
}
