import { expect, test, type Page } from "@playwright/test";

import { HOST_PAGE, onboardWorkspaceWithProduct, uniqueAccount, widgetFrame } from "./helpers";

/**
 * A short network stall between the browser and the app must not put
 * "Couldn't load conversations" in front of the agent: the list request is
 * retried a couple of times first. Only a failure that outlasts the retries
 * shows the error, and Retry then recovers.
 */
test.describe.serial("inbox list rides out a brief network failure", () => {
  const account = uniqueAccount();
  const product = { name: "List Retry", domain: "retry.tickets.test" };
  const message = "Is the list still here after a blip?";
  // The list request only (`/api/inbox?status=…`), not /api/inbox/unread etc.
  const LIST_REQUEST = /\/api\/inbox\?/;

  let agentPage: Page;

  test.beforeAll(async ({ browser }) => {
    const agentContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    agentPage = await agentContext.newPage();
    const productKey = await onboardWorkspaceWithProduct(agentPage, account, product);

    const customer = await browser.newContext();
    try {
      const page = await customer.newPage();
      await page.goto(`${HOST_PAGE}&key=${encodeURIComponent(productKey)}`);
      await page.locator("#supportseal-widget-host button").first().click();
      const frame = widgetFrame(page);
      await expect(frame.locator("#statusline")).toContainText("Online");
      await frame.locator("#input").fill(message);
      await frame.locator("#send").click();
      await expect(frame.getByText(message)).toBeVisible();
    } finally {
      await customer.close();
    }
  });

  test.afterAll(async () => {
    await agentPage?.context().close();
  });

  test("a full page load renders the first page of conversations into the HTML", async ({ browser }) => {
    // With JavaScript off, only server-rendered rows can show: this pins the
    // layout's first-page load (the inbox LCP fix), not the client fetch.
    const state = await agentPage.context().storageState();
    const noJs = await browser.newContext({ javaScriptEnabled: false, storageState: state, viewport: { width: 390, height: 844 } });
    try {
      const page = await noJs.newPage();
      await page.goto("/inbox");
      const list = page.getByRole("list", { name: "Conversations" });
      await expect(list.getByText(message)).toBeVisible();
    } finally {
      await noJs.close();
    }
  });

  test("two failed attempts in a row still load the list, with no error shown", async () => {
    test.setTimeout(90_000);
    let failed = 0;
    await agentPage.route(LIST_REQUEST, async (route) => {
      if (failed < 2) {
        failed += 1;
        // Alternate the two shapes a stall takes: a dropped connection and a gateway error.
        if (failed === 1) await route.abort("connectionreset");
        else await route.fulfill({ status: 522, body: "" });
        return;
      }
      await route.fallback();
    });
    let errorSeen = false;
    const error = agentPage.getByText("Couldn't load conversations.");
    const watch = error.waitFor({ state: "visible", timeout: 30_000 }).then(() => { errorSeen = true; }, () => {});

    // The first page arrives with the HTML; the client's refresh right after
    // hydration is the request that rides out the failures.
    const refreshed = agentPage.waitForResponse(
      (response) => LIST_REQUEST.test(response.url()) && response.ok(),
      { timeout: 30_000 },
    );
    await agentPage.goto("/inbox");
    const list = agentPage.getByRole("list", { name: "Conversations" });
    await expect(list.getByText(message)).toBeVisible({ timeout: 30_000 });
    await refreshed;
    await expect(list.getByText(message)).toBeVisible();

    expect(failed).toBe(2);
    await expect(error).toHaveCount(0);
    expect(errorSeen).toBe(false);
    await agentPage.unroute(LIST_REQUEST);
    void watch;
  });

  test("a failure that outlasts the retries shows the error, and Retry recovers", async () => {
    test.setTimeout(90_000);
    let attempts = 0;
    await agentPage.route(LIST_REQUEST, async (route) => {
      attempts += 1;
      await route.fulfill({ status: 503, body: "" });
    });

    await agentPage.goto("/inbox");
    await expect(agentPage.getByText("Couldn't load conversations.")).toBeVisible({ timeout: 30_000 });
    expect(attempts).toBeGreaterThanOrEqual(3);

    await agentPage.unroute(LIST_REQUEST);
    await agentPage.getByRole("button", { name: "Retry" }).click();
    const list = agentPage.getByRole("list", { name: "Conversations" });
    await expect(list.getByText(message)).toBeVisible({ timeout: 30_000 });
    await expect(agentPage.getByText("Couldn't load conversations.")).toHaveCount(0);
  });
});
