"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { announceDraft } from "@/lib/draft-events";

/** The Conversation's stored draft as the page renders it (docs/design/draft-replies.md). */
export type DraftProp = {
  kind: "AGENT" | "NOTE";
  body: string;
  updatedAt: string;
  /** Who last wrote it: a member's name, or "<token name> (API)". */
  authorName: string | null;
  byToken: boolean;
} | null;

export type DraftStatus = "idle" | "saving" | "saved" | "error";

/** Quiet time after the last keystroke before the draft is written. */
export const DRAFT_SAVE_DELAY_MS = 1200;
/** `keepalive` requests are capped at 64 KiB in browsers; larger flushes use a normal fetch. */
/** A stalled autosave gives up after this, so it can neither block Send nor hold later writes. */
const SAVE_TIMEOUT_MS = 8_000;
const KEEPALIVE_MAX_CHARS = 15_000;

type Snapshot = { body: string; kind: "AGENT" | "NOTE" };

function putDraft(conversationId: string, draft: Snapshot, keepalive: boolean) {
  return fetch("/api/inbox/draft", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ conversationId, kind: draft.kind, body: draft.body }),
    keepalive: keepalive && draft.body.length <= KEEPALIVE_MAX_CHARS,
    signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
  });
}

/**
 * Autosave the composer as a server-side draft: one write per pause in
 * typing (never per keystroke), a flush when the agent leaves the
 * conversation or hides the tab, and nothing at all while the text matches
 * what is already stored. `settle()` cancels any pending write and waits for
 * the one in flight, so a send that deletes the draft can never be followed
 * by a late autosave that brings it back.
 */
export function useDraftAutosave(input: {
  /** One conversation per mount: the view is keyed by conversation id. */
  conversationId: string;
  current: Snapshot;
  /** What the server held when the view mounted. */
  initial: Snapshot;
  /** Its server `updatedAt` (ISO), null when there was no draft. */
  initialAt: string | null;
  paused: boolean;
}) {
  const { conversationId, current, paused } = input;
  const [status, setStatus] = useState<DraftStatus>("idle");
  // What the server holds now, as far as this tab knows: state for render,
  // a ref for the async writers.
  const [stored, setStoredState] = useState<Snapshot>(input.initial);
  const storedRef = useRef<Snapshot>(input.initial);
  // Server time of the newest draft write this tab knows about; only a draft
  // newer than this may replace the composer (ISO strings compare in order).
  const [storedAt, setStoredAt] = useState<string | null>(input.initialAt);
  const setStored = useCallback((snapshot: Snapshot, at?: string | null) => {
    storedRef.current = snapshot;
    setStoredState(snapshot);
    if (at) setStoredAt((current) => (current === null || at > current ? at : current));
  }, []);
  const latestRef = useRef<Snapshot>(current);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  // Bumped by settle(): writes queued before it skip instead of running.
  const generationRef = useRef(0);
  useEffect(() => {
    latestRef.current = current;
  });

  const dirty = useCallback(
    (snapshot: Snapshot) => {
      const stored = storedRef.current;
      // A blank composer matches "no draft" whatever its mode.
      if (snapshot.body.trim() === "" && stored.body.trim() === "") return false;
      return snapshot.body !== stored.body || snapshot.kind !== stored.kind;
    },
    [],
  );

  const write = useCallback(
    (id: string, snapshot: Snapshot, keepalive: boolean): Promise<void> => {
      const previous = inFlightRef.current ?? Promise.resolve();
      const generation = generationRef.current;
      const run = previous.then(async () => {
        if (generation !== generationRef.current || !dirty(snapshot)) return;
        setStatus("saving");
        try {
          const response = await putDraft(id, snapshot, keepalive);
          if (!response.ok) throw new Error(String(response.status));
          const answer = (await response.json().catch(() => null)) as { saved?: boolean; updatedAt?: string | null } | null;
          setStored(snapshot, answer?.updatedAt ?? null);
          // A blank composer deleted the draft: nothing was kept to report.
          setStatus(answer?.saved === false ? "idle" : "saved");
          announceDraft(id, snapshot.body.trim() !== "");
        } catch {
          setStatus("error");
        }
      });
      inFlightRef.current = run;
      void run.finally(() => {
        if (inFlightRef.current === run) inFlightRef.current = null;
      });
      return run;
    },
    [dirty, setStored],
  );

  // Debounced save while typing.
  useEffect(() => {
    if (paused || !dirty(current)) return;
    const id = conversationId;
    const snapshot = current;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void write(id, snapshot, false);
    }, DRAFT_SAVE_DELAY_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    // `stored` is a dependency so that an edit made while a write was in
    // flight (for example clearing the box) is re-checked once that write
    // is acknowledged, instead of being judged against the older snapshot.
  }, [conversationId, current.body, current.kind, stored.body, stored.kind, paused, dirty, write]); // eslint-disable-line react-hooks/exhaustive-deps -- keyed on the snapshots' fields

  // Flush the last edit when the agent leaves this conversation, hides the
  // tab or closes it.
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  });
  useEffect(() => {
    const id = conversationId;
    const flush = () => {
      if (pausedRef.current || !dirty(latestRef.current)) return;
      void write(id, latestRef.current, true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [conversationId, dirty, write]);

  /**
   * Cancel a pending save, drop queued ones and wait only for the request
   * already on the wire (call before sending).
   */
  const settle = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    generationRef.current += 1;
    await inFlightRef.current;
  }, []);

  /**
   * The server deleted the draft along with the send, at `clearedAt` (server
   * time), so a refresh read from before the send cannot restore it.
   */
  const markCleared = useCallback(
    (kind: Snapshot["kind"], clearedAt: string | null) => {
      setStored({ body: "", kind }, clearedAt);
      setStatus("idle");
      announceDraft(conversationId, false);
    },
    [conversationId, setStored],
  );

  /** Adopt a draft written elsewhere (another agent or an API token). */
  const adopt = useCallback(
    (snapshot: Snapshot, at: string) => {
      setStored(snapshot, at);
      setStatus("idle");
    },
    [setStored],
  );

  /** A newer server write holds what this tab already has: just note its time. */
  const acknowledge = useCallback((at: string) => {
    setStoredAt((current) => (current === null || at > current ? at : current));
  }, []);

  return { status, stored, storedAt, settle, markCleared, adopt, acknowledge };
}
