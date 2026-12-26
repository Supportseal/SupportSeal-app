import { describe, expect, it } from "vitest";

import { menuSections } from "@/config/menu";

describe("menu sections", () => {
  const ids = (sections: ReturnType<typeof menuSections>) => sections.flatMap((s) => s.items.map((i) => i.id));

  it("shows Get started only to an Admin, before the first Product exists", () => {
    expect(ids(menuSections("ADMIN"))).toContain("onboarding");
    expect(ids(menuSections("ADMIN", { hasProducts: true }))).not.toContain("onboarding");
    expect(ids(menuSections("AGENT", { hasProducts: false }))).not.toContain("onboarding");
  });

  it("has one Settings entry for every role", () => {
    for (const role of ["ADMIN", "AGENT"] as const) {
      expect(ids(menuSections(role)).filter((id) => id === "settings")).toHaveLength(1);
    }
  });

  it("links every role to the public Docs", () => {
    for (const role of ["ADMIN", "AGENT"] as const) {
      const items = menuSections(role).flatMap((s) => s.items);
      expect(items.find((i) => i.id === "docs")?.href).toBe("/docs");
    }
  });
});
