import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import { fakeStripe } from "@/test/stripe-fake";
import { prisma } from "@/lib/prisma";
import {
  isEntitlingStatus,
  paymentRevokesEntitlement,
  reconcileWorkspacePlan,
  resetSubscriptionResyncCacheForTest,
  syncCustomerBilling,
} from "@/lib/billing";
import type { StripeCustomerCharge } from "@/lib/stripe";

let db: TestDb;
let stripe: ReturnType<typeof fakeStripe>;

async function seedWorkspace(
  plan: "FREE" | "PRO" | "BUSINESS",
  stripeCustomerId: string | null,
  stripeSubscriptionId: string | null = null,
  stripeCheckoutSessionId: string | null = null,
) {
  const user = await createTestUser(db.prisma, { email: `founder-${Math.random().toString(36).slice(2, 10)}@example.com` });
  return db.prisma.workspace.create({
    data: {
      name: "Acme",
      plan,
      stripeCustomerId,
      stripeSubscriptionId,
      stripeCheckoutSessionId,
      memberships: { create: { userId: user.id, role: "ADMIN" } },
    },
  });
}

async function state(workspaceId: string) {
  const w = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } });
  return { plan: w.plan, stripeCustomerId: w.stripeCustomerId, stripeSubscriptionId: w.stripeSubscriptionId };
}

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await stopTestDb(db);
});

beforeEach(async () => {
  process.env.HOSTED_MODE = "1";
  process.env.STRIPE_SECRET_KEY = "sk_test_1";
  resetSubscriptionResyncCacheForTest();
  stripe = fakeStripe();
  vi.stubGlobal("fetch", stripe.fetch);
  await db.prisma.processedStripeEvent.deleteMany();
  await db.prisma.usageNotification.deleteMany();
  await db.prisma.membership.deleteMany();
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
});

describe("entitling subscription status (grace period)", () => {
  it.each([
    ["active", true],
    ["trialing", true],
    ["past_due", true],
    ["incomplete", true],
    ["canceled", false],
    ["unpaid", false],
    ["incomplete_expired", false],
    ["paused", false],
  ] as const)("%s -> %s", (status, entitles) => {
    expect(isEntitlingStatus(status)).toBe(entitles);
  });
});

describe("plan from the subscribed Stripe price", () => {
  beforeEach(() => {
    process.env.STRIPE_BUSINESS_MONTHLY_PRICE_ID = "price_biz_m";
    process.env.STRIPE_PRO_ANNUAL_PRICE_ID = "price_pro_y";
  });

  it.each([
    ["Business by configured price id", { id: "price_biz_m" }, "BUSINESS"],
    ["Business by lookup key when the id is not configured", { id: "price_other", lookup_key: "supportseal_business_annual" }, "BUSINESS"],
    ["Pro annual by configured price id", { id: "price_pro_y" }, "PRO"],
    ["Pro by lookup key", { id: "price_other", lookup_key: "supportseal_pro_monthly" }, "PRO"],
    ["the retired $39 Pro price", { id: "price_old", lookup_key: "supportseal_pro" }, "PRO"],
    ["an unknown price", { id: "price_unknown" }, "PRO"],
  ] as const)("%s -> %s", async (_label, price, plan) => {
    const workspace = await seedWorkspace("FREE", "cus_1");
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "active", price }]);

    expect(await reconcileWorkspacePlan(workspace.id)).toBe(plan);
    expect(await state(workspace.id)).toMatchObject({ plan });
  });

  it("downgrades a Business Workspace to Free when the subscription is canceled", async () => {
    const workspace = await seedWorkspace("BUSINESS", "cus_1", "sub_1");
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled", price: { id: "price_biz_m" } }]);

    expect(await reconcileWorkspacePlan(workspace.id, { fresh: true })).toBe("FREE");
  });

  it("stamps the downgrade to Free so the Free grace window starts there", async () => {
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    const before = Date.now();
    await syncCustomerBilling("cus_1");
    const row = await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(row.plan).toBe("FREE");
    expect(row.freePlanSince?.getTime()).toBeGreaterThanOrEqual(before);

    // Already on Free: a later sync does not move the stamp.
    const stamped = row.freePlanSince;
    resetSubscriptionResyncCacheForTest();
    await reconcileWorkspacePlan(workspace.id, { fresh: true });
    const again = await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(again.freePlanSince).toEqual(stamped);
  });

  it("links a first-time Business checkout through the webhook sync", async () => {
    const workspace = await seedWorkspace("FREE", null);
    stripe.customers.set("cus_new", [
      { id: "sub_new", status: "active", workspaceId: workspace.id, price: { id: "price_biz_m" } },
    ]);

    expect(await syncCustomerBilling("cus_new")).toBe(workspace.id);
    expect(await state(workspace.id)).toEqual({ plan: "BUSINESS", stripeCustomerId: "cus_new", stripeSubscriptionId: "sub_new" });
  });
});

