import { expect, test, type Page } from "@playwright/test";

import { loadFixtures, openCreateToken, onboardWorkspaceWithProduct, uniqueAccount } from "./helpers";

/**
 * Workspace API tokens (issue #187): an admin creates a token in Settings,
 * copies it (shown once), uses it as a Bearer credential on the read API,
 * and revokes it; the Beta fixture Workspace is the cross-tenant control.
 */
test.describe.serial("workspace API tokens", () => {
  const account = uniqueAccount();
  let page: Page;
  let token = "";
  let ownProductId = "";

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    page = await context.newPage();
    await onboardWorkspaceWithProduct(page, account, { name: "Token Desk", domain: "token.desk.test" });
  });

  test.afterAll(async () => {
    await page?.context().close();
  });

  test("admin creates a token that is shown once and can be copied", async () => {
    await openCreateToken(page);
    await page.locator("#token-name").fill("CI script");
    // A refused create has nothing to protect, so Escape closes the dialog.
    await page.locator("#token-expires").fill("2020-01-01");
    await page.getByRole("button", { name: "Create token" }).click();
    await expect(page.getByRole("dialog")).toContainText("expiry");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await openCreateToken(page);
    await page.locator("#token-name").fill("CI script");
    await page.getByRole("button", { name: "Create token" }).click();

    const banner = page.getByTestId("new-api-token");
    await expect(banner).toContainText("shown only once");
    await page.keyboard.press("Escape");
    await expect(banner).toBeVisible();
    token = ((await banner.locator("code").textContent()) ?? "").trim();
    expect(token).toMatch(/^ss_live_[A-Za-z0-9_-]{43}$/u);

    await banner.getByRole("button", { name: "Copy token" }).click();
    await expect(banner.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);

    await page.getByRole("button", { name: "Done" }).click();
    const row = page.getByRole("listitem").filter({ hasText: "CI script" });
    await expect(row).toContainText(`ss_live_…${token.slice(-4)}`);
    await expect(row).toContainText("Never used");

    await page.reload();
    await expect(page.getByTestId("new-api-token")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(token);
  });

  test("the token reads this Workspace's Products and nothing else", async ({ request }) => {
    const bearer = { authorization: `Bearer ${token}` };

    const list = await request.get("/api/products", { headers: bearer });
    expect(list.status()).toBe(200);
    const { products } = (await list.json()) as { products: { id: string; name: string }[] };
    expect(products.map((p) => p.name)).toEqual(["Token Desk"]);
    ownProductId = products[0].id;

    expect((await request.get(`/api/products/${ownProductId}`, { headers: bearer })).status()).toBe(200);
    const beta = loadFixtures().beta.product;
    const cross = await request.get(`/api/products/${beta.id}`, { headers: bearer });
    expect(cross.status()).toBe(404);
    expect(await cross.text()).not.toContain(beta.key);

    await page.goto("/settings/api-tokens");
    await expect(page.getByRole("listitem").filter({ hasText: "CI script" })).not.toContainText(
      "Never used",
    );
  });

  test("revoking stops the token immediately", async ({ request }) => {
    await page.goto("/settings/api-tokens");
    await page.getByRole("button", { name: "Revoke CI script" }).click();
    const row = page.getByRole("listitem").filter({ hasText: "CI script" });
    await expect(row).toContainText("Revoked");
    await expect(page.getByRole("button", { name: "Revoke CI script" })).toHaveCount(0);

    const response = await request.get("/api/products", { headers: { authorization: `Bearer ${token}` } });
    expect(response.status()).toBe(401);
    expect((await response.json()).error.code).toBe("unauthorized");
  });

  test("a Read only token reads but cannot reply or change Products", async ({ request }) => {
    await openCreateToken(page);
    await page.locator("#token-name").fill("Reader agent");
    await page.getByRole("button", { name: "Read only" }).click();
    await expect(page.getByRole("button", { name: "Read only" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("checkbox", { name: "Reply to customers" })).not.toBeChecked();
    await page.getByRole("button", { name: "Create token" }).click();

    const banner = page.getByTestId("new-api-token");
    const reader = ((await banner.locator("code").textContent()) ?? "").trim();
    const bearer = { authorization: `Bearer ${reader}` };
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Reader agent" })).toContainText(
      "Read conversations, Read contacts, Read products",
    );

    const whoami = await request.get("/api/v1/whoami", { headers: bearer });
    expect((await whoami.json()).token.scopes).toEqual(["conversations:read", "contacts:read", "products:read"]);
    expect((await request.get("/api/v1/conversations", { headers: bearer })).status()).toBe(200);
    expect((await request.get(`/api/products/${ownProductId}`, { headers: bearer })).status()).toBe(200);

    const edit = await request.patch(`/api/products/${ownProductId}`, { headers: bearer, data: { name: "Renamed" } });
    expect(edit.status()).toBe(403);
    expect((await edit.json()).error.code).toBe("insufficient_scope");
    const reply = await request.post("/api/v1/conversations/00000000-0000-4000-8000-000000000000/messages", {
      headers: { ...bearer, "idempotency-key": "read-only-reply" },
      data: { kind: "reply", body: "hello" },
    });
    expect(reply.status()).toBe(403);
    expect((await reply.json()).error.code).toBe("insufficient_scope");
  });

  test("an opt-in token rotates a Product's identity secret, and the dashboard shows the same secret", async ({ request }) => {
    await openCreateToken(page);
    await page.locator("#token-name").fill("Secrets agent");
    // Full access leaves identity secrets out; the admin ticks it on its own.
    await page.getByRole("button", { name: "Full access" }).click();
    const secrets = page.getByRole("checkbox", { name: "Rotate identity secrets" });
    await expect(secrets).not.toBeChecked();
    await secrets.click();
    await page.getByRole("button", { name: "Create token" }).click();
    const banner = page.getByTestId("new-api-token");
    const bearer = { authorization: `Bearer ${((await banner.locator("code").textContent()) ?? "").trim()}` };

    const before = await (await request.get(`/api/products/${ownProductId}`, { headers: bearer })).json();
    expect(before.identityVerification).toEqual({ secretSet: true });
    const rotated = await request.post(`/api/v1/products/${ownProductId}/rotate-identity-secret`, { headers: bearer });
    expect(rotated.status()).toBe(200);
    const { identitySecret } = await rotated.json();
    expect(identitySecret).toMatch(/^is_/u);

    await page.goto(`/settings/products/${ownProductId}?open=verified-customers`);
    await expect(page.getByText(identitySecret)).toBeVisible();
  });

  test("an admin edits an existing token's permissions and they apply on its next request", async ({ request }) => {
    await openCreateToken(page);
    await page.locator("#token-name").fill("Editable agent");
    await page.getByRole("button", { name: "Read only" }).click();
    await page.getByRole("button", { name: "Create token" }).click();
    const banner = page.getByTestId("new-api-token");
    const secret = ((await banner.locator("code").textContent()) ?? "").trim();
    const bearer = { authorization: `Bearer ${secret}` };
    expect((await request.patch(`/api/products/${ownProductId}`, { headers: bearer, data: { greeting: "Hi" } })).status()).toBe(403);

    await page.getByRole("button", { name: "Done" }).click();
    await page.getByRole("button", { name: "Edit permissions of Editable agent" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Edit permissions of “Editable agent”");
    await expect(dialog.getByRole("button", { name: "Read only" })).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("checkbox", { name: "Manage products" }).click();
    await dialog.getByRole("button", { name: "Save permissions" }).click();
    await expect(dialog).toHaveCount(0);

    // The confirmation toast is a list item too; the token row is the one showing the token prefix.
    const row = page.getByRole("listitem").filter({ hasText: "Editable agent" }).filter({ hasText: "ss_live_" });
    await expect(row).toContainText("Read conversations, Read contacts, Read products, Manage products");
    const whoami = await request.get("/api/v1/whoami", { headers: bearer });
    expect((await whoami.json()).token.scopes).toEqual(["conversations:read", "contacts:read", "products:read", "products:write"]);
    expect((await request.patch(`/api/products/${ownProductId}`, { headers: bearer, data: { greeting: "Hi" } })).status()).toBe(200);

    // Reopening starts from what the token has now; Cancel changes nothing.
    await page.getByRole("button", { name: "Edit permissions of Editable agent" }).click();
    await expect(dialog.getByRole("checkbox", { name: "Manage products" })).toBeChecked();
    await dialog.getByRole("checkbox", { name: "Manage products" }).click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(row).toContainText("Manage products");
    await expect(page.getByRole("button", { name: "Edit permissions of Editable agent" })).toBeFocused();

    // Saving without a change says so instead of claiming an update.
    await page.getByRole("button", { name: "Edit permissions of Editable agent" }).click();
    await dialog.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText("No changes to save")).toBeVisible();
  });

  test("a token needs at least one permission", async () => {
    await openCreateToken(page);
    await page.locator("#token-name").fill("Empty");
    // Replying needs reading: with the default picks, Read conversations is ticked and locked.
    const read = page.getByRole("checkbox", { name: "Read conversations" });
    await expect(read).toBeChecked();
    await expect(read).toBeDisabled();
    for (const name of ["Reply to customers", "Notes, status and tags", "Read contacts", "Manage products"]) {
      await page.getByRole("checkbox", { name }).click();
    }
    await expect(page.getByRole("button", { name: "Create token" })).toBeDisabled();
  });
});
