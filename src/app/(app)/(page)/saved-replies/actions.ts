"use server";

import { revalidatePath } from "next/cache";

import {
  createSavedReply,
  deleteSavedReply,
  updateSavedReply,
} from "@/lib/saved-replies";
import { requireWorkspace } from "@/lib/workspace";

export type SavedReplyInput = {
  /** Absent: create a reply. */
  id?: string;
  name: string;
  body: string;
  /** Empty = All products. */
  productIds: string[];
};

export async function saveSavedReplyAction({ id, ...fields }: SavedReplyInput): Promise<{ error?: string }> {
  const ctx = await requireWorkspace("/saved-replies");
  const result = id
    ? await updateSavedReply({ ctx, id, ...fields })
    : await createSavedReply({ ctx, ...fields });
  revalidatePath("/saved-replies");
  return result.ok ? {} : { error: result.error };
}

export async function deleteSavedReplyAction(id: string): Promise<{ error?: string }> {
  const ctx = await requireWorkspace("/saved-replies");
  const result = await deleteSavedReply({ ctx, id });
  revalidatePath("/saved-replies");
  return result.ok ? {} : { error: result.error };
}
