"use client";

import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { archiveAction } from "../actions";

export function ArchiveButton({ productId, archived }: { productId: string; archived: boolean }) {
  const [pending, startTransition] = useTransition();

  return (
    <form action={(formData) => startTransition(() => archiveAction(formData))}>
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="archived" value={String(!archived)} />
      <Button type="submit" variant="outline" color={archived ? "secondary" : "danger"} disabled={pending}>
        {archived ? "Unarchive product" : "Archive product"}
      </Button>
    </form>
  );
}
