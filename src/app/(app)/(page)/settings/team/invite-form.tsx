"use client";

import { useActionState } from "react";

import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createInviteAction, type InviteActionResult } from "./actions";

const initialState: InviteActionResult = {};

export function InviteForm() {
  const [state, formAction, pending] = useActionState(createInviteAction, initialState);

  return (
    <div className="space-y-4">
      <form action={formAction} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" placeholder="teammate@example.com" required />
        </div>
        <div className="sm:w-36">
          <Label htmlFor="role">Role</Label>
          <Select name="role" defaultValue="AGENT">
            <SelectTrigger id="role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="AGENT">Agent</SelectItem>
              <SelectItem value="ADMIN">Admin</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create invite"}
        </Button>
      </form>
      {state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
      {state.inviteUrl ? (
        <div className="space-y-2">
          <p className="text-sm text-heading">Send this link to your teammate:</p>
          <div className="flex flex-col gap-2 rounded-md bg-surface-2 p-3 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 break-all text-sm sm:truncate sm:break-normal">{state.inviteUrl}</code>
            <CopyButton value={state.inviteUrl} label="Copy" />
          </div>
        </div>
      ) : null}
    </div>
  );
}
