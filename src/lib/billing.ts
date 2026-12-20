import { isCompedWorkspace } from "@/lib/comped";
import { isHostedMode } from "@/lib/hosting";
import { type WorkspacePlanValue } from "@/config/pricing";
import { prisma } from "@/lib/prisma";
import { planForStripePrice } from "@/lib/stripe-prices";
import {
  fetchStripeCheckoutSession,
  fetchStripeCustomerCharges,
  fetchStripeCustomerSubscriptions,
  stripeSecret,
  type StripeCustomerCharge,
  type StripeCustomerSubscription,
} from "@/lib/stripe";

/**
 * Billing state sync (issue #202). Stripe is the source of truth and state
 * is keyed by the Workspace's stripeCustomerId: a webhook event is only a
 * trigger to sync, and billing reads lazily re-sync too, so a delivery that
 * outlives Stripe's retry window never strands a paying Workspace on the
 * wrong plan. Both paths fetch the customer's subscriptions (and, while one
 * entitles, the charges behind it — issue #23: a refunded or disputed
 * payment revokes the entitlement) and write the CURRENT state — idempotent,
 * order-independent, no events emitted.
 *
 * FR-HOST-01: self-hosted (or a hosted app without Stripe keys) short-
 * circuits to the stored plan and never touches the network.
 */

type Plan = WorkspacePlanValue;
type CustomerBilling = {
  plan: Plan;
  subscriptionId: string | null;
  workspaceId: string | null;
  /** Set by withComp when the plan comes from a comp, not from Stripe. */
  comped?: boolean;
};

const RESYNC_CACHE_TTL_MS = 5 * 60 * 1000;
const billingCache = new Map<string, { fetchedAt: number; billing: CustomerBilling }>();
/** Throttle for unlinked Workspaces polling their pending Checkout Session. */
const sessionPollCache = new Map<string, number>();
/**
 * Bumped by every webhook sync. A read that fetched before a bump may hold
 * pre-webhook state, so it neither writes nor caches it.
 */
let webhookEpoch = 0;

export function resetSubscriptionResyncCacheForTest(): void {
  billingCache.clear();
  sessionPollCache.clear();
}

/**
 * A paid plan is kept through a payment grace period: past_due (renewal
 * failed, Stripe is retrying) and incomplete (first payment pending) still
 * entitle. Only canceled / unpaid (retries exhausted) / incomplete_expired /
 * paused drop to Free.
 */
export function isEntitlingStatus(status: string): boolean {
  switch (status) {
    case "active":
    case "trialing":
    case "past_due":
    case "incomplete":
      return true;
    default:
      return false;
  }
}

/**
 * Issue #23: the customer's newest successful charge is the payment behind
 * the current entitlement. A full refund (the money is back with the
 * customer) or a dispute Stripe has not resolved in our favour revokes it.
 * An older refunded or disputed charge is superseded by a later payment, a
 * partial refund keeps the payment, and an unrecognized dispute status
 * revokes too (fail closed). Charges can revoke a plan, never grant one.
 */
export function paymentRevokesEntitlement(charges: readonly StripeCustomerCharge[]): boolean {
  // Stripe lists newest first; skipped/failed charges are not payments.
  const payment = charges.find((charge) => charge.status === "succeeded");
  if (!payment) return false;
  if (payment.refunded) return true;
  if (!payment.disputeStatus) return false;
  return payment.disputeStatus !== "won" && payment.disputeStatus !== "warning_closed";
}

/**
 * The customer's CURRENT billing state (issue #23): the newest entitling
 * subscription grants its price's plan unless the newest successful charge
 * revokes it (full refund / unresolved dispute); no entitling subscription
 * means FREE.
 */
