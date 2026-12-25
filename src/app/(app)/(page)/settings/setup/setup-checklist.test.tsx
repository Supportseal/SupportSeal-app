import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { SetupChecklistView } from "./setup-checklist";

const items = [
  { id: "install", title: "Install the widget", actionLabel: "Show snippet", actionHref: "/settings/products", required: true, done: true },
  { id: "reply", title: "Reply from your inbox", actionLabel: "Open inbox", actionHref: "/inbox", required: false, done: false },
  { id: "invite", title: "Invite a teammate", actionLabel: "Settings → Team", actionHref: "/settings/team", required: false, done: false },
];

describe("SetupChecklistView", () => {
  it("lists each remaining item with its action link", () => {
    const html = renderToStaticMarkup(
      <SetupChecklistView checklist={{ items, doneCount: 1, total: 3 }} />,
    );
    expect(html).toContain("1 of 3 complete");
    expect(html).toContain('href="/inbox"');
    expect(html).toContain("Open inbox");
    expect(html).toContain('href="/settings/team"');
  });

  it("collapses completed items to text with no action link", () => {
    const html = renderToStaticMarkup(
      <SetupChecklistView checklist={{ items, doneCount: 1, total: 3 }} />,
    );
    expect(html).toContain("Install the widget");
    expect(html).toContain("completed");
    expect(html).not.toContain("Show snippet");
  });
});
