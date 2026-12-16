"use client";

import { usePathname } from "next/navigation";
import { useTransition } from "react";

import { cn } from "@/lib/cn";
import { Header } from "@/components/layout/header";
import { type Availability } from "@/components/layout/availability-control";
import { LayoutProvider, useLayout } from "@/components/layout/layout-provider";
import { InboxSoundListener } from "@/components/layout/inbox-sound-listener";
import { NotificationListener } from "@/components/layout/notification-listener";
import { type SetupChecklist } from "@/components/layout/setup-chip";
import { Sidebar } from "@/components/layout/sidebar";
import type { SidebarProduct } from "@/components/layout/sidebar-products";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UnreadTitle } from "@/components/layout/unread-title";
import { useVisibleViewportHeight } from "@/components/layout/use-visible-viewport-height";

export type ShellUser = { id: string; name: string; email: string };

function Shell({
  user,
  workspaceId,
  role,
  products,
  availability,
  effectiveAvailability,
  onAvailabilityChange,
  mode = "page",
  checklist,
  usageWarning = null,
  planOffer = null,
  onDismissPlanOffer,
  children,
}: {
  user: ShellUser;
  workspaceId: string;
  role: "ADMIN" | "AGENT";
  products: SidebarProduct[];
  availability: Availability;
  /** What the widget shows now; differs from `availability` only in AUTO. */
  effectiveAvailability?: "LIVE" | "AWAY";
  onAvailabilityChange: (next: Availability) => Promise<unknown>;
  mode?: "page" | "fill";
  checklist?: SetupChecklist | null;
  usageWarning?: UsageWarning | null;
  /** The paid plan this admin picked at sign-up, offered after the first message. */
  planOffer?: PlanOfferNotice | null;
  onDismissPlanOffer?: () => Promise<unknown>;
  children: React.ReactNode;
}) {
  const { collapsed, mobileOpen, setMobileOpen } = useLayout();
  const fill = mode === "fill";
  // The billing page carries the same offer next to the checkout buttons.
  const onBillingPage = usePathname() === "/settings/billing";
  useVisibleViewportHeight(fill);

  return (
    // Fill mode (the inbox) is exactly one visible screen tall: the header,
    // any banner and the page share it, so nothing (like the reply box) can
    // end up below the fold or under a phone keyboard.
    <div
      className={cn(
        "bg-body-bg",
        fill ? "h-[var(--app-viewport-height,100dvh)] overflow-hidden" : "min-h-screen",
      )}
    >
      <UnreadTitle />
      <Sidebar
        products={products}
        role={role}
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
        checklist={checklist}
      />
      <div
        className={cn(
          "flex flex-col transition-[margin] duration-200",
          fill ? "h-full" : "min-h-screen",
          collapsed ? "lg:ms-sidebar-collapsed" : "lg:ms-sidebar",
        )}
      >
        <Header
          user={user}
          workspaceId={workspaceId}
          availability={availability}
          effectiveAvailability={effectiveAvailability}
          isAdmin={role === "ADMIN"}
          onAvailabilityChange={onAvailabilityChange}
        />
        <NotificationListener userId={user.id} workspaceId={workspaceId} />
        <InboxSoundListener userId={user.id} workspaceId={workspaceId} />
        {usageWarning ? (
          <UsageBanner warning={usageWarning} />
        ) : planOffer && onDismissPlanOffer && !onBillingPage ? (
          <PlanOfferBanner offer={planOffer} onDismiss={onDismissPlanOffer} />
        ) : null}
        <main
          id="main"
          className={cn(
            fill ? "min-h-0 flex-1 overflow-hidden" : "flex-1 px-4 py-6 lg:px-6",
          )}
        >
          {children}
        </main>
      </div>
    </div>
  );
}

type UsageWarning = {
  conversationsOpened: number;
  limit: number | null;
  graceRemainingDays: number;
  /** Free: chat and replies pause when grace ends (src/lib/service-pause.ts). */
  pausesAfterGrace: boolean;
  paused: boolean;
};

function UsageBanner({ warning }: { warning: UsageWarning }) {
  const days = `${warning.graceRemainingDays} ${warning.graceRemainingDays === 1 ? "day" : "days"}`;
  if (warning.paused) {
    return (
      <div
        role="alert"
        className="border-b border-border bg-danger-label px-4 py-2 text-sm text-danger"
      >
        Chat and replies are paused: this workspace went over its Free plan allowance. Your chat
        widget isn&apos;t taking new messages and replies can&apos;t be sent until you upgrade.
        Customer emails are still saved.{" "}
        <a href="/settings/billing" className="font-medium underline">
          Upgrade to resume
        </a>
      </div>
    );
  }
  return (
    <div className="border-b border-border bg-warning-label px-4 py-2 text-sm text-warning">
      {warning.conversationsOpened} conversations this period
      {warning.limit !== null ? ` (limit ${warning.limit})` : ""} —{" "}
      {warning.pausesAfterGrace
        ? `chat and replies pause in ${days} unless you upgrade.`
        : `customer messages arrive as usual; grace ends in ${days}.`}{" "}
      <a href="/settings/billing" className="font-medium underline">
        {warning.pausesAfterGrace ? "Upgrade" : "Review usage"}
      </a>
    </div>
  );
}

type PlanOfferNotice = { planName: string; href: string };

function PlanOfferBanner({
  offer,
  onDismiss,
}: {
  offer: PlanOfferNotice;
  onDismiss: () => Promise<unknown>;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <div
      data-plan-offer=""
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-primary-label px-4 py-2 text-sm text-heading"
    >
      <p className="min-w-0 flex-1 basis-64">
        You picked {offer.planName} when you signed up, and your first message has arrived. You are
        on the Free plan until you check out.
      </p>
      <span className="flex items-center gap-4">
        <a href={offer.href} className="font-medium text-primary underline underline-offset-2">
          Continue to {offer.planName} checkout
        </a>
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(async () => void (await onDismiss()))}
          className="text-muted underline underline-offset-2 hover:text-heading disabled:opacity-60"
        >
          Dismiss
        </button>
      </span>
    </div>
  );
}

export function AppShell(props: Parameters<typeof Shell>[0]) {
  return (
    <LayoutProvider>
      <TooltipProvider delayDuration={200}>
        <Shell {...props} />
      </TooltipProvider>
    </LayoutProvider>
  );
}
