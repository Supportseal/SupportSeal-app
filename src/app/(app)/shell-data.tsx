import { planForWorkspace } from "@/config/pricing";
import { AppShell } from "@/components/layout/app-shell";
import { prisma } from "@/lib/prisma";
import { listProducts } from "@/lib/products";
import { getAvailability, requireWorkspace } from "@/lib/workspace";
import { computeChecklist } from "@/lib/onboarding";
import { computeUsage } from "@/lib/usage";
import { sweepGraceRemindersLazily } from "@/lib/grace-reminders";
import { isHostedMode } from "@/lib/hosting";
import { getServicePause } from "@/lib/service-pause";
import { clearSettledPlanOffer, planOfferFor } from "@/lib/plan-offer";
import { SupportWidget } from "@/components/support/support-widget";
import { sortSidebarProducts } from "@/components/layout/sidebar-products";
import { dismissPlanOfferAction, setAvailabilityAction } from "./actions";

/**
 * Loads shell data (workspace context, sidebar Products with open counts,
 * availability) and renders the AppShell in the requested mode. Used by the
 * (page) and (fill) route-group layouts.
 */
export async function Shell({
  mode,
  children,
}: {
  mode: "page" | "fill";
  children: React.ReactNode;
}) {
  const ctx = await requireWorkspace();

  const [products, counts, availability, checklist, usage, pause] = await Promise.all([
    listProducts(ctx.workspace.id),
    prisma.conversation.groupBy({
      by: ["productId"],
      where: { workspaceId: ctx.workspace.id, status: "OPEN" },
      _count: { _all: true },
    }),
    getAvailability(ctx.workspace.id),
    computeChecklist(ctx.workspace.id),
    // Every role: agents need to know why replies are paused.
    isHostedMode()
      ? computeUsage(ctx.workspace.id, planForWorkspace(ctx.workspace.plan).id)
      : Promise.resolve(null),
    getServicePause(ctx.workspace.id),
  ]);
  const paused = pause.paused;

  sweepGraceRemindersLazily();
  // The plan picked at sign-up is offered once the product has been seen
  // working (a first Conversation exists), and never next to a usage banner,
  // which already asks for the upgrade.
  const usageBanner = Boolean(usage && (paused || (usage.overLimit && ctx.role === "ADMIN")));
  const firstMessageArrived = checklist.items.some((item) => item.id === "test-message" && item.done);
  const offer = firstMessageArrived && !usageBanner ? planOfferFor(ctx) : null;
  void clearSettledPlanOffer(ctx).catch((error: unknown) => {
    console.error("[plan-offer] clearing a settled offer failed:", error);
  });
  const countByProduct = new Map(counts.map((c) => [c.productId, c._count._all]));

  return (
    <AppShell
      user={{ id: ctx.user.id, name: ctx.user.name, email: ctx.user.email }}
      workspaceId={ctx.workspace.id}
      role={ctx.role}
      availability={availability.mode}
      effectiveAvailability={availability.effective}
      onAvailabilityChange={setAvailabilityAction}
      mode={mode}
      products={sortSidebarProducts(
        products
          .filter((p) => p.archivedAt === null)
          .map((p) => ({
            id: p.id,
            name: p.name,
            primaryColor: p.primaryColor,
            openCount: countByProduct.get(p.id) ?? 0,
          })),
      )}
      checklist={checklist}
      planOffer={offer ? { planName: offer.planName, href: offer.href } : null}
      onDismissPlanOffer={dismissPlanOfferAction}
      usageWarning={
        usage && (paused || (usage.overLimit && ctx.role === "ADMIN"))
          ? {
              conversationsOpened: usage.conversationsOpened,
              limit: usage.limit,
              graceRemainingDays: usage.graceRemainingDays ?? 0,
              pausesAfterGrace: usage.plan.pausesAfterGrace,
              paused,
            }
          : null
      }
    >
      {children}
      {/* Own support chat; left off the inbox, where it would cover the reply box. */}
      {mode === "page" ? (
        <SupportWidget user={{ id: ctx.user.id, email: ctx.user.email, name: ctx.user.name }} />
      ) : null}
    </AppShell>
  );
}
