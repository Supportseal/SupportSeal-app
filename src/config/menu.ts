import type { TablerIcon } from "@tabler/icons-react";
import { IconAddressBook, IconBook, IconInbox, IconMessage2, IconSettings, IconRocket } from "@tabler/icons-react";

export type MenuItem = {
  id: string;
  label: string;
  href?: string;
  icon?: TablerIcon;
  children?: MenuItem[];
};

export type MenuSection = {
  id: string;
  items: MenuItem[];
};

export function menuSections(
  role: "ADMIN" | "AGENT",
  options: { hasProducts?: boolean } = {},
): MenuSection[] {
  const sections: MenuSection[] = [
    {
      id: "support",
      items: [
        { id: "inbox", label: "Inbox", href: "/inbox", icon: IconInbox },
        { id: "contacts", label: "Contacts", href: "/contacts", icon: IconAddressBook },
        { id: "saved-replies", label: "Saved replies", href: "/saved-replies", icon: IconMessage2 },
      ],
    },
  ];
  // "Get started" only guides the very first Product; once one exists the
  // wizard has served its purpose and the entry only re-opens a finished
  // flow (docs/design/onboarding.md).
  if (role === "ADMIN" && !options.hasProducts) {
    sections[0].items.push({ id: "onboarding", label: "Get started", href: "/onboarding", icon: IconRocket });
  }
  sections.push({
    id: "help",
    items: [
      { id: "settings", label: "Settings", href: "/settings", icon: IconSettings },
      { id: "docs", label: "Docs", href: "/docs", icon: IconBook },
    ],
  });
  return sections;
}

export const searchablePages = [
  { label: "Inbox", href: "/inbox" },
  { label: "Contacts", href: "/contacts" },
  { label: "Saved replies", href: "/saved-replies" },
  { label: "Products", href: "/settings/products" },
  { label: "Team", href: "/settings/team" },
  { label: "Docs", href: "/docs" },
];
