"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { legalUrl } from "@/config/legal";
import { siteConfig } from "@/config/site";
import { setDiagnosticsAction, deleteDiagnosticsAction } from "../actions";

const COLLECTED = [
  "JavaScript errors and unhandled promise rejections (message and stack)",
  "console.warn and console.error output",
  "Failed network requests — method, URL and status only",
  "Page address, browser and operating system, screen size, and your app version from developer context",
];

const NEVER_COLLECTED = [
  "Cookies, or request and response headers of any kind",
  "Bearer tokens, API keys and secrets",
  "Passwords or payment details",
  "Request and response bodies",
  "Form values or DOM input contents",
  "localStorage, sessionStorage, IndexedDB and Cache Storage",
  "console.log output, DOM content, screenshots or interaction events",
];

/**
 * Browser diagnostics switch (docs/design/diagnostics.md "Enabling it"): off
 * by default, with a confirm dialog that lists what is collected.
 */
export function Diagnostics({
  productId,
  productName,
  enabled,
  enabledBy,
  collected,
  hosted,
  archived,
}: {
  productId: string;
  productName: string;
  enabled: boolean;
  /** "Sam on 3 Dec 2026", the date disclosure duties began; null while off. */
  enabledBy: string | null;
  /** Whether any snapshot is stored. */
  collected: boolean;
  hosted: boolean;
  /** Archived products collect nothing, but stored snapshots can still be deleted. */
  archived: boolean;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function save(next: boolean) {
    setConfirmOpen(false);
    startTransition(async () => {
      const result = await setDiagnosticsAction(productId, next);
      if (result.error) toast.error(result.error);
    });
  }

  function deleteAll() {
    setDeleteOpen(false);
    startTransition(async () => {
      const result = await deleteDiagnosticsAction(productId);
      if (result.error) toast.error(result.error);
      else toast("Diagnostics deleted");
    });
  }

  return (
    <div className="space-y-4">
      {archived ? null : (
        <div className="flex items-center gap-3">
          <Switch
            id="diagnostics"
            checked={enabled}
            onCheckedChange={(next) => (next ? setConfirmOpen(true) : save(false))}
            disabled={pending}
          />
          <Label htmlFor="diagnostics" className="mb-0">
            Attach browser errors to customer messages
          </Label>
        </div>
      )}
      {enabledBy && !archived ? <p className="text-sm text-body">Turned on by {enabledBy}</p> : null}
      {collected ? (
        <Button type="button" variant="outline" color="danger" disabled={pending} onClick={() => setDeleteOpen(true)}>
          Delete collected diagnostics
        </Button>
      ) : null}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enable browser diagnostics?</DialogTitle>
            <DialogDescription>
              When the visitor sends a message, a redacted snapshot of technical problems on their
              page is attached for your team.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <div>
              <p className="font-medium text-heading">What&apos;s collected</p>
              <ul className="mt-1 list-disc space-y-1 ps-5 text-body">
                {COLLECTED.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-medium text-heading">What&apos;s never collected</p>
              <ul className="mt-1 list-disc space-y-1 ps-5 text-body">
                {NEVER_COLLECTED.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <p className="text-body">
              {hosted ? (
                <>
                  Your privacy notice must tell your visitors that technical details from their
                  browser are shared with your support team. See the{" "}
                  <a href={legalUrl("privacy")} className="text-primary hover:underline" target="_blank" rel="noopener">
                    Privacy Policy
                  </a>{" "}
                  and the{" "}
                  <a
                    href={legalUrl("data-responsibility")}
                    className="text-primary hover:underline"
                    target="_blank"
                    rel="noopener"
                  >
                    data responsibility page
                  </a>
                  .
                </>
              ) : (
                <>
                  As the operator of this installation, you are responsible for your own privacy
                  notices. See the{" "}
                  <a
                    href={siteConfig.selfHostingGuideUrl}
                    className="text-primary hover:underline"
                    target="_blank"
                    rel="noopener"
                  >
                    self-hosting guide
                  </a>
                  .
                </>
              )}
            </p>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" color="secondary">
                Cancel
              </Button>
            </DialogClose>
            <Button type="button" onClick={() => save(true)} disabled={pending}>
              Enable diagnostics
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete collected diagnostics?</DialogTitle>
            <DialogDescription>
              Every snapshot collected for {productName} is deleted immediately, including
              unexpired ones.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" color="secondary">
                Cancel
              </Button>
            </DialogClose>
            <Button type="button" variant="solid" color="danger" onClick={deleteAll} disabled={pending}>
              Delete diagnostics
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
