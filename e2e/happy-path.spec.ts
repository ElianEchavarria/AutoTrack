import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * The core loop, end to end: emails became cards; you correct one by dragging it, and
 * the correction sticks; you clear the review queue; stats reflect the board; and one
 * button deletes everything.
 */

const column = (page: Page, status: string) => page.getByTestId(`column-${status}`);
const card = (scope: Page | Locator, company: string) => scope.getByRole("button", { name: new RegExp(`^${company},`) });

async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2, { steps: 4 }); // past the 6px activation distance
  await page.mouse.move(b.x + b.width / 2, b.y + 80, { steps: 12 });
  await page.mouse.up();
}

test("from inbox to board, corrections, review, stats, and deletion", async ({ page }) => {
  // 1. The board was built from the seeded emails.
  await page.goto("/board");
  await expect(page.getByRole("heading", { name: "Applications" })).toBeVisible();
  await expect(card(column(page, "OFFER"), "Jane Street")).toBeVisible();
  const twoSigma = card(column(page, "OA"), "Two Sigma");
  await expect(twoSigma).toBeVisible();

  // 2. Drag Two Sigma from OA to Interview; the manual move survives a reload.
  // The card moves instantly (optimistic); wait for the server action to finish before reloading.
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/board"));
  await drag(page, twoSigma, column(page, "INTERVIEW"));
  await expect(card(column(page, "INTERVIEW"), "Two Sigma")).toBeVisible();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  const moved = card(column(page, "INTERVIEW"), "Two Sigma");
  await expect(moved).toBeVisible();
  await expect(moved.getByText("Manual")).toBeVisible();

  // 3. Clear the Needs-review queue by confirming the suggestion with a corrected company.
  await page.getByRole("link", { name: /Needs review/ }).click();
  await expect(page.getByRole("heading", { name: "Needs review" })).toBeVisible();
  const company = page.getByLabel("Company").first();
  await company.fill("Acme Robotics");
  await page.getByLabel("Stage").first().selectOption("INTERVIEW");
  await page.getByRole("button", { name: "Add to board" }).first().click();
  await page.getByRole("link", { name: "Board" }).click();
  await expect(card(column(page, "INTERVIEW"), "Acme Robotics")).toBeVisible();

  // 4. Stats reflect the board.
  await page.getByRole("link", { name: "Stats" }).click();
  await expect(page.getByText("Response rate")).toBeVisible();
  await expect(page.getByText("Funnel", { exact: true })).toBeVisible();
  await expect(page.getByText(/applications tracked/)).toBeVisible();

  // 5. Delete everything: signed out, and the data is gone (the session no longer works).
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Disconnect Gmail and delete all data" }).click();
  await page.getByRole("button", { name: "Yes, delete everything" }).click();
  await expect(page).toHaveURL(/\/\?deleted=1$/);
  await page.goto("/board");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});
