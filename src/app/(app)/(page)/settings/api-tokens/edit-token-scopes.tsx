"use client";

import { useActionState, useState } from "react";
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
  const [state, formAction, pending] = useActionState(
    async (prev: UpdateTokenScopesState, formData: FormData) => {
      const next = await updateApiTokenScopesAction(prev, formData);
      setShowError(true);
      if (next.saved) {
        setOpen(false);
        toast(next.saved.changed ? `Permissions of “${tokenName}” updated` : "No changes to save");
      }
      return next;
    },
    initialState,
  );
  const current = () => new Set(scopes.filter(isSelectableScope));
  const [picked, setPicked] = useState<ReadonlySet<SelectableScope>>(current);

  const onOpenChange = (next: boolean) => {
    if (next) {
      setPicked(current());
      setShowError(false);
    }
    setOpen(next);
  };

  return (
    <>
      <Button
        type="button"
        variant="text"
        size="sm"
        aria-label={`Edit permissions of ${tokenName}`}
        onClick={() => onOpenChange(true)}
      >
        Edit permissions
      </Button>
      <Dialog open={open} onOpenChange={onOpenChange}>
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
                <Button type="button" variant="outline" color="secondary">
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
    </>
  );
}
