/**
 * Same-tab signal from the composer to the inbox list (draft-replies.md):
 * the list shows or hides a row's "Draft" marker at once, without a refetch
 * per autosave.
 */
const EVENT = "supportseal:draft";

export type DraftSignal = { conversationId: string; hasDraft: boolean };

export function announceDraft(conversationId: string, hasDraft: boolean): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<DraftSignal>(EVENT, { detail: { conversationId, hasDraft } }));
}

export function onDraftSignal(listener: (signal: DraftSignal) => void): () => void {
  const handler = (event: Event) => listener((event as CustomEvent<DraftSignal>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
