import { beforeEach, describe, expect, it, vi } from "vitest";

const secret = `is_${"s".repeat(43)}`;
const role = vi.hoisted(() => ({ current: "ADMIN" }));

vi.mock("@/lib/workspace", () => ({
  requireWorkspace: async () => ({ workspace: { id: "ws_1" }, user: { id: "u_1" }, role: role.current }),
}));
vi.mock("@/lib/products", () => ({
  getDiagnosticsEnabler: async () => null,
  getProductForWorkspace: async () => ({
    id: "prod_1",
    name: "Alpha",
    primaryColor: "#2563eb",
    domains: [],
    widgetPublicKey: "pk_1",
    formPublicKey: null,
    identitySecret: secret,
    archivedAt: null,
  }),
}));
vi.mock("@/lib/diagnostics/store", () => ({ countSnapshotsForProduct: async () => 0 }));
vi.mock("@/lib/email/delivery", () => ({ countFailedReplies: async () => 0, lastInboundReceived: async () => null }));
vi.mock("@/lib/email/mail-domain", () => ({ getMailDomainState: async () => null }));
vi.mock("@/lib/install-signals", () => ({ getInstallSignals: async () => null }));
vi.mock("../actions", () => ({}));
vi.mock("@/app/mail-setup/mail-setup-panel", () => ({ MailSetupPanel: () => null }));

import ProductPage from "./page";

/** The page as sent to the browser: every element with the props it passes on. */
async function sentPage() {
  const page = await ProductPage({ params: Promise.resolve({ id: "prod_1" }) });
  // `type` is the component itself; only its props reach the browser.
  return JSON.stringify(page, (key, value) => (key === "type" || key.startsWith("_") ? undefined : value));
}

describe("Product settings page (FR-CTX-03)", () => {
  beforeEach(() => {
    role.current = "ADMIN";
  });

  it("passes the identity secret on for admins", async () => {
    expect(await sentPage()).toContain(secret);
  });

  it("never passes the identity secret on for agents", async () => {
    role.current = "AGENT";
    const page = await sentPage();
    expect(page).toContain("Only workspace admins can change these settings.");
    expect(page).not.toContain(secret);
  });
});
