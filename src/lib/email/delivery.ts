import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { DeliveryState } from "@/lib/conversation-api";

/**
 * How long an outbound PENDING row may stay open before readers treat it as
 * failed (issue #103). Replies are sent inside the request or right after
 * it, so a row this old means the delivery crashed mid-flight.
 */
export const PENDING_STALE_MS = 10 * 60 * 1000;

/** Ledger filter for outbound replies that did not reach the customer. */
export function failedOutboundWhere(now: Date = new Date()): Prisma.EmailDeliveryWhereInput {
  return {
    direction: "OUTBOUND",
    OR: [
      { status: { in: ["FAILED", "REJECTED"] } },
      { status: "PENDING", createdAt: { lt: new Date(now.getTime() - PENDING_STALE_MS) } },
    ],
  };
}

/** The API delivery state of an outbound ledger row (an agent reply's). */
export function outboundDeliveryState(
  row: { status: string; createdAt: Date },
  now: Date = new Date(),
): DeliveryState {
  if (row.status === "SENT") return "sent";
  if (row.status === "PENDING") {
    return now.getTime() - row.createdAt.getTime() > PENDING_STALE_MS ? "failed" : "queued";
  }
  if (row.status === "FAILED" || row.status === "REJECTED") return "failed";
  return "not_applicable";
}

type OutboxRow = {
  workspaceId: string;
  productId: string;
  conversationId: string;
  agentMessageId: string;
  toAddress: string;
};

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Write the outbox intent for an emailed reply. Create-only: a row that
 * already exists (a SENT or FAILED outcome, or an earlier PENDING) is kept.
 */
export async function recordOutboundPending(row: OutboxRow): Promise<void> {
  try {
    await prisma.emailDelivery.create({
      data: { ...row, direction: "OUTBOUND", status: "PENDING" },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
}

/**
 * Close an open PENDING row as FAILED when delivery crashed before the send
 * recorded an outcome. Best effort: if the database is the fault, readers
 * still see the row as failed once it is stale.
 */
export async function markOutboundCrashed(agentMessageId: string, reason: string): Promise<void> {
  await prisma.emailDelivery
    .updateMany({
      where: { agentMessageId, status: "PENDING" },
      data: { status: "FAILED", reason: `delivery crashed before sending: ${reason}`.slice(0, 500) },
    })
    .catch(() => undefined);
}

/**
 * Record a send outcome. SENT always wins; FAILED never overwrites a SENT
 * row (a duplicate attempt must not hide a reply the customer received).
 */
export async function recordOutboundOutcome(
  row: Omit<OutboxRow, "toAddress"> & { toAddress: string | null },
  outcome: { status: "SENT" | "FAILED"; providerMessageId: string | null; reason: string | null },
): Promise<void> {
  if (outcome.status === "SENT") {
    await prisma.emailDelivery.upsert({
      where: { agentMessageId: row.agentMessageId },
      create: { ...row, direction: "OUTBOUND", ...outcome },
      update: outcome,
    });
    return;
  }
  const updated = await prisma.emailDelivery.updateMany({
    where: { agentMessageId: row.agentMessageId, status: { not: "SENT" } },
    data: outcome,
  });
  if (updated.count > 0) return;
  try {
    await prisma.emailDelivery.create({ data: { ...row, direction: "OUTBOUND", ...outcome } });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error; // a SENT row exists: keep it
  }
}

/**
 * Read-side delivery queries for the Product settings Email tab
 * (docs/design/product-settings.md "Email"). Workspace-scoped so the tab
 * never reads another tenant's deliveries (FR-SEC-01).
 */

export async function lastInboundReceived(
  workspaceId: string,
  productId: string,
): Promise<{ createdAt: Date; fromAddress: string | null } | null> {
  return prisma.emailDelivery.findFirst({
    where: { workspaceId, productId, direction: "INBOUND", status: "RECEIVED" },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, fromAddress: true },
  });
}

/** Undelivered replies in the last 30 days (FR-EMAIL-03 follow-up signal). */
export async function countFailedReplies(workspaceId: string, productId: string): Promise<number> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  return prisma.emailDelivery.count({
    where: {
      workspaceId,
      productId,
      createdAt: { gte: since },
      ...failedOutboundWhere(),
    },
  });
}
