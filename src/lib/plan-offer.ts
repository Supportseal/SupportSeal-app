import { PLANS } from "@/config/pricing";
import { isHostedMode } from "@/lib/hosting";
import { deserializePlanIntent, planCheckoutPath, serializePlanIntent, type PlanIntent } from "@/lib/plan-intent";
import { prisma } from "@/lib/prisma";
import type { WorkspaceContext } from "@/lib/workspace";

/**
 * Pending plan offer (hosted only). A visitor who picks Pro or Business on
 * the pricing page signs up on Free with no card. The pick is saved on the
 * Workspace, and the dashboard offers that plan's checkout once the first
 * Conversation has arrived, so the admin sees the product work before paying.
 * The offer ends when an Admin dismisses it or the Workspace is on a paid
 * plan (comped Workspaces included: they are stored as Pro).
 */
export type PlanOffer = {
  intent: PlanIntent;
  planName: string;
  /** Billing page with the plan and interval preselected. */
  href: string;
};

/** Saves the plan picked at sign-up on the Workspace just created. */
export async function rememberPlanOffer(workspaceId: string, intent: PlanIntent): Promise<void> {
  if (!isHostedMode()) return;
  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { pendingPlanOffer: serializePlanIntent(intent) },
  });
}

/**
 * The offer this member can act on, or null. Only Admins can start checkout,
 * and only a Free Workspace has something to upgrade. Callers decide when to
 * show it (after the first Conversation).
 */
export function planOfferFor(ctx: WorkspaceContext): PlanOffer | null {
  if (!isHostedMode() || ctx.role !== "ADMIN") return null;
  if ((ctx.workspace.plan ?? "FREE") !== "FREE") return null;
  const intent = deserializePlanIntent(ctx.workspace.pendingPlanOffer ?? undefined);
  if (!intent) return null;
  return { intent, planName: PLANS[intent.plan].name, href: planCheckoutPath(intent) };
}

/**
 * The offer for the dashboard banner: only once the product has been seen
 * working (a first Conversation exists), and never next to a usage banner,
 * which already asks for the upgrade.
 */
export function dashboardPlanOffer(
  ctx: WorkspaceContext,
  state: { firstConversationArrived: boolean; usageBannerShown: boolean },
): PlanOffer | null {
  if (!state.firstConversationArrived || state.usageBannerShown) return null;
  return planOfferFor(ctx);
}

/**
 * Drops an offer the Workspace has outgrown: it is on a paid plan now, so a
 * later downgrade to Free must not bring the sign-up pick back.
 */
export async function clearSettledPlanOffer(ctx: WorkspaceContext): Promise<void> {
  if (!ctx.workspace.pendingPlanOffer) return;
  if ((ctx.workspace.plan ?? "FREE") === "FREE") return;
  await prisma.workspace.updateMany({
    where: { id: ctx.workspace.id, pendingPlanOffer: { not: null } },
    data: { pendingPlanOffer: null },
  });
}

/** An Admin turned the offer down; it does not come back. */
export async function dismissPlanOffer(
  ctx: WorkspaceContext,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (ctx.role !== "ADMIN") return { ok: false, error: "Only Workspace admins can dismiss the plan offer." };
  await prisma.workspace.updateMany({
    where: { id: ctx.workspace.id, pendingPlanOffer: { not: null } },
    data: { pendingPlanOffer: null },
  });
  return { ok: true };
}
