"use client";

import { startTransition, useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { AgentAlertPreferences } from "@/lib/agent-alerts";

import { SettingsHeader } from "../settings-header";
import { setNotificationPreferencesAction, type NotificationFormState } from "./actions";

const initialState: NotificationFormState = {};

/**
 * The member's own new-message email alerts (docs/design/agent-alerts.md).
 * Every member, Admin or Agent, sees and changes only their own choices.
 */
export function NotificationsForm({
  email,
  preferences,
  mailConfigured,
}: {
  email: string;
  preferences: AgentAlertPreferences;
  mailConfigured: boolean;
}) {
  const [state, formAction, pending] = useActionState(setNotificationPreferencesAction, initialState);
  const [newConversation, setNewConversation] = useState(preferences.newConversation);
  const [customerReply, setCustomerReply] = useState(preferences.customerReply);

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="Email alerts"
        tip={
          <InfoTip label="When alerts are sent">
            Sent to {email} when a customer message is unread after 2 minutes and you have no dashboard tab open.
          </InfoTip>
        }
      />
      <Card>
      <CardContent className="space-y-4 p-6">
        {!mailConfigured ? (
          <p
            role="note"
            className="rounded-md bg-warning-label px-3 py-2 text-sm text-body"
          >
            Outbound email is not configured on this server, so alerts cannot be sent. Set{" "}
            <code>SMTP_URL</code> to turn them on.
          </p>
        ) : null}

        {/*
          Submitted by hand, not via <form action>: React resets a form after
          an action, and Radix switches answer that reset by snapping back to
          their first value, so the page would show the old choice.
        */}
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => formAction(data));
          }}
        >
          <div className="flex items-center gap-3">
            <Switch
              id="newConversation"
              name="newConversation"
              checked={newConversation}
              onCheckedChange={setNewConversation}
            />
            <Label htmlFor="newConversation" className="mb-0">
              New conversations
            </Label>
          </div>
          <div className="flex items-center gap-3">
            <Switch
              id="customerReply"
              name="customerReply"
              checked={customerReply}
              onCheckedChange={setCustomerReply}
            />
            <Label htmlFor="customerReply" className="mb-0">
              Customer replies
            </Label>
          </div>
          {state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save alerts"}
            </Button>
            {state.saved && !pending ? (
              <p role="status" className="text-sm text-success">
                Saved.
              </p>
            ) : null}
          </div>
        </form>
      </CardContent>
      </Card>
    </div>
  );
}
