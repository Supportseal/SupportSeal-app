"use client";

import { useActionState, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DEFAULT_WIDGET_GREETING,
  normalizeGreeting,
  parseGreeting,
} from "@/lib/widget-greeting";
import { setGreetingAction, type GreetingFormState } from "../actions";

const initialState: GreetingFormState = {};
const UNSAVED_PROMPT = "You have an unsaved greeting. Leave without saving it?";

/**
 * Widget greeting (docs/design/branding.md "Product settings"): plain text
 * for new chats beside the real widget in preview mode, which shows the
 * draft before it is saved. Client checks are for quick feedback; the server
 * re-validates.
 */
export function GreetingForm({
  product,
}: {
  product: { id: string; name: string; widgetPublicKey: string; greeting: string | null };
}) {
  const [saved, setSaved] = useState(product.greeting);
  const [draft, setDraft] = useState(product.greeting ?? "");
  const [availability, setAvailability] = useState<"LIVE" | "AWAY">("LIVE");
  // The preview reloads its iframe for a new greeting, so wait for a pause in typing.
  const [previewGreeting, setPreviewGreeting] = useState(draft);
  useEffect(() => {
    const timer = setTimeout(() => setPreviewGreeting(draft), 500);
    return () => clearTimeout(timer);
  }, [draft]);
  const previewUrl = `/widget-preview?key=${encodeURIComponent(product.widgetPublicKey)}&availability=${availability}&greeting=${encodeURIComponent(previewGreeting)}`;

  const [state, formAction, pending] = useActionState(
    async (prev: GreetingFormState, formData: FormData) => {
      const result = await setGreetingAction(prev, formData);
      if (result.saved) {
        setSaved(result.saved.greeting);
        setDraft(result.saved.greeting ?? "");
      }
      return result;
    },
    initialState,
  );
  // The confirmation belongs to one save result; typing again dismisses it.
  const [dismissed, setDismissed] = useState<GreetingFormState | null>(null);
  const savedNotice = Boolean(state.saved) && dismissed !== state;

  const dirty = normalizeGreeting(draft) !== (saved ?? "");
  useEffect(() => {
    if (!dirty) return;
    // Hard unloads (refresh, tab close, external links).
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    // Soft navigations (sidebar, All products) never unload
    // the document, so catch their link clicks before Next's router does.
    const guardLinks = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const next = new URL(link.href, window.location.href);
      if (next.origin !== window.location.origin) return;
      if (next.pathname === window.location.pathname && next.search === window.location.search) return;
      if (!window.confirm(UNSAVED_PROMPT)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLinks, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLinks, true);
    };
  }, [dirty]);

  const check = parseGreeting(draft);
  const clientError = check.ok ? null : check.error;
  // A save error belongs to its own submission; typing again dismisses it.
  const error = clientError ?? (dismissed !== state ? (state.error ?? null) : null);

  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <form action={formAction} className="min-w-0 flex-1 space-y-4">
        <input type="hidden" name="productId" value={product.id} />
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <Label htmlFor="greeting" className="mb-0">Greeting text</Label>
            <InfoTip label="About the greeting">
              Visitors see it when they open a new chat, or above the message form while you are away.
            </InfoTip>
          </div>
          <Textarea
            id="greeting"
            name="greeting"
            rows={3}
            dir="auto"
            value={draft}
            onChange={(event) => {
              setDismissed(state);
              setDraft(event.target.value);
            }}
            placeholder={DEFAULT_WIDGET_GREETING}
            state={clientError ? "invalid" : "default"}
            aria-invalid={clientError ? true : undefined}
            aria-describedby={error ? "greetingError" : undefined}
          />
          {error ? (
            <p id="greetingError" className="mt-1 text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={pending || !dirty || clientError !== null}>
            {pending ? "Saving…" : "Save greeting"}
          </Button>
          {dirty ? (
            <Button
              type="button"
              variant="outline"
              color="secondary"
              disabled={pending}
              onClick={() => setDraft(saved ?? "")}
            >
              Discard
            </Button>
          ) : null}
          {savedNotice && !dirty ? (
            <p className="text-sm text-success" role="status">
              Greeting saved
            </p>
          ) : null}
        </div>
      </form>

      <div className="space-y-2 md:w-[340px]">
        <div className="flex gap-1" role="group" aria-label="Preview availability">
          {(["LIVE", "AWAY"] as const).map((mode) => (
            <Button
              key={mode}
              type="button"
              size="sm"
              variant={availability === mode ? "label" : "text"}
              color="secondary"
              aria-pressed={availability === mode}
              onClick={() => setAvailability(mode)}
            >
              {mode === "LIVE" ? "Live" : "Away"}
            </Button>
          ))}
        </div>
        <iframe
          key={`${availability}:${previewGreeting}`}
          src={previewUrl}
          title={`${product.name} widget preview`}
          className="h-[480px] w-full rounded-lg border border-border bg-body-bg"
        />
      </div>
    </div>
  );
}