describe("activation funnel: first paid subscription", () => {
  const subscribedAt = async (id: string) =>
    (await prisma.workspace.findUniqueOrThrow({ where: { id } })).subscribedAt;

  it("stamps the first paid subscription once, and keeps it after a cancellation and a new one", async () => {
    const workspace = await seedWorkspace("FREE", null);
    stripe.customers.set("cus_new", [{ id: "sub_new", status: "active", workspaceId: workspace.id }]);
    await syncCustomerBilling("cus_new");
    const stamped = await subscribedAt(workspace.id);
    expect(stamped).not.toBeNull();

    stripe.customers.set("cus_new", [{ id: "sub_new", status: "canceled" }]);
    await syncCustomerBilling("cus_new");
    stripe.customers.set("cus_new", [{ id: "sub_again", status: "active" }]);
    await syncCustomerBilling("cus_new");
    expect(await state(workspace.id)).toMatchObject({ plan: "PRO", stripeSubscriptionId: "sub_again" });
    expect(await subscribedAt(workspace.id)).toEqual(stamped);
  });

  it("stamps a subscription found by the lazy re-sync on a billing read", async () => {
    const workspace = await seedWorkspace("FREE", "cus_1");
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "active" }]);
    expect(await reconcileWorkspacePlan(workspace.id, { fresh: true })).toBe("PRO");
    expect(await subscribedAt(workspace.id)).not.toBeNull();
  });

  it("does not stamp a comped Workspace whose refunded subscription still has an id", async () => {
    const workspace = await seedWorkspace("PRO", "cus_comp", "sub_old");
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = workspace.id;
    try {
      stripe.customers.set("cus_comp", [{ id: "sub_new", status: "active" }]);
      stripe.charges.set("cus_comp", [{ id: "ch_refund", refunded: true }]);
      await syncCustomerBilling("cus_comp");
      expect(await state(workspace.id)).toMatchObject({ plan: "PRO", stripeSubscriptionId: "sub_new" });
      expect(await subscribedAt(workspace.id)).toBeNull();
    } finally {
      delete process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS;
    }
  });

  it("does not stamp a sync that leaves the Workspace on Free", async () => {
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    await syncCustomerBilling("cus_1");
    expect(await subscribedAt(workspace.id)).toBeNull();
  });
});

