import { expect, test, type Page } from "@playwright/test";

const account = {
  authenticated: true,
  csrfToken: "synthetic-csrf",
  subject: "synthetic-account",
  fullName: "Тестовый Пользователь",
  firstName: "Пользователь",
  lastName: "Тестовый",
  phone: "",
  email: "v2@example.test",
};

async function mockSession(page: Page, readName: () => string | null) {
  await page.route("**/api/v2/session", (route) => route.fulfill({ json: account }));
  await page.route("**/api/v2/me/ecosystem", (route) => route.fulfill({
    json: { id: "synthetic-ecosystem", name: readName(), enterprises: [] },
  }));
  await page.route((url) => url.pathname === "/api/v2/enterprises", (route) => route.fulfill({
    json: { items: [], total: 0, limit: 25, offset: 0 },
  }));
  await page.route("**/api/v2/enterprises/sample", (route) => route.fulfill({
    status: 404,
    json: { code: "business_not_found", message: "Предприятие не найдено." },
  }));
}

test("the default site uses the v2 session and opens the personal structure", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const legacyRequests: string[] = [];
  let name: string | null = null;
  await page.route("**/api/v1/**", (route) => {
    legacyRequests.push(route.request().url());
    return route.abort();
  });
  await mockSession(page, () => name);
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

test("v2 module navigation, department tabs and legacy bookmarks follow the browser URL", async ({ page }) => {
  await mockSession(page, () => "Тестовая личная экосистема с длинным названием для проверки шапки");
  await page.goto("/ecosystem/structure");

  const menu = page.getByRole("list", { name: "Модули" });
  const moduleSections = [
    ["Моя экосистема", ["Структура экосистемы", "Предприятия", "Сотрудники", "Организации", "Договоры", "Контрагенты", "Партнеры"]],
    ["Деньги", ["Касса", "Банки", "Кредиты и займы", "Зарплата"]],
    ["Продажи", ["Счета на оплату", "Акты выполненных работ", "Номенклатура"]],
    ["Настройки", ["Поля", "Права доступа"]],
  ] as const;
  await expect(menu.locator("[data-module-button]")).toHaveText(moduleSections.map(([module]) => module));
  const structureLabel = menu.getByRole("link", { name: "Структура экосистемы" }).locator("span");
  await expect.poll(() => structureLabel.evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
  for (const [module, sections] of moduleSections) {
    if (module !== "Моя экосистема") await menu.getByRole("button", { name: module, exact: true }).click();
    await expect(menu.getByRole("link")).toHaveText([...sections]);
  }

  await menu.getByRole("button", { name: "Моя экосистема", exact: true }).click();
  const enterprises = menu.getByRole("link", { name: "Предприятия", exact: true });
  await enterprises.press("Enter");
  await expect(page).toHaveURL(/\/ecosystem\/businesses$/);
  await expect(enterprises).toHaveAttribute("aria-current", "page");
  const directory = page.getByRole("tablist", { name: "Разделы предприятий" });
  const list = directory.getByRole("tab", { name: "Список предприятий", selected: true });
  const departments = directory.getByRole("tab", { name: "Отделы" });
  await list.focus();
  await page.keyboard.press("ArrowRight");
  await expect(departments).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/ecosystem\/businesses\/departments$/);
  await expect(departments).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Отделы", level: 1 })).toBeVisible();
  await expect(page.getByText("Выберите предприятие для просмотра дерева отделов.")).toBeVisible();
  await page.goBack();
  await expect(list).toBeVisible();

  await page.goto("/company/businesses/departments?business=sample#tree");
  await expect(page).toHaveURL(/\/ecosystem\/businesses\/departments\?business=sample#tree$/);
  await expect(departments).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(list).toBeVisible();
  await page.goto("/company/catalog/?search=sample#results");
  await expect(page).toHaveURL(/\/sales\/catalog\?search=sample#results$/);
  await expect(menu.getByRole("link", { name: "Номенклатура" })).toHaveAttribute("aria-current", "page");

  await page.keyboard.press("Control+b");
  await expect(page.getByRole("button", { name: "Развернуть меню", exact: true })).toBeVisible();
  await menu.getByRole("button", { name: "Моя экосистема", exact: true }).click();
  await expect(page).toHaveURL(/\/ecosystem\/structure$/);
  await page.keyboard.press("Control+b");
  await expect(page.getByRole("button", { name: "Свернуть меню", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Меню профиля" }).press("Enter");
  await page.getByRole("menuitem", { name: "Профиль" }).press("Enter");
  await expect(page).toHaveURL(/\/account\/profile$/);
  await expect(page.getByRole("region", { name: "Профиль" }).getByText(account.email, { exact: true })).toBeVisible();

  await page.goto("/ecosystem/businesses/departments");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const dark of [false, true]) {
      const currentThemeIsDark = await page.locator("html").evaluate((root) => root.classList.contains("dark"));
      if (dark !== currentThemeIsDark) {
        await page.getByRole("button", { name: dark ? "Включить тёмную тему" : "Включить светлую тему" }).click();
      }
      await expect(departments).toHaveAttribute("aria-selected", "true");
      await expect(departments).toHaveCSS("background-color", await page.evaluate(() => {
        const probe = document.createElement("span");
        probe.style.backgroundColor = "var(--sidebar-accent)";
        document.body.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  }
  await page.getByRole("button", { name: "Открыть меню" }).click();
  const drawer = page.getByRole("dialog", { name: "Главное меню" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "Сотрудники" }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/ecosystem\/employees$/);
});
