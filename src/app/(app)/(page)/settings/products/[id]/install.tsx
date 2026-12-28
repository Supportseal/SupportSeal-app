"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { formatRelativeTime } from "@/lib/format";
import { allowRejectedHostAction, rotateWidgetKeyAction, type ProductFormState } from "../actions";
import { CodeSnippet } from "./code-snippet";
import { KeyButton } from "./key-button";

const initialState: ProductFormState = {};
const SHOWN = 5;

type InstallProps = {
  productId: string;
  snippet: string;
  /** Admin of an active product: can allow a domain and rotate the key. */
  canManage: boolean;
  /** ISO instant the lists were read at; relative times derive from it. */
  now: string;
  loaded: { host: string; lastSeenAt: string }[];
  rejected: { host: string; lastSeenAt: string; sibling: string | null }[];
};

function AllowForm({ productId, host, sibling }: { productId: string; host: string; sibling: string | null }) {
  const [state, formAction, pending] = useActionState(allowRejectedHostAction, initialState);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="host" value={host} />
      {state.error ? (
        <p className="text-sm text-danger" role="alert">
          {state.error}
        </p>
      ) : null}
      {sibling ? (
        <label className="flex items-center gap-2 text-sm text-body">
          <input type="checkbox" name="includeSibling" defaultChecked className="size-4 accent-[var(--vx-primary)]" />
          Also allow {sibling}
        </label>
      ) : null}
      <Button type="submit" size="sm" variant="outline" disabled={pending} aria-label={`Allow ${host}`}>
        {pending ? "Allowing…" : "Allow"}
      </Button>
    </form>
  );
}

function HostList<T extends { host: string; lastSeenAt: string }>({
  title,
  now,
  hosts,
  action,
}: {
  title: string;
  now: string;
  hosts: T[];
  action?: (host: T) => React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  if (hosts.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-medium text-heading">{title}</h3>
      <ul className="divide-y divide-border">
        {(all ? hosts : hosts.slice(0, SHOWN)).map((row) => (
          <li key={row.host} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
            <span className="break-all text-heading">{row.host}</span>
            <time className="text-body" dateTime={row.lastSeenAt}>
              {formatRelativeTime(row.lastSeenAt, now)}
            </time>
            {action ? <div className="ms-auto">{action(row)}</div> : null}
          </li>
        ))}
      </ul>
      {!all && hosts.length > SHOWN ? (
        <Button type="button" variant="text" size="sm" onClick={() => setAll(true)}>
          Show more
        </Button>
      ) : null}
    </section>
  );
}

/** The embed code, and where the widget loaded or was blocked (issue #192). */
export function Install({ productId, snippet, canManage, now, loaded, rejected }: InstallProps) {
  return (
    <div className="space-y-6">
      <CodeSnippet
        title="Paste before </body> on every page"
        code={snippet}
        tip={<InfoTip label="About the widget key">The key in this code is public. It only works on your allowed domains.</InfoTip>}
      />
      <HostList
        title="Blocked on domains you have not allowed"
        now={now}
        hosts={rejected}
        action={
          canManage
            ? (row) => <AllowForm productId={productId} host={row.host} sibling={row.sibling} />
            : undefined
        }
      />
      <HostList title="Loaded on" now={now} hosts={loaded} />
      {canManage ? (
        <KeyButton
          productId={productId}
          action={rotateWidgetKeyAction}
          label="Rotate widget key"
          done="Widget key rotated"
          warning="The chat disappears from your sites until you paste the new code. Open conversations continue with the new key."
        />
      ) : null}
    </div>
  );
}
