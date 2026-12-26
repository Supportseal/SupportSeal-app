"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { BillingInterval, PaidPlanId, Plan } from "@/config/pricing";
import { cn } from "@/lib/cn";

export type UpgradePlanOption = {
  id: PaidPlanId;
  name: string;
  priceUsd: Plan["priceUsd"];
  blurb: string;
};

const INTERVALS: { id: BillingInterval; label: string }[] = [
  { id: "month", label: "Monthly" },
  { id: "year", label: "Annual (2 months free)" },
];

export function UpgradePlans({
  options,
  plan,
  initialInterval,
}: {
  options: UpgradePlanOption[];
  /** The plan with the filled button: the one picked on the pricing page, else Pro. */
  plan: PaidPlanId;
  initialInterval: BillingInterval;
}) {
  const [interval, setInterval] = useState<BillingInterval>(initialInterval);
  const [pending, setPending] = useState<PaidPlanId | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upgrade(plan: PaidPlanId) {
    setPending(plan);
    setError(null);
    let data = null as { url?: string; error?: string } | null;
    try {
      const response = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plan, interval }),
      });
      data = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
    } catch {
      // offline / connection reset: fall through to the retryable error
    }
    if (data?.url) {
      window.location.assign(data.url);
      return;
    }
    setPending(null);
    setError(
      data?.error === "billing_not_configured"
        ? "Billing is not configured on this installation yet."
        : data?.error === "billing_misconfigured"
          ? "This installation's billing is misconfigured (Stripe test and live values mixed?). Its operator must fix it before checkout can start."
          : data?.error === "already_subscribed"
            ? "This workspace already has a subscription. Reload the page to manage it."
            : "Could not start checkout. Try again shortly.",
    );
  }

  function pickInterval(next: BillingInterval) {
    setInterval(next);
    const url = new URL(window.location.href);
    url.searchParams.set("interval", next);
    window.history.replaceState(null, "", url);
  }

  return (
    <Card>
      <CardContent className="space-y-5 p-6">
        <div
          role="group"
          aria-label="Billing interval"
          className="flex w-full rounded-md bg-surface-2 p-0.5 sm:inline-flex sm:w-auto"
        >
          {INTERVALS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={interval === id}
              onClick={() => pickInterval(id)}
              className={cn(
                "min-h-8 flex-auto whitespace-nowrap rounded px-3 py-1 text-sm sm:flex-none",
                interval === id ? "bg-surface text-heading shadow-sm dark:bg-hover" : "text-muted hover:text-heading",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          {options.map((option) => (
            <div key={option.id} className="flex flex-col items-start gap-2">
              <h3 className="font-medium text-heading">{option.name}</h3>
              <p className="text-heading">
                <span className="text-2xl font-semibold">${option.priceUsd[interval]}</span>
                <span className="text-sm text-muted">{interval === "month" ? " / month" : " / year"}</span>
              </p>
              <p className="flex-1 text-sm text-body">{option.blurb}</p>
              <Button
                variant={option.id === plan ? "solid" : "outline"}
                onClick={() => void upgrade(option.id)}
                disabled={pending !== null}
                className="mt-1 w-full sm:w-auto"
              >
                {pending === option.id ? "Starting checkout…" : `Upgrade to ${option.name}`}
              </Button>
            </div>
          ))}
        </div>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
      </CardContent>
    </Card>
  );
}
