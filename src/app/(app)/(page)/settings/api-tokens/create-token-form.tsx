"use client";

import { useActionState, useState } from "react";

import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_TOKEN_SCOPES, type SelectableScope } from "@/lib/api-scopes";
import { createApiTokenAction, type CreateTokenState } from "./actions";
import { describeScopes } from "./scope-labels";
import { ScopePicker } from "./scope-picker";

const initialState: CreateTokenState = {};

export function CreateTokenForm() {
  const [state, formAction, pending] = useActionState(createApiTokenAction, initialState);
  const [picked, setPicked] = useState<ReadonlySet<SelectableScope>>(() => new Set(DEFAULT_TOKEN_SCOPES));

  return (
    <div className="space-y-4">
      <form action={formAction} className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Label htmlFor="token-name">Name</Label>
            <Input id="token-name" name="name" placeholder="Support agent" maxLength={80} required />
          </div>
          <div className="sm:w-48">
            <Label htmlFor="token-expires">Expires (optional)</Label>
            <Input id="token-expires" name="expiresAt" type="date" />
          </div>
        </div>

        <ScopePicker picked={picked} onChange={setPicked} idPrefix="scope" />

        <Button type="submit" disabled={pending || picked.size === 0}>
          {pending ? "Creating…" : "Create token"}
        </Button>
      </form>
      {state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
      {state.created ? (
        <div
          className="space-y-2 rounded-md border border-border bg-surface-2 p-3"
          role="status"
          data-testid="new-api-token"
        >
          <p className="text-sm font-medium text-heading">
            Token &ldquo;{state.created.name}&rdquo; created. Copy it now: it is shown only once.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 break-all text-sm select-all">{state.created.token}</code>
            <CopyButton value={state.created.token} label="Copy token" />
          </div>
          <p className="text-xs text-muted">Can: {describeScopes(state.created.scopes)}.</p>
        </div>
      ) : null}
    </div>
  );
}