describe("lazy subscription re-sync (issue #202)", () => {
  it("re-syncs a workspace stranded on FREE after a missed webhook, keyed by customer", async () => {
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "active" }]);
    const workspace = await seedWorkspace("FREE", "cus_1");

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");

    expect(await state(workspace.id)).toEqual({ plan: "PRO", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1" });
    // subscriptions first, then the charges behind the entitlement (issue #23)
    expect(stripe.fetch).toHaveBeenCalledTimes(2);
    expect(stripe.calls.map((url) => new URL(url).pathname)).toEqual(["/v1/subscriptions", "/v1/charges"]);
    expect(stripe.fetch).toHaveBeenCalledWith(
      "https://api.stripe.com/v1/subscriptions?customer=cus_1&status=all&limit=20",
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: "Bearer sk_test_1" }),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("caches the Stripe read for ~5 minutes per customer", async () => {
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "active" }]);
    stripe.customers.set("cus_2", [{ id: "sub_2", status: "active" }]);
    const workspace = await seedWorkspace("FREE", "cus_1");

    await reconcileWorkspacePlan(workspace.id);
    await reconcileWorkspacePlan(workspace.id);
    await reconcileWorkspacePlan(workspace.id);
    expect(stripe.fetch).toHaveBeenCalledTimes(2);

    const other = await seedWorkspace("FREE", "cus_2");
    await reconcileWorkspacePlan(other.id);
    expect(stripe.fetch).toHaveBeenCalledTimes(4);

    // expiry: after the cache is dropped the next read hits Stripe again
    resetSubscriptionResyncCacheForTest();
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
  });

  it("downgrades and clears the subscription link when Stripe reports it canceled", async () => {
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
    expect(await state(workspace.id)).toEqual({ plan: "FREE", stripeCustomerId: "cus_1", stripeSubscriptionId: null });
  });

  it("keeps Pro through past_due and incomplete, drops it on unpaid", async () => {
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");

    for (const status of ["past_due", "incomplete"]) {
      resetSubscriptionResyncCacheForTest();
      stripe.customers.set("cus_1", [{ id: "sub_1", status }]);
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    }
    resetSubscriptionResyncCacheForTest();
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "unpaid" }]);
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
  });

  it("derives the plan from the customer's current subscription, not a stale one", async () => {
    // newest first: the live resubscription outranks the old canceled one
    stripe.customers.set("cus_1", [
      { id: "sub_new", status: "active" },
      { id: "sub_old", status: "canceled" },
    ]);
    const workspace = await seedWorkspace("FREE", "cus_1", "sub_old");

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    expect((await state(workspace.id)).stripeSubscriptionId).toBe("sub_new");
  });

  it("keeps the stored plan when Stripe is unreachable (no error caching)", async () => {
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");

    for (const mode of ["http", "network"] as const) {
      stripe.failWith.mode = mode;
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    }
    expect(stripe.fetch).toHaveBeenCalledTimes(2); // failures are not cached

    stripe.failWith.mode = "none";
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
  });

  it("self-hosted never touches Stripe (FR-HOST-01)", async () => {
    process.env.HOSTED_MODE = "";
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    expect(stripe.fetch).not.toHaveBeenCalled();
  });

  it("skips Stripe without a key or a linked customer", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    const withCustomer = await seedWorkspace("FREE", "cus_1");
    expect(await reconcileWorkspacePlan(withCustomer.id)).toBe("FREE");

    process.env.STRIPE_SECRET_KEY = "sk_test_1";
    const unlinked = await seedWorkspace("FREE", null);
    expect(await reconcileWorkspacePlan(unlinked.id)).toBe("FREE");
    expect(stripe.fetch).not.toHaveBeenCalled();
  });

  it("a read whose fetch raced a webhook sync neither writes nor caches its older state", async () => {
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");

    // The read fetches the pre-webhook "canceled" state, then the customer
    // reactivates and the webhook sync lands before the read resumes.
    const realFetch = stripe.fetch.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    stripe.fetch.mockImplementationOnce(async (input) => {
      const stale = await realFetch(input);
      await gate;
      return stale;
    });
    const read = reconcileWorkspacePlan(workspace.id);
    await vi.waitFor(() => expect(stripe.fetch).toHaveBeenCalledTimes(1));

    stripe.customers.set("cus_1", [{ id: "sub_1", status: "active" }]);
    await syncCustomerBilling("cus_1");
    release();

    expect(await read).toBe("PRO");
    expect((await state(workspace.id)).plan).toBe("PRO");
    // nothing stale was cached: the next read consults Stripe again
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
  });

  describe("first checkout whose linking webhook was lost", () => {
    it("links the customer from the completed Checkout Session and upgrades", async () => {
      const workspace = await seedWorkspace("FREE", null, null, "cs_1");
      stripe.sessions.set("cs_1", { status: "complete", customer: "cus_new" });
      stripe.customers.set("cus_new", [{ id: "sub_new", status: "active", workspaceId: workspace.id }]);

      expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
      expect(await state(workspace.id)).toEqual({ plan: "PRO", stripeCustomerId: "cus_new", stripeSubscriptionId: "sub_new" });
      await expect(db.prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } })).resolves.toMatchObject({
        stripeCheckoutSessionId: null,
      });

      // linked now: later reads go straight to the customer
      stripe.calls.length = 0;
      resetSubscriptionResyncCacheForTest();
      await reconcileWorkspacePlan(workspace.id);
      expect(stripe.calls.map((url) => new URL(url).pathname)).toEqual(["/v1/subscriptions", "/v1/charges"]);
    });

    it("polls an open session at most once per cache window and stays FREE", async () => {
      const workspace = await seedWorkspace("FREE", null, null, "cs_open");
      stripe.sessions.set("cs_open", { status: "open", customer: null });

      expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
      expect(stripe.fetch).toHaveBeenCalledTimes(1);

      // the customer pays later: the next window picks it up
      resetSubscriptionResyncCacheForTest();
      stripe.sessions.set("cs_open", { status: "complete", customer: "cus_late" });
      stripe.customers.set("cus_late", [{ id: "sub_late", status: "active", workspaceId: workspace.id }]);
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    });

    it("forgets an expired session and keeps the stored plan when Stripe is unreachable", async () => {
      const workspace = await seedWorkspace("FREE", null, null, "cs_old");

      stripe.failWith.mode = "http";
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
      await expect(db.prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } })).resolves.toMatchObject({
        stripeCheckoutSessionId: "cs_old",
      });

      stripe.failWith.mode = "none";
      stripe.sessions.set("cs_old", { status: "expired", customer: null });
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
      await expect(db.prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } })).resolves.toMatchObject({
        stripeCheckoutSessionId: null,
      });
    });

    it("keeps the stored plan when the subscription read after a completed session fails", async () => {
      const workspace = await seedWorkspace("FREE", null, null, "cs_flaky");
      stripe.sessions.set("cs_flaky", { status: "complete", customer: "cus_flaky" });
      stripe.customers.set("cus_flaky", [{ id: "sub_f", status: "active", workspaceId: workspace.id }]);
      const realFetch = stripe.fetch.getMockImplementation()!;
      stripe.fetch.mockImplementation(async (input) =>
        String(input).includes("/v1/subscriptions")
          ? new Response(JSON.stringify({ error: { message: "boom" } }), { status: 503 })
          : realFetch(input),
      );

      expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");

      stripe.fetch.mockImplementation(realFetch);
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    });

    it("fresh bypasses the poll throttle, so an explicit action sees a just-paid session", async () => {
      const workspace = await seedWorkspace("FREE", null, null, "cs_throttled");
      stripe.sessions.set("cs_throttled", { status: "open", customer: null });
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");

      stripe.sessions.set("cs_throttled", { status: "complete", customer: "cus_t" });
      stripe.customers.set("cus_t", [{ id: "sub_t", status: "active", workspaceId: workspace.id }]);
      expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE"); // throttled
      expect(await reconcileWorkspacePlan(workspace.id, { fresh: true })).toBe("PRO");
    });
  });

  it("fresh bypasses the status cache for a linked customer", async () => {
    const workspace = await seedWorkspace("FREE", "cus_1");
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");

    stripe.customers.set("cus_1", [{ id: "sub_2", status: "active" }]);
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE"); // cached
    expect(await reconcileWorkspacePlan(workspace.id, { fresh: true })).toBe("PRO");
  });

  it("never overwrites a write that landed after this read started (compare-and-set)", async () => {
    stripe.customers.set("cus_1", [{ id: "sub_1", status: "canceled" }]);
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_1");

    // Another instance's webhook switches the subscription while our fetch is in flight.
    const realFetch = stripe.fetch.getMockImplementation()!;
    stripe.fetch.mockImplementationOnce(async (input) => {
      const stale = await realFetch(input);
      await db.prisma.workspace.update({ where: { id: workspace.id }, data: { stripeSubscriptionId: "sub_2" } });
      return stale;
    });

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    expect(await state(workspace.id)).toEqual({ plan: "PRO", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_2" });
  });

  it("a cached status never changes the row: a disagreeing cache hit forces a fresh read", async () => {
    stripe.customers.set("cus_1", [{ id: "sub_old", status: "canceled" }]);
    const workspace = await seedWorkspace("PRO", "cus_1", "sub_old");
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE"); // caches {FREE, null}

    // Another instance's webhook re-subscribed: the row is PRO/sub_new, but
    // this process still holds the pre-webhook cache entry.
    await db.prisma.workspace.update({ where: { id: workspace.id }, data: { plan: "PRO", stripeSubscriptionId: "sub_new" } });
    stripe.customers.set("cus_1", [{ id: "sub_new", status: "active" }]);

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    expect(await state(workspace.id)).toEqual({ plan: "PRO", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_new" });
  });

  it("does not link a customer without an entitling subscription (a cleared deleted customer stays cleared)", async () => {
    const workspace = await seedWorkspace("FREE", null, null, "cs_dead");
    stripe.sessions.set("cs_dead", { status: "complete", customer: "cus_dead" });
    stripe.customers.set("cus_dead", [{ id: "sub_dead", status: "canceled", workspaceId: workspace.id }]);

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
    expect(await state(workspace.id)).toEqual({ plan: "FREE", stripeCustomerId: null, stripeSubscriptionId: null });
    expect(await syncCustomerBilling("cus_dead")).toBeNull();
    expect((await state(workspace.id)).stripeCustomerId).toBeNull();
  });
});

describe("refunds and disputes revoke the current payment (issue #23)", () => {
  /** A clean successful charge; overrides shape the payment's history. */
  function charge(overrides: Partial<StripeCustomerCharge> = {}): StripeCustomerCharge {
    return { id: "ch_1", status: "succeeded", refunded: false, disputeStatus: null, ...overrides };
  }

  it.each([
    ["a fully refunded payment", [charge({ refunded: true })], true],
    ["a partially refunded payment", [charge({ refunded: false })], false],
    ["an open dispute (needs_response)", [charge({ disputeStatus: "needs_response" })], true],
    ["a dispute under review", [charge({ disputeStatus: "under_review" })], true],
    ["an open fraud inquiry", [charge({ disputeStatus: "warning_needs_response" })], true],
    ["a lost dispute", [charge({ disputeStatus: "lost" })], true],
    ["a won dispute", [charge({ disputeStatus: "won" })], false],
    ["a closed fraud inquiry", [charge({ disputeStatus: "warning_closed" })], false],
    ["an unrecognized dispute status (fails closed)", [charge({ disputeStatus: "future_status" })], true],
    ["an unreadable dispute (fails closed)", [charge({ disputeStatus: "unknown" })], true],
    ["a failed charge is not a payment", [charge({ status: "failed", refunded: true })], false],
    ["no charges yet (trial, or checkout just completed)", [], false],
    ["a refund of an older payment", [charge({ id: "ch_now" }), charge({ id: "ch_old", refunded: true })], false],
    ["the newest payment refunded behind a clean older one", [charge({ id: "ch_now", refunded: true }), charge({ id: "ch_old" })], true],
  ] as const)("%s -> revokes: %s", (_label, charges, expected) => {
    expect(paymentRevokesEntitlement(charges)).toBe(expected);
  });

  it("a full refund downgrades Pro to Free and starts the Free grace window", async () => {
    const workspace = await seedWorkspace("PRO", "cus_refund", "sub_refund");
    stripe.customers.set("cus_refund", [{ id: "sub_refund", status: "active" }]);
    stripe.charges.set("cus_refund", [{ id: "ch_refund", refunded: true }]);
    const before = Date.now();

    expect(await syncCustomerBilling("cus_refund")).toBe(workspace.id);
    const row = await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(row.plan).toBe("FREE");
    expect(row.stripeCustomerId).toBe("cus_refund"); // the link survives for recovery
    expect(row.freePlanSince?.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("an open dispute suspends the plan; a won dispute restores it", async () => {
    const workspace = await seedWorkspace("PRO", "cus_disp", "sub_disp");
    stripe.customers.set("cus_disp", [{ id: "sub_disp", status: "active" }]);

    stripe.charges.set("cus_disp", [{ id: "ch_disp", dispute: { status: "needs_response" } }]);
    await syncCustomerBilling("cus_disp");
    expect((await state(workspace.id)).plan).toBe("FREE");

    stripe.charges.set("cus_disp", [{ id: "ch_disp", dispute: { status: "won" } }]);
    await syncCustomerBilling("cus_disp");
    expect((await state(workspace.id)).plan).toBe("PRO");
  });

  it("a lost dispute stays Free until a later successful payment heals the plan", async () => {
    const workspace = await seedWorkspace("PRO", "cus_lost", "sub_lost");
    stripe.customers.set("cus_lost", [{ id: "sub_lost", status: "active" }]);

    stripe.charges.set("cus_lost", [{ id: "ch_1", dispute: { status: "lost" } }]);
    await syncCustomerBilling("cus_lost");
    expect((await state(workspace.id)).plan).toBe("FREE");

    // renewal: the newer successful charge outranks the lost-dispute one
    stripe.charges.set("cus_lost", [{ id: "ch_2" }, { id: "ch_1", dispute: { status: "lost" } }]);
    await syncCustomerBilling("cus_lost");
    expect((await state(workspace.id)).plan).toBe("PRO");
  });

  it("the lazy read path reconciles refunds too (billing page)", async () => {
    const workspace = await seedWorkspace("PRO", "cus_read", "sub_read");
    stripe.customers.set("cus_read", [{ id: "sub_read", status: "active" }]);
    stripe.charges.set("cus_read", [{ id: "ch_read", refunded: true }]);

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
  });

  it("charges are only read while a subscription entitles something", async () => {
    stripe.customers.set("cus_none", [{ id: "sub_none", status: "canceled" }]);
    const workspace = await seedWorkspace("PRO", "cus_none", "sub_none");

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
    expect(stripe.calls.map((url) => new URL(url).pathname)).toEqual(["/v1/subscriptions"]);
  });

  it("pages past a run of failed charges to find the last real payment", async () => {
    const workspace = await seedWorkspace("PRO", "cus_page", "sub_page");
    stripe.customers.set("cus_page", [{ id: "sub_page", status: "active" }]);
    // failed renewal attempts (newest first) bury the refunded payment
    const failed = Array.from({ length: 120 }, (_, i) => ({ id: `ch_f${i}`, status: "failed" }));
    stripe.charges.set("cus_page", [...failed, { id: "ch_paid", refunded: true }]);

    expect(await syncCustomerBilling("cus_page")).toBe(workspace.id);
    expect((await state(workspace.id)).plan).toBe("FREE");
  });

  it("never derives from a truncated charge list: the page bound fails the sync", async () => {
    const workspace = await seedWorkspace("PRO", "cus_bound", "sub_bound");
    stripe.customers.set("cus_bound", [{ id: "sub_bound", status: "active" }]);
    // more failed charges than the pagination walks: "no revocation" here
    // would be a guess from incomplete data
    const failed = Array.from({ length: 301 }, (_, i) => ({ id: `ch_b${i}`, status: "failed" }));
    stripe.charges.set("cus_bound", failed);

    await expect(syncCustomerBilling("cus_bound")).rejects.toThrow("stripe-request-failed");
    // the read path keeps the stored plan instead of writing a guess
    resetSubscriptionResyncCacheForTest();
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
  });
});

describe("comped Workspaces stay on Pro (HOSTED_COMPED_PRO_WORKSPACE_IDS)", () => {
  afterEach(() => {
    delete process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS;
  });

  it("a cached Free Stripe state confirms a comped Pro row without another Stripe read", async () => {
    const workspace = await seedWorkspace("PRO", "cus_compc", "sub_compc");
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = workspace.id;
    stripe.customers.set("cus_compc", [{ id: "sub_compc", status: "active" }]);
    stripe.charges.set("cus_compc", [{ id: "ch_compc", refunded: true }]);

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    const reads = stripe.calls.length;
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    expect(stripe.calls.length).toBe(reads);
  });

  it("a webhook sync lifts a linked comped Free Workspace and clears its pause", async () => {
    const workspace = await seedWorkspace("FREE", "cus_compw", null);
    await prisma.workspace.update({ where: { id: workspace.id }, data: { freePlanPausedAt: new Date() } });
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = workspace.id;
    stripe.customers.set("cus_compw", [{ id: "sub_compw", status: "canceled" }]);

    await syncCustomerBilling("cus_compw");
    const row = await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(row.plan).toBe("PRO");
    expect(row.freePlanPausedAt).toBeNull();
  });

  it("un-listing a linked Workspace reverts it to Free on the next sync and read", async () => {
    const workspace = await seedWorkspace("PRO", "cus_compu", null);
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = workspace.id;
    stripe.customers.set("cus_compu", [{ id: "sub_compu", status: "canceled" }]);
    await syncCustomerBilling("cus_compu");
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO"); // caches the raw Stripe state
    expect((await state(workspace.id)).plan).toBe("PRO");

    delete process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS;
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("FREE");
    await syncCustomerBilling("cus_compu");
    const row = await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(row.plan).toBe("FREE");
    expect(row.freePlanSince).not.toBeNull();
  });

  it("a full refund keeps a comped Workspace on Pro", async () => {
    const workspace = await seedWorkspace("PRO", "cus_comp", "sub_comp");
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = ` other-id , ${workspace.id}`;
    stripe.customers.set("cus_comp", [{ id: "sub_comp", status: "active" }]);
    stripe.charges.set("cus_comp", [{ id: "ch_comp", refunded: true }]);

    expect(await syncCustomerBilling("cus_comp")).toBe(workspace.id);
    expect((await state(workspace.id)).plan).toBe("PRO");
    resetSubscriptionResyncCacheForTest();
    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
  });

  it("a canceled subscription keeps a comped Workspace on Pro; a paid Business plan still wins", async () => {
    const workspace = await seedWorkspace("PRO", "cus_comp2", "sub_comp2");
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = workspace.id;
    stripe.customers.set("cus_comp2", [{ id: "sub_comp2", status: "canceled" }]);
    await syncCustomerBilling("cus_comp2");
    expect(await state(workspace.id)).toMatchObject({ plan: "PRO", stripeSubscriptionId: null });

    stripe.customers.set("cus_comp2", [
      { id: "sub_biz", status: "active", price: { id: "price_biz", lookup_key: "supportseal_business_monthly" } },
    ]);
    await syncCustomerBilling("cus_comp2");
    expect((await state(workspace.id)).plan).toBe("BUSINESS");
  });

  it("lifts a comped Free Workspace with no Stripe customer to Pro and clears the pause", async () => {
    const workspace = await seedWorkspace("FREE", null);
    await prisma.workspace.update({ where: { id: workspace.id }, data: { freePlanPausedAt: new Date() } });
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = workspace.id;

    expect(await reconcileWorkspacePlan(workspace.id)).toBe("PRO");
    const row = await prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id } });
    expect(row.plan).toBe("PRO");
    expect(row.freePlanPausedAt).toBeNull();
  });

  it("does not comp unlisted Workspaces, and self-hosted ignores the list", async () => {
    const listed = await seedWorkspace("FREE", null);
    const unlisted = await seedWorkspace("FREE", null);
    process.env.HOSTED_COMPED_PRO_WORKSPACE_IDS = listed.id;
    expect(await reconcileWorkspacePlan(unlisted.id)).toBe("FREE");

    process.env.HOSTED_MODE = "";
    expect(await reconcileWorkspacePlan(listed.id)).toBe("FREE");
  });
});
