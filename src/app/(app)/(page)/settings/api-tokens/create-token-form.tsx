"use client";

import { useActionState, useEffect, useState } from "react";

import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_TOKEN_SCOPES, type SelectableScope } from "@/lib/api-scopes";
import { createApiTokenAction, type CreateTokenState } from "./actions";
import { ScopePicker } from "./scope-picker";

const initialState: CreateTokenState = {};

export function CreateTokenForm({ onGuard }: { onGuard: (guarded: boolean) => void }) {
  const [state, formAction, pending] = useActionState(createApiTokenAction, initialState);
  const [picked, setPicked] = useState<ReadonlySet<SelectableScope>>(() => new Set(DEFAULT_TOKEN_SCOPES));

  // Guarded from the submit itself, so no Escape can slip in before the pending
  // render; released only when nothing was created.
  useEffect(() => {
    if (state.error) onGuard(false);
  }, [state, onGuard]);

  if (state.created) {
    return (
      <div className="space-y-4" role="status" data-testid="new-api-token">
        <p className="text-sm text-heading">
          Copy &ldquo;{state.created.name}&rdquo; now: it is shown only once.
        </p>
        <div className="flex flex-col gap-2 rounded-md bg-surface-2 p-3 sm:flex-row sm:items-center">
          <code className="min-w-0 flex-1 break-all text-sm select-all">{state.created.token}</code>
          <CopyButton value={state.created.token} label="Copy token" />
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" color="secondary">
              Done
            </Button>
          </DialogClose>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form action={formAction} onSubmit={() => onGuard(true)} className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Label htmlFor="token-name">Name</Label>
          <Input id="token-name" name="name" maxLength={80} required />
        </div>
        <div className="sm:w-48">
          <Label htmlFor="token-expires">Expires (optional)</Label>
          <Input id="token-expires" name="expiresAt" type="date" />
        </div>
      </div>

      <ScopePicker picked={picked} onChange={setPicked} idPrefix="scope" />

      {state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" color="secondary" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending || picked.size === 0}>
          {pending ? "Creating…" : "Create token"}
        </Button>
      </DialogFooter>
    </form>
  );
}
