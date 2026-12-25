"use client";

import Link from "next/link";
import { IconExternalLink } from "@tabler/icons-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics";

/**
 * Step-3 waiting state: listens for the first conversation of the Product
 * (polling; the inbox stream serves agents, this page is pre-inbox).
 */
export function WaitingCard({
  productId,
  testUrl,
  planOffer = null,
}: {
  productId: string;
  /** The built-in test page; null when this server cannot sign its link. */
  testUrl: string | null;
  /** Hosted: the paid plan picked at sign-up, offered once the message is in. */
  planOffer?: { plan: string; planName: string; href: string } | null;
}) {
  const [state, setState] = useState<"waiting" | "done">("waiting");
  const [firstLine, setFirstLine] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await fetch(`/api/inbox?status=ALL&product=${productId}`);
        if (!response.ok) return;
        const data = (await response.json()) as { items: Array<{ preview: string | null }> };
        if (!cancelled && data.items.length > 0) {
          setFirstLine(data.items[0]?.preview ?? null);
          setState("done");
        }
      } catch {
        // retry silently
      }
    };
    const timer = setInterval(poll, 4000);
    void poll();
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [productId]);

  if (state === "waiting") {
    return (
      <div className="space-y-3">
        <p role="status" className="text-sm text-body">
          Waiting for your first message. Send a chat from {testUrl ? "the test page or your site" : "your site"}.
        </p>
        {testUrl ? (
          <Button asChild>
            <a href={testUrl} target="_blank" rel="noopener noreferrer">
              Open test page
              <IconExternalLink className="size-4" aria-hidden />
              <span className="sr-only">(new tab)</span>
            </a>
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div role="status">
        <p className="text-sm font-medium text-success">First message received</p>
        {firstLine ? <p className="mt-1 text-sm text-body">{firstLine}</p> : null}
      </div>
      {planOffer ? (
        <p className="text-sm text-body" data-plan-offer="">
          You are on the Free plan until you check out for {planOffer.planName}.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/inbox">Open inbox</Link>
        </Button>
        {planOffer ? (
          <Button asChild variant="outline" color="secondary">
            <a
              href={planOffer.href}
              onClick={() => track("plan_offer_clicked", { plan: planOffer.plan })}
            >
              Continue to {planOffer.planName} checkout
            </a>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
