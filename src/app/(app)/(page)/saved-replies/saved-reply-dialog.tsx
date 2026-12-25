"use client";

import { useState } from "react";

import { SavedReplyAvailabilityField } from "@/components/saved-reply-availability";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SAVED_REPLY_BODY_MAX, SAVED_REPLY_NAME_MAX } from "@/lib/saved-reply-limits";
import { saveSavedReplyAction } from "./actions";

export type SavedReplyProduct = { id: string; name: string; archived: boolean };
export type EditableSavedReply = { id: string; name: string; body: string; productIds: string[] };

const CONNECTION_ERROR = { error: "Couldn't save the reply. Check your connection and try again." };

/** Creates a saved reply, or edits `reply` when given. The child opens it. */
export function SavedReplyDialog({
  products,
  reply,
  children,
}: {
  products: SavedReplyProduct[];
  reply?: EditableSavedReply;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Held open while saving, so a finished save never closes a later opening.
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      {/* Mounted per open, so the fields always start from the saved values. */}
      <DialogContent aria-describedby={undefined}>
        <SavedReplyFields
          products={products}
          reply={reply}
          saving={saving}
          onSavingChange={setSaving}
          onDone={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function SavedReplyFields({
  products,
  reply,
  saving,
  onSavingChange,
  onDone,
}: {
  products: SavedReplyProduct[];
  reply?: EditableSavedReply;
  saving: boolean;
  onSavingChange: (saving: boolean) => void;
  onDone: () => void;
}) {
  const [productIds, setProductIds] = useState<string[]>(reply?.productIds ?? []);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError(null);
    onSavingChange(true);
    const result = await saveSavedReplyAction({
      id: reply?.id,
      name: String(data.get("name") ?? ""),
      body: String(data.get("body") ?? ""),
      productIds,
    }).catch(() => CONNECTION_ERROR);
    onSavingChange(false);
    if (result.error) setError(result.error);
    else onDone();
  }

  return (
    <form onSubmit={onSubmit}>
      <DialogHeader>
        <DialogTitle>{reply ? "Edit saved reply" : "Create saved reply"}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4">
        <div>
          <Label htmlFor="name">Name</Label>
          <Input
            id="name"
            name="name"
            defaultValue={reply?.name}
            readOnly={saving}
            placeholder="Refund policy"
            required
            maxLength={SAVED_REPLY_NAME_MAX}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Available in</Label>
          <SavedReplyAvailabilityField
            // An archived product is offered only where the reply already has it.
            products={products.filter(
              (product) => !product.archived || reply?.productIds.includes(product.id),
            )}
            selected={productIds}
            onChange={setProductIds}
            disabled={saving}
          />
        </div>
        <div>
          <Label htmlFor="body">Reply</Label>
          <textarea
            id="body"
            name="body"
            rows={8}
            defaultValue={reply?.body}
            readOnly={saving}
            required
            maxLength={SAVED_REPLY_BODY_MAX}
            className="w-full resize-none rounded-md border border-border-strong bg-surface p-2.5 text-sm text-heading placeholder:text-muted focus-visible:outline-2 focus-visible:outline-primary"
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="text" color="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : reply ? "Save changes" : "Create saved reply"}
        </Button>
      </DialogFooter>
    </form>
  );
}
