import { expect, test, type Page } from "@playwright/test";

import { onboardWorkspaceWithProduct, openWidget, uniqueAccount } from "./helpers";

/**
 * Choose Pro / Choose Business on the marketing pricing page link to
 * /register?plan=…&interval=…. The new account starts on Free with no card
 * and no checkout step; the picked plan's checkout is offered after the
 * first test message (decided 2026-12-15, src/lib/plan-offer.ts).
 */
async function signUp(page: Page, account: ReturnType<typeof uniqueAccount>, path: string) {
  await page.goto(path);
  await page.locator("#name").fill(account.name);
  await page.locator("#email").fill(account.email);
  await page.locator("#password").fill(account.password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/onboarding/u);
}

async function sendTestMessage(page: Page, key: string, text: string) {
  const visitor = await page.context().browser()!.newContext();
  try {
    const frame = await openWidget(await visitor.newPage(), key, { status: "Online" });
    await frame.locator("#input").fill(text);
    await frame.locator("#send").click();
    await expect(frame.locator("#thread")).toContainText(text);
  } finally {
    await visitor.close();
  }
}

test.describe("plan picked on the pricing page", () => {
  test("starts on Free and offers the plan's checkout after the first test message", async ({ page }) => {
    const account = uniqueAccount();
    await page.goto("/register?plan=business&interval=year");
    await expect(page.getByText("You picked Business (annual).")).toBeVisible();
    await expect(page.getByText("Your account starts on the Free plan, with no card needed.")).toBeVisible();
    await signUp(page, account, "/register?plan=business&interval=year");

    // Setup runs straight through: no checkout after the first step.
    const key = await onboardWorkspaceWithProduct(
      page,
      account,
      { name: "Offer Chat", domain: "app.offer.test" },
      { alreadyRegistered: true },
    );
    await expect(page.getByText("Waiting for your first message")).toBeVisible();
    await expect(page.locator("[data-plan-offer]")).toHaveCount(0);

    await sendTestMessage(page, key, "Does the offer appear after this?");
    await expect(page.getByText("First message received")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("[data-plan-offer]")).toContainText("until you check out for Business");
    await expect(page.getByRole("link", { name: "Open inbox" })).toBeVisible();

    // The dashboard keeps offering it until it is used or dismissed.
    await page.goto("/inbox");
    const banner = page.locator("[data-plan-offer]");
    await expect(banner).toContainText("You picked Business when you signed up");
    await banner.getByRole("link", { name: "Continue to Business checkout" }).click();
    await expect(page).toHaveURL(/\/settings\/billing\?plan=business&interval=year/u);
    await expect(page.getByText("Current plan")).toBeVisible();
    await expect(page.getByText("Free", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Finish upgrading to Business")).toBeVisible();
    await expect(page.getByRole("button", { name: "Annual (2 months free)" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Continue to Business checkout" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upgrade to Pro" })).toBeVisible();

    // The billing page makes the offer itself, so the banner is not repeated there,
    // also when it is opened without the plan in the URL.
    await expect(page.locator("[data-plan-offer]")).toHaveCount(0);
    await page.goto("/settings/billing");
    await expect(page.getByText("Finish upgrading to Business")).toBeVisible();
    await expect(page.getByRole("button", { name: "Annual (2 months free)" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-plan-offer]")).toHaveCount(0);

    // Dismissing ends the offer for good.
    await page.goto("/inbox");
    await page.locator("[data-plan-offer]").getByRole("button", { name: "Dismiss" }).click();
    await expect(page.locator("[data-plan-offer]")).toHaveCount(0);
    await page.reload();
    await expect(page.locator('ul[aria-label="Conversations"]')).toBeVisible();
    await expect(page.locator("[data-plan-offer]")).toHaveCount(0);
    await page.goto("/settings/billing");
    await expect(page.getByRole("button", { name: "Upgrade to Business" })).toBeVisible();
    await expect(page.getByText("Finish upgrading to Business")).toHaveCount(0);

    // A signed-in visitor with a Workspace who picks a plan is upgrading: straight to checkout.
    await page.goto("/register?plan=pro");
    await expect(page).toHaveURL(/\/settings\/billing\?plan=pro&interval=month/u);
    await expect(page.getByRole("button", { name: "Continue to Pro checkout" })).toBeVisible();
  });

  test("the dashboard does not offer the plan before the first message", async ({ page }) => {
    const account = uniqueAccount();
    await signUp(page, account, "/register?plan=pro&interval=month");
    await onboardWorkspaceWithProduct(
      page,
      account,
      { name: "Quiet Chat", domain: "app.quiet.test" },
      { alreadyRegistered: true },
    );
    await page.goto("/settings/products");
    await expect(page.getByRole("heading", { name: "Products" })).toBeVisible();
    await expect(page.locator("[data-plan-offer]")).toHaveCount(0);
  });

  test("a signed-in visitor with no Workspace keeps the plan through onboarding", async ({ page }) => {
    const account = uniqueAccount();
    // Sign up with no plan, so there is no sign-up cookie, and stop before the first step (no Workspace yet).
    await signUp(page, account, "/register");

    await page.goto("/register?plan=pro&interval=year");
    await expect(page).toHaveURL(/\/onboarding\/product\?plan=pro&interval=year/u);
    const key = await onboardWorkspaceWithProduct(
      page,
      account,
      { name: "Late Pick", domain: "app.latepick.test" },
      { alreadyRegistered: true },
    );
    await sendTestMessage(page, key, "Picked Pro while signed in.");
    await expect(page.locator("[data-plan-offer]")).toContainText("until you check out for Pro", { timeout: 20_000 });
    await expect(page.getByRole("link", { name: "Continue to Pro checkout" })).toHaveAttribute(
      "href",
      "/settings/billing?plan=pro&interval=year",
    );
  });

  test("a newer pick beats the sign-up cookie from an abandoned onboarding", async ({ page }) => {
    const account = uniqueAccount();
    await signUp(page, account, "/register?plan=pro&interval=month");

    // Back later, signed in, picking another plan: the sign-up cookie is still set.
    await page.goto("/register?plan=business&interval=year");
    await expect(page).toHaveURL(/\/onboarding\/product\?plan=business&interval=year/u);
    const key = await onboardWorkspaceWithProduct(
      page,
      account,
      { name: "Second Pick", domain: "app.secondpick.test" },
      { alreadyRegistered: true },
    );
    await sendTestMessage(page, key, "Which plan is on offer?");
    await expect(page.getByRole("link", { name: "Continue to Business checkout" })).toHaveAttribute(
      "href",
      "/settings/billing?plan=business&interval=year",
      { timeout: 20_000 },
    );
  });

  test("ignores an unknown plan", async ({ page }) => {
    await page.goto("/register?plan=enterprise");
    await expect(page.getByText("Create your account")).toBeVisible();
    await expect(page.locator("[data-plan-intent]")).toHaveCount(0);
  });
});
