"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { IconChevronRight } from "@tabler/icons-react";

import { cn } from "@/lib/cn";

/** A heading over one list of settings. */
export function SettingGroup({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2.5">
      <h2 id={id} className="font-semibold text-heading">
        {title}
      </h2>
      <div className="divide-y divide-border rounded-lg border border-border bg-surface">{children}</div>
    </section>
  );
}

const ROW = "flex w-full items-center gap-4 px-4 py-3.5 text-start text-sm";

/**
 * One setting: its name and current value. With children the row opens in
 * place (`?open=<id>`, one at a time); without them it is read-only.
 */
export function SettingRow({
  id,
  label,
  value,
  children,
}: {
  id: string;
  label: string;
  value?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const pathname = usePathname();
  const open = useSearchParams().get("open") === id;
  const row = useRef<HTMLDivElement>(null);
  // The form mounts on first open and then only hides, so an unsaved draft
  // is still there after looking at another setting.
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (!open) return;
    row.current?.scrollIntoView({ block: "nearest" });
    row.current?.firstElementChild?.scrollIntoView({ block: "nearest" });
  }, [open]);

  const summary = (
    <span className="min-w-0 flex-1 sm:flex sm:gap-4">
      <span className="block font-medium text-heading sm:w-64 sm:shrink-0">{label}</span>
      <span className="block min-w-0 truncate text-body sm:flex-1">{value}</span>
    </span>
  );
  if (!children) return <div className={ROW}>{summary}</div>;

  return (
    <div ref={row} className="scroll-mt-20 scroll-mb-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-setting`}
        onClick={() => window.history.pushState(null, "", open ? pathname : `${pathname}?open=${id}`)}
        className={cn(ROW, "scroll-mt-20 cursor-pointer rounded-lg hover:bg-hover")}
      >
        {summary}
        <IconChevronRight className={cn("size-4 shrink-0 text-muted", open && "rotate-90")} aria-hidden />
      </button>
      <div id={`${id}-setting`} hidden={!open} className="px-4 pt-2 pb-5">
        {mounted ? children : null}
      </div>
    </div>
  );
}
