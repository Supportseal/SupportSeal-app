"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SCOPE_PRESETS, SELECTABLE_SCOPES, scopesGrant, type SelectableScope } from "@/lib/api-scopes";

function samePicks(a: ReadonlySet<string>, b: readonly string[]): boolean {
  return a.size === b.length && b.every((scope) => a.has(scope));
}

/**
 * The permission picker shared by "Create a token" and "Edit permissions":
 * presets plus single scopes. Ticked boxes submit as `scopes` form values;
 * implied ones are shown ticked and locked and submit nothing (the server
 * stores only what was picked). `idPrefix` keeps ids unique when the create
 * form and an edit dialog are on the page together.
 */
export function ScopePicker({
  picked,
  onChange,
  idPrefix,
}: {
  picked: ReadonlySet<SelectableScope>;
  onChange: (next: ReadonlySet<SelectableScope>) => void;
  idPrefix: string;
}) {
  const toggle = (scope: SelectableScope, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(scope);
    else next.delete(scope);
    onChange(next);
  };

  return (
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
              onClick={() => onChange(new Set(preset.scopes))}
            >
              {preset.label}
            </Button>
          );
        })}
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {SELECTABLE_SCOPES.map(({ scope, label, description }) => {
          const id = `${idPrefix}-${scope.replace(":", "-")}`;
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
  );
}
