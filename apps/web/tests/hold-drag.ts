import { expect, type Locator, type Page } from "@playwright/test";

export async function holdRow(page: Page, source: Locator) {
  await source.scrollIntoViewIfNeeded();
  const box = (await source.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator(".navigation-drag-preview, .department-drag-preview")).toBeVisible();
}

export async function moveRow(page: Page, source: Locator, target: Locator, fraction = 0.1) {
  await holdRow(page, source);
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * fraction);
  await page.mouse.up();
  await expect(page.locator(".navigation-drag-preview, .department-drag-preview")).toHaveCount(0);
}
