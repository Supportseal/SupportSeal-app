"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { normalizeDomain, wwwSibling } from "@/lib/domain";
import { addDomainAction, removeDomainAction, type ProductFormState } from "../actions";

const initialState: ProductFormState = {};

export function DomainsForm({
  productId,
  domains,
}: {
  productId: string;
  domains: { id: string; domain: string }[];
}) {
  const [state, formAction, pending] = useActionState(addDomainAction, initialState);
  const [draft, setDraft] = useState("");
  const [includeSibling, setIncludeSibling] = useState(true);

  const normalized = normalizeDomain(draft);
  const candidate = normalized ? wwwSibling(normalized) : null;
  // Offer the counterpart only while it is not already allowed.
  const sibling = candidate && !domains.some((d) => d.domain === candidate) ? candidate : null;

  return (
    <div className="space-y-4">
      {domains.length > 0 ? (
        <ul className="divide-y divide-border">
          {domains.map((domain) => (
            <li key={domain.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-sm break-all text-heading">{domain.domain}</span>
              <form action={removeDomainAction}>
                <input type="hidden" name="productId" value={productId} />
                <input type="hidden" name="domainId" value={domain.id} />
                <Button
                  type="submit"
                  variant="text"
                  color="secondary"
                  size="sm"
                  aria-label={`Remove ${domain.domain}`}
                >
                  Remove
                </Button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        action={formAction}
        onReset={() => {
          setDraft("");
          setIncludeSibling(true);
        }}
        className="space-y-3"
      >
        <input type="hidden" name="productId" value={productId} />
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <Label htmlFor="domain" className="mb-0">Domain</Label>
            <InfoTip label="About allowed domains">
              The widget only loads on these exact domains. Use *.example.com to allow every subdomain of example.com.
            </InfoTip>
          </div>
          <div className="flex gap-3">
            <Input
              id="domain"
              name="domain"
              placeholder="app.example.com"
              required
              onChange={(event) => setDraft(event.target.value)}
            />
            <Button type="submit" disabled={pending}>
              {pending ? "Adding…" : "Add domain"}
            </Button>
          </div>
        </div>
        {sibling ? (
          <label className="flex items-center gap-2 text-sm text-body">
            <input
              type="checkbox"
              name="includeSibling"
              checked={includeSibling}
              onChange={(event) => setIncludeSibling(event.target.checked)}
              className="size-4 accent-[var(--vx-primary)]"
            />
            Also allow {sibling}
          </label>
        ) : null}
        {state.error ? (
          <p className="text-sm text-danger" role="alert">
            {state.error}
          </p>
        ) : null}
      </form>
    </div>
  );
}
