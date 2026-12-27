"use client";

import { useActionState } from "react";

import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { generateInboundEmailAction, setSupportEmailAction, type ProductFormState } from "../actions";
import { KeyButton } from "./key-button";

const initialState: ProductFormState = {};

/**
 * The address customers write to (display and loop guard only) and the
 * address to forward it to (docs/design/product-settings.md "Support
 * address"). Receiving status comes from real deliveries.
 */
export function SupportAddress({
  productId,
  supportEmail,
  inboundEmail,
  sender,
  received,
}: {
  productId: string;
  supportEmail: string | null;
  inboundEmail: string | null;
  /** How replies are signed, for example "Acme Support <support@…>". */
  sender: string;
  /** When the last email arrived, for example "2 days ago"; null before the first one. */
  received: string | null;
}) {
  const [state, formAction, pending] = useActionState(setSupportEmailAction, initialState);

  return (
    <div className="space-y-6">
      <form action={formAction} className="space-y-4">
        <input type="hidden" name="productId" value={productId} />
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <Label htmlFor="supportEmail" className="mb-0">Address your customers write to</Label>
            <InfoTip label="About the support address">
              The chat widget shows it while you are away. Your replies come from {sender}.
            </InfoTip>
          </div>
          <Input
            id="supportEmail"
            name="supportEmail"
            type="email"
            defaultValue={supportEmail ?? ""}
            placeholder="support@example.com"
            maxLength={254}
          />
        </div>
        {state.error ? (
          <p className="text-sm text-danger" role="alert">
            {state.error}
          </p>
        ) : null}
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save support address"}
        </Button>
      </form>

      {inboundEmail ? (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-medium text-heading">Forward your support address to</h3>
            <InfoTip label="How to forward">
              Gmail: Settings, Forwarding and POP/IMAP, Add a forwarding address. Microsoft 365: Exchange admin center,
              Mail flow, Rules, redirect the message.
            </InfoTip>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 font-mono text-sm break-all text-body select-all">{inboundEmail}</code>
            <CopyButton value={inboundEmail} label="Copy address" />
          </div>
          <p className="text-sm text-body">
            {received ? `Last email received ${received}` : "Waiting for the first email"}
          </p>
        </div>
      ) : (
        <KeyButton
          productId={productId}
          action={generateInboundEmailAction}
          label="Create forwarding address"
          done="Forwarding address created"
        />
      )}
    </div>
  );
}
