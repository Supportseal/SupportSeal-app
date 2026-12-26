"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { CreateProductForm } from "./create-product-form";

/** Opens from its button, or from any link to `/settings/products?create=1`. */
export function CreateProductDialog() {
  const [open, setOpen] = useState(false);
  const requested = useSearchParams().has("create");
  return (
    <Dialog
      open={open || requested}
      onOpenChange={(next) => {
        setOpen(next);
        // useSearchParams follows replaceState, so this also clears `requested`.
        if (!next) window.history.replaceState(null, "", window.location.pathname);
      }}
    >
      <DialogTrigger asChild>
        <Button>Create product</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Create product</DialogTitle>
        </DialogHeader>
        <CreateProductForm />
      </DialogContent>
    </Dialog>
  );
}
