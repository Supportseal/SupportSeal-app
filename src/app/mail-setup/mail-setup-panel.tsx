"use client";

import { useActionState } from "react";

import { CopyButton } from "@/components/copy-button";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { siteConfig } from "@/config/site";
import type { RecordCheck } from "@/lib/email/mail-domain";
import {
  removeMailDomainAction,
  saveMailDomainAction,
  verifyMailDomainAction,
  type MailSetupState,
} from "./actions";

export type MailSetupPanelProps = {
  productId: string;
  domain: {
    name: string;
    verified: boolean;
    records: Array<{ id: string; type: string; host: string; value: string; priority?: number }>;
  } | null;
};

const initial: MailSetupState = {};
const STATUS_LABEL: Record<RecordCheck["status"], string> = {
  ok: "Found",
  missing: "Missing",
  mismatch: "Doesn't match",
  unknown: "Couldn't check",
};

function ProductField({ productId }: { productId: string }) {
  return <input type="hidden" name="productId" value={productId} />;
}

/**
 * Product settings, "Mail domain": the exact DNS records for a custom inbound
 * mail domain, a Verify action that runs real DNS lookups, and a status that only reads "Verified" once they pass.
 */
export function MailSetupPanel({ productId, domain }: MailSetupPanelProps) {
  const [saveState, save, saving] = useActionState(saveMailDomainAction, initial);

  if (!domain) {
    return (
      <form action={save} className="space-y-3">
        <ProductField productId={productId} />
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <Label htmlFor="mail-domain" className="mb-0">Domain for support email</Label>
            <InfoTip label="About the mail domain">
              All mail for this domain goes to {siteConfig.name}, so use one that receives no other mail.
            </InfoTip>
          </div>
          <div className="flex gap-3">
            <Input
              id="mail-domain"
              name="domain"
              placeholder="support.example.com"
              autoComplete="off"
              spellCheck={false}
            />
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Show DNS records"}
            </Button>
          </div>
        </div>
        {saveState.error ? <p className="text-sm text-danger">{saveState.error}</p> : null}
      </form>
    );
  }

  // Keyed by domain: a verify result belongs to the domain it checked, so a
  // switch ("Use a different domain") must not leak the previous domain's
  // checks or success/failure into the new one (or over the server's
  // verifiedAt). The key remounts the card and resets its action state.
  return <VerifiedDomainCard key={domain.name} productId={productId} domain={domain} />;
}

function VerifiedDomainCard({ productId, domain }: { productId: string; domain: NonNullable<MailSetupPanelProps["domain"]> }) {
  const [verifyState, verify, verifying] = useActionState(verifyMailDomainAction, initial);
  const [removeState, remove, removing] = useActionState(removeMailDomainAction, initial);

  const verified = verifyState.verified ?? domain.verified;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium text-heading">DNS records for {domain.name}</h3>
        <InfoTip label="About DNS records">
          If your DNS provider adds your domain to the host by itself, leave the domain out. A new record can take a
          few hours to appear.
        </InfoTip>
      </div>

      {domain.records.some((record) => record.type === "MX") ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">DNS records to add</caption>
            <thead className="text-muted">
              <tr>
                <th className="py-2 pe-4 font-medium">Type</th>
                <th className="py-2 pe-4 font-medium">Host</th>
                <th className="py-2 pe-4 font-medium">Value</th>
              </tr>
            </thead>
            <tbody>
              {domain.records.map((record) => (
                <tr key={`${record.id}-${record.value}`} className="border-t border-border align-top">
                  <td className="py-2 pe-4 font-medium text-heading">
                    {record.type}
                    {record.priority ? <span className="block font-normal text-body">Priority {record.priority}</span> : null}
                  </td>
                  {[record.host, record.value].map((cell, index) => (
                    <td key={index} className="py-2 pe-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="break-all font-mono text-xs text-heading select-all">{cell}</code>
                        <CopyButton value={cell} size="xs" variant="text" />
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Alert color="warning">
          This installation hasn&apos;t published a mail host, so there are no records to add yet. Set <code>INBOUND_MX_HOSTS</code> on the server.
        </Alert>
      )}
      <div aria-live="polite" className="space-y-2">
        {verifyState.checks ? (
          <ul className="space-y-1.5">
            {verifyState.checks.map((check) => (
              <li key={check.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant="light" color={check.status === "ok" ? "success" : check.status === "unknown" ? "secondary" : "danger"}>
                  {STATUS_LABEL[check.status]}
                </Badge>
                <span className="font-medium text-heading">{check.label}</span>
                <span className="text-muted">{check.detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {verifyState.verified ? (
          <Alert color="success">
            Verified. Mail sent to any address at {domain.name} now arrives in this product&apos;s inbox.
          </Alert>
        ) : null}
        {verifyState.error || removeState.error ? (
          <p className="text-sm text-danger">{verifyState.error ?? removeState.error}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <form action={verify}>
          <ProductField productId={productId} />
          <Button type="submit" disabled={verifying || domain.records.every((r) => r.type !== "MX")}>
            {verifying ? "Checking DNS…" : verified ? "Check again" : "Verify records"}
          </Button>
        </form>
        <form action={remove}>
          <ProductField productId={productId} />
          <Button type="submit" variant="text" color="secondary" disabled={removing}>
            Use a different domain
          </Button>
        </form>
      </div>
    </div>
  );
}
