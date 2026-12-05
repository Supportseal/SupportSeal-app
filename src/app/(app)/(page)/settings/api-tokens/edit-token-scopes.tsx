"use client";

import { useActionState, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { isSelectableScope, type SelectableScope } from "@/lib/api-scopes";
import { updateApiTokenScopesAction, type UpdateTokenScopesState } from "./actions";
import { ScopePicker } from "./scope-picker";

const initialState: UpdateTokenScopesState = {};

/**
 * "Edit permissions" for an active token: the same picker as creation,
 * starting from the token's current scopes. The token keeps its secret, so
 * whatever uses it carries on with the new permissions from its next request.
 */
export function EditTokenScopes({ tokenId, tokenName, scopes }: { tokenId: string; tokenName: string; scopes: string[] }) {
  const [open, setOpen] = useState(false);
  // Errors belong to a submission in the current visit: reopening starts clean.
  const [showError, setShowError] = useState(false);
  // Each opening is a new visit; a save that finishes after the dialog was closed
  // and reopened must not close or annotate the new visit.
  const visit = useRef(0);
  const [state, formAction, pending] = useActionState(
    async (prev: UpdateTokenScopesState, formData: FormData) => {
      const startedIn = visit.current;
      const next = await updateApiTokenScopesAction(prev, formData);
      const current = startedIn === visit.current;
      if (current) setShowError(true);
      if (next.saved) {
        if (current) setOpen(false);
        toast(next.saved.changed ? `Permissions of “${tokenName}” updated` : "No changes to save");
      }
      return next;
    },
    initialState,
  );
  const current = () => new Set(scopes.filter(isSelectableScope));
  const [picked, setPicked] = useState<ReadonlySet<SelectableScope>>(current);

  const onOpenChange = (next: boolean) => {
    // Stay open while a save is in flight: closing and reopening before it lands
    // would start the new visit from the pre-save scopes, and saving those would
    // silently revert the change.
    if (!next && pending) return;
    if (next) {
      visit.current += 1;
      setPicked(current());
      setShowError(false);
    }
    setOpen(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* A trigger, so focus returns to it when the dialog closes. */}
      <DialogTrigger asChild>
        <Button type="button" variant="text" size="sm" aria-label={`Edit permissions of ${tokenName}`}>
          Edit permissions
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <form action={formAction} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Edit permissions of &ldquo;{tokenName}&rdquo;</DialogTitle>
            <DialogDescription>
              The token keeps working with the same secret. The new permissions apply from its next request.
            </DialogDescription>
          </DialogHeader>
          <input type="hidden" name="tokenId" value={tokenId} />
          <ScopePicker picked={picked} onChange={setPicked} idPrefix={`edit-${tokenId}`} />
          {showError && state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" color="secondary" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending || picked.size === 0}>
              {pending ? "Saving…" : "Save permissions"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