function deriveBilling(
  subscriptions: StripeCustomerSubscription[],
  charges: StripeCustomerCharge[],
): CustomerBilling {
  // Stripe lists newest first, so the first entitling one is the current one.
  const entitling = subscriptions.find((s) => isEntitlingStatus(s.status));
  return {
    plan:
      entitling && !paymentRevokesEntitlement(charges) ? planForStripePrice(entitling.price) : "FREE",
    subscriptionId: entitling?.id ?? null,
    workspaceId: (entitling ?? subscriptions.find((s) => s.workspaceId))?.workspaceId ?? null,
  };
}

/** A comped Workspace (src/lib/comped.ts) never drops below Pro. */
function withComp(workspaceId: string, billing: CustomerBilling): CustomerBilling {
  return billing.plan === "FREE" && isCompedWorkspace(workspaceId) ? { ...billing, plan: "PRO", comped: true } : billing;
}

function matchesRow(
  billing: CustomerBilling,
  workspace: { plan: Plan; stripeSubscriptionId: string | null },
): boolean {
  return billing.plan === workspace.plan && billing.subscriptionId === workspace.stripeSubscriptionId;
}

/**
 * Reads the customer's subscriptions and charges from Stripe and derives the
 * billing state. Charges are read only while a subscription entitles
 * something — a revocation can only take a plan away, never grant one.
 */
async function fetchBilling(customerId: string): Promise<CustomerBilling | { error: string }> {
  const subscriptions = await fetchStripeCustomerSubscriptions(customerId);
  if ("error" in subscriptions) return subscriptions;
  // Charges are only read while a subscription entitles something: refund /
  // dispute state can only revoke a plan, never grant one (issue #23).
  if (!subscriptions.subscriptions.some((s) => isEntitlingStatus(s.status))) {
    return deriveBilling(subscriptions.subscriptions, []);
  }
  const charges = await fetchStripeCustomerCharges(customerId);
  if ("error" in charges) return charges;
  return deriveBilling(subscriptions.subscriptions, charges.charges);
}

/**
 * Reconcile a Workspace's plan against Stripe when a customer is linked,
 * returning the (possibly corrected) plan. Failures are swallowed on purpose:
 * a billing read must render even while Stripe is unreachable — the stored
 * plan stands and the next read retries.
 *
 * `fresh` skips the read throttles (status cache, session poll): for explicit
 * user actions such as the checkout guard, where a stale FREE would allow a
 * duplicate subscription.
 */
export async function reconcileWorkspacePlan(
  workspaceId: string,
  options: { fresh?: boolean } = {},
): Promise<Plan> {
  let workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  if (!isHostedMode()) return workspace.plan;
  // A comped Workspace is lifted to Pro even with no Stripe customer at all.
  if (workspace.plan === "FREE" && isCompedWorkspace(workspace.id)) {
    const lifted = await prisma.workspace.updateMany({
      where: { id: workspace.id, plan: "FREE" },
      data: { plan: "PRO", freePlanPausedAt: null },
    });
    // Losing the race means another write landed first: continue from it.
    workspace =
      lifted.count > 0
        ? { ...workspace, plan: "PRO", freePlanPausedAt: null }
        : await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  }
  if (!stripeSecret()) return workspace.plan;
  const customerId = workspace.stripeCustomerId;
  if (!customerId) return resolveFromCheckoutSession(workspace, options.fresh === true);

  const epoch = webhookEpoch;
  const cached = options.fresh ? undefined : billingCache.get(customerId);
  let billing: CustomerBilling | undefined =
    cached && Date.now() - cached.fetchedAt < RESYNC_CACHE_TTL_MS ? withComp(workspace.id, cached.billing) : undefined;
  // A cached status may only confirm the row. If it disagrees, it may predate
  // a write by another instance (the in-process epoch can't see those), so
  // only a fresh Stripe read is allowed to change the row.
  if (billing && !matchesRow(billing, workspace)) billing = undefined;
  if (!billing) {
    const fetched = await fetchBilling(customerId);
    if ("error" in fetched) return workspace.plan;
    // A webhook synced while this read was in flight: its state is newer.
    if (epoch !== webhookEpoch) return workspace.plan;
    billing = fetched;
    billingCache.set(customerId, { fetchedAt: Date.now(), billing });
    billing = withComp(workspace.id, billing);
  }

  if (matchesRow(billing, workspace)) {
    return workspace.plan;
  }
  // Compare-and-set against the row this read started from: if anything else
  // (a webhook on this or another instance) wrote meanwhile, theirs is
  // newer than our fetch, so keep it and let the next read converge. The
  // in-process epoch above can't see other instances; this can, except when
  // their write left these two columns unchanged.
  const written = await prisma.workspace.updateMany({
    where: {
      id: workspace.id,
      plan: workspace.plan,
      stripeSubscriptionId: workspace.stripeSubscriptionId,
    },
    data: {
      plan: billing.plan,
      stripeSubscriptionId: billing.subscriptionId,
      // Paying lifts the Free plan pause (src/lib/service-pause.ts); a
      // downgrade starts a fresh Free grace window.
      ...(billing.plan !== "FREE" ? { freePlanPausedAt: null } : {}),
      ...(billing.plan === "FREE" && workspace.plan !== "FREE" ? { freePlanSince: new Date() } : {}),
    },
  });
  // A webhook may have synced during the write; never leave a pre-webhook
  // status cached.
  if (written.count > 0) await stampSubscribed(workspace.id, billing);
  if (epoch !== webhookEpoch || written.count === 0) billingCache.delete(customerId);
  if (written.count === 0) {
    return (await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id }, select: { plan: true } })).plan;
  }
  return billing.plan;
}

