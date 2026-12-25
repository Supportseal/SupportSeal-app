"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { brand } from "@/lib/brand";
import { saveDomainsAction } from "../actions";

/** Mirrors SIGNUP_SOURCE_DETAIL_MAX (signup-source.ts is server-only code). */
const SIGNUP_SOURCE_DETAIL_MAX = 200;

export function DomainStepForm({
  existingDomains,
  error,
  signupSources,
}: {
  existingDomains: string[];
  error?: string;
  /** Hosted, not answered yet: the options of the "How did you find us?" question. */
  signupSources: readonly { value: string; label: string }[] | null;
}) {
  const [domains, setDomains] = useState<string[]>(existingDomains.filter((d) => d !== "localhost"));
  const [draft, setDraft] = useState("");
  const [allowLocalhost, setAllowLocalhost] = useState(true);
  const [signupSource, setSignupSource] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  function normalize(input: string): string | null {
    let value = input.trim().toLowerCase();
    if (value.includes("://")) {
      try {
        value = new URL(input.trim()).hostname;
      } catch {
        return null;
      }
    }
    value = value.replace(/^[./]+/u, "").split("/")[0].split(":")[0].replace(/\.+$/u, "");
    if (value === "localhost" || /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(value) || /^\*\..+\..+$/u.test(value)) {
      return value;
    }
    return null;
  }

  function addDraft() {
    const value = normalize(draft);
    if (!value) {
      setLocalError("Enter a hostname like app.example.com");
      return;
    }
    if (!domains.includes(value)) setDomains([...domains, value]);
    setDraft("");
    setLocalError(null);
  }

  function hiddenValue(): string {
    // Include a still-typed draft if it normalises, so nothing typed is lost.
    const draftValue = normalize(draft);
    const all = draftValue && !domains.includes(draftValue) ? [...domains, draftValue] : domains;
    return all.join(", ");
  }

  return (
    <form action={saveDomainsAction} className="space-y-5">
      <input type="hidden" name="domains" value={hiddenValue()} />
      <input type="hidden" name="allowLocalhost" value={allowLocalhost ? "on" : ""} />
      <div>
        <div className="flex items-center gap-1.5">
          <label htmlFor="domain" className="text-sm font-medium text-heading">
            Allowed domains
          </label>
          <InfoTip label="How domains match">
            Add example.com and www.example.com separately. *.example.com covers every subdomain
            but not example.com.
          </InfoTip>
        </div>
        <div className="mt-1.5 flex gap-2">
          <input
            id="domain"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addDraft();
              }
            }}
            placeholder="app.example.com"
            className="h-10 flex-1 rounded-md border border-border-strong bg-surface px-3 text-sm text-heading"
          />
          <button
            type="button"
            onClick={addDraft}
            className="h-10 rounded-md border border-border-strong px-4 text-sm font-medium text-heading hover:bg-hover"
          >
            Add
          </button>
        </div>
        {localError ? <p className="mt-1 text-xs text-danger">{localError}</p> : null}
      </div>

      {domains.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {domains.map((domain) => (
            <li
              key={domain}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1 text-sm text-heading"
            >
              {domain}
              <button
                type="button"
                aria-label={`Remove ${domain}`}
                className="text-muted hover:text-danger"
                onClick={() => setDomains(domains.filter((d) => d !== domain))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <label className="flex items-center gap-2 text-sm text-body">
        <input
          type="checkbox"
          checked={allowLocalhost}
          onChange={(event) => setAllowLocalhost(event.target.checked)}
          className="size-4 accent-[var(--vx-primary)]"
        />
        Allow localhost for development
      </label>

      {signupSources ? (
        <div data-signup-source="">
          <label htmlFor="signupSource" className="text-sm font-medium text-heading">
            How did you find {brand.name}? <span className="font-normal text-muted">(optional)</span>
          </label>
          <div className="mt-1.5 grid gap-3 md:grid-cols-2">
            <select
              id="signupSource"
              name="signupSource"
              value={signupSource}
              onChange={(event) => setSignupSource(event.target.value)}
              className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-heading"
            >
              <option value="">Choose one</option>
              {signupSources.map((source) => (
                <option key={source.value} value={source.value}>
                  {source.label}
                </option>
              ))}
            </select>
            {signupSource ? (
              <input
                name="signupSourceDetail"
                aria-label="Anything more specific? (optional)"
                placeholder="Anything more specific? (optional)"
                maxLength={SIGNUP_SOURCE_DETAIL_MAX}
                className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-heading"
              />
            ) : null}
          </div>
        </div>
      ) : null}

      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <Button type="submit">Continue</Button>
    </form>
  );
}
