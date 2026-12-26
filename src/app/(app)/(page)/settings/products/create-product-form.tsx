"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DialogClose, DialogFooter } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { expandHexColor } from "@/lib/hex-color";
import { normalizeDomain, wwwSibling } from "@/lib/domain";
import { createProductAction, type ProductFormState } from "./actions";

const initialState: ProductFormState = {};
const DEFAULT_COLOR = "#2563eb";

export function CreateProductForm() {
  const [state, formAction, pending] = useActionState(createProductAction, initialState);
  const router = useRouter();
  const [color, setColor] = useState(DEFAULT_COLOR);
  const [hexDraft, setHexDraft] = useState(DEFAULT_COLOR);
  const [hexTouched, setHexTouched] = useState(false);
  const hexInputRef = useRef<HTMLInputElement>(null);

  const parsedColor = expandHexColor(hexDraft);
  const showHexError = hexTouched && parsedColor === null;

  const [domainsDraft, setDomainsDraft] = useState("");
  const [excludedSiblings, setExcludedSiblings] = useState<string[]>([]);
  const typedDomains = Array.from(
    new Set(
      domainsDraft
        .split(/[\s,]+/u)
        .map((token) => normalizeDomain(token.trim()))
        .filter((domain): domain is string => domain !== null),
    ),
  );
  // Offer each apex/www counterpart that is not already typed (issue #195).
  const companions = Array.from(
    new Set(
      typedDomains.flatMap((domain) => {
        const sibling = wwwSibling(domain);
        return sibling && !typedDomains.includes(sibling) ? [sibling] : [];
      }),
    ),
  );

  useEffect(() => {
    if (!state.created) return;
    toast(`${state.created.name} created`);
    router.push(`/settings/products/${state.created.id}`);
  }, [state.created, router]);

  function onColorChange(value: string) {
    setHexDraft(value);
    const parsed = expandHexColor(value);
    if (parsed) setColor(parsed);
  }

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (parsedColor === null) {
      event.preventDefault();
      setHexTouched(true);
      hexInputRef.current?.focus();
    }
  }

  return (
    <form action={formAction} onSubmit={onSubmit} className="space-y-4">
      <div>
        <Label htmlFor="name">Name</Label>
        <Input id="name" name="name" required maxLength={60} />
      </div>
      <div>
        <Label htmlFor="primaryColor">Colour</Label>
        <div className="flex items-center gap-2">
          <Input
            ref={hexInputRef}
            id="primaryColor"
            name="primaryColor"
            type="text"
            value={hexDraft}
            onChange={(event) => onColorChange(event.target.value)}
            onBlur={() => setHexTouched(true)}
            placeholder={DEFAULT_COLOR}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            state={showHexError ? "invalid" : "default"}
            aria-invalid={showHexError}
            aria-describedby={showHexError ? "primaryColor-error" : undefined}
            className="w-28 font-medium"
          />
          <Input
            type="color"
            aria-label="Colour picker"
            value={color}
            onChange={(event) => onColorChange(event.target.value)}
            className="h-[38px] w-16 p-1"
          />
        </div>
        {showHexError ? (
          <p id="primaryColor-error" className="mt-1 text-xs text-danger">
            Enter a hex colour like #2563eb or #f00.
          </p>
        ) : null}
      </div>
      <div>
        <div className="mb-1 flex items-center gap-1.5">
          <Label htmlFor="domains" className="mb-0">
            Domains
          </Label>
          <InfoTip label="About domains">The widget only loads on these domains.</InfoTip>
        </div>
        <Input
          id="domains"
          name="domains"
          placeholder="app.example.com, docs.example.com"
          value={domainsDraft}
          onChange={(event) => setDomainsDraft(event.target.value)}
        />
        {companions.map((sibling) => (
          <label key={sibling} className="mt-2 flex items-center gap-2 text-sm text-body">
            <input
              type="checkbox"
              name="includeSibling"
              value={sibling}
              checked={!excludedSiblings.includes(sibling)}
              onChange={(event) =>
                setExcludedSiblings((prev) =>
                  event.target.checked
                    ? prev.filter((s) => s !== sibling)
                    : [...prev, sibling],
                )
              }
              className="size-4 accent-[var(--vx-primary)]"
            />
            <span>
              Also allow <span className="font-mono">{sibling}</span>
            </span>
          </label>
        ))}
      </div>
      {state.error ? <p className="text-sm text-danger">{state.error}</p> : null}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" color="secondary" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending || Boolean(state.created)}>
          {pending ? "Creating…" : "Create product"}
        </Button>
      </DialogFooter>
    </form>
  );
}
