import { randomUUID } from "node:crypto";

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { WEBHOOK_API_VERSION, type WebhookEventType } from "@/lib/webhooks/events";
import { decryptWebhookSecret } from "@/lib/webhooks/secret";
import { sendWebhook, type SendInput, type SendResult } from "@/lib/webhooks/send";

/**
 * Webhook outbox and delivery (FR-API-12/13). Events are written to
 * `webhook_deliveries` inside the transaction of the change they report, then
 * sent straight after commit by an in-process run. Retries follow the same
 * no-background-worker shape as agent alerts (maintainer choice 2026-12-05):
 * a timer armed for the next retry, a throttled lazy sweep on intake, and the
 * optional cron URL. A lease (`claimedUntil`) means concurrent sweeps and
 * several app processes never send one delivery twice at once.
 *
 * This module reads the outbox across Workspaces by design; it is the named
 * exception to scopedDb. Every send re-checks that the delivery and its
 * endpoint carry the same `workspaceId` before the secret is decrypted.
 */

export type WebhookEvent = { type: WebhookEventType; data: Record<string, unknown> };

/** Waits after attempts 1..6; the 7th failure is final (about 31 hours in all). */
export const RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 3_600_000, 21_600_000, 86_400_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** An endpoint failing without a single success for this long is switched off. */
export const DISABLE_AFTER_MS = 3 * 86_400_000;
const LEASE_MS = 60_000;
const BATCH = 50;
const LAZY_SWEEP_INTERVAL_MS = 60_000;

/**
 * Write one delivery per subscribed, enabled endpoint of this Workspace.
 * `build` runs only when some endpoint wants one of `types`, so intake pays a
 * single indexed read when a Workspace has no webhooks. Returns how many rows
 * were written (call `kickWebhookDeliveries` after commit when it is > 0).
 */
export async function enqueueWebhookEvents(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  types: readonly WebhookEventType[],
  build: () => Promise<WebhookEvent[]> | WebhookEvent[],
): Promise<number> {
  const endpoints = await tx.webhookEndpoint.findMany({
    where: { workspaceId, enabled: true, events: { hasSome: [...types] } },
    select: { id: true, events: true },
  });
  if (endpoints.length === 0) return 0;
  const events = await build();
  const rows: Prisma.WebhookDeliveryCreateManyInput[] = [];
  const createdAt = new Date();
  for (const event of events) {
    const eventId = `evt_${randomUUID().replaceAll("-", "")}`;
    const payload = JSON.stringify({
      id: eventId,
      type: event.type,
      createdAt: createdAt.toISOString(),
      apiVersion: WEBHOOK_API_VERSION,
      workspaceId,
      data: event.data,
    });
    for (const endpoint of endpoints) {
      if (!endpoint.events.includes(event.type)) continue;
      rows.push({ workspaceId, endpointId: endpoint.id, eventId, eventType: event.type, payload });
    }
  }
  if (rows.length > 0) await tx.webhookDelivery.createMany({ data: rows });
  return rows.length;
}

export type WebhookSweepResult = { sent: number; failed: number; retrying: number };

type Sender = (input: SendInput) => Promise<SendResult>;

function retryDelay(attempts: number): number {
  const base = RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length) - 1];
  return Math.round(base * (0.9 + Math.random() * 0.2));
}

export async function sweepWebhookDeliveries(input: { now?: Date; send?: Sender } = {}): Promise<WebhookSweepResult> {
  const now = input.now ?? new Date();
  const send = input.send ?? sendWebhook;
  const result: WebhookSweepResult = { sent: 0, failed: 0, retrying: 0 };
  const due = await prisma.webhookDelivery.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: now }, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
    orderBy: { nextAttemptAt: "asc" },
    take: BATCH,
    select: { id: true },
  });

  for (const { id } of due) {
    const claimed = await prisma.webhookDelivery.updateMany({
      where: { id, status: "PENDING", OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
      data: { claimedUntil: new Date(now.getTime() + LEASE_MS) },
    });
    if (claimed.count === 0) continue;
    const outcome = await attempt(id, now, send);
    result[outcome] += 1;
  }
  return result;
}

