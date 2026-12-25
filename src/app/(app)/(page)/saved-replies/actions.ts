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

/**
 * The argument comes from the browser and its type is not checked at run
 * time: copy the known fields, as strings, so it can neither replace `ctx`
 * (the authorization) nor pass a database filter as an id.
 */
export async function saveSavedReplyAction(input: SavedReplyInput): Promise<{ error?: string }> {
  const ctx = await requireWorkspace("/saved-replies");
  const id = input.id === undefined ? null : String(input.id);
  const fields = {
    name: String(input.name ?? ""),
    body: String(input.body ?? ""),
    productIds: Array.isArray(input.productIds) ? input.productIds.map(String) : [],
  };
  const result = id !== null
    ? await updateSavedReply({ ...fields, ctx, id })
    : await createSavedReply({ ...fields, ctx });
  revalidatePath("/saved-replies");
  return result.ok ? {} : { error: result.error };
}

export async function deleteSavedReplyAction(id: string): Promise<{ error?: string }> {
  const ctx = await requireWorkspace("/saved-replies");
  const result = await deleteSavedReply({ ctx, id: String(id) });
  revalidatePath("/saved-replies");
  return result.ok ? {} : { error: result.error };
}