/**
 * First-checkout backstop: the customer link is only written by a sync, so a
 * Workspace whose linking webhook was lost has no customer to re-sync by.
 * Resolve it from the Checkout Session persisted when checkout started: once
 * the session completed it names the customer, and syncing that customer
 * links the Workspace (when it has an entitling subscription). Open sessions are polled at most once per cache TTL;
 * expired ones are forgotten.
 */
async function resolveFromCheckoutSession(
  workspace: { id: string; plan: Plan; stripeCheckoutSessionId: string | null },
  fresh: boolean,
): Promise<Plan> {
  const sessionId = workspace.stripeCheckoutSessionId;
  if (!sessionId) return workspace.plan;
  const polledAt = sessionPollCache.get(sessionId);
  if (!fresh && polledAt !== undefined && Date.now() - polledAt < RESYNC_CACHE_TTL_MS) return workspace.plan;

  const session = await fetchStripeCheckoutSession(sessionId);
  if ("error" in session) return workspace.plan;
  if (session.status === "expired") {
    await prisma.workspace.updateMany({
      where: { id: workspace.id, stripeCheckoutSessionId: sessionId },
      data: { stripeCheckoutSessionId: null },
    });
    return workspace.plan;
  }
  if (session.status !== "complete" || !session.customerId) {
    sessionPollCache.set(sessionId, Date.now());
    return workspace.plan;
  }
  try {
    await syncCustomerBilling(session.customerId);
  } catch {
    // Stripe unreachable for the second call: a billing read must still
    // render. The next read retries (the session stays on the Workspace).
    return workspace.plan;
  }
  const synced = await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id }, select: { plan: true } });
  return synced.plan;
}

/**
 * Webhook trigger (issue #202): fetch the customer's subscriptions from the
 * Stripe API and write the current state keyed by stripeCustomerId. Returns
 * the synced Workspace id, or null when the customer maps to no Workspace.
 * Throws when Stripe cannot be read so the webhook answers 500 and Stripe
 * retries; a state write is never guessed from the event payload.
 *
 * An unlinked customer is linked on first sync through the workspaceId
 * stamped on its subscription at checkout (read from the API response, not
 * the event). A Workspace already linked to a different customer is left
 * alone.
 */
export async function syncCustomerBilling(customerId: string): Promise<string | null> {
  // Bump before AND after: a read that fetched before this sync must not
  // write or cache its older state on either side of our write.
  invalidateReads(customerId);
  try {
    return await syncFromStripe(customerId);
  } finally {
    invalidateReads(customerId);
  }
}

