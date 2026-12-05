"use client";

import { useActionState, useState } from "react";

import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_TOKEN_SCOPES, SCOPE_PRESETS, SELECTABLE_SCOPES, scopesGrant, type SelectableScope } from "@/lib/api-scopes";
import { createApiTokenAction, type CreateTokenState } from "./actions";
import { describeScopes } from "./scope-labels";

const initialState: CreateTokenState = {};

function samePicks(a: ReadonlySet<string>, b: readonly string[]): boolean {
  return a.size === b.length && b.every((scope) => a.has(scope));
}

export function CreateTokenForm() {
  const [state, formAction, pending] = useActionState(createApiTokenAction, initialState);
  const [picked, setPicked] = useState<ReadonlySet<SelectableScope>>(() => new Set(DEFAULT_TOKEN_SCOPES));

  const toggle = (scope: SelectableScope, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(scope);
      else next.delete(scope);
      return next;
    });

  return (
    <div className="space-y-4">
      <form action={formAction} className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Label htmlFor="token-name">Name</Label>
            <Input id="token-name" name="name" placeholder="Support agent" maxLength={80} required />
          </div>
          <div className="sm:w-48">
            <Label htmlFor="token-expires">Expires (optional)</Label>
            <Input id="token-expires" name="expiresAt" type="date" />
          </div>
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-heading">Permissions</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Permission presets">
            {SCOPE_PRESETS.map((preset) => {
              const active = samePicks(picked, preset.scopes);
              return (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant={active ? "solid" : "outline"}
                  aria-pressed={active}
                  onClick={() => setPicked(new Set(preset.scopes))}
                >
                  {preset.label}
                </Button>
              );
            })}
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {SELECTABLE_SCOPES.map(({ scope, label, description }) => {
              const id = `scope-${scope.replace(":", "-")}`;
              // Granted anyway by another ticked scope (reply implies read): shown ticked and locked.
              const implied = !picked.has(scope) && scopesGrant([...picked], scope);
              return (
                <li key={scope} className="flex items-start gap-2">
                  <Checkbox
                    id={id}
                    name="scopes"
                    value={scope}
                    className="mt-0.5"
                    checked={picked.has(scope) || implied}
                    disabled={implied}
                    onCheckedChange={(checked) => toggle(scope, checked === true)}
                    aria-describedby={`${id}-help`}
                  />
                  <div className="min-w-0">
                    <label htmlFor={id} className="text-sm font-medium text-heading">
                      {label}
                    </label>
                    <p id={`${id}-help`} className="text-xs text-muted">
                      {implied ? "Included: another ticked permission needs it." : description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </fieldset>

        <Button type="submit" disabled={pending || picked.size === 0}>
          {pending ? "Creating…" : "Create token"}
        </Button>
      </form>
      {state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
      {state.created ? (
        <div
          className="space-y-2 rounded-md border border-border bg-surface-2 p-3"
          role="status"
          data-testid="new-api-token"
        >
          <p className="text-sm font-medium text-heading">
            Token &ldquo;{state.created.name}&rdquo; created. Copy it now: it is shown only once.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 break-all text-sm select-all">{state.created.token}</code>
            <CopyButton value={state.created.token} label="Copy token" />
          </div>
          <p className="text-xs text-muted">Can: {describeScopes(state.created.scopes)}.</p>
        </div>
      ) : null}
    </div>
  );
}
