import { runInNewContext } from "node:vm";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/widget", () => ({
  loadWidgetProduct: async () => null,
  serviceOriginFrom: () => "http://localhost:3000",
}));
import { GET as panelHtml } from "@/app/api/widget/panel/route";

async function renderModesSource() {
  const html = await (
    await panelHtml(new NextRequest("http://localhost:3000/widget?key=pk_test&host=http://localhost:3000"))
  ).text();
  const source = /  function renderModes\([^]*?\n  \}/.exec(html)?.[0];
  expect(source).toBeTruthy();
  return source!;
}

/** Runs the panel's renderModes() against a minimal DOM: the Away form with an empty thread. */
async function renderAway({
  email,
  typed = "",
  focused = false,
  prefilled = null,
}: {
  email: string | null;
  typed?: string;
  focused?: boolean;
  /** What an earlier render pre-filled. */
  prefilled?: string | null;
}) {
  const emailField = { value: typed };
  const element = (id: string) => (id === "email" ? emailField : { style: {}, remove: vi.fn(), before: vi.fn() });
  const scope = {
    config: { availability: "AWAY", paused: false },
    prefilledEmail: prefilled,
    state: { messages: [], email },
    awayForm: { style: {} as { display?: string } },
    thread: { style: {} },
    document: {
      getElementById: element,
      createElement: () => ({ style: {} }),
      activeElement: focused ? emailField : null,
    },
  };
  runInNewContext(`${await renderModesSource()}; renderModes()`, scope);
  expect(scope.awayForm.style.display).toBe("flex");
  return emailField.value;
}

describe("Away form email (FR-CHAT-04)", () => {
  it("pre-fills the email the session already knows, e.g. from identify()", async () => {
    expect(await renderAway({ email: "jo@acme.example" })).toBe("jo@acme.example");
  });

  it("stays empty for a visitor whose email is unknown", async () => {
    expect(await renderAway({ email: null })).toBe("");
  });

  it("never replaces what the visitor has typed or is typing", async () => {
    expect(await renderAway({ email: "jo@acme.example", typed: "other@acme.example" })).toBe("other@acme.example");
    expect(await renderAway({ email: "jo@acme.example", focused: true })).toBe("");
  });

  it("follows a changed session email while the field still holds the pre-filled one", async () => {
    const first = "jo@acme.example";
    expect(await renderAway({ email: "sam@acme.example", typed: first, prefilled: first })).toBe("sam@acme.example");
    expect(await renderAway({ email: "sam@acme.example", typed: "edited@acme.example", prefilled: first })).toBe(
      "edited@acme.example",
    );
  });
});