async function attempt(id: string, now: Date, send: Sender): Promise<keyof WebhookSweepResult> {
  const delivery = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id } });
  // Same-Workspace proof: the endpoint is read by its id AND the delivery's Workspace.
  const endpoint = await prisma.webhookEndpoint.findFirst({
    where: { id: delivery.endpointId, workspaceId: delivery.workspaceId },
  });
  const attempts = delivery.attempts + 1;
  const finalFail = async (error: string, statusCode: number | null = null) => {
    await prisma.webhookDelivery.update({
      where: { id },
      data: { status: "FAILED", attempts, lastAttemptAt: now, lastStatusCode: statusCode, lastError: error, claimedUntil: null },
    });
    return "failed" as const;
  };
  if (!endpoint || endpoint.workspaceId !== delivery.workspaceId) return finalFail("The endpoint no longer exists.");
  if (!endpoint.enabled) return finalFail("The endpoint is switched off.");
  const secret = decryptWebhookSecret(endpoint.secretCiphertext);
  if (secret === null) return finalFail("The signing secret could not be read; rotate the endpoint's secret.");

  const sent = await send({ url: endpoint.url, body: delivery.payload, secret, eventType: delivery.eventType, deliveryId: delivery.id, now });
  if (sent.ok) {
    await prisma.$transaction([
      prisma.webhookDelivery.update({
        where: { id },
        data: { status: "SUCCEEDED", attempts, lastAttemptAt: now, lastStatusCode: sent.status, lastError: null, deliveredAt: now, claimedUntil: null },
      }),
      prisma.webhookEndpoint.updateMany({ where: { id: endpoint.id, workspaceId: endpoint.workspaceId }, data: { failingSince: null } }),
    ]);
    return "sent";
  }

  const failingSince = endpoint.failingSince ?? now;
  if (now.getTime() - failingSince.getTime() >= DISABLE_AFTER_MS) {
    await prisma.webhookEndpoint.updateMany({
      where: { id: endpoint.id, workspaceId: endpoint.workspaceId },
      data: { enabled: false, disabledReason: "Every delivery failed for 3 days. Fix the receiver, then turn the endpoint back on." },
    });
    return finalFail(sent.error, sent.status);
  }
  if (!endpoint.failingSince) {
    await prisma.webhookEndpoint.updateMany({ where: { id: endpoint.id, workspaceId: endpoint.workspaceId }, data: { failingSince: now } });
  }
  if (attempts >= MAX_ATTEMPTS) return finalFail(sent.error, sent.status);
  const nextAttemptAt = new Date(now.getTime() + retryDelay(attempts));
  await prisma.webhookDelivery.update({
    where: { id },
    data: { attempts, lastAttemptAt: now, lastStatusCode: sent.status, lastError: sent.error, nextAttemptAt, claimedUntil: null },
  });
  armRetryTimer(nextAttemptAt);
  return "retrying";
}

const globalForWebhooks = globalThis as unknown as {
  __supportsealWebhookChain?: Promise<unknown>;
  __supportsealWebhookLastSweepAt?: number;
  __supportsealWebhookTimer?: { at: number; handle: ReturnType<typeof setTimeout> };
};

function runSweepInBackground(): void {
  const previous = globalForWebhooks.__supportsealWebhookChain ?? Promise.resolve();
  globalForWebhooks.__supportsealWebhookLastSweepAt = Date.now();
  globalForWebhooks.__supportsealWebhookChain = previous
    .then(() => sweepWebhookDeliveries())
    .catch((error: unknown) => console.error("webhook sweep failed:", error));
}

/** After a commit that enqueued deliveries: send them now, in the background. */
export function kickWebhookDeliveries(): void {
  runSweepInBackground();
}

/** Throttled lazy sweep for intake paths: at most once a minute per process; picks up retries a restart lost. */
export function sweepWebhooksLazily(): void {
  const last = globalForWebhooks.__supportsealWebhookLastSweepAt ?? 0;
  if (Date.now() - last < LAZY_SWEEP_INTERVAL_MS) return;
  runSweepInBackground();
}

/** One timer per process, kept for the earliest pending retry. Lost on restart (the lazy sweep and cron cover that). */
function armRetryTimer(at: Date): void {
  const current = globalForWebhooks.__supportsealWebhookTimer;
  if (current && current.at <= at.getTime()) return;
  if (current) clearTimeout(current.handle);
  const handle = setTimeout(() => {
    globalForWebhooks.__supportsealWebhookTimer = undefined;
    runSweepInBackground();
  }, Math.max(0, at.getTime() - Date.now()) + 1_000);
  handle.unref?.();
  globalForWebhooks.__supportsealWebhookTimer = { at: at.getTime(), handle };
}
