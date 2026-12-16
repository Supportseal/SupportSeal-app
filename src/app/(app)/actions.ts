"use server";

import { revalidatePath } from "next/cache";

import { dismissPlanOffer } from "@/lib/plan-offer";
import { requireWorkspace, setAvailability } from "@/lib/workspace";

export async function setAvailabilityAction(next: "LIVE" | "AWAY" | "AUTO"): Promise<{ error?: string }> {
  const ctx = await requireWorkspace();
  const result = await setAvailability({
    workspaceId: ctx.workspace.id,
    actorRole: ctx.role,
    availability: next,
  });
  revalidatePath("/", "layout");
  return result.ok ? {} : { error: result.error };
}

/** "Dismiss" on the sign-up plan offer banner (src/lib/plan-offer.ts). */
export async function dismissPlanOfferAction(): Promise<{ error?: string }> {
  const ctx = await requireWorkspace();
  const result = await dismissPlanOffer(ctx);
  revalidatePath("/", "layout");
  return result.ok ? {} : { error: result.error };
}
