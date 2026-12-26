import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { siteConfig } from "@/config/site";
import { prisma } from "@/lib/prisma";
import InstallStepPage from "./page";

vi.mock("@/lib/workspace", () => ({
  requireWorkspace: vi.fn().mockResolvedValue({ workspace: { id: "workspace-1" } }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    product: { findFirst: vi.fn() },
    conversation: { findFirst: vi.fn() },
  },
}));
vi.mock("@/lib/onboarding", () => ({
  issueWidgetTestToken: vi.fn().mockReturnValue({ token: "test-token" }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) =>
    createElement("a", { href, className }, children),
}));
vi.mock("../wizard-shell", () => ({
  WizardShell: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
vi.mock("./waiting-card", () => ({
  WaitingCard: () => createElement("div", null, "waiting"),
}));

const product = {
  id: "product-1",
  name: "Example product",
  widgetPublicKey: "pk_test123",
  domains: [],
};

describe("onboarding install page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.product.findFirst).mockResolvedValue(product as never);
    vi.mocked(prisma.conversation.findFirst).mockResolvedValue(null as never);
  });

  it("shows the script tag with the server URL and widget key filled in", async () => {
    const markup = renderToStaticMarkup(await InstallStepPage()).replaceAll("&quot;", '"');

    expect(markup).toContain('src="http://localhost:3000/widget.js"');
    expect(markup).toContain('data-key="pk_test123"');
  });

  it("links to the guide for frameworks", async () => {
    const markup = renderToStaticMarkup(await InstallStepPage());

    expect(markup).toContain(siteConfig.widgetIntegrationGuideUrl);
  });
});
