"use client";

import { useActionState, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { setEscalationAction, type ProductFormState } from "../actions";

const initialState: ProductFormState = {};

/** Alerts for unanswered messages (docs/design/escalation.md). */
export function AlertsForm({
  productId,
  enabled: savedEnabled,
  afterMinutes,
  minMinutes,
  maxMinutes,
  mailConfigured,
}: {
  productId: string;
  enabled: boolean;
  afterMinutes: number;
  minMinutes: number;
  maxMinutes: number;
  mailConfigured: boolean;
}) {
  const [state, formAction, pending] = useActionState(setEscalationAction, initialState);
  const [enabled, setEnabled] = useState(savedEnabled);
  const [minutes, setMinutes] = useState(String(afterMinutes));

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="productId" value={productId} />
      {mailConfigured ? null : (
        <Alert color="warning">
          This server cannot send email yet. Set <code>SMTP_URL</code> to turn alerts on.
        </Alert>
      )}
      <div className="flex items-center gap-3">
        <Switch id="escalationEnabled" name="enabled" checked={enabled} onCheckedChange={setEnabled} />
        <span className="flex items-center gap-1.5">
          <Label htmlFor="escalationEnabled" className="mb-0">
            Email admins about unanswered messages
          </Label>
          <InfoTip label="About these alerts">
            Every workspace admin gets one email for each new conversation without a reply.
          </InfoTip>
        </span>
      </div>
      {enabled ? (
        <div>
          <Label htmlFor="afterMinutes">Minutes without a reply</Label>
          <Input
            id="afterMinutes"
            name="afterMinutes"
            type="number"
            inputMode="numeric"
            min={minMinutes}
            max={maxMinutes}
            step={1}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            className="w-28"
            required
          />
        </div>
      ) : (
        <input type="hidden" name="afterMinutes" value={afterMinutes} />
      )}
      {state.error ? (
        <p className="text-sm text-danger" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save alerts"}
      </Button>
    </form>
  );
}
