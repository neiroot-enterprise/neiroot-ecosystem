import { expect, test } from "@playwright/test";

// Model the observed race: the user focuses the surname before the theme has
// regrouped the server-rendered fields. Initialize after focus, before typing.
for (const width of [1280, 390]) {
  for (const dark of [false, true]) {
    for (const keyboard of [false, true]) {
      test(`registration preserves early typing at ${width}px, ${dark ? "dark" : "light"}, ${keyboard ? "keyboard" : "mouse"}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript((theme) => localStorage.setItem("neiroot-theme", theme), dark ? "dark" : "light");
        await page.route("**/neiroot.js*", async (route) => {
          const response = await route.fetch();
          const source = await response.text();
          const initialization = "document.addEventListener('DOMContentLoaded', () => {";
          expect(source).toContain(initialization);
          const delayed = source.replace(initialization, "window.initializeRegistrationForTest = () => {").replace(/\}\);\s*$/, "};");
          await route.fulfill({ response, body: delayed });
        });
        await page.goto("/");
        await page.getByRole("link", { name: "Зарегистрироваться", exact: true }).click();
        const surname = page.locator("#lastName");
        await surname.focus();
        await page.evaluate("window.initializeRegistrationForTest()");
        await expect(surname).toBeFocused();
        await page.keyboard.insertText("Тестовая");
        await page.locator("#firstName").fill("Регистрация");
        await expect(surname).toHaveValue("Тестовая");
        const next = page.getByRole("button", { name: "Далее", exact: true });
        if (keyboard) await next.press("Enter");
        else await next.click();
        await expect(page.locator("#username")).toBeVisible();
        await expect(page.locator("#username")).toBeFocused();
        await expect(page.locator("html")).toHaveClass(dark ? /dark/ : /^(?!.*\bdark\b)/);
        await page.getByRole("button", { name: "Назад", exact: true }).click();
        await expect(surname).toHaveValue("Тестовая");
        await expect(page.locator("#firstName")).toHaveValue("Регистрация");
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    }
  }
}
