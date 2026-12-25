import { expect, test, type Browser, type Page } from "@playwright/test";

import { HOST_PAGE, onboardWorkspaceWithProduct, uniqueAccount, widgetFrame, openCreateToken } from "./helpers";

/**
 * Draft replies (docs/design/draft-replies.md): the composer autosaves to the
 * server, the text comes back on return (in any browser of the member), the
 * inbox marks the row, and sending clears the draft.
 */
test.describe.serial("draft replies", () => {
  const account = uniqueAccount();
  const product = { name: "Drafts", domain: "drafts.tickets.test" };
  const shots = process.env.DRAFT_SCREENSHOTS;

  let agentPage: Page;
  let productKey = "";

  async function customerSends(browser: Browser, message: string) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${HOST_PAGE}&key=${encodeURIComponent(productKey)}`);
      await page.locator("#supportseal-widget-host button").first().click();
      const frame = widgetFrame(page);
      await expect(frame.locator("#statusline")).toContainText("Online");
      await frame.locator("#input").fill(message);
      await frame.locator("#send").click();
      await expect(frame.getByText(message)).toBeVisible();
    } finally {
      await context.close();
    }
  }

  async function openConversation(page: Page, text: string) {
    await page.goto("/inbox");
    const list = page.getByRole("list", { name: "Conversations" });
    await list.getByText(text).click();
    await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]{36}/u);
    return list;
  }

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    agentPage = await context.newPage();
    productKey = await onboardWorkspaceWithProduct(agentPage, account, product);
  });

  test.afterAll(async () => {
    await agentPage?.context().close();
  });

  test("a half-written reply is saved, marked in the list and restored on return", async ({ browser }) => {
    test.setTimeout(120_000);
    await customerSends(browser, "Where is my invoice?");
    await openConversation(agentPage, "Where is my invoice?");

    const reply = agentPage.getByRole("textbox", { name: /^Reply to / });
    await reply.fill("Hi! Your invoice is on its way, I will");
    await expect(agentPage.getByTestId("draft-status").filter({ hasText: "Draft saved" })).toBeVisible();
    if (shots) await agentPage.screenshot({ path: `${shots}/1-draft-saved.png` });

    // Leave and come back: the list marks the row, the composer is refilled.
    await agentPage.goto("/inbox");
    const row = agentPage.getByRole("list", { name: "Conversations" }).getByRole("listitem").filter({ hasText: "Where is my invoice?" });
    await expect(row.getByText("Draft", { exact: true })).toBeVisible();
    if (shots) await agentPage.screenshot({ path: `${shots}/2-list-marker.png` });

    await row.getByRole("link").click();
    await expect(reply).toHaveValue("Hi! Your invoice is on its way, I will");
    await expect(agentPage.getByRole("status").filter({ hasText: `Draft by ${account.name}` })).toBeVisible();
    if (shots) await agentPage.screenshot({ path: `${shots}/3-restored.png` });
  });

  test("the draft follows the member to another browser, in its mode", async ({ browser }) => {
    test.setTimeout(120_000);
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      storageState: await agentPage.context().storageState(),
    });
    try {
      const page = await phone.newPage();
      await openConversation(page, "Where is my invoice?");
      const reply = page.getByRole("textbox", { name: /^Reply to / });
      await expect(reply).toHaveValue("Hi! Your invoice is on its way, I will");
      if (shots) {
        await page.screenshot({ path: `${shots}/4-other-device-mobile.png` });
        await page.goto("/inbox");
        await expect(page.getByRole("list", { name: "Conversations" }).getByText("Draft", { exact: true })).toBeVisible();
        await page.screenshot({ path: `${shots}/4b-list-mobile.png` });
        await openConversation(page, "Where is my invoice?");
      }

      // A note draft comes back as a note.
      await page.getByRole("tab", { name: "Note" }).click();
      await page.getByRole("textbox", { name: "Internal note" }).fill("Check the billing run first");
      await expect(page.getByTestId("draft-status").filter({ hasText: "Draft saved" })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("tab", { name: "Note" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("textbox", { name: "Internal note" })).toHaveValue("Check the billing run first");
    } finally {
      await phone.close();
    }
  });

  test("leaving right after typing still saves the last words", async () => {
    test.setTimeout(120_000);
    await openConversation(agentPage, "Where is my invoice?");
    await agentPage.getByRole("tab", { name: "Reply" }).click();
    const reply = agentPage.getByRole("textbox", { name: /^Reply to / });
    await reply.fill("Typed and left at once");
    // No wait for the autosave: unloading the page flushes it.
    await agentPage.goto("/inbox");
    await openConversation(agentPage, "Where is my invoice?");
    await expect(reply).toHaveValue("Typed and left at once");
  });

  test("an API token's draft appears in an open conversation, ready to review and send", async ({ request, browser }) => {
    test.setTimeout(120_000);
    await customerSends(browser, "Can I change my plan?");
    await openCreateToken(agentPage);
    await agentPage.locator("#token-name").fill("Drafting agent");
    await agentPage.getByRole("button", { name: "Create token" }).click();
    const token = ((await agentPage.getByTestId("new-api-token").locator("code").textContent()) ?? "").trim();
    const bearer = { authorization: `Bearer ${token}` };

    const waiting = await request.get("/api/v1/conversations?hasDraft=false", { headers: bearer });
    const items = ((await waiting.json()) as { items: { id: string; hasDraft: boolean }[] }).items;
    expect(items).toHaveLength(1);

    const list = await openConversation(agentPage, "Can I change my plan?");
    expect(agentPage.url()).toContain(items[0].id);
    const reply = agentPage.getByRole("textbox", { name: /^Reply to / });
    await expect(reply).toHaveValue("");

    const body = "Yes. Open Settings, then Billing, and pick the new plan; the change applies right away.";
    const put = await request.put(`/api/v1/conversations/${items[0].id}/draft`, { headers: bearer, data: { kind: "reply", body } });
    expect(put.status()).toBe(200);

    // The open composer picks it up live and names the token.
    await expect(reply).toHaveValue(body, { timeout: 15_000 });
    await expect(agentPage.getByRole("status").filter({ hasText: "Draft by Drafting agent (API)" })).toBeVisible();
    await expect(list.getByRole("listitem").filter({ hasText: "Can I change my plan?" }).getByText("Draft", { exact: true })).toBeVisible();
    if (shots) {
      await agentPage.screenshot({ path: `${shots}/5-api-draft.png` });
      await agentPage.getByRole("button", { name: "Toggle theme" }).click();
      await agentPage.screenshot({ path: `${shots}/6-api-draft-dark.png` });
      await agentPage.getByRole("button", { name: "Toggle theme" }).click();
    }

    await agentPage.getByRole("button", { name: "Send", exact: true }).click();
    await expect(reply).toHaveValue("");
    expect((await request.get(`/api/v1/conversations/${items[0].id}/draft`, { headers: bearer })).status()).toBe(404);
  });

  test("sending clears the draft and the marker", async () => {
    test.setTimeout(120_000);
    await openConversation(agentPage, "Where is my invoice?");
    const reply = agentPage.getByRole("textbox", { name: /^Reply to / });
    await reply.fill("Your invoice was sent to your email address just now.");
    await agentPage.getByRole("button", { name: "Send", exact: true }).click();
    await expect(agentPage.getByText("Your invoice was sent to your email address just now.")).toBeVisible();
    await expect(reply).toHaveValue("");

    await agentPage.reload();
    await expect(agentPage.getByRole("textbox", { name: /^Reply to / })).toHaveValue("");
    await agentPage.goto("/inbox?status=PENDING");
    const row = agentPage.getByRole("list", { name: "Conversations" }).getByRole("listitem").filter({ hasText: "Your invoice was sent" });
    await expect(row).toBeVisible();
    await expect(row.getByText("Draft", { exact: true })).toHaveCount(0);
  });
});
