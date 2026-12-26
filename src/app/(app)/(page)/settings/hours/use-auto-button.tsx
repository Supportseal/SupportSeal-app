"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { setAvailabilityAction } from "@/app/(app)/actions";
import { Button } from "@/components/ui/button";

export function UseAutoButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await setAvailabilityAction("AUTO").catch(() => ({ error: "Couldn't change availability. Try again." }));
          if (result.error) toast.error(result.error);
        })
      }
    >
      Set availability to Auto
    </Button>
  );
}
