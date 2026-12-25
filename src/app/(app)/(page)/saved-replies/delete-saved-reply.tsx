"use client";

import { useState, useTransition } from "react";
import { IconTrash } from "@tabler/icons-react";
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
import { deleteSavedReplyAction } from "./actions";

export function DeleteSavedReply({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function confirm() {
    startTransition(async () => {
      const result = await deleteSavedReplyAction(id).catch(() => ({
        error: "Couldn't delete the reply. Check your connection and try again.",
      }));
      if (result.error) {
        toast.error(result.error);
        return;
      }
      setOpen(false);
      toast(`${name} deleted`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="text" color="danger" size="xs" iconOnly aria-label={`Delete ${name}`} title="Delete">
          <IconTrash className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {name}?</DialogTitle>
          <DialogDescription>It is deleted for your whole team. This cannot be undone.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" color="secondary" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          <Button color="danger" onClick={confirm} disabled={pending}>
            {pending ? "Deleting…" : "Delete saved reply"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