function invalidateReads(customerId: string): void {
  webhookEpoch += 1;
  billingCache.delete(customerId);
}

const SYNC_MAX_ATTEMPTS = 3;

async function syncFromStripe(customerId: string): Promise<string | null> {
  // The row is read BEFORE the Stripe fetch and written with a compare-and-set
  // against that read: a concurrent sync (this or another instance) that lands
  // between our fetch and our write makes the write a no-op, and we re-derive
  // from Stripe's newer state instead of reverting it.
  for (let attempt = 0; attempt < SYNC_MAX_ATTEMPTS; attempt += 1) {
    const linked = await prisma.workspace.findUnique({
      where: { stripeCustomerId: customerId },
      select: { id: true, plan: true, stripeSubscriptionId: true },
    });
    const fetched = await fetchBilling(customerId);
    if ("error" in fetched) throw new Error(`Stripe subscription sync failed: ${fetched.error}`);
    // The comp is keyed only on an already-linked row.
    const billing = linked ? withComp(linked.id, fetched) : fetched;
    const state = {
      plan: billing.plan,
      stripeSubscriptionId: billing.subscriptionId,
      // Paying lifts the Free plan pause (src/lib/service-pause.ts); a
      // downgrade starts a fresh Free grace window.
      ...(billing.plan !== "FREE" ? { freePlanPausedAt: null } : {}),
      ...(billing.plan === "FREE" && linked && linked.plan !== "FREE" ? { freePlanSince: new Date() } : {}),
    };

    if (linked) {
      if (matchesRow(billing, linked)) return linked.id;
      const written = await prisma.workspace.updateMany({
        where: { id: linked.id, plan: linked.plan, stripeSubscriptionId: linked.stripeSubscriptionId },
        data: state,
      });
      if (written.count > 0) {
        await stampSubscribed(linked.id, billing);
        return linked.id;
      }
      continue;
    }
    // Only a customer with an entitling subscription is worth linking: a
    // fully canceled one (e.g. deleted in Stripe) must not be resurrected.
    if (!billing.workspaceId || billing.plan === "FREE") return null;

    const claimed = await prisma.workspace.updateMany({
      where: { id: billing.workspaceId, stripeCustomerId: null },
      data: { ...state, stripeCustomerId: customerId, stripeCheckoutSessionId: null },
    });
    if (claimed.count > 0) {
      await stampSubscribed(billing.workspaceId, billing);
      return billing.workspaceId;
    }

    // Lost a race to link this customer: go around and update the linked row.
    // Otherwise the Workspace is gone or linked to another customer: give up.
    const raced = await prisma.workspace.findUnique({ where: { stripeCustomerId: customerId }, select: { id: true } });
    if (!raced) return null;
  }
  throw new Error("Stripe subscription sync contended; retrying via Stripe redelivery");
}

/**
 * Activation funnel (docs/analytics.md): the first time a sync wrote a paid
 * Stripe subscription. A plan that only a comp grants never counts, even
 * when a refunded subscription id is still attached.
 * Called after a plan write; set once, never moved.
 */
async function stampSubscribed(
  workspaceId: string,
  billing: CustomerBilling,
): Promise<void> {
  // A comp can sit on a refunded subscription that still has an id: only a
  // plan Stripe itself grants counts.
  if (billing.plan === "FREE" || billing.comped || !billing.subscriptionId) return;
  await prisma.workspace.updateMany({
    where: { id: workspaceId, subscribedAt: null },
    data: { subscribedAt: new Date() },
  });
}

/**
 * Forget a Stripe customer that no longer exists in Stripe (deleted in the
 * dashboard), so checkout can create a fresh one instead of failing forever.
 */
export async function clearStripeCustomerLink(workspaceId: string, customerId: string): Promise<void> {
  await prisma.workspace.updateMany({
    where: { id: workspaceId, stripeCustomerId: customerId },
    data: { stripeCustomerId: null, stripeSubscriptionId: null, stripeCheckoutSessionId: null },
  });
}
