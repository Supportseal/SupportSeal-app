"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

/** Billing-page control (rendered for Admins) that opens a Stripe Customer Portal session. */
export function ManageSubscriptionButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openPortal() {
    setPending(true);
    setError(null);
    let data = null as { url?: string; error?: string } | null;
    try {
      const response = await fetch("/api/billing/portal", { method: "POST" });
      data = (await response.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (data?.url) {
        window.location.assign(data.url);
        return;
      }
      if (data?.error === "no_billing_account") {
        // The linked Stripe customer was deleted; the route just cleared the
        // link, so a reload shows the upgrade path instead of this dead end
        // (the revoked-subscription notice no longer applies either).
        window.location.reload();
        return;
      }
    } catch {
      // offline / connection reset: fall through to the retryable error
    }
    setPending(false);
    setError(
      data?.error === "billing_misconfigured"
        ? "This installation's billing is misconfigured. Its operator must fix the Stripe configuration."
        : "Could not open the billing portal. Try again shortly.",
    );
  }

  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        color="secondary"
        onClick={() => void openPortal()}
        disabled={pending}
        className="w-full sm:w-auto"
      >
        {pending ? "Opening portal…" : "Manage subscription"}
      </Button>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
