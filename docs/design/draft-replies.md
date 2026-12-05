# Draft replies

Decided 2026-12-05 (Pete): **one shared draft per Conversation**, not one per
member. It is what a future AI agent fills in through the API for a human to
review and send, and it is the same text whichever member opens the
Conversation.

## Behaviour

- The composer autosaves its text as the Conversation's draft after a pause in
  typing (1.2 s), and flushes the last edit when the agent leaves the
  Conversation, hides the tab or closes it. A blank composer deletes the draft.
- Opening the Conversation restores the draft into the composer, in its mode
  (Reply or Note). The line under the composer says `Saving draft…`,
  `Draft saved`, `Draft not saved` (the write failed), or, before any edit,
  who wrote the draft: `Draft by Pete`, `Draft by Support agent (API)`.
  Only the failure and the author line are announced to screen readers.
- Sending from the composer deletes the draft in the same transaction as the
  message. Sending through the API does not touch it.
- The inbox list shows a **Draft** marker on Conversations that have one. The
  typing tab updates its own list at once (a same-tab event); other tabs see
  it on their next list refetch.
- A draft written elsewhere while the Conversation is open (an API token, or
  another member's tab after a refresh) replaces the composer text only when
  the composer holds no unsaved edits.
- Attachments are not part of a draft.

Two members typing in the same Conversation at once overwrite each other's
draft (last write wins). With one member today that was accepted over
per-member drafts.

## API

`GET`, `PUT` and `DELETE /api/v1/conversations/{conversationId}/draft`
(docs/openapi.json). `PUT` needs `conversations:write`, replaces any draft
(including a member's), records the token as the author and emits a
conversation event so open dashboards refetch. `PUT` and `DELETE` also move
the Conversation's `updatedAt`, so `updatedAfter` finds the change and a
dashboard served by another app process sees it through its stream's
database tick. Conversations carry `hasDraft`,
and `GET /api/v1/conversations?hasDraft=false` lists those still waiting for a
draft.

## Database load

- One row per Conversation (`conversation_drafts`, keyed by `conversationId`).
- Autosave writes only when the text differs from what is stored, at most
  once per pause in typing; each write is a session lookup, a membership and
  a Conversation check, and one upsert.
- Dashboard autosaves emit no conversation event and leave `updatedAt`
  alone, so they never make other tabs refetch. Only API writes do. An
  autosave gives up after 8 s, so a stalled request cannot hold up Send.
- Reading costs one primary-key lookup per inbox page (batched by Prisma)
  and one per opened Conversation in the dashboard. The widget's thread
  reads never load the draft.
