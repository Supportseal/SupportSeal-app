import { expect, test } from "@playwright/test";
import { registerAccount, uniqueAccount } from "./helpers";

test("settings: the create product dialog reopens from the sidebar, and business hours save when switched off", async ({ page }) => {
  const account = uniqueAccount();
  await registerAccount(page, account);
  await page.locator("#workspaceName").fill(account.workspace);
  await page.locator("#name").fill("Settings probe");
  await page.getByRole("button", { name: "Create product" }).click();
  await expect(page).toHaveURL(/\/onboarding\/domain/u);

  await page.goto("/settings/products");
  const dialog = page.getByRole("dialog", { name: "Create product" });
  await expect(dialog).toHaveCount(0);
  for (let visit = 0; visit < 2; visit += 1) {
    await page.getByRole("link", { name: "Create product" }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/settings\/products$/u);
  }

  // An empty time field in a switched-off schedule must not block the save.
  await page.goto("/settings/hours");
  const enabled = page.getByRole("switch", { name: "Use business hours" });
  await enabled.click();
  await page.getByLabel("Monday start").fill("");
  await enabled.click();
  await page.getByRole("button", { name: "Save business hours" }).click();
  await expect(page.getByText("Business hours saved.")).toBeVisible();
});
