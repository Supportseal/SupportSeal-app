import { randomUUID } from "node:crypto";
import { isIP } from "node:net";

import { clientIp } from "@/lib/client-ip";
import type { ScopedDb, ScopedTx } from "@/lib/workspace-scope";

/**
 * Append-only audit trail for the token API (docs/agent-api-plan.md,
 * "Accountability and abuse limits"): every token-authenticated write, plus
 * denied attempts (a missing scope, or an id outside the Workspace). Rows
 * hold ids, status and the caller's IP, never a body or a secret. Denied
 * attempts are capped per token per hour so a flood of foreign ids cannot
 * grow the table; the overflow only counts on the last stored row.
 */

export const DENIED_STORED_PER_HOUR = 20;
const HOUR_MS = 60 * 60 * 1000;
export const AUDIT_RETENTION_MS = 90 * 24 * HOUR_MS;

export type AuditEntry = {
  workspaceId: string;
  /** The token that made the request; null for a change an admin made in the dashboard. */
  tokenId: string | null;
  operationId: string;
  requestId: string;
  request: Pick<Request, "headers">;
  status: number;
  resource?: { type: string; id: string };
};

const lastPurge = new Map<string, number>();

export async function purgeExpiredOccasionally(db: ScopedDb, workspaceId: string, now: Date): Promise<void> {
  if (now.getTime() - (lastPurge.get(workspaceId) ?? 0) < HOUR_MS) return;
  lastPurge.set(workspaceId, now.getTime());
  try {
    await db.apiAuditLog.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - AUDIT_RETENTION_MS) } } });
  } catch (error) {
    console.error("[api] audit log purge failed:", error);
  }
}

/** The forwarded-for value is caller-controlled when no trusted proxy sets it: only an actual address is stored. */
function storedIp(request: AuditEntry["request"]): string | null {
  const ip = clientIp(request);
  return ip !== null && isIP(ip) !== 0 ? ip : null;
}

function row(entry: AuditEntry, denied: boolean) {
  return {
    workspaceId: entry.workspaceId,
    tokenId: entry.tokenId,
    operationId: entry.operationId,
    resourceType: entry.resource?.type ?? null,
    resourceId: entry.resource?.id ?? null,
    requestId: entry.requestId,
    clientIp: storedIp(entry.request),
    status: entry.status,
    denied,
  };
}

export async function recordWrite(db: ScopedDb, entry: AuditEntry, now: Date = new Date()): Promise<void> {
  await purgeExpiredOccasionally(db, entry.workspaceId, now);
  await db.apiAuditLog.create({ data: row(entry, false) });
}

/**
 * A dashboard change to a token-related resource (an admin editing a token's
 * scopes): stored like a token write but with no acting token, so the trail
 * shows what changed a token even though no token made the request. Takes the
 * transaction client so the change and its row commit or fail together.
 */
export async function recordDashboardWrite(
  tx: Pick<ScopedTx, "apiAuditLog">,
  entry: Omit<AuditEntry, "tokenId" | "requestId" | "status">,
): Promise<void> {
  await tx.apiAuditLog.create({
    data: row({ ...entry, tokenId: null, requestId: `dashboard-${randomUUID()}`, status: 200 }, false),
  });
}

export async function recordDenied(db: ScopedDb, entry: AuditEntry, now: Date = new Date()): Promise<void> {
  await purgeExpiredOccasionally(db, entry.workspaceId, now);
  const recent = { tokenId: entry.tokenId, denied: true, createdAt: { gte: new Date(now.getTime() - HOUR_MS) } };
  if ((await db.apiAuditLog.count({ where: recent })) < DENIED_STORED_PER_HOUR) {
    await db.apiAuditLog.create({ data: row(entry, true) });
    return;
  }
  const last = await db.apiAuditLog.findFirst({ where: recent, orderBy: { createdAt: "desc" }, select: { id: true } });
  if (last) await db.apiAuditLog.updateMany({ where: { id: last.id }, data: { suppressedCount: { increment: 1 } } });
}
