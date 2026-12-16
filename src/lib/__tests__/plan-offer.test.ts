import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";
import {
  clearSettledPlanOffer,
  dashboardPlanOffer,
  dismissPlanOffer,
  planOfferFor,
  rememberPlanOffer,
} from "@/lib/plan-offer";
import type { WorkspaceContext } from "@/lib/workspace";

/**
 * A paid plan picked on the pricing page no longer opens checkout at
 * sign-up (decided 2026-12-15): the Workspace starts on Free and the pick is
 * kept on it as an offer, shown after the first test message.
 */

let db: TestDb;
let alpha: WorkspaceContext;
let beta: WorkspaceContext;
const originalHosted = process.env.HOSTED_MODE;

async function makeWorkspace(name: string, email: string): Promise<WorkspaceContext> {
  const owner = await createTestUser(db.prisma, { email });
  const workspace = await db.prisma.workspace.create({
    data: { name, plan: "FREE", memberships: { create: { userId: owner.id, role: "ADMIN" } } },
  });
  return {
    user: { id: owner.id, name: "Owner", email },
    workspace: { id: workspace.id, name, plan: "FREE", pendingPlanOffer: null },
    role: "ADMIN",
  };
}

/** The context as the next request would load it. */
async function reload(ctx: WorkspaceContext): Promise<WorkspaceContext> {
  const row = await db.prisma.workspace.findUniqueOrThrow({ where: { id: ctx.workspace.id } });
  return { ...ctx, workspace: { id: row.id, name: row.name, plan: row.plan, pendingPlanOffer: row.pendingPlanOffer } };
}

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await stopTestDb(db);
});

beforeEach(async () => {
  process.env.HOSTED_MODE = "1";
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
  alpha = await makeWorkspace("Alpha", "alpha@example.com");
  beta = await makeWorkspace("Beta", "beta@example.com");
});

afterEach(() => {
  if (originalHosted === undefined) delete process.env.HOSTED_MODE;
  else process.env.HOSTED_MODE = originalHosted;
});

describe("plan offer after a paid plan was picked at sign-up", () => {
  it("keeps the pick on the Workspace, which stays on Free", async () => {
    await rememberPlanOffer(alpha.workspace.id, { plan: "pro", interval: "year" });
    const ctx = await reload(alpha);
    expect(ctx.workspace.plan).toBe("FREE");
    expect(planOfferFor(ctx)).toEqual({
      intent: { plan: "pro", interval: "year" },
      planName: "Pro",
      href: "/settings/billing?plan=pro&interval=year",
    });
    // Nothing about Stripe was written: no card, no checkout session.
    const row = await db.prisma.workspace.findUniqueOrThrow({ where: { id: alpha.workspace.id } });
    expect(row.stripeCustomerId).toBeNull();
    expect(row.stripeCheckoutSessionId).toBeNull();
  });

  it("offers nothing without a pick, to an Agent, or for a tampered value", async () => {
    expect(planOfferFor(alpha)).toBeNull();
    await rememberPlanOffer(alpha.workspace.id, { plan: "business", interval: "month" });
    const ctx = await reload(alpha);
    expect(planOfferFor({ ...ctx, role: "AGENT" })).toBeNull();
    expect(planOfferFor({ ...ctx, workspace: { ...ctx.workspace, pendingPlanOffer: "enterprise.decade" } })).toBeNull();
  });

  it("the dashboard banner waits for the first Conversation and yields to a usage banner", async () => {
    await rememberPlanOffer(alpha.workspace.id, { plan: "pro", interval: "month" });
    const ctx = await reload(alpha);
    const seen = { firstConversationArrived: true, usageBannerShown: false };
    expect(dashboardPlanOffer(ctx, seen)?.planName).toBe("Pro");
    expect(dashboardPlanOffer(ctx, { ...seen, firstConversationArrived: false })).toBeNull();
    expect(dashboardPlanOffer(ctx, { ...seen, usageBannerShown: true })).toBeNull();
    expect(dashboardPlanOffer({ ...ctx, role: "AGENT" }, seen)).toBeNull();
  });

  it("offers nothing on a paid or comped Workspace, and drops the pick for good", async () => {
    await rememberPlanOffer(alpha.workspace.id, { plan: "pro", interval: "month" });
    // Paid through checkout, or comped: both are stored as plan = PRO.
    await db.prisma.workspace.update({ where: { id: alpha.workspace.id }, data: { plan: "PRO" } });
    const paid = await reload(alpha);
    expect(planOfferFor(paid)).toBeNull();
    await clearSettledPlanOffer(paid);

    // A later downgrade to Free must not bring the sign-up pick back.
    await db.prisma.workspace.update({ where: { id: alpha.workspace.id }, data: { plan: "FREE" } });
    expect(planOfferFor(await reload(alpha))).toBeNull();
  });

  it("leaves a Free Workspace's pick in place when nothing is settled", async () => {
    await rememberPlanOffer(alpha.workspace.id, { plan: "pro", interval: "month" });
    await clearSettledPlanOffer(await reload(alpha));
    expect(planOfferFor(await reload(alpha))).not.toBeNull();
  });

  it("dismissal is Admin-only and ends the offer", async () => {
    await rememberPlanOffer(alpha.workspace.id, { plan: "pro", interval: "month" });
    const ctx = await reload(alpha);
    expect(await dismissPlanOffer({ ...ctx, role: "AGENT" })).toEqual({
      ok: false,
      error: "Only Workspace admins can dismiss the plan offer.",
    });
    expect(planOfferFor(await reload(alpha))).not.toBeNull();
    expect(await dismissPlanOffer(ctx)).toEqual({ ok: true });
    expect(planOfferFor(await reload(alpha))).toBeNull();
  });

  it("one Workspace's dismissal or upgrade never changes another's offer (FR-SEC-01)", async () => {
    await rememberPlanOffer(alpha.workspace.id, { plan: "pro", interval: "month" });
    await rememberPlanOffer(beta.workspace.id, { plan: "business", interval: "year" });
    await dismissPlanOffer(await reload(alpha));
    await db.prisma.workspace.update({ where: { id: alpha.workspace.id }, data: { plan: "PRO" } });
    await clearSettledPlanOffer(await reload(alpha));
    expect(planOfferFor(await reload(beta))?.intent).toEqual({ plan: "business", interval: "year" });
  });

  it("self-hosted has no billing: nothing is saved and nothing is offered", async () => {
    delete process.env.HOSTED_MODE;
    await rememberPlanOffer(alpha.workspace.id, { plan: "pro", interval: "month" });
    expect((await reload(alpha)).workspace.pendingPlanOffer).toBeNull();
    expect(planOfferFor({ ...alpha, workspace: { ...alpha.workspace, pendingPlanOffer: "pro.month" } })).toBeNull();
  });
});
