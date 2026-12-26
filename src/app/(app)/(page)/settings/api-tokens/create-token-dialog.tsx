"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { CreateTokenForm } from "./create-token-form";

export function CreateTokenDialog() {
  // While a token is being made or shown for the only time, a stray click
  // outside or Escape must not lose it; Done and the close button still work.
  const [guarded, setGuarded] = useState(false);
  const guard = (event: Event) => {
    if (guarded) event.preventDefault();
  };
  return (
    <Dialog onOpenChange={() => setGuarded(false)}>
      <DialogTrigger asChild>
        <Button>Create token</Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-2xl"
        aria-describedby={undefined}
        onPointerDownOutside={guard}
        onInteractOutside={guard}
        onEscapeKeyDown={guard}
      >
        <DialogHeader>
          <DialogTitle>Create token</DialogTitle>
        </DialogHeader>
        <CreateTokenForm onSubmit={() => setGuarded(true)} />
      </DialogContent>
    </Dialog>
  );
}
