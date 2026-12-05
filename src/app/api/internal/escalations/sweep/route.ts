import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { sweepAgentAlerts } from "@/lib/agent-alerts";
import { sweepEscalations } from "@/lib/escalation";
import { sweepWebhookDeliveries } from "@/lib/webhooks/deliver";

export const dynamic = "force-dynamic";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Cron-callable escalation sweep (docs/design/escalation.md). Optional: the
 * in-app lazy sweep and timers work without it, but a scheduler hitting this
 * every minute gives tight latency on a quiet server. Disabled (404) unless
 * CRON_SECRET is set; authenticate with `Authorization: Bearer <secret>`.
 * Also runs the agent new-message alert sweep (docs/design/agent-alerts.md),
 * reported under `agentAlerts`, and webhook delivery retries
 * (docs/api-quickstart.md, step 12), reported under `webhooks`.
 */
const WEBHOOK_CRON_BATCH = 5;

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "not found" }, { status: 404 });

  const presented = /^Bearer (.+)$/u.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
  if (!timingSafeEqual(digest(presented), digest(secret))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const escalations = await sweepEscalations();
    const agentAlerts = await sweepAgentAlerts();
    // One round of concurrent sends at most (each ≤ 15 s), so this URL keeps
    // answering quickly; a fuller backlog continues in the background.
    const webhooks = await sweepWebhookDeliveries({ batch: WEBHOOK_CRON_BATCH });
    return NextResponse.json({ ...escalations, agentAlerts, webhooks });
  } catch (error) {
    console.error("escalation sweep failed:", error);
    return NextResponse.json({ error: "sweep failed" }, { status: 500 });
  }
}
