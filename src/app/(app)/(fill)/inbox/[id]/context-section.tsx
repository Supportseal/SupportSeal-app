"use client";

import { IconExternalLink } from "@tabler/icons-react";

/**
 * Developer context panel section (FR-CTX-01, docs/design/conversation-view.md):
 * well-known keys first, values as text only (never HTML), admin links only
 * when an absolute http(s) URL. Long values are cut to one line with the full
 * text in a tooltip. All values are untrusted and rendered as text.
 */
const LINKABLE_KEYS = ["adminUrl", "adminurl", "admin_url"];

function isLinkableKey(key: string): boolean {
  return LINKABLE_KEYS.includes(key);
}

function safeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

const KEY_LABELS: Record<string, string> = {
  accountId: "Account ID",
  account: "Account",
  plan: "Plan",
  appVersion: "App version",
  buildVersion: "Build version",
  version: "Version",
  page: "Page",
  pageUrl: "Page",
  adminUrl: "Admin link",
};

/** A page address without its origin; other values are shown as sent. */
function displayValue(key: string, value: string): string {
  if (key !== "page" && key !== "pageUrl") return value;
  const url = safeUrl(value);
  if (!url) return value;
  const { pathname, search } = new URL(url);
  return pathname + search;
}

export function ContextSection({
  productName,
  entries,
}: {
  productName: string;
  entries: Array<{ key: string; value: string; updatedAt: string | null }>;
}) {
  return (
    <section>
      <h3 className="text-xs font-medium text-muted">Details from {productName}</h3>
      <dl className="mt-1.5 space-y-1.5">
        {entries.map((entry) => {
          const url = isLinkableKey(entry.key) ? safeUrl(entry.value) : null;
          return (
            <div key={entry.key} className="flex items-start justify-between gap-3 text-sm">
              <dt className="shrink-0 text-muted">{KEY_LABELS[entry.key] ?? entry.key}</dt>
              <dd className="min-w-0 truncate text-right text-body" title={entry.value}>
                {url ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    {new URL(url).hostname}
                    <IconExternalLink className="size-3" />
                  </a>
                ) : (
                  displayValue(entry.key, entry.value)
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
