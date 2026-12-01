import { expect, test } from "@playwright/test";

test("the default site uses the v2 session and opens the personal structure", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const legacyRequests: string[] = [];
  let name: string | null = null;
  await page.route("**/api/v1/**", (route) => {
    legacyRequests.push(route.request().url());
    return route.abort();
  });
  await page.route("**/api/v2/session", (route) => route.fulfill({
    json: {
      authenticated: true,
      csrfToken: "synthetic-csrf",
      subject: "synthetic-account",
      fullName: "Тестовый Пользователь",
      firstName: "Пользователь",
      lastName: "Тестовый",
      phone: "",
      email: "v2@example.test",
    },
  }));
  await page.route("**/api/v2/me/ecosystem", (route) => route.fulfill({
    json: { id: "synthetic-ecosystem", name, enterprises: [] },
  }));
  await page.route("**/api/v2/me/ecosystem/name", async (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().headers()["x-csrf-token"]).toBe("synthetic-csrf");
    name = route.request().postDataJSON().name;
    await route.fulfill({ status: 204 });
  });

  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Название экосистемы" });
  await expect(input).toBeFocused();
  await expect(page.getByRole("button", { name: "Сохранить" })).toBeDisabled();
  await input.fill("Тестовая экосистема");
  await page.reload();
  await expect(input).toHaveValue("Тестовая экосистема");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/ecosystem\/structure$/);
  await expect(page.getByRole("heading", { name: "Структура экосистемы" })).toBeVisible();
  await expect(page.getByText("В вашей экосистеме пока нет предприятий.")).toBeVisible();

  const sidebar = page.getByRole("list", { name: "Модули" });
  for (const module of ["Моя экосистема", "Деньги", "Продажи", "Настройки"]) {
    await expect(sidebar.getByRole("button", { name: module, exact: true })).toBeVisible();
  }
  await sidebar.getByRole("link", { name: "Сотрудники" }).click();
  await expect(page.getByRole("heading", { name: "Сотрудники", exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText("Этот раздел появится на следующем этапе.")).toBeVisible();

  await page.getByRole("link", { name: "Настройки личной экосистемы" }).click();
  await input.fill("Обновлённое название");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page).toHaveURL(/\/ecosystem\/structure$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Структура экосистемы" })).toBeVisible();
  await expect(page.getByText("Обновлённое название", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Открыть меню" }).click();
  await expect(page.getByRole("dialog", { name: "Главное меню" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Включить тёмную тему" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(legacyRequests).toEqual([]);
});
