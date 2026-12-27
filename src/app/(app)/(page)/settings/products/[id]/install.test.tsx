import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../actions", () => ({ allowRejectedHostAction: vi.fn(), rotateWidgetKeyAction: vi.fn() }));

import { Install } from "./install";

const now = "2026-10-21T12:00:00.000Z";
const base = { productId: "prod_1", snippet: "<script>", canManage: true, now, loaded: [], rejected: [] };

describe("Install", () => {
  it("shows only the code before the widget has loaded anywhere", () => {
    const html = renderToStaticMarkup(<Install {...base} />);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("Loaded on");
    expect(html).not.toContain("Blocked on");
  });

  it("lists loaded hosts with relative times, five at first", () => {
    const loaded = Array.from({ length: 6 }, (_, i) => ({
      host: `s${i}.example.com`,
      lastSeenAt: "2026-10-21T11:55:00.000Z",
    }));
    const html = renderToStaticMarkup(<Install {...base} loaded={loaded} />);
    expect(html).toContain("s4.example.com");
    expect(html).toContain("5 minutes ago");
    expect(html).not.toContain("s5.example.com");
    expect(html).toContain("Show more");
  });

  it("offers Allow with the sibling checkbox to admins only", () => {
    const rejected = [{ host: "www.client.net", lastSeenAt: "2026-10-21T11:00:00.000Z", sibling: "client.net" }];
    const html = renderToStaticMarkup(<Install {...base} rejected={rejected} />);
    expect(html).toContain('aria-label="Allow www.client.net"');
    expect(html).toContain('name="includeSibling"');
    expect(html).toContain('value="prod_1"');

    const agent = renderToStaticMarkup(<Install {...base} canManage={false} rejected={rejected} />);
    expect(agent).toContain("www.client.net");
    expect(agent).not.toContain("Allow www.client.net");
    expect(agent).not.toContain("Rotate widget key");
  });
});
