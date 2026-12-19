import { NextResponse, type NextRequest } from "next/server";

import { isHostedMode } from "@/lib/hosting";
import { clearStripeCustomerLink, reconcileWorkspacePlan } from "@/lib/billing";
import { appConfig } from "@/lib/config";
import { prisma } from "@/lib/prisma";
import { createCheckoutSession, isMissingCustomerError, stripeSecret } from "@/lib/stripe";
import { checkStripePriceMode, guardBillingConfig } from "@/lib/stripe-config";
import { isBillingInterval, isPaidPlanId, PRICE_ENV, stripePriceId } from "@/lib/stripe-prices";
import { getSessionUser } from "@/lib/session";
import { getPrimaryMembership } from "@/lib/workspace";

export const dynamic = "force-dynamic";

/**
 * Hosted-only billing checkout (PR 15). Creates a Stripe Checkout session
 * for `{ plan: "pro" | "business", interval: "month" | "year" }` (defaults
 * Pro, monthly). Self-hosted mode has no billing at all (FR-HOST-01).
 */
export async function POST(request: NextRequest) {
  if (!isHostedMode()) {
    return NextResponse.json({ error: "not_available" }, { status: 404 });
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const membership = await getPrimaryMembership(user.id);
  if (!membership || membership.role !== "ADMIN") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { plan?: unknown; interval?: unknown } | null;
  const plan = body?.plan ?? "pro";
  const interval = body?.interval ?? "month";
  if (!isPaidPlanId(plan) || !isBillingInterval(interval)) {
    return NextResponse.json({ error: "invalid_plan" }, { status: 400 });
  }

  // Issue #25: refuse checkout on a mixed test/live Stripe configuration —
  // never leak configuration state to unauthenticated callers, so this sits
  // after the session and plan checks.
  if (guardBillingConfig().status === "misconfigured") {
    return NextResponse.json({ error: "billing_misconfigured" }, { status: 503 });
  }

  // Lazy re-sync (issue #202): reconcile the plan from Stripe first, so a
  // workspace whose activation webhook was missed is not treated as Free
  // here — and a Workspace that already has a subscription cannot start a
  // second one (it manages the existing one in the customer portal).
  // Issue #23: a refunded or disputed payment drops the plan to Free while
  // the Stripe subscription itself stays active, so the retained
  // subscription id — not the plan alone — is what blocks a second checkout
  // (double billing) until the subscription is canceled in the portal.
  const currentPlan = await reconcileWorkspacePlan(membership.workspaceId, { fresh: true });
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: membership.workspaceId },
    select: { stripeCustomerId: true, stripeSubscriptionId: true },
  });
  if (currentPlan !== "FREE" || workspace.stripeSubscriptionId !== null) {
    return NextResponse.json({ error: "already_subscribed" }, { status: 409 });
  }

  const priceId = stripePriceId(plan, interval);
  if (!stripeSecret() || !priceId) {
    return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });
  }

  // Issue #25, mode half: a price the key's mode cannot see can never check
  // out — refuse with a clear cause instead of Stripe's "No such price" 502.
  const visibility = await checkStripePriceMode({ envVar: PRICE_ENV[plan][interval], priceId });
  if (visibility.state === "missing") {
    console.error("[billing] checkout refused", { workspaceId: membership.workspaceId, problem: visibility.problem });
    return NextResponse.json({ error: "billing_misconfigured" }, { status: 503 });
  }

  const startCheckout = (customerId?: string) =>
    createCheckoutSession({
      priceId,
      customerId,
      successUrl: `${appConfig.url}/settings/billing?checkout=success`,
      cancelUrl: `${appConfig.url}/settings/billing?checkout=cancelled`,
      customerEmail: user.email,
      workspaceId: membership.workspaceId,
    });
  let session = await startCheckout(workspace.stripeCustomerId ?? undefined);
  if (workspace.stripeCustomerId && "error" in session && isMissingCustomerError(session.error)) {
    // The linked customer was deleted in Stripe: drop the stale link and
    // start over with a fresh customer.
    await clearStripeCustomerLink(membership.workspaceId, workspace.stripeCustomerId);
    session = await startCheckout();
  }
  if ("error" in session) {
    // Cloudflare replaces an origin 502 with its own HTML page, so the log is
    // the only place the Stripe message survives.
    console.error("[billing] checkout session failed", { workspaceId: membership.workspaceId, error: session.error });
    return NextResponse.json({ error: session.error }, { status: 502 });
  }
  // Lets a billing read link the customer if the completion webhook is lost.
  await prisma.workspace.update({
    where: { id: membership.workspaceId },
    data: { stripeCheckoutSessionId: session.id },
  });
  // Activation funnel (docs/analytics.md): the first checkout only.
  // Best-effort: a failed analytics write must not withhold the checkout URL.
  try {
    await prisma.workspace.updateMany({
      where: { id: membership.workspaceId, checkoutStartedAt: null },
      data: { checkoutStartedAt: new Date() },
    });
  } catch (error) {
    console.error("[billing] checkout milestone not recorded", {
      workspaceId: membership.workspaceId,
      error: error instanceof Error ? error.message : "unknown error",
    });
  }
  return NextResponse.json({ url: session.url });
}
