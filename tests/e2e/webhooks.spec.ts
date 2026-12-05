import { createHmac, timingSafeEqual } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import { onboardWorkspaceWithProduct, openWidget, SUPPORT_ORIGIN, uniqueAccount } from "./helpers";

/**
 * Webhooks end to end (FR-API-12/13): an admin makes a token in the
 * dashboard, an agent subscribes the support servers' HTTPS receiver through
 * the API, and a visitor's chat message arrives there signed, the moment it is
 * sent. The receiver host is operator-allowed (WEBHOOK_ALLOWED_HOSTS).
 */

type Hit = { path: string; headers: Record<string, string>; body: string };

async function hits(): Promise<Hit[]> {
  return ((await (await fetch(`${SUPPORT_ORIGIN}/_webhooks`)).json()) as { hits: Hit[] }).hits;
}

function verify(hit: Hit, secret: string): boolean {
  const [t, v1] = hit.headers["supportseal-signature"].split(",").map((part) => part.split("=")[1]);
  const expected = createHmac("sha256", secret).update(`${t}.${hit.body}`).digest("hex");
  return Math.abs(Date.now() / 1000 - Number(t)) < 300 && timingSafeEqual(Buffer.from(v1, "hex"), Buffer.from(expected, "hex"));
}

test.describe.serial("webhooks", () => {
  const account = uniqueAccount();
  let page: Page;
  let widgetKey = "";
  let token = "";
  let secret = "";
  let webhookId = "";

  test.beforeAll(async ({ browser }) => {
    page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    widgetKey = await onboardWorkspaceWithProduct(page, account, { name: "Hook Desk", domain: "localhost" });
    await fetch(`${SUPPORT_ORIGIN}/_webhooks/reset`, { method: "POST" });
  });

  test.afterAll(async () => {
    await page?.context().close();
  });

  test("an admin creates a token that can manage webhooks", async () => {
    await page.goto("/settings/api-tokens");
    await page.locator("#token-name").fill("Webhook agent");
    await page.getByRole("button", { name: "Full access" }).click();
    await expect(page.getByRole("checkbox", { name: "Manage webhooks" })).toBeChecked();
    await page.getByRole("button", { name: "Create token" }).click();
    const banner = page.getByTestId("new-api-token");
    await expect(banner).toContainText("Manage webhooks");
    token = ((await banner.locator("code").textContent()) ?? "").trim();
  });

  test("the agent subscribes; unsafe URLs are refused", async ({ request }) => {
    const auth = { authorization: `Bearer ${token}` };
    const refused = await request.post("/api/v1/webhooks", { headers: auth, data: { url: "https://127.0.0.1:3103/hook", events: ["message.received"] } });
    expect(refused.status()).toBe(400);

    const created = await request.post("/api/v1/webhooks", {
      headers: auth,
      data: { url: "https://localhost:3103/hook", events: ["conversation.created", "message.received"], description: "E2E agent" },
    });
    expect(created.status()).toBe(201);
    const body = await created.json();
    secret = body.secret;
    webhookId = body.id;
    expect(secret).toMatch(/^whsec_/u);
    const listed = await (await request.get("/api/v1/webhooks", { headers: auth })).text();
    expect(listed).toContain(webhookId);
    expect(listed).not.toContain(secret);
  });

  test("a visitor's first message arrives signed, as conversation.created and message.received", async () => {
    const frame = await openWidget(page, widgetKey, { status: "Online" });
    await frame.locator("#input").fill("Hi, my invoice shows the wrong VAT number.");
    await frame.locator("#send").click();
    await expect(frame.locator("#thread")).toContainText("wrong VAT number");

    await expect.poll(async () => (await hits()).length, { timeout: 30_000 }).toBe(2);
    const received = await hits();
    expect(received.map((h) => h.headers["supportseal-event"]).sort()).toEqual(["conversation.created", "message.received"]);
    for (const hit of received) {
      expect(verify(hit, secret)).toBe(true);
      expect(verify(hit, "whsec_wrong")).toBe(false);
      const event = JSON.parse(hit.body);
      expect(event.data.message.body).toBe("Hi, my invoice shows the wrong VAT number.");
      expect(event.data.conversation.ticket).toMatch(/^SS-\d+$/u);
    }
    expect(new Set(received.map((h) => h.headers["supportseal-delivery"])).size).toBe(2);

    // The widget spaces a visitor's sends; retry until the spacing has passed.
    await expect(async () => {
      await frame.locator("#input").fill("Any update?");
      await frame.locator("#send").click();
      await expect(frame.locator("#thread")).toContainText("Any update?", { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect.poll(async () => (await hits()).length, { timeout: 30_000 }).toBe(3);
    const followUp = (await hits())[2];
    expect(followUp.headers["supportseal-event"]).toBe("message.received");
    expect(JSON.parse(followUp.body).data.message.body).toBe("Any update?");
  });

  test("switched off, the endpoint gets nothing", async ({ request }) => {
    const auth = { authorization: `Bearer ${token}` };
    const off = await request.patch(`/api/v1/webhooks/${webhookId}`, { headers: auth, data: { enabled: false } });
    expect((await off.json()).enabled).toBe(false);
    const frame = await openWidget(page, widgetKey, { status: "Online" });
    await expect(async () => {
      await frame.locator("#input").fill("Still there?");
      await frame.locator("#send").click();
      await expect(frame.locator("#thread")).toContainText("Still there?", { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await page.waitForTimeout(3_000);
    expect(await hits()).toHaveLength(3);
  });
});
