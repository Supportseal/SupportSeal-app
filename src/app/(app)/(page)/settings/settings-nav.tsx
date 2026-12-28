"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/cn";

const BASE_TABS = [
  { href: "/settings/team", label: "Team" },
  { href: "/settings/products", label: "Products" },
  { href: "/settings/notifications", label: "Notifications" },
  { href: "/settings/hours", label: "Business hours" },
] as const;

/** The "Settings" heading and its tabs. A product's own page has its own heading instead. */
export function SettingsNav({ hosted = false, isAdmin = false }: { hosted?: boolean; isAdmin?: boolean }) {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // The tab strip scrolls sideways on phones; keep the current tab visible.
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("[aria-current=page]");
    if (!nav || !active) return;
    const n = nav.getBoundingClientRect();
    const a = active.getBoundingClientRect();
    nav.scrollLeft += a.left - n.left - (n.width - a.width) / 2;
  }, [pathname]);
  const tabs = [
    ...BASE_TABS,
    ...(isAdmin
      ? [
          { href: "/settings/setup", label: "Setup checklist" } as const,
          { href: "/settings/api-tokens", label: "API tokens" } as const,
        ]
      : []),
    ...(hosted ? [{ href: "/settings/billing", label: "Billing" } as const] : []),
  ];

  if (pathname.startsWith("/settings/products/")) return null;

  return (
    <>
      <h1 className="text-2xl font-semibold text-heading">Settings</h1>
      <nav ref={navRef} className="flex gap-1 overflow-x-auto border-b border-border" aria-label="Settings">
        {tabs.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={cn(
                "-mb-px shrink-0 border-b-2 px-3 py-2.5 text-sm sm:px-4 font-medium transition-colors",
                active
                  ? "border-primary text-heading"
                  : "border-transparent text-body hover:text-heading",
              )}
              aria-current={active ? "page" : undefined}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
