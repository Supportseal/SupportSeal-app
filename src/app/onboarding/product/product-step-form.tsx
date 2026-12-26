"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { PlanIntent } from "@/lib/plan-intent";

import { createProductAction } from "../actions";

const PRESETS = [
  { name: "Blue", value: "#2563eb" },
  { name: "Violet", value: "#7c3aed" },
  { name: "Pink", value: "#db2777" },
  { name: "Green", value: "#15803d" },
  { name: "Teal", value: "#0f766e" },
  { name: "Amber", value: "#ca8a04" },
  { name: "Cyan", value: "#0891b2" },
  { name: "Slate", value: "#475569" },
] as const;

function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const c = m[1];
  const lin = (x: number) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return (
    0.2126 * lin(parseInt(c.slice(0, 2), 16) / 255) +
    0.7152 * lin(parseInt(c.slice(2, 4), 16) / 255) +
    0.0722 * lin(parseInt(c.slice(4, 6), 16) / 255)
  );
}

export function ProductStepForm({
  error,
  workspaceNameSuggestion,
  planIntent,
}: {
  error?: string;
  /** Set while the account has no Workspace: this step then creates it too. */
  workspaceNameSuggestion?: string;
  /** A plan picked on the pricing page by someone already signed in. */
  planIntent?: PlanIntent | null;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>("#2563eb");

  const contrast = (1.05) / (relativeLuminance(color) + 0.05);
  const lowContrast = contrast < 3;

  return (
    <form action={createProductAction} className="space-y-6">
      {planIntent ? (
        <>
          <input type="hidden" name="plan" value={planIntent.plan} />
          <input type="hidden" name="interval" value={planIntent.interval} />
        </>
      ) : null}
      <div className="grid gap-8 md:grid-cols-2">
        <div className="space-y-5">
          <div>
            <label htmlFor="name" className="text-sm font-medium text-heading">
              Product name
            </label>
            <input
              id="name"
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme Analytics"
              required
              maxLength={60}
              className="mt-1.5 h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-heading"
            />
          </div>

          <fieldset>
            <legend className="text-sm font-medium text-heading">Primary colour</legend>
            <div className="mt-2 grid grid-cols-9 gap-2">
              {PRESETS.map((preset) => (
                <label key={preset.value} className="cursor-pointer" title={preset.name}>
                  <input
                    type="radio"
                    name="primaryColorPreset"
                    aria-label={preset.name}
                    value={preset.value}
                    checked={color === preset.value}
                    onChange={() => setColor(preset.value)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden
                    className="block aspect-square w-full rounded-md ring-2 ring-transparent ring-offset-2 ring-offset-body-bg peer-checked:ring-heading peer-focus-visible:ring-primary"
                    style={{ backgroundColor: preset.value }}
                  />
                </label>
              ))}
              <input
                type="color"
                aria-label="Custom colour"
                title="Custom colour"
                value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#2563eb"}
                onChange={(event) => setColor(event.target.value)}
                className="aspect-square h-auto w-full cursor-pointer rounded-md border border-border-strong bg-surface p-0.5"
              />
              <input
                type="hidden"
                name="primaryColor"
                value={/^#[0-9a-f]{6}$/i.test(color) ? color : "#2563eb"}
              />
            </div>
            {lowContrast ? (
              <p className="mt-2 text-xs text-warning">
                This colour may be hard to see on light pages.
              </p>
            ) : null}
          </fieldset>

          {workspaceNameSuggestion ? (
            <div>
              <label htmlFor="workspaceName" className="text-sm font-medium text-heading">
                Workspace name
              </label>
              <input
                id="workspaceName"
                name="workspaceName"
                defaultValue={workspaceNameSuggestion}
                required
                minLength={2}
                maxLength={80}
                className="mt-1.5 h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-heading"
              />
            </div>
          ) : null}
        </div>

        <div className="min-w-0">
          <p className="mb-2 text-sm font-medium text-heading">Preview</p>
          <div className="overflow-hidden rounded-lg border border-border">
            <iframe
              title="Widget preview"
              src={`/widget-preview?previewOnly=1&name=${encodeURIComponent(name || "Your product")}&color=${encodeURIComponent(color)}`}
              className="h-80 w-full border-0 bg-body-bg"
            />
          </div>
        </div>
      </div>

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button type="submit">Create product</Button>
    </form>
  );
}
