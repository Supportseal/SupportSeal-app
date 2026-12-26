import { expect, test } from "@playwright/test";

import { registerAccount, uniqueAccount, waitForEmail } from "./helpers";

/**
 * Hosted sign-ups are asked once, optionally, how they found us
 * (src/lib/signup-source.ts). The question sits on the Domain step of the
 * wizard and must never hold up setup.
 */
test.describe("how did you find us", () => {
  test("an answer with a detail is saved with the domains", async ({ page }) => {
    const account = uniqueAccount();
    await registerAccount(page, account);
    await expect(page).toHaveURL(/\/onboarding\/product/u);

    await page.locator("#workspaceName").fill(account.workspace);
    await page.locator("#name").fill("Acme Analytics");
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page).toHaveURL(/\/onboarding\/domain/u);

    const question = page.getByLabel(/How did you find/u);
    await expect(question).toBeVisible();
    // The detail field only appears once there is something to be specific about.
    const detail = page.getByLabel("Anything more specific? (optional)");
    await expect(detail).toHaveCount(0);
    await question.selectOption({ label: "Reddit" });
    await detail.fill("a thread on r/selfhosted");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/onboarding\/install/u);
  });

  test("skipping the question does not hold up setup", async ({ page }) => {
    const account = uniqueAccount();
    await registerAccount(page, account);
    await expect(page).toHaveURL(/\/onboarding\/product/u);
    await page.locator("#workspaceName").fill(account.workspace);
    await page.locator("#name").fill("Acme Analytics");
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page).toHaveURL(/\/onboarding\/domain/u);
    await expect(page.getByLabel(/How did you find/u)).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/onboarding\/install/u);
  });

  // The welcome email is off unless WELCOME_EMAIL_REPLY_TO is set, and the
  // suite runs with it unset, so by default no test here receives one. Run
  // this check with `WELCOME_EMAIL_REPLY_TO=owner@e2e.test` in the environment.
  test("welcome email reaches the new Workspace owner when switched on", async ({ page }) => {
    const replyTo = process.env.WELCOME_EMAIL_REPLY_TO?.trim();
    test.skip(!replyTo, "WELCOME_EMAIL_REPLY_TO is not set");
    const account = { ...uniqueAccount(), name: "Jane Doe" };
    await registerAccount(page, account);
    await expect(page).toHaveURL(/\/onboarding\/product/u);
    await page.locator("#workspaceName").fill(account.workspace);
    await page.locator("#name").fill("Acme Analytics");
    await page.getByRole("button", { name: "Create product" }).click();
    await expect(page).toHaveURL(/\/onboarding\/domain/u);
    const email = await waitForEmail((mail) => mail.to.includes(account.email));
    expect(email.subject).toMatch(/^Welcome to /u);
    expect(email.replyTo).toContain(replyTo!);
    expect(email.body).toContain("Hi Jane,");
  });
});
