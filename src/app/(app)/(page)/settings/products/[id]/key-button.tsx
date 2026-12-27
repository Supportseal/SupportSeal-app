"use client";

import { useState, useTransition } from "react";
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
import type { ProductFormState } from "../actions";

/**
 * Creates or replaces one of the product's keys. Replacing one stops the old
 * key at once, so pass `warning` to ask first. Without it the server only
 * creates, and refuses when a key already exists.
 */
export function KeyButton({
  productId,
  action,
  label,
  done,
  warning,
}: {
  productId: string;
  action: (prev: ProductFormState, formData: FormData) => Promise<ProductFormState>;
  label: string;
  done: string;
  warning?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function run() {
    setOpen(false);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("productId", productId);
      if (!warning) formData.set("onlyIfMissing", "1");
      const result = await action({}, formData);
      if (result.error) toast.error(result.error);
      else toast(done);
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        color="secondary"
        disabled={pending}
        onClick={warning ? () => setOpen(true) : run}
      >
        {label}
      </Button>
      {warning ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{label}?</DialogTitle>
              <DialogDescription>{warning}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" color="secondary">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="button" color="danger" onClick={run}>
                {label}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
