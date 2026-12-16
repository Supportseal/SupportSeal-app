import { expect, test } from "@playwright/test";

import { uniqueAccount } from "./helpers";

/**
 * Choose Pro / Choose Business on the marketing pricing page link to
 * /register?plan=…&interval=…; the pick must survive sign-up and the first
 * setup step (which creates the Workspace) and land the new admin on checkout for that plan (audit B3).
 */
test.describe("plan picked on the pricing page", () => {
  test("carries through sign-up to the billing page, preselected", async ({ page }) => {
    const account = uniqueAccount();
    await page.goto("/register?plan=business&interval=year");
    await expect(page.getByText("You picked Business (annual).")).toBeVisible();

    await page.locator("#name").fill(account.name);
    await page.locator("#email").fill(account.email);
    await page.locator("#password").fill(account.password);
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/onboarding/u);

    await page.locator("#name").fill("Plan Desk");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/settings\/billing\?plan=business&interval=year/u);
    await expect(page.getByText("Finish upgrading to Business")).toBeVisible();
    await expect(page.getByRole("button", { name: "Annual (2 months free)" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Continue to Business checkout" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Upgrade to Pro" })).toBeVisible();

    // The pick is used once: setup continues normally afterwards.
    await page.getByRole("link", { name: "finish setting up your product" }).click();
    await expect(page).toHaveURL(/\/onboarding\/domain/u);

    // A signed-in visitor who picks a plan goes straight to checkout.
    await page.goto("/register?plan=pro");
    await expect(page).toHaveURL(/\/settings\/billing\?plan=pro&interval=month/u);
    await expect(page.getByRole("button", { name: "Continue to Pro checkout" })).toBeVisible();
  });

  test("a signed-in visitor with no Workspace keeps the plan through onboarding", async ({ page }) => {
    const account = uniqueAccount();
    // Sign up with no plan, so there is no sign-up cookie, and stop before the first step (no Workspace yet).
    await page.goto("/register");
    await page.locator("#name").fill(account.name);
    await page.locator("#email").fill(account.email);
    await page.locator("#password").fill(account.password);
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/onboarding/u);

    await page.goto("/register?plan=pro&interval=year");
    await expect(page).toHaveURL(/\/onboarding\/product\?plan=pro&interval=year/u);
    await page.locator("#name").fill("Plan Desk");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/settings\/billing\?plan=pro&interval=year/u);
    await expect(page.getByRole("button", { name: "Continue to Pro checkout" })).toBeVisible();
  });

  test("a newer pick beats the sign-up cookie from an abandoned onboarding", async ({ page }) => {
    const account = uniqueAccount();
    await page.goto("/register?plan=pro&interval=month");
    await page.locator("#name").fill(account.name);
    await page.locator("#email").fill(account.email);
    await page.locator("#password").fill(account.password);
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/onboarding/u);

    // Back later, signed in, picking another plan: the sign-up cookie is still set.
    await page.goto("/register?plan=business&interval=year");
    await expect(page).toHaveURL(/\/onboarding\/product\?plan=business&interval=year/u);
    await page.locator("#name").fill("Plan Desk");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/settings\/billing\?plan=business&interval=year/u);
    await expect(page.getByRole("button", { name: "Continue to Business checkout" })).toBeVisible();
  });

  test("ignores an unknown plan", async ({ page }) => {
    await page.goto("/register?plan=enterprise");
    await expect(page.getByText("Create your account")).toBeVisible();
    await expect(page.locator("[data-plan-intent]")).toHaveCount(0);
  });
});
