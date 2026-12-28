import { checkPhoneInput } from "./phone-input";
import { holdRow } from "./hold-drag";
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

const defaultNavigation = {
  modules: ["ecosystem", "money", "sales", "settings"],
  sections: {
    ecosystem: ["structure", "businesses", "employees", "organizations", "contracts", "counterparties", "partners"],
    money: ["cash", "banks", "loans", "payroll"],
    sales: ["invoices", "acts", "catalog"],
    settings: ["fields", "access"],
  },
};

async function mockSession(page: Page, readName: () => string | null) {
  await page.route("**/api/v2/me/invitations", route => route.fulfill({ json: [] }));
  await page.route("**/api/v2/me/notifications", route => route.fulfill({ json: { requests: [], history: [], partial: false } }));
  await page.route("**/api/v2/me/profile/photo/source", route => route.fulfill({ status: 204 }));
  await page.route("**/api/v2/me/profile/photo", route => route.fulfill({ json: { photo: "" } }));
  await page.route("**/api/v2/me/navigation", route => route.fulfill({ json: defaultNavigation }));
  await page.route("**/api/v2/me/employees?*", route => route.fulfill({ json: { items: [], total: 0 } }));
  await page.route("**/api/v2/me/employees/filter-options?*", route => route.fulfill({ json: {
    statuses: ["working"], departments: [], positions: [],
  } }));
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
  let failSave = true;
  await page.route("**/api/v1/**", (route) => {
    legacyRequests.push(route.request().url());
    return route.abort();
  });
  await mockSession(page, () => name);
  await page.route("**/api/v2/me/ecosystem/name", async (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().headers()["x-csrf-token"]).toBe("synthetic-csrf");
    if (failSave) {
      failSave = false;
      return route.fulfill({ status: 503, json: { code: "ecosystem_unavailable", message: "Не удалось сохранить название. Попробуйте ещё раз." } });
    }
    name = route.request().postDataJSON().name;
    await route.fulfill({ status: 204 });
  });

  await page.goto("/");
  const input = page.getByRole("textbox", { name: "Название экосистемы" });
  await expect(input).toBeFocused();
  await expect(page.getByRole("heading", { name: "Назовите личную экосистему" })).toHaveCSS("text-align", "center");
  await expect(page.getByRole("button", { name: /Включить (светлую|тёмную) тему/ })).toHaveCount(0);
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("placeholder", "Например, Моя экосистема");
  await expect(page.getByRole("button", { name: "Сохранить" })).toBeDisabled();
  await input.fill("Тестовая экосистема");
  await page.reload();
  await expect(input).toHaveValue("Тестовая экосистема");
  await input.press("Enter");
  await expect(page.getByText("Не удалось сохранить название. Попробуйте ещё раз.")).toBeVisible();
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
  await expect(page.getByText("Сотрудники доступных вам предприятий.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Пока нет сотрудников", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));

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

test("the employee card returns to the list it was opened from", async ({ page }, testInfo) => {
  const directoryPath = "/ecosystem/employees";
  const enterprises = [
    { id: "a0000000-0000-0000-0000-000000000001", name: "Мастерская А", role: "owner" },
    { id: "b0000000-0000-0000-0000-000000000001", name: "Мастерская Б", role: "owner" },
  ];
  const employees = [
    { id: "a0000000-0000-0000-0000-000000000002", firstName: "Анна", lastName: "Тестова" },
    { id: "b0000000-0000-0000-0000-000000000002", firstName: "Иван", lastName: "Проверочный" },
  ].map((employee, index) => ({
    ...employee,
    fullName: `${employee.lastName} ${employee.firstName}`,
    email: `employee-${index}@example.test`,
    phone: `+7999000000${index}`,
    role: "user",
    accessState: "active",
    createdAt: "2026-12-01T10:00:00Z",
    middleName: "",
  }));
  await mockSession(page, () => "Тестовая экосистема");
  await page.route("**/api/v2/me/ecosystem", route => route.fulfill({
    json: { id: "synthetic-ecosystem", name: "Тестовая экосистема", enterprises },
  }));
  await page.route("**/api/v2/me/ecosystem/name", route => route.fulfill({
    json: { name: "Тестовая экосистема" },
  }));
  await page.route("**/api/v2/me/employees/filter-options?*", route => route.fulfill({ json: {
    statuses: ["working"], departments: [], positions: [],
    enterprises: enterprises.map(({ id, name }) => ({ id, enterpriseId: id, name })),
  } }));
  await page.route("**/api/v2/me/employees?*", (route) => {
    const selected = new URL(route.request().url()).searchParams.get("enterpriseId");
    const search = new URL(route.request().url()).searchParams.get("search")?.toLowerCase() ?? "";
    const items = employees.flatMap((employee, index) => {
      if ((selected && selected !== enterprises[index].id) || !employee.fullName.toLowerCase().includes(search)) return [];
      const visible = index === 1 && !selected ? enterprises : [enterprises[index]];
      return [{ employee, cardEnterpriseId: enterprises[index].id, enterprises: visible.map(({ id, name }) => ({ id, name })) }];
    });
    return route.fulfill({ json: { items, total: items.length } });
  });
  for (const [index, enterprise] of enterprises.entries()) {
    const employee = employees[index];
    const apiPath = `**/api/v2/enterprises/${enterprise.id}/employees`;
    const catalog = `**/api/v2/enterprises/${enterprise.id}`;
    await page.route(catalog, route => route.fulfill({ json: { ...enterprise, archived: false } }));
    for (const section of ["departments", "organizations"]) {
      await page.route(`${catalog}/${section}?*`, route => route.fulfill({ json: { items: [], total: 0 } }));
    }
    const place = {
      enterpriseId: enterprise.id, name: enterprise.name, employeeId: employee.id, displayStatus: "connected",
      contacts: [{ id: "phone", kind: "phone", value: employee.phone }, { id: "email", kind: "email", value: employee.email }],
      assignments: [{ id: "assignment", department: { name: "Продажи" }, position: { name: "Менеджер" } }],
    };
    await page.route(`${apiPath}?*`, route => route.fulfill({
      json: { items: [{ ...employee, places: [place] }], total: 1, limit: 25, offset: 0 },
    }));
    await page.route(`${apiPath}/access`, route => route.fulfill({
      json: { role: enterprise.role, name: enterprise.name, employeeId: "", archived: false, canAssign: true, canHire: true },
    }));
    await page.route(`${apiPath}/${employee.id}`, route => route.fulfill({ json: {
      ...employee, places: [{ enterpriseId: enterprise.id, name: enterprise.name, employeeId: employee.id,
        period: { id: "current", state: "open" }, assignments: [], allowedActions: [] }],
    } }));
    await page.route(`**/api/v2/enterprises/${enterprise.id}/employee-operations?*`, route =>
      route.fulfill({ json: { items: [], total: 0 } }));
    await page.route(`${apiPath}/${employee.id}/invitation-group`, route => route.fulfill({ json: { grouped: false } }));
    await page.route(`${apiPath}/${employee.id}/assignment-targets?*`, route => route.fulfill({ json: [
      { enterpriseId: enterprises[0].id, name: enterprises[0].name, canTransfer: true, previouslyEmployed: false },
    ] }));
    await page.route(`${apiPath}/filter-options*`, route => route.fulfill({ json: { statuses: ["working"], departments: [], positions: [] } }));
    await page.route(`${apiPath}/${employee.id}/assignments?*`, route => route.fulfill({ json: { items: [] } }));
    await page.route(`${apiPath}/${employee.id}/assignments/other-enterprises`, route => route.fulfill({ json: { items: [] } }));
  }

  await page.emulateMedia({ colorScheme: "light" });
  const [anna, ivan] = employees;
  const workspacePath = `/ecosystem/businesses/${enterprises[1].id}/employees`;
  const cardPath = `${workspacePath}/${ivan.id}`;
  const returnLink = page.getByRole("link", { name: "Список сотрудников", exact: true });

  await page.goto(directoryPath);
  await expect(page.getByText("Всего сотрудников: 2")).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(ivan.fullName) })).toContainText("Мастерская А, Мастерская Б");
  await page.screenshot({ path: testInfo.outputPath("employee-directory-desktop-light.png") });
  await page.getByRole("link", { name: ivan.fullName, exact: true }).press("Enter");
  await expect(page).toHaveURL(url => url.pathname === cardPath);
  await expect(page.getByRole("heading", { name: ivan.fullName })).toBeVisible();
  await expect(page.getByRole("button", { name: /Изменить фото/ })).toHaveCount(0);
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
  await expect(page.locator('[data-slot="card"] [data-slot="avatar-fallback"]').first()).toHaveText("ПИ");
  await expect(page.getByText("Не удалось выполнить действие. Попробуйте ещё раз")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("employee-desktop-light.png") });
  await page.getByRole("button", { name: "Действия", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Назначить/ }).click();
  const panel = page.getByRole("dialog", { name: "Назначить" });
  const enterprise = panel.getByRole("combobox", { name: "Предприятие", exact: true });
  const department = panel.getByRole("combobox", { name: /Отдел/ });
  await expect(department).toHaveCount(0);
  await enterprise.focus();
  await page.keyboard.press("Enter");
  const option = page.getByRole("option", { name: enterprises[0].name, exact: true });
  await option.hover();
  await expect(option).toBeFocused();
  await expect.poll(() => option.evaluate(element => {
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--accent)";
    element.append(probe);
    const matches = getComputedStyle(element).backgroundColor === getComputedStyle(probe).backgroundColor;
    probe.remove();
    return matches;
  })).toBe(true);
  await page.route(`**/api/v2/enterprises/${enterprises[0].id}/employees/departments`, route => route.fulfill({ json: { items: [] } }));
  await page.keyboard.press("Enter");
  await expect(enterprise).toContainText(enterprises[0].name);
  await panel.getByRole("button", { name: "Добавить назначение" }).click();
  await expect(department).toBeEnabled();
  await expect(department).toContainText("Без отдела");
  await page.keyboard.press("Escape");
  await panel.getByRole("button", { name: "Отмена", exact: true }).click();
  await page.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(panel).toBeHidden();
  await returnLink.press("Enter");
  await expect(page).toHaveURL(url => url.pathname === directoryPath && !url.search);
  await expect(page.getByRole("link", { name: anna.fullName, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: ivan.fullName, exact: true })).toBeVisible();

  const filter = page.getByRole("combobox", { name: "Предприятие", exact: true });
  await filter.click();
  await page.getByRole("option", { name: enterprises[1].name, exact: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("enterprise") === enterprises[1].id);
  await expect(page.getByText("Всего сотрудников: 1")).toBeVisible();
  const search = page.getByRole("textbox", { name: "Поиск сотрудников" });
  await search.fill("Проверочный");
  await page.getByRole("link", { name: `Открыть карточку ${ivan.fullName}` }).click();
  await returnLink.click();
  await expect(page).toHaveURL(url =>
    url.pathname === directoryPath && url.searchParams.get("enterprise") === enterprises[1].id);
  await expect(filter).toContainText(enterprises[1].name);
  await expect(search).toHaveValue("Проверочный");
  await expect(page.getByRole("link", { name: ivan.fullName, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: anna.fullName, exact: true })).toHaveCount(0);

  const tab = page.getByRole("tab", { name: "Сотрудники", exact: true });
  const employeePanel = page.getByRole("tabpanel", { name: "Сотрудники", exact: true });
  const columns = page.getByRole("button", { name: "Настроить столбцы" });
  const enterpriseColumn = page.getByRole("menuitemcheckbox", { name: "Предприятия" });
  const phoneColumn = page.getByRole("menuitemcheckbox", { name: "Телефон" });
  await columns.click();
  await expect(enterpriseColumn).toBeChecked();
  await phoneColumn.click();
  await page.keyboard.press("Escape");

  await page.goto(`/ecosystem/businesses/${enterprises[1].id}`);
  await tab.press("Enter");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(tab).toBeFocused();
  await expect(page.getByRole("heading", { name: enterprises[1].name })).toBeVisible();
  await expect(page.locator('a[aria-current="page"]').filter({hasText: "Предприятия"})).toBeVisible();
  await expect(employeePanel.getByRole("link", { name: ivan.fullName, exact: true })).toBeVisible();
  await expect(employeePanel.getByRole("columnheader", { name: "Предприятия" })).toHaveCount(0);
  await expect(employeePanel.getByRole("columnheader", { name: "Телефон" })).toHaveCount(1);
  await expect(filter).toHaveCount(0);
  await page.screenshot({path: testInfo.outputPath("enterprise-tab.png"), animations: "disabled"});
  await columns.click();
  await expect(enterpriseColumn).not.toBeChecked();
  await enterpriseColumn.click();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(employeePanel.getByRole("columnheader", { name: "Предприятия" })).toHaveCount(1);
  await search.fill("Проверочный");
  await employeePanel.getByRole("link", { name: ivan.fullName, exact: true }).click();
  await returnLink.click();
  await expect(page).toHaveURL(url => url.pathname === workspacePath);
  await expect(search).toHaveValue("Проверочный");
  await expect(employeePanel.getByRole("link", { name: ivan.fullName, exact: true })).toBeVisible();
  await expect(employeePanel.getByRole("link", { name: anna.fullName, exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "Организации" }).click();
  await expect(page.getByRole("tabpanel", { name: "Организации" })).toBeVisible();
  await tab.click();
  await columns.click();
  await enterpriseColumn.click();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Включить тёмную тему" }).click();
  await expect(employeePanel.getByRole("link", { name: ivan.fullName, exact: true })).toBeVisible();
  await expect(employeePanel.getByText(enterprises[1].name, {exact: true})).toHaveCount(0);
  await expect(page.evaluate(() => document.documentElement.scrollWidth)).resolves.toBe(390);
  await page.screenshot({path: testInfo.outputPath("enterprise-tab-mobile.png"), animations: "disabled"});
  await page.setViewportSize({width: 1280, height: 844});
  await page.getByRole("button", { name: "Включить светлую тему" }).click();
  await page.goto(directoryPath);
  await columns.click();
  await expect(enterpriseColumn).toBeChecked();
  await expect(phoneColumn).not.toBeChecked();
  await page.keyboard.press("Escape");

  await page.goto(cardPath);
  await expect(returnLink).toHaveAttribute("href", workspacePath);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(directoryPath);
  await page.getByRole("button", { name: "Включить тёмную тему" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByText("Мастерская А, Мастерская Б", { exact: true }).filter({ visible: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("employee-directory-mobile-dark.png"), animations: "disabled" });
  await page.getByRole("link", { name: "Открыть карточку", exact: true })
    .and(page.locator(`[href="${cardPath}"]`)).click();
  await expect(page).toHaveURL(url => url.pathname === cardPath);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByText("Не удалось выполнить действие. Попробуйте ещё раз")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("employee-mobile-dark.png") });
  await returnLink.click();
  await expect(page).toHaveURL(url => url.pathname === directoryPath && !url.search);
  await expect(page.getByRole("link", { name: "Открыть карточку", exact: true })).toHaveCount(2);
});

test("one invitation includes all selected workplaces", async ({ page }) => {
  const enterprises = [
    { id: "a0000000-0000-0000-0000-000000000001", name: "Мастерская", role: "admin" },
    { id: "b0000000-0000-0000-0000-000000000002", name: "Студия", role: "owner" },
  ];
  await mockSession(page, () => "Тестовая экосистема");
  await page.route("**/api/v2/me/ecosystem/name", route => route.fulfill({ json: { name: "Тестовая экосистема" } }));
  await page.route("**/api/v2/me/ecosystem", route => route.fulfill({ json: {
    id: "synthetic-ecosystem", name: "Тестовая экосистема", enterprises,
  } }));
  await page.route("**/api/v2/me/employees/filter-options?*", route => route.fulfill({ json: {
    statuses: ["working"], departments: [], positions: [],
    enterprises: enterprises.map(({ id, name }) => ({ id, enterpriseId: id, name })),
  } }));
  const endpoint = `/api/v2/enterprises/${enterprises[0].id}/employees`;
  await page.route("**" + endpoint + "/access", route => route.fulfill({ json: {
    ...enterprises[0], employeeId: "", archived: false, canHire: true,
  } }));
  await page.route("**/api/v2/enterprises/" + enterprises[1].id + "/employees/access", route => route.fulfill({ json: {
    ...enterprises[1], employeeId: "", archived: false, canHire: true,
  } }));
  await page.route("**" + endpoint, route => route.fulfill({ status: 422, json: { message: "Проверьте данные." } }));
  await page.goto("/ecosystem/employees");
  const add = page.getByRole("link", { name: "Добавить сотрудника" }).first();
  await add.click();
  await expect(page.getByRole("combobox", { name: "Предприятие" })).toContainText("Выберите предприятие");
  await expect(page.getByRole("button", { name: "Создать приглашение" })).toBeDisabled();
  await page.getByRole("link", { name: "Отмена" }).click();
  await expect(page).toHaveURL(/ecosystem\/employees$/);
  await add.click();
  await page.getByRole("combobox", { name: "Предприятие" }).click();
  await page.getByRole("option", { name: "Мастерская", exact: true }).click();
  await page.getByRole("button", { name: "Добавить предприятие", exact: true }).click();
  await page.getByRole("button", { name: "Студия", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Предприятие", exact: true }).filter({ hasText: "Студия" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Изменить роль в «Мастерская»" })).toHaveCount(0);
  await page.getByLabel("Фамилия *", { exact: true }).fill("Тестова");
  await page.getByLabel("Имя *", { exact: true }).fill("Анна");
  await page.getByLabel("Телефон *", { exact: true }).fill("+79990000001");
  await page.getByLabel("Email *", { exact: true }).fill("employee@example.test");
  const sent = page.waitForRequest(request => new URL(request.url()).pathname === endpoint && request.method() === "POST");
  await page.getByRole("button", { name: "Создать приглашение" }).click();
  const input = (await sent).postDataJSON();
  expect(input).toMatchObject({ mode: "invite", role: "user" });
  expect(input).not.toHaveProperty("additionalEnterpriseIds");
  expect(input.additionalEmployments).toEqual([{enterpriseId:enterprises[1].id, role:"user"}]);
  expect(input).not.toHaveProperty("password");
});

for (const mobile of [false, true]) {
  test(`employee creation with invitation on ${mobile ? "mobile" : "desktop"} can leave the saved form without a warning`, async ({ page }) => {
    const enterpriseId = "a0000000-0000-0000-0000-000000000001";
    const employee = {
      id: "a0000000-0000-0000-0000-000000000002",
      firstName: "Анна", lastName: "Тестова", fullName: "Тестова Анна", middleName: "",
      email: "employee@example.test", phone: "+79990000001", role: "user",
      accessState: "pending",
      createdAt: "2026-12-01T10:00:00Z",
    };
    const path = `/ecosystem/businesses/${enterpriseId}/employees`;
    const apiPath = `**/api/v2/enterprises/${enterpriseId}/employees`;
    const cardApi = `${apiPath}/${employee.id}`;
    await mockSession(page, () => "Тестовая экосистема");
    await page.route("**/api/v2/me/ecosystem/name", route => route.fulfill({ json: { name: "Тестовая экосистема" } }));
    await page.route(`${apiPath}/access`, route => route.fulfill({ json: {
      role: "owner", name: "Мастерская А", employeeId: "", archived: false, canHire: true,
    } }));
    let attempts = 0;
    await page.route(apiPath, route => {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON().mode).toBe("invite");
      expect(route.request().postDataJSON().phone).toBe(employee.phone);
      if (++attempts === 1) {
        return route.fulfill({ status: 503, json: { message: "Не удалось создать сотрудника." } });
      }
      const invitationUrl = "https://example.test/invite#synthetic";
      return route.fulfill({ status: 201, json: { employee, invitationUrl } });
    });
    const contactPhones: string[] = [];
    await page.route(`${apiPath}/contact-matches`, route => {
      contactPhones.push(route.request().postDataJSON().phone);
      return route.fulfill({ json: { state: "none" } });
    });
    await page.route(cardApi, route => route.fulfill({ json: {
      ...employee, places: [{ enterpriseId, name: "Мастерская А", assignments: [], allowedActions: [], employeeId: employee.id, period: { state: "open", id: "test-period" } }],
    } }));
    await page.route(`${cardApi}/invitation-group`, route => route.fulfill({ json: { grouped: false } }));
    await page.route(`${cardApi}/assignment-targets?*`, route => route.fulfill({ json: [] }));
    await page.route(`**/api/v2/enterprises/${enterpriseId}/employee-operations?*`, route => route.fulfill({ json: { items: [], total: 0 } }));
    await page.route(`${cardApi}/assignments?*`, route => route.fulfill({ json: { items: [] } }));
    await page.route(`${cardApi}/assignments/other-enterprises`, route => route.fulfill({ json: { items: [] } }));


    await page.emulateMedia({ colorScheme: mobile ? "dark" : "light" });
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${path}/new`);
    const surname = page.getByLabel("Фамилия *", { exact: true });
    await surname.fill(employee.lastName);
    await page.getByLabel("Имя *", { exact: true }).fill(employee.firstName);
    const phone = page.getByLabel("Телефон *", { exact: true });
    await phone.focus();
    await phone.evaluate((input: HTMLInputElement) => input.setSelectionRange(2, 2));
    await phone.pressSequentially("+49");
    await expect(phone).toHaveValue("+49");
    await checkPhoneInput(phone);
    await expect.poll(() => contactPhones).toContain("+375291234567");
    await expect(phone).toHaveAttribute("aria-invalid", "false");
    await phone.fill(employee.phone.slice(0, -1));
    await phone.press("Tab");
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await phone.press("ControlOrMeta+ArrowRight");
    await phone.press("1");
    await expect(phone).toHaveAttribute("aria-invalid", "false");
    await phone.press("Backspace");
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await page.getByLabel("Email *", { exact: true }).fill(employee.email);
    await expect(page.getByText("Задать пароль", {exact:true})).toHaveCount(0);
    const submit = page.getByRole("button", { name: "Создать приглашение" });
    const hint = page.getByText("Формат номера: +7 (999) 000-00-00", { exact: true });
    await submit.press("Enter");
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(hint).toBeVisible();
    for (const digit of ["7", "8"]) {
      await phone.fill("");
      await phone.press(digit);
      await expect(phone).toHaveValue(`+7 (${digit}`);
      await expect(phone).toHaveAttribute("aria-invalid", "true");
      await phone.pressSequentially("001234567");
      await expect(phone).toHaveValue(`+7 (${digit}00) 123-45-67`);
      await expect(phone).toHaveAttribute("aria-invalid", "false");
    }
    await phone.fill("89990000001");
    await expect(phone).toHaveValue("+7 (999) 000-00-01");
    await phone.fill("");
    await phone.pressSequentially("+79990000001");
    await expect(phone).toHaveValue("+7 (999) 000-00-01");
    await phone.fill("");
    await phone.pressSequentially("99900000");
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await phone.press("0");
    await expect(hint).toBeVisible();
    await phone.press("1");
    await expect(phone).toHaveAttribute("aria-invalid", "false");
    await expect(hint).toHaveCount(0);
    await phone.press("Backspace");
    await expect(phone).toHaveAttribute("aria-invalid", "true");
    await expect(hint).toBeVisible();
    expect(attempts).toBe(0);
    await phone.fill(employee.phone);
    await expect(phone).toHaveAttribute("aria-invalid", "false");

    const warning = page.getByRole("alertdialog", { name: "Есть несохранённые данные" });
    await submit.press("Enter");
    await expect(page.getByText("Не удалось создать сотрудника.")).toBeVisible();
    await page.getByRole("link", { name: "Список сотрудников", exact: true }).press("Enter");
    await expect(warning).toBeVisible();
    await warning.getByRole("button", { name: "Продолжить" }).press("Enter");
    await expect(warning).toHaveCount(0);
    await expect(surname).toHaveValue(employee.lastName);

    await submit.press("Enter");
    {
      const confirmation = page.getByRole("alertdialog", { name: "Приглашение создано" });
      await expect(confirmation.getByRole("heading", { name: "Приглашение создано" })).toBeFocused();
      const copyHint = page.getByText("Копировать ссылку", { exact: true });
      await expect(copyHint).toBeHidden();
      await page.keyboard.press("Tab");
      await expect(confirmation.getByRole("button", { name: "Копировать ссылку" })).toBeFocused();
      await expect(copyHint).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(copyHint).toBeHidden();
      await page.evaluate(() => {
        Object.defineProperty(navigator.clipboard, "writeText", {
          value: async () => navigator.clipboard.dispatchEvent(new Event("clipboardchange")),
        });
        Object.defineProperty(navigator.clipboard, "readText", {
          value: async () => { throw new DOMException("Access denied", "NotAllowedError"); },
        });
      });
      const copy = confirmation.getByRole("button", { name: "Копировать ссылку" });
      await copy.click();
      const copied = confirmation.getByRole("button", { name: "Скопировано" });
      await expect(copied).toBeVisible();
      await page.evaluate(() => {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      });
      await expect(copied).toBeVisible();
      await page.evaluate(() => navigator.clipboard.dispatchEvent(new Event("clipboardchange")));
      await expect(copy).toBeVisible();
      await confirmation.getByRole("link", { name: "Карточка сотрудника" }).press("Enter");
    }
    await expect(page).toHaveURL(url => url.pathname === `${path}/${employee.id}`);
    await expect(page.getByRole("heading", { name: employee.fullName })).toBeVisible();
    await expect(warning).toHaveCount(0);
    expect(attempts).toBe(2);
    await checkPhoneInput(page.locator("#employee-personal-phone"));
  });
}

test("the enterprise header shows the saved ecosystem name without loading its enterprise list", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  let name = "Neirut";
  let failName = false;
  await mockSession(page, () => name);
  const listRequests: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname === "/api/v2/me/ecosystem" || pathname === "/api/v2/enterprises") listRequests.push(pathname);
  });
  await page.route("**/api/v2/me/ecosystem/name", route => failName
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: { name } }));
  await page.route("**/api/v2/enterprises/sample", route => route.fulfill({
    json: { id: "sample", name: "Мастерская А", archived: false },
  }));
  await page.route("**/api/v2/enterprises/sample/departments?*", route => route.fulfill({ json: { items: [] } }));

  const heading = page.getByRole("heading", { name: "Мастерская А", exact: true });
  const header = page.getByRole("link", { name: "Настройки личной экосистемы" });
  await page.goto("/ecosystem/businesses/sample");
  await expect(heading).toBeVisible();
  await expect(header).toHaveText(name);

  name = "Обновлённое название личной экосистемы";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: "Включить тёмную тему" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(heading).toBeVisible();
  await expect(header).toHaveText(name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  failName = true;
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(header).toHaveText("Личная экосистема");
  expect(listRequests).toEqual([]);
  await header.press("Enter");
  await expect(page.getByRole("textbox", { name: "Название экосистемы" })).toHaveValue(name);
});

test("v2 module navigation and old department links lead to the right enterprise", async ({ page }) => {
  await mockSession(page, () => "Тестовая личная экосистема с длинным названием для проверки шапки");
  const business = "a0000000-0000-0000-0000-000000000001";
  const item = { id: business, name: "Мастерская", archived: false };
  await page.route("**/api/v2/me/ecosystem/name", route => route.fulfill({
    json: { name: "Тестовая личная экосистема с длинным названием для проверки шапки" },
  }));
  await page.route(url => url.pathname === "/api/v2/enterprises", route => route.fulfill({
    json: { items: [item], total: 1, limit: 25, offset: 0 },
  }));
  await page.route(`**/api/v2/enterprises/${business}`, route => route.fulfill({ json: item }));
  await page.route(`**/api/v2/enterprises/${business}/departments?*`, route => route.fulfill({ json: { items: [] } }));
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
  const enterpriseLink = page.getByRole("link", { name: "Мастерская", exact: true });
  const departments = page.getByRole("tab", { name: "Отделы", exact: true });
  await expect(page.getByRole("tablist")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Поиск предприятий" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Состояние" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Добавить предприятие" })).toBeVisible();
  await enterpriseLink.click();
  await expect(page).toHaveURL(`/ecosystem/businesses/${business}`);
  await expect(departments).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(enterpriseLink).toBeVisible();

  for (const prefix of ["ecosystem", "company"]) {
    await page.goto(`/${prefix}/businesses/departments/?filter=active&business=${business}&filter=mine#tree`);
    await expect(page).toHaveURL(`/ecosystem/businesses/${business}?filter=active&filter=mine#tree`);
    await expect(departments).toHaveAttribute("aria-selected", "true");
    await page.goBack();
    await expect(enterpriseLink).toBeVisible();
    await page.goto(`/${prefix}/businesses/departments?filter=mine#list`);
    await expect(page).toHaveURL("/ecosystem/businesses?filter=mine#list");
    await expect(enterpriseLink).toBeVisible();
  }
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

  await page.goto("/ecosystem/businesses");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Открыть меню" }).click();
  const drawer = page.getByRole("dialog", { name: "Главное меню" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "Сотрудники" }).click();
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(/\/ecosystem\/employees$/);
});

test("all visible v2 tab groups use the same keyboard and color treatment", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await mockSession(page, () => "Тестовая экосистема");
  await page.route("**/api/v2/me/ecosystem/name", route => route.fulfill({ json: { name: "Тестовая экосистема" } }));
  await page.route("**/api/v2/enterprises/sample", route => route.fulfill({
    json: { id: "sample", name: "Мастерская", archived: false },
  }));
  await page.route(/\/api\/v2\/enterprises\/sample\/(departments|organizations)\?/, route =>
    route.fulfill({ json: { items: [], total: 0, limit: 25, offset: 0 } }));

  const groups = [
    ["/ecosystem/businesses/sample", "Карточка предприятия", ["Отделы", "Сотрудники", "Организации"]],
    ["/money/cash", "Касса", ["Список касс", "Движение по кассе"]],
    ["/money/banks", "Банки", ["Банковские счета", "Движение по счетам"]],
    ["/money/loans", "Кредиты и займы", ["Договоры", "Начисления"]],
    ["/money/payroll", "Зарплата", ["Движение по зарплате", "Виды начислений и удержаний"]],
    ["/ecosystem/contracts", "Договоры", ["Список договоров"]],
    ["/ecosystem/counterparties", "Контрагенты", ["Список контрагентов"]],
    ["/sales/invoices", "Счета на оплату", ["Список счетов на оплату"]],
    ["/sales/acts", "Акты выполненных работ", ["Список актов выполненных работ"]],
    ["/sales/catalog", "Номенклатура", ["Список номенклатуры"]],
  ] as const;
  for (const [path, title, labels] of groups) {
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto(path);
    const list = page.getByRole("tablist", { name: title, exact: true });
    await expect(list.getByRole("tab")).toHaveText([...labels]);
    const first = list.getByRole("tab", { name: labels[0], exact: true, selected: true });
    await expect(first).toBeVisible();
    for (const { width, dark } of [{ width: 1280, dark: false }, { width: 390, dark: true }]) {
      await page.setViewportSize({ width, height: 844 });
      const currentThemeIsDark = await page.locator("html").evaluate(root => root.classList.contains("dark"));
      if (dark !== currentThemeIsDark) {
        await page.getByRole("button", { name: dark ? "Включить тёмную тему" : "Включить светлую тему" }).click();
      }
      const palette = await page.evaluate((darkMode) => {
        const probe = document.createElement("span");
        document.body.append(probe);
        const background = (color: string) => {
          probe.style.backgroundColor = color;
          return getComputedStyle(probe).backgroundColor;
        };
        probe.style.color = "var(--sidebar-accent-foreground)";
        const result = {
          active: background("var(--sidebar-accent)"),
          text: getComputedStyle(probe).color,
          list: background(darkMode ? "var(--muted)" : "color-mix(in srgb, var(--muted) 96%, var(--foreground))"),
        };
        probe.remove();
        return result;
      }, dark);
      await expect(list).toHaveCSS("background-color", palette.list);
      await expect(list).toHaveCSS("height", "32px");
      await expect(first).toHaveCSS("background-color", palette.active);
      await expect(first).toHaveCSS("color", palette.text);
      expect(await list.evaluate((element) => {
        const group = element.parentElement!;
        const top = group.previousElementSibling!.getBoundingClientRect().bottom;
        const bottom = group.querySelector('[role="tabpanel"]:not([hidden])')!.getBoundingClientRect().top;
        const bounds = element.getBoundingClientRect();
        return [bounds.top - top, bottom - bounds.bottom];
      })).toEqual([8, 8]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }

    await first.focus();
    for (let index = 0; index < Math.max(1, labels.length - 1); index++) {
      await page.keyboard.press("ArrowRight");
      await expect(list.getByRole("tab", { name: labels[(index + 1) % labels.length], exact: true })).toBeFocused();
    }
    const next = list.getByRole("tab", { name: labels.at(-1), exact: true });
    await expect(next).toBeFocused();
    await expect(next).toHaveCSS("outline-style", "solid");
    if (labels.length > 1) await expect(next).toHaveAttribute("aria-selected", "false");
    await page.keyboard.press("Enter");
    await expect(next).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel", { name: labels.at(-1), exact: true })).toBeVisible();
  }
});

test("v2 menu keeps navigation usable when loading or saving the personal order fails", async ({ page }) => {
  await mockSession(page, () => "Тестовая экосистема");
  let loadFailed = true;
  await page.route("**/api/v2/me/navigation", route => loadFailed
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: defaultNavigation }));
  await page.route("**/api/v2/me/navigation/modules", route => {
    expect(route.request().postDataJSON()).toEqual({ items: ["money", "ecosystem", "sales", "settings"] });
    return route.fulfill({ status: 503 });
  });
  await page.goto("/ecosystem/structure");
  const handle = page.getByRole("button", { name: "Переместить модуль «Моя экосистема»" });
  await expect(page.getByRole("alert")).toContainText("Не удалось загрузить личный порядок меню.");
  await expect(handle).toBeDisabled();
  await page.getByRole("link", { name: "Предприятия", exact: true }).click();
  await expect(page).toHaveURL(/\/ecosystem\/businesses$/);
  loadFailed = false;
  await page.getByRole("button", { name: "Повторить" }).click();
  await expect(handle).toBeEnabled();

  await page.getByRole("button", { name: "Включить тёмную тему" }).click();
  await handle.press("Space");
  await handle.press("ArrowDown");
  await handle.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Восстановлен предыдущий порядок");
  await expect(page.locator("[data-module-button]")).toHaveText(["Моя экосистема", "Деньги", "Продажи", "Настройки"]);
  await expect(page).toHaveURL(/\/ecosystem\/businesses$/);
  await expect(handle).toBeFocused();
});

test("holding a navigation row reorders it without following the link", async ({ page }) => {
  await mockSession(page, () => "Тестовая экосистема");
  let saved: string[] | undefined;
  await page.route("**/api/v2/me/navigation/modules/ecosystem/sections", route => {
    saved = route.request().postDataJSON().items;
    return route.fulfill({ json: { items: saved } });
  });
  await page.goto("/ecosystem/structure");
  const row = page.getByRole("list", { name: "Модули", exact: true }).locator('[data-nav-list="ecosystem"][data-nav-id="businesses"]');
  const next = page.getByRole("list", { name: "Модули", exact: true }).locator('[data-nav-list="ecosystem"][data-nav-id="employees"]');
  const source = (await row.boundingBox())!;
  const target = (await next.boundingBox())!;
  await page.mouse.move(source.x + 30, source.y + source.height / 2);
  await page.mouse.down();
  await expect(page.locator('.navigation-drag-preview')).toBeVisible();
  await expect(row).toHaveCSS('opacity', '0');
  await page.mouse.move(target.x + 30, target.y + target.height - 1, { steps: 5 });
  await expect.poll(() => page.getByRole("list", { name: "Модули", exact: true }).locator('[data-nav-list="ecosystem"]').evaluateAll(rows => rows.map(row => row.getAttribute('data-nav-id')))).toEqual([
    "structure", "employees", "businesses", "organizations", "contracts", "counterparties", "partners",
  ]);
  await page.mouse.up();
  await expect.poll(() => saved).toEqual(["structure", "employees", "businesses", "organizations", "contracts", "counterparties", "partners"]);
  await expect(page).toHaveURL(/\/ecosystem\/structure$/);
  await expect(page.locator('.navigation-drag-preview')).toHaveCount(0);
  const moved = (await row.boundingBox())!;
  await page.mouse.move(moved.x + 30, moved.y + moved.height / 2);
  await page.mouse.down();
  await expect(page.locator('.navigation-drag-preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.navigation-drag-preview')).toHaveCount(0);
});

for (const width of [1280, 390]) test(`moving an expanded navigation module at ${width}px collapses it until drop or cancel`, async ({ page }) => {
  const mobile = width === 390;
  await page.setViewportSize({ width, height: 900 });
  await mockSession(page, () => "Тестовая экосистема");
  const writes: string[][] = [];
  await page.route("**/api/v2/me/navigation/modules", route => {
    const { items } = route.request().postDataJSON();
    writes.push(items);
    return route.fulfill({ json: { items } });
  });
  await page.goto("/ecosystem/structure");
  if (mobile) {
    await page.getByRole("button", { name: "Включить тёмную тему" }).click();
    await page.getByRole("button", { name: "Открыть меню" }).click();
    const menu = page.getByRole("dialog");
    await expect(menu).toHaveCSS("border-top-right-radius", "12px");
    await expect(menu).toHaveCSS("border-bottom-right-radius", "12px");
    // Touch coordinates must be measured after the panel has finished sliding in.
    await menu.evaluate(async panel => {
      await Promise.all(panel.getAnimations().map(animation => animation.finished));
    });
  }

  const touch = mobile ? await page.context().newCDPSession(page) : null;
  if (touch) await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const modules = page.locator('[data-nav-list="modules"]');
  const order = () => modules.evaluateAll(rows => rows.map(row => row.getAttribute("data-nav-id")));
  const ecosystem = modules.filter({ has: page.locator('[data-module-button="ecosystem"]') });
  const grip = ecosystem.getByRole("button", { name: "Переместить модуль «Моя экосистема»" });
  const child = ecosystem.getByRole("link", { name: "Структура экосистемы" });
  const money = page.locator('[data-nav-list="modules"][data-nav-id="money"]');
  const preview = page.locator(".navigation-drag-preview");
  const movedOrder = ["money", "ecosystem", "sales", "settings"];
  await expect(grip).toBeEnabled();

  for (const cancel of [true, false]) {
    await expect(child).toBeVisible();
    if (touch) {
      const source = (await ecosystem.getByRole("button", { name: "Моя экосистема", exact: true }).boundingBox())!;
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: source.x + 30, y: source.y + source.height / 2 }] });
    } else {
      await holdRow(page, grip);
    }
    await expect(preview).toBeVisible();
    await expect(preview.locator("a")).toHaveCount(0);
    await expect(preview.locator('[aria-expanded="false"]')).toHaveCount(1);
    await expect(child).toBeHidden();
    const [sourceRow, targetRow] = await Promise.all([ecosystem.boundingBox(), money.boundingBox()]);
    expect(sourceRow!.height).toBe(targetRow!.height);
    const point = { x: targetRow!.x + 30, y: targetRow!.y + targetRow!.height - 2 };
    if (touch) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
    else await page.mouse.move(point.x, point.y);
    await expect.poll(order).toEqual(movedOrder);
    await expect(child).toBeHidden();

    if (touch) {
      await touch.send("Input.dispatchTouchEvent", { type: cancel ? "touchCancel" : "touchEnd", touchPoints: [] });
    } else {
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
    }
    await expect(preview).toHaveCount(0);
    await expect(child).toBeVisible();
    await expect.poll(order).toEqual(cancel ? defaultNavigation.modules : movedOrder);
    await expect.poll(() => writes.length).toBe(cancel ? 0 : 1);
  }
  expect(writes).toEqual([movedOrder]);
  await expect(page).toHaveURL(/\/ecosystem\/structure$/);
});

test("keyboard navigation restores the previous expansion and keeps focus on the moved module", async ({ page }) => {
  await mockSession(page, () => "Тестовая экосистема");
  const writes: string[][] = [];
  await page.route("**/api/v2/me/navigation/modules", route => {
    const { items } = route.request().postDataJSON();
    writes.push(items);
    return route.fulfill({ json: { items } });
  });
  await page.goto("/ecosystem/structure");
  const menu = page.getByRole("list", { name: "Модули", exact: true });
  const ecosystemGrip = menu.getByRole("button", { name: "Переместить модуль «Моя экосистема»" });
  const structure = menu.getByRole("link", { name: "Структура экосистемы" });
  const moneyGrip = menu.getByRole("button", { name: "Переместить модуль «Деньги»" });
  await expect(ecosystemGrip).toBeEnabled();
  await ecosystemGrip.focus();
  await expect(ecosystemGrip).toHaveCSS("opacity", "1");
  for (const key of ["Escape", "Enter"]) {
    await expect(structure).toBeVisible();
    await page.keyboard.press("Space");
    await expect(structure).toBeHidden();
    await page.keyboard.press("ArrowDown");
    await expect(ecosystemGrip).toBeFocused();
    await expect(structure).toBeHidden();
    await page.keyboard.press(key);
    await expect(structure).toBeVisible();
    await expect(ecosystemGrip).toBeFocused();
    await expect.poll(() => writes.length).toBe(key === "Escape" ? 0 : 1);
  }

  await expect(moneyGrip).toBeEnabled();
  await moneyGrip.focus();
  await page.keyboard.press("Space");
  await expect(structure).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(moneyGrip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-nav-list="modules"][data-nav-id="money"] [aria-expanded="false"]')).toBeVisible();
  await expect(structure).toBeVisible();
  await expect.poll(() => writes).toEqual([
    ["money", "ecosystem", "sales", "settings"],
    defaultNavigation.modules,
  ]);
});

for (const width of [1280, 390]) test(`departments move by holding the row at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 900 });
  await mockSession(page, () => "Тестовая экосистема");
  await page.route("**/api/v2/me/ecosystem/name", route => route.fulfill({ json: {name:"Тестовая экосистема"} }));
  let items = [
    { id: 'a', name: 'Отдел А', parentId: null as string | null, position: 0, archived: false, effectiveArchived: false },
    { id: 'child', name: 'Подотдел А', parentId: 'a', position: 0, archived: false, effectiveArchived: false },
    { id: 'd', name: 'Отдел Г', parentId: null as string | null, position: 3, archived: false, effectiveArchived: false },
    { id: 'dz', name: 'Архивный отдел', parentId: null, position: 2, archived: true, effectiveArchived: true },
    { id: 'e', name: 'Отдел Д', parentId: null as string | null, position: 4, archived: false, effectiveArchived: false },
    { id: 'c', name: 'Отдел В', parentId: null as string | null, position: 2, archived: false, effectiveArchived: false },
    { id: 'b', name: 'Отдел Б', parentId: null as string | null, position: 1, archived: false, effectiveArchived: false },
  ];
  const moves: {parentId:string|null;beforeId:string|null}[] = [];
  let fail = false;
  await page.route('**/api/v2/enterprises/a0000000-0000-0000-0000-000000000001', route => route.fulfill({ json: {id:'a0000000-0000-0000-0000-000000000001',name:'Мастерская',archived:false} }));
  await page.route('**/api/v2/enterprises/a0000000-0000-0000-0000-000000000001/departments?*', async route => {
    // Keep the first save in flight across several frames to detect a flash of the previous order.
    if (moves.length === 1) await new Promise(resolve => setTimeout(resolve, 180));
    return route.fulfill({ json: {items} });
  });
  await page.route('**/api/v2/enterprises/a0000000-0000-0000-0000-000000000001/departments/*/move', route => {
    const data = route.request().postDataJSON(); moves.push(data);
    if (fail) return route.fulfill({status:503,json:{code:'unavailable',message:'Не удалось переместить отдел.'}});
    const id = route.request().url().split('/').at(-2)!;
    const peers = items.filter(item => !item.effectiveArchived && item.parentId === data.parentId && item.id !== id).sort((a,b) => a.position-b.position);
    const index = data.beforeId ? peers.findIndex(item => item.id === data.beforeId) : peers.length;
    const ids = peers.map(item=>item.id); ids.splice(index,0,id);
    items = items.map(item => item.id === id ? {...item,parentId:data.parentId,position:index} : ids.includes(item.id) ? {...item,position:ids.indexOf(item.id)} : item);
    return route.fulfill({json:{}});
  });
  await page.goto('/ecosystem/businesses/a0000000-0000-0000-0000-000000000001');
  if(width===390) await page.getByRole('button',{name:'Включить тёмную тему'}).click();
  const touch=width===390?await page.context().newCDPSession(page):null;
  if(touch)await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  const row = (id:string) => page.locator(`[data-department-id="${id}"]`);
  await expect(row('a')).toBeVisible();
  await expect(row('child')).toHaveCount(0);
  await row('a').getByRole('button',{name:'Развернуть Отдел А',exact:true}).press('Enter');
  const grip = row('child').locator('[data-department-grip]');
  await expect(row("child")).toHaveCSS("height", "32px");
  if (!touch) {
    await page.mouse.move(0, 0);
    await expect(grip).toHaveCSS('opacity', '0');
    const before = await row('child').locator('strong').boundingBox();
    await row('child').hover();
    await expect(grip).toHaveCSS('opacity', '1');
    expect(await row('child').locator('strong').boundingBox()).toEqual(before);
  } else {
    await expect(grip).toHaveCSS('opacity', '1');
  }
  await row('a').locator('strong').click();
  await expect(row('child')).toHaveCount(0);
  await row('a').click({position:{x:5,y:6}});
  await expect(row('child')).toBeVisible();
  await row('a').getByRole('button',{name:'Свернуть Отдел А',exact:true}).click();
  await row('a').getByRole('button',{name:'Развернуть Отдел А',exact:true}).click();
  await row('a').getByRole('button',{name:'Действия отдела Отдел А'}).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await expect(row('child')).toBeVisible();
  await row("child").getByRole("button", { name: /Переместить отдел/ }).press("Enter");
  const parent = page.getByLabel("Новый родитель");
  await expect(parent).toContainText("Отдел А");
  await parent.press("Enter");
  await page.getByRole("option", { name: "Корень предприятия", exact: true }).click();
  await expect(parent).toContainText("Корень предприятия");
  await page.screenshot({ path: testInfo.outputPath("department-parent.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(parent).toBeHidden();
  await page.screenshot({path:testInfo.outputPath('department-grips.png')});
  const drag = async (id:string,to:string,fraction:number,cancel=false,immediate=false) => {
    await row(id).scrollIntoViewIfNeeded();
    const source=(await (immediate ? row(id).locator('[data-department-grip]') : row(id)).boundingBox())!;
    if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:source.x+source.width/2,y:source.y+source.height/2}]});else{await page.mouse.move(source.x+source.width/2,source.y+source.height/2);await page.mouse.down();}
    if(immediate) expect(await page.locator('.department-drag-preview').count()).toBe(1);
    await expect(page.locator('.department-drag-preview')).toBeVisible();
    await expect(page.locator('.department-drag-preview .department-row')).toHaveCount(1);
    if(id==='a')await expect(row('child')).toHaveCount(0);
    const target=(await row(to).boundingBox())!;
    if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:target.x+target.width/2,y:target.y+target.height*fraction}]});else await page.mouse.move(target.x+target.width/2,target.y+target.height*fraction);
    await page.waitForTimeout(180);
    if(fraction>1){for(const delta of [1,-1,2]){const point={x:target.x+target.width/2,y:target.y+target.height*fraction+delta};if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});else await page.mouse.move(point.x,point.y);}}
    await page.screenshot({path:testInfo.outputPath('department-drag.png')});
    const tracker = immediate ? await page.evaluateHandle(() => {
      const samples: string[] = [];
      let frame = 0;
      const sample = () => {
        // The temporary targets after expanded branches disappear on release.
        // Compare row coordinates excluding only those explicit drop targets.
        let gaps = 0;
        const positions: string[] = [];
        for (const node of document.querySelectorAll('.department-tree > li')) {
          if (node.hasAttribute('data-after-branch')) {
            gaps += node.getBoundingClientRect().height;
            continue;
          }
          const row = node.querySelector('[data-department-id]')!;
          positions.push(row.getAttribute('data-department-id') + ':' + Math.round(row.getBoundingClientRect().top - gaps));
        }
        samples.push(positions.join(','));
        frame = requestAnimationFrame(sample);
      };
      sample();
      return () => { cancelAnimationFrame(frame); return samples; };
    }) : null;
    if(cancel)await page.keyboard.press('Escape');
    if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});else await page.mouse.up();await expect(page.locator('.department-drag-preview')).toHaveCount(0);
    if (tracker) {
      await expect(page.locator('.success-note')).toBeVisible();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const frames = await tracker.evaluate(stop => stop());
      await tracker.dispose();
      expect(frames.length).toBeGreaterThan(2);
      expect([...new Set(frames)]).toHaveLength(1);
    }
  };
  await drag('b','a',.1,false,true);
  await expect.poll(()=>moves.length).toBe(1);expect(moves[0]).toEqual({parentId:null,beforeId:'a'});
  await row('a').locator('strong').click();
  await expect(row('child')).toHaveCount(0);
  await drag('b','a',.5);
  await expect(row('child')).toBeVisible();
  await expect(row('b')).toBeVisible();
  await expect.poll(()=>moves.length).toBe(2);expect(moves[1]).toEqual({parentId:'a',beforeId:null});
  await expect.poll(()=>items.find(item=>item.id==='b')?.parentId).toBe('a');
  await drag('a','a',.5,true);expect(moves).toHaveLength(2);await expect(row('child')).toBeVisible();
  await drag('a','c',.9);await expect.poll(()=>moves.length).toBe(3);await expect(row('child')).toBeVisible();await expect(row('b')).toBeVisible();
  await expect(page.locator('.success-note')).toBeVisible();
  fail=true;await drag('b','a',.1);
  await expect(page.getByRole('alert')).toContainText('Не удалось переместить отдел.');
  await expect(page.locator('.success-note')).toHaveCount(0);
  expect(items.find(item=>item.id==='b')?.parentId).toBe('a');
  await row('a').getByRole('button',{name:'Свернуть Отдел А',exact:true}).click();
  await expect(row('child')).toHaveCount(0);
  await drag('a','a',.5,true);await expect(row('child')).toHaveCount(0);
  fail=false;
  // The archived sibling sorts immediately after d and must never become beforeId.
  expect(items.find(item=>item.id==='d')?.position).toBe(items.find(item=>item.id==='dz')?.position);
  await drag('a','d',1.05);expect(moves.at(-1)).toEqual({parentId:null,beforeId:'e'});
  await expect.poll(()=>items.find(item=>item.id==='a')?.position).toBe(2);
  await drag('a','e',1.5);expect(moves.at(-1)).toEqual({parentId:null,beforeId:null});
  await expect.poll(()=>items.find(item=>item.id==='a')?.position).toBe(3);
  if (!touch) {
    await page.getByRole('combobox', { name: 'Состояние' }).click();
    await page.getByRole('option', { name: 'Все', exact: true }).click();
    await expect(row('dz')).toBeVisible();
    const count = moves.length;
    await holdRow(page, row('a').locator('strong'));
    const target = (await row('c').boundingBox())!;
    await page.mouse.move(target.x + 80, target.y + 2);
    await expect(page.locator('[data-department-id]').first()).toHaveAttribute('data-department-id', 'a');
    await row('dz').hover();
    await page.mouse.up();
    await expect(page.locator('.department-drag-preview')).toHaveCount(0);
    expect(moves).toHaveLength(count);
    await expect(page.locator('[data-department-id]').last()).toHaveAttribute('data-department-id', 'a');
  }
});

test("leaving the menu cancels the preview and only a release back inside saves", async ({ page }) => {
  await mockSession(page, () => "Экосистема");
  const writes: string[][] = [];
  await page.route("**/api/v2/me/navigation/modules/ecosystem/sections", route => {
    const { items } = route.request().postDataJSON();
    writes.push(items);
    return route.fulfill({ json: { items } });
  });
  await page.goto("/ecosystem/structure");
  const rows = page.locator('[data-nav-list="ecosystem"]');
  const order = () => rows.evaluateAll(elements => elements.map(el => el.getAttribute("data-nav-id")));
  const source = rows.filter({ hasText: "Предприятия" }).getByRole("link");
  const target = (await rows.filter({ hasText: "Сотрудники" }).boundingBox())!;
  for (const returnInside of [false, true]) {
    await holdRow(page, source);
    const overTarget = () => page.mouse.move(target.x + 30, target.y + target.height - 2);
    await overTarget();
    await expect.poll(order).not.toEqual(defaultNavigation.sections.ecosystem);
    await page.mouse.move(800, target.y);
    await expect.poll(order).toEqual(defaultNavigation.sections.ecosystem);
    if (returnInside) await overTarget();
    await page.mouse.up();
    await expect(page.locator(".navigation-drag-preview")).toHaveCount(0);
    await expect.poll(() => writes.length).toBe(returnInside ? 1 : 0);
  }
  expect(writes[0].slice(0, 3)).toEqual(["structure", "employees", "businesses"]);
});

for (const path of ["structure", "businesses"]) test(`enterprise retries follow the submitted name from ${path}`, async ({ page }) => {
  await mockSession(page, () => "Экосистема");
  const keys: string[] = [];
  await page.route("**/api/v2/enterprises", route => {
    if (route.request().method() !== "POST") return route.fallback();
    keys.push(route.request().headers()["idempotency-key"]);
    return route.fulfill({ status: 503, json: { code: "enterprise_unavailable", message: "Повторите сохранение." } });
  });
  await page.goto("/ecosystem/" + path);
  await page.getByRole("button", { name: "Добавить предприятие" }).click();
  const dialog = page.getByRole("dialog");
  for (const name of ["Предприятие № 105", "Предприятие № 105 ", "Цех & 2", "Предприятие № 105"]) {
    await dialog.getByLabel("Наименование").fill(name);
    await dialog.getByRole("button", { name: "Сохранить" }).click();
    await expect(dialog.getByText("Повторите сохранение.")).toBeVisible();
  }
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
  expect(keys[3]).toBe(keys[0]);
});

test("linked enterprises and picker rows keep the same insets at both widths", async ({ page }) => {
  await mockSession(page, () => "Экосистема");
  const item = { id: "sample", name: "Предприятие № 105 " + "А".repeat(120), archived: false };
  await page.route("**/api/v2/me/organizations/org", route => route.fulfill({
    json: { id: "org", name: "Организация", inn: "7707083893", archived: false },
  }));
  await page.route("**/api/v2/me/organizations/org/enterprises?*", route => route.fulfill({ json: { items: [item], total: 1 } }));
  await page.route("**/api/v2/enterprises?*", route => route.fulfill({ json: { items: [{ ...item, id: "other" }], total: 1 } }));
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ecosystem/organizations/org");
    for (const label of ["Снять связь", "Выбрать"]) {
      if (label === "Выбрать") await page.getByRole("button", { name: "Связать предприятие" }).click();
      const button = page.getByRole("button", { name: label, exact: true });
      const row = page.locator(".catalog-link-list li").filter({ has: button });
      await expect(row).toBeVisible();
      // Dialog opening scales its contents. Measure the final layout in one frame.
      await row.evaluate(async el => {
        await Promise.all(el.closest('[role="dialog"]')?.getAnimations().map(animation => animation.finished) ?? []);
      });
      const bounds = (await row.boundingBox())!;
      const text = (await row.locator(":scope > :first-child").boundingBox())!;
      const action = (await button.boundingBox())!;
      expect(text.x - bounds.x).toBeGreaterThanOrEqual(12);
      expect(Math.round(action.x - text.x - text.width)).toBeGreaterThanOrEqual(12);
      expect(bounds.x + bounds.width - action.x - action.width).toBeGreaterThanOrEqual(12);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    }
    await page.keyboard.press("Escape");
  }
});

for (const width of [1280, 390]) test(`menu reveals the grip for mouse hover or touch drag at ${width}px`, async ({page}, testInfo) => {
  await page.setViewportSize({width, height: 900});
  await mockSession(page, () => "Экосистема");
  const writes: string[][] = [];
  await page.route("**/api/v2/me/navigation/modules/ecosystem/sections", route => {
    const {items} = route.request().postDataJSON();
    writes.push(items);
    return route.fulfill({json:{items}});
  });
  await page.goto("/ecosystem/structure");
  const touch = width === 390 ? await page.context().newCDPSession(page) : null;
  if (touch) {
    await touch.send("Emulation.setTouchEmulationEnabled", {enabled:true});
    await page.getByRole("button",{name:"Открыть меню"}).click();
  }
  const grip = page.locator('[data-move-list="ecosystem"][data-move-id="businesses"]');
  await expect(grip).toBeEnabled();
  await expect(grip).toHaveCSS("opacity", "0");
  await expect(grip).toHaveCSS("pointer-events", "none");
  const row = page.getByRole("link", { name: "Предприятия", exact: true });
  const moduleGrip = page.locator('[data-move-list="modules"][data-move-id="ecosystem"]');
  if (!touch) {
    const before = await row.boundingBox();
    await row.hover();
    await expect(grip).toHaveCSS("opacity", "1");
    await expect(moduleGrip).toHaveCSS("opacity", "0");
    const color = await row.evaluate(el => getComputedStyle(el).backgroundColor);
    await grip.hover();
    await expect(row).toHaveCSS("background-color", color);
    expect(await row.boundingBox()).toEqual(before);
  } else {
    await page.getByRole("dialog").evaluate(async panel => {
      await Promise.all(panel.getAnimations().map(animation => animation.finished));
    });
  }
  await page.screenshot({path:testInfo.outputPath("menu-grips.png"), animations:"disabled"});
  const box = (await grip.boundingBox())!;
  const start = {x:box.x+box.width/2,y:box.y+box.height/2};
  const next = (await page.locator('[data-nav-list="ecosystem"][data-nav-id="employees"]').boundingBox())!;
  const end = {x:start.x,y:next.y+next.height-2};
  if (touch) await touch.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]});
  else { await page.mouse.move(start.x,start.y); await page.mouse.down(); }
  const previewGrip = page.locator(".navigation-drag-preview .navigation-grip");
  if (touch) await expect(previewGrip).toHaveCount(0);
  else expect(await previewGrip.count()).toBe(1);
  await expect(previewGrip).toHaveCSS("opacity", "1");
  if (touch) {
    await touch.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[end]});
    await touch.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  } else {
    await page.mouse.move(end.x,end.y);
    await page.mouse.up();
  }
  await expect.poll(()=>writes[0]?.slice(0,3)).toEqual(["structure","employees","businesses"]);
  await expect(page).toHaveURL(/\/ecosystem\/structure$/);
});

test("sidebar rail distinguishes a click from resizing and remembers the width", async ({ page }, info) => {
  await mockSession(page, () => "Команда");
  await page.goto("/ecosystem/structure");
  const rail = page.locator('[data-slot="sidebar-rail"]');
  const panel = page.locator('[data-slot="sidebar-container"]');
  const width = (px: number) => expect(panel).toHaveCSS("width", px + "px");
  await page.emulateMedia({ colorScheme: "light" });
  await width(270);
  const structureLabel = page.getByRole("link", { name: "Структура экосистемы", exact: true }).locator("span");
  await page.evaluate(() => document.fonts.ready);
  expect(await structureLabel.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getClientRects().length;
  })).toBe(1);
  await page.mouse.move(270, 20);
  const cursor = () => rail.evaluate(el => decodeURIComponent(getComputedStyle(el).cursor));
  const tip = page.locator('[data-slot="tooltip-content"]');
  await expect(rail).toHaveCSS("cursor", "default");
  await expect.poll(cursor).toContain('#2f7d4a" d="M8');
  await expect(tip).toBeHidden();
  await expect(tip).toHaveText("Свернуть меню");
  await page.screenshot({ path: info.outputPath("hover.png") });
  await page.mouse.down();
  await expect(rail).toHaveAttribute("data-dragging", "false");
  await expect(rail.locator(".sidebar-rail-marker")).toBeVisible();
  await expect(tip).toBeHidden();
  await width(270);
  await page.screenshot({ path: info.outputPath("held.png") });
  await page.mouse.up();
  await expect(rail).toHaveAttribute("aria-expanded", "true");
  await width(270);
  await page.mouse.down();
  await page.mouse.move(273, 20);
  await expect(rail).toHaveAttribute("data-dragging", "false");
  await page.mouse.move(352, 350, { steps: 6 });
  await expect(rail.locator(".sidebar-rail-marker")).toBeVisible();
  await expect(tip).toBeHidden();
  await expect(rail).toHaveCSS("outline-style", "none");
  await expect(panel).toHaveCSS("border-right-width", "1px");
  await expect(panel).toHaveCSS("border-right-color", "rgb(47, 125, 74)");
  await width(352);
  await page.screenshot({ path: info.outputPath("resize.png") });
  await page.mouse.up();
  await rail.click();
  await width(48);
  await page.getByRole("button", { name: "Включить тёмную тему" }).click();
  await rail.hover();
  await expect.poll(cursor).toContain('#65b77e" d="M16');
  await expect(tip).toHaveText("Развернуть меню");
  await page.screenshot({ path: info.outputPath("collapsed-dark.png") });
  await rail.click();
  await width(352);
  await page.reload();
  await width(352);
  await rail.hover();
  await page.mouse.down();
  await expect(rail.locator(".sidebar-rail-marker")).toBeVisible();
  await page.mouse.move(354, 360);
  await width(354);
  await page.mouse.move(450, 320);
  await width(450);
  const marker = await rail.locator(".sidebar-rail-marker").boundingBox();
  expect(Math.abs(marker!.x + marker!.width / 2 - 450)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await width(352);
  await expect(rail).toHaveCSS("outline-style", "none");
  await expect(rail.locator(".sidebar-rail-marker")).toHaveCount(0);
  await rail.press("ArrowRight");
  await width(368);
  expect(await rail.evaluate(el => getComputedStyle(el, "::after").width)).toBe("2px");
  await page.setViewportSize({ width: 800, height: 720 });
  await width(320);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rail).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 720 });
  await width(368);
});

test("sidebar expansion animates the panel smoothly while keeping its content geometry stable", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await mockSession(page, () => "Команда");
  await page.goto("/ecosystem/structure");
  for (const theme of ["light", "dark"]) {
    for (const width of [270, 224]) {
      await page.evaluate(({ theme, width }) => {
        localStorage.setItem("neiroot-theme", theme);
        localStorage.setItem("neiroot-sidebar-width", String(width));
      }, { theme, width });
      await page.reload();
      const structure = page.getByRole("link", { name: "Структура экосистемы", exact: true });
      await expect(structure).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const expectedHeight = (await structure.boundingBox())!.height;
      const moduleButton = page.locator('[data-module-button="ecosystem"]');
      const expectedButtonWidth = (await moduleButton.boundingBox())!.width;
      await page.getByRole("button", { name: "Свернуть меню", exact: true }).click();
      const panel = page.locator('[data-slot="sidebar-container"]');
      await expect(panel).toHaveCSS("width", "48px");
      await page.getByRole("button", { name: "Развернуть меню", exact: true }).click();
      const frames = await structure.evaluate(element => new Promise<{ height: number; panel: number; gap: number; button: number }[]>(resolve => {
        const frames: { height: number; panel: number; gap: number; button: number }[] = [];
        const started = performance.now();
        const sample = () => {
          frames.push({
            height: element.getBoundingClientRect().height,
            panel: document.querySelector('[data-slot="sidebar-container"]')!.getBoundingClientRect().width,
            gap: document.querySelector('[data-slot="sidebar-gap"]')!.getBoundingClientRect().width,
            button: document.querySelector('[data-module-button="ecosystem"]')!.getBoundingClientRect().width,
          });
          if (performance.now() - started < 250) requestAnimationFrame(sample);
          else resolve(frames);
        };
        sample();
      }));
      expect(frames.every(frame =>
        frame.height === expectedHeight && frame.button === expectedButtonWidth &&
        Math.abs(frame.panel - frame.gap) < 1
      )).toBe(true);
      expect(frames.some(frame => frame.panel > 48 && frame.panel < width)).toBe(true);
      for (let index = 1; index < frames.length; index++) {
        expect(frames[index].panel).toBeGreaterThanOrEqual(frames[index - 1].panel);
      }
      await expect(panel).toHaveCSS("width", width + "px");
    }
  }
});

test("all navigation section labels fit on one line before the drag handle at the default width", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockSession(page, () => "Команда");
  await page.goto("/ecosystem/structure");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(theme => localStorage.setItem("neiroot-theme", theme), theme);
    for (const path of ["/ecosystem/structure", "/money/cash", "/sales/catalog", "/settings/fields"]) {
      await page.goto(path);
      const links = page.locator('[data-sidebar="menu-sub-button"]:visible');
      await expect(links.first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator('[data-slot="sidebar-container"]')).toHaveCSS("width", "270px");
      const labels = await links.evaluateAll(elements => elements.map(element => {
        const range = document.createRange();
        range.selectNodeContents(element.querySelector("span")!);
        const handle = element.parentElement!.querySelector(".navigation-grip")!;
        return {
          text: element.textContent,
          fits: range.getClientRects().length === 1 &&
            range.getBoundingClientRect().right <= handle.getBoundingClientRect().left,
        };
      }));
      expect(labels.filter(label => !label.fits)).toEqual([]);
    }
  }
});

test("profile avatar can be previewed, saved and removed", async ({ page }) => {
  await mockSession(page, () => "Тестовая экосистема");
  let profilePhoto = "";
  let sourcePhoto: { data: string; mediaType: string; crop: { zoom: number; x: number; y: number } } | undefined;
  let legacyBrowser = false;
  await page.route("**/api/v2/me/profile/photo/source", route => (
    !otherUser && !legacyBrowser && sourcePhoto
      ? route.fulfill({ json: sourcePhoto })
      : route.fulfill({ status: 204 })
  ));
  let otherUser = false;
  let rejectReads = false;
  let writes = 0;
  await page.route("**/api/v2/me/profile/photo", route => {
    if (route.request().method() === "PUT") {
      writes++;
      const { photo, original, crop } = route.request().postDataJSON();
      profilePhoto = photo;
      sourcePhoto = original ? { data: original, mediaType: "image/png", crop } : undefined;
      return route.fulfill({ json: { photo: profilePhoto } });
    }
    if (rejectReads) return route.fulfill({ status: 503, json: { message: "Чтение недоступно" } });
    return route.fulfill({ json: { photo: otherUser ? "" : profilePhoto } });
  });
  await page.goto("/account/profile");
  const avatar = page.getByRole("button", { name: "Изменить фото профиля" });
  await expect(avatar).toBeEnabled();
  await avatar.press("Enter");
  await expect(page.getByRole("dialog", { name: "Фото профиля" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Фото профиля" }).getByRole("button", { name: "Загрузить фото", exact: true }).first()).toBeEnabled();
  await page.getByLabel("Выбрать фотографию", { exact: true }).setInputFiles({
    name: "avatar.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64")
  });
  const dialog = page.getByRole("dialog", { name: "Фото профиля" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("img")).toBeVisible();
  await dialog.getByRole("button", { name: "Заменить фото", exact: true }).hover();
  const tooltip = page.locator('[data-slot="tooltip-content"]').filter({ hasText: "Заменить фото" });
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveAttribute("data-side", "right");
  expect(await tooltip.evaluate((el) => getComputedStyle(el).backgroundColor === getComputedStyle(el.lastElementChild!).backgroundColor)).toBe(true);
  await page.screenshot({ path: "test-results/avatar-tooltip.png" });
  const image = dialog.getByRole("img");
  const frame = (await image.locator("..").boundingBox())!;
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await image.boundingBox())!.width).toBeGreaterThan(192);
  const source = await image.getAttribute("src");
  const before = await image.getAttribute("style");
  const box = (await image.boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 20, center.y + 10);
  await page.mouse.up();
  await expect(image).not.toHaveAttribute("style", before!);
  rejectReads = true;
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(avatar.locator("img")).toBeVisible();
  rejectReads = false;
  await page.reload();
  await expect(avatar.locator("img")).toBeVisible();
  const photo = await avatar.locator("img").getAttribute("src");
  const enterprise = { id: "a0000000-0000-0000-0000-000000000001", name: "Мастерская А", role: "user" };
  await page.route("**/api/v2/me/ecosystem", route => route.fulfill({
    json: { id: "synthetic-ecosystem", name: "Тестовая экосистема", enterprises: [enterprise] },
  }));
  await page.route(`**/api/v2/enterprises/${enterprise.id}/employees/access`, route => route.fulfill({
    json: { role: enterprise.role, name: enterprise.name, employeeId: "mine", archived: false },
  }));
  await page.route("**/api/v2/me/employees?*", route => route.fulfill({
    json: { total: 2, items: ["mine", "other"].map(id => ({
      employee: { id, photo: id === "mine" ? profilePhoto : undefined, fullName: account.fullName, role: "user", accessState: "active", email: "", phone: "" },
      cardEnterpriseId: enterprise.id, enterprises: [enterprise],
    })) },
  }));
  await page.goto("/ecosystem/employees");
  const rows = page.getByRole("row").filter({ hasText: account.fullName });
  await expect(rows.first().locator("img")).toHaveAttribute("src", photo!);
  await page.getByRole("combobox", { name: "Предприятие", exact: true }).click();
  await page.getByRole("option", { name: enterprise.name }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("enterprise") === enterprise.id);
  await expect(rows.first().locator("img")).toHaveAttribute("src", photo!);
  await expect(rows.last().locator("img")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const cards = page.locator('[data-slot="card"]:visible').filter({ hasText: account.fullName });
  await expect(cards.last().locator("img")).toHaveCount(0);
  await expect(page.locator('[data-slot="card-header"] img:visible')).toHaveAttribute("src", photo!);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/account/profile");
  otherUser = true;
  const otherAccount = "**/api/v2/session";
  await page.route(otherAccount, route => route.fulfill({ json: { ...account, subject: "other-account" } }));
  await page.reload();
  await expect(avatar).toBeEnabled();
  await expect(avatar.locator("img")).toHaveCount(0);
  await page.goto("/ecosystem/employees");
  await expect(rows.first().locator("img")).toHaveAttribute("src", photo!);
  await expect(rows.last().locator("img")).toHaveCount(0);
  otherUser = false;
  legacyBrowser = true;
  // This account has no original in IndexedDB and receives only the server thumbnail.
  await page.goto("/account/profile");
  await expect(avatar.locator("img")).toHaveAttribute("src", photo!);
  await avatar.click();
  const writesBefore = writes;
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(writes).toBe(writesBefore);
  legacyBrowser = false;
  await page.unroute(otherAccount);
  await page.route(otherAccount, route => route.fulfill({ json: account }));
  await page.goto("/account/profile");
  await avatar.click();
  await expect(dialog).toBeVisible();
  await expect(image).toHaveAttribute("src", source!);
  await expect.poll(async () => (await image.boundingBox())!.width).toBeGreaterThan(192);
  const reopenedFrame = (await image.locator("..").boundingBox())!;
  await page.mouse.move(reopenedFrame.x + 96, reopenedFrame.y + 96);
  await page.mouse.wheel(0, 1000);
  await expect.poll(async () => Math.round((await image.boundingBox())!.width)).toBe(192);
  await dialog.getByRole("button", { name: "Удалить фото" }).click();
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(avatar).toBeEnabled();
  await expect(avatar.locator("img")).toHaveCount(0);
});

test("mobile profile opens the photo editor from the keyboard", async ({ page }, testInfo) => {
  await mockSession(page, () => "Тестовая экосистема");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/account/profile");
  const trigger = page.getByRole("button", { name: "Изменить фото профиля" });
  await expect(trigger).toBeEnabled();
  await trigger.press("Enter");
  await expect(page.getByRole("dialog", { name: "Фото профиля" })).toBeVisible();
  await page.locator("html").evaluate(root => root.classList.add("dark"));
  await page.screenshot({ animations: "disabled", path: testInfo.outputPath("profile-dark.png") });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("employee filters preserve search and commit mobile changes only on apply", async ({ page }) => {
  await mockSession(page, () => "Команда");
  const enterprises = ["Мастерская", "Студия"].map((name, i) => ({
    name, id: "a0000000-0000-0000-0000-00000000000" + i, role: "owner",
  }));
  await page.route("**/api/v2/me/ecosystem", route => route.fulfill({ json: { id: "team", name: "Команда", enterprises } }));
  for (const enterprise of enterprises) {
    await page.route(`**/api/v2/enterprises/${enterprise.id}/employees/access`, route => route.fulfill({
      json: { role: enterprise.role, name: enterprise.name, archived: false, canHire: true },
    }));
  }
  await page.route("**/api/v2/me/employees/filter-options?*", route => {
    const company = new URL(route.request().url()).searchParams.get("enterpriseId");
    return route.fulfill({ json: {
      statuses: company === enterprises[1].id ? ["working"] : ["working", "dismissed", "all"],
      departments: [], positions: ["Менеджер", "Бухгалтер"].map((name, i) => ({
        name, enterpriseId: enterprises[0].id, id: "b0000000-0000-0000-0000-00000000000" + i,
      })),
    } });
  });
  const button = (name: string) => page.getByRole("button", {name, exact:true});
  const field = (name: string) => page.getByRole("combobox", {name, exact:true});
  const option = (name: string) => page.getByRole("option", {name, exact:true});
  await page.goto("/ecosystem/employees");
  await field("Статус").click();
  await option("Уволенные").click();
  await field("Предприятие").click();
  await option("Мастерская").click();
  await expect(page).toHaveURL(url => url.searchParams.get("enterprise") === enterprises[0].id && url.searchParams.get("status") === "dismissed");
  await field("Предприятие").click();
  await option("Студия").click();
  await expect(page).toHaveURL(url => url.searchParams.get("enterprise") === enterprises[1].id && !url.searchParams.has("status"));
  const search = page.getByLabel("Поиск сотрудников");
  await search.fill("Анна");
  await button("Сбросить фильтры").click();
  await expect(search).toHaveValue("Анна");
  await expect(button("Сбросить фильтры")).toBeHidden();
  await page.setViewportSize({width:390, height:844});
  await button("Фильтры").click();
  await field("Должность").click();
  const input = page.getByLabel("Поиск: Должность");
  await expect(input).toBeFocused();
  await input.fill("менедж");
  await expect(option("Бухгалтер · Мастерская")).toBeHidden();
  await button("Очистить поиск в списке").click();
  await expect(option("Бухгалтер · Мастерская")).toBeVisible();
  await option("Менеджер · Мастерская").click();
  await expect(page).toHaveURL(url => !url.search);
  await button("Применить").click();
  await button("Фильтры (1)").click();
  await button("Сбросить фильтры").click();
  await button("Закрыть").click();
  await expect(page).toHaveURL(url => url.searchParams.has("positionId"));
  await button("Фильтры (1)").click();
  await button("Сбросить фильтры").click();
  await button("Применить").click();
  await expect(button("Фильтры")).toBeVisible();
  await expect(page).toHaveURL(url => !url.search);
  await expect(search).toHaveValue("Анна");
});

test("profile compares periods independently and filters across pages", async ({ page }) => {
  await mockSession(page, () => "Кабинет");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/v2/me/employment-history?*", route => {
    const params = new URL(route.request().url()).searchParams;
    const offset = Number(params.get("offset"));
    const limit = Number(params.get("limit"));
    const enterprises = ["Север", "Вектор"].map((name, i) => ({ id: String(i), enterpriseId: String(i), name }))
      .filter(c => !params.has("enterpriseId") || params.get("enterpriseId") === c.id);
    const all = Array.from({ length: 11 }, (_, i) => ({
      enterpriseId: i === 10 ? "1" : "0",
      period: { id: String(i), state: "closed", dates: { startedAt: null, endedAt: "2026-01-01T10:00:00Z" } },
      names: [], assignments: [],
    })).filter(entry => enterprises.some(c => c.id === entry.enterpriseId));
    return route.fulfill({ json: { enterprises, items: all.slice(offset, offset + limit), total: all.length,
      categoryTotal: all.length, offset, limit } });
  });
  await page.goto("/account/profile");
  await expect(page.getByRole("tab", { name: "Личные данные" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "История работы" }).click();
  const periods = page.getByRole("button", { name: /Север.*Дата начала неизвестна/ });
  await expect(periods).toHaveCount(10);
  await expect(periods.first()).toHaveAttribute("aria-expanded", "false");
  await periods.first().press("Enter");
  await periods.nth(1).press("Space");
  await expect(page.getByText("Без назначений")).toHaveCount(2);
  await periods.first().click();
  await expect(periods.nth(1)).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Следующая страница" }).click();
  await expect(page.getByRole("button", { name: /Вектор.*Дата начала неизвестна/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Предприятие" }).click();
  await page.getByRole("option", { name: "Север" }).click();
  await expect(periods).toHaveCount(10);
  await expect(page.getByText("Без назначений")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Предприятие" })).toBeVisible();
});

test("employee menus fit long labels and owner assignments display department names", async ({ page }) => {
  await mockSession(page, () => "Команда");
  await page.route("**/api/v2/me/ecosystem/name", route => route.fulfill({ json: { name: "Команда" } }));
  const id = "a0000000-0000-0000-0000-000000000001";
  const department = { id: "b0000000-0000-0000-0000-000000000001", name: "Отдел снабжения и логистики" };
  const company = "Производство " + "А".repeat(75);
  const api = `**/api/v2/enterprises/${id}/employees`;
  let assigned = false;
  await page.route(`**/api/v2/enterprises/${id}`, route => route.fulfill({ json: { id, name: "Мастерская", archived: false } }));
  await page.route(api + "/access", route => route.fulfill({ json: {
    role: "owner", name: "Мастерская", archived: false, employeeId: assigned ? "owner-card" : "",
  } }));
  await page.route(api + "/owner/assignments", route => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON()).toEqual({ departmentId: department.id });
    assigned = true;
    return route.fulfill({ json: { id: "owner-card" } });
  });
  await page.route(api + "?*", route => route.fulfill({ json: { items: [], total: 0 } }));
  await page.route(api + "/departments", route => route.fulfill({ json: { items: [department] } }));
  await page.route("**/employees/filter-options?*", route => route.fulfill({ json: {
    statuses: ["working", "declined", "suspended"], departments: [], positions: [],
  } }));
  await page.route("**/api/v2/me/employment-history?*", route => route.fulfill({ json: {
    items: [], total: 0, enterprises: [{ id, name: company }, { id: "other", name: "Студия" }],
  } }));

  async function checkOption(label: string, text: string) {
    const field = page.getByRole("combobox", { name: label, exact: true });
    const option = page.getByRole("option", { name: text, exact: true });
    await field.press("Enter");
    await expect(option).toBeVisible();
    await expect.poll(() => option.evaluate(item => {
      const popup = item.closest('[data-slot="select-content"]')!;
      const box = popup.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(item.firstElementChild!);
      const rightEdge = item.getBoundingClientRect().right - parseFloat(getComputedStyle(item).paddingRight);
      return box.left >= 0 && box.right <= innerWidth && popup.scrollWidth <= popup.clientWidth &&
        [...range.getClientRects()].every(rect => rect.right <= rightEdge + 1);
    })).toBe(true);
    return option;
  }

  for (const path of ["/ecosystem/employees", `/ecosystem/businesses/${id}/employees`]) {
    await page.goto(path);
    await checkOption("Статус", "Приглашение отклонено");
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Назначить себя" }).click();
  const field = page.getByRole("combobox", { name: "Отдел для назначения" }).locator('[data-slot="select-value"]');
  await expect(field).toHaveText("Без отдела");
  const option = await checkOption("Отдел для назначения", department.name);
  await option.click();
  await expect(field).toHaveText(department.name);
  await page.getByRole("button", { name: "Назначить", exact: true }).click();
  const assign = page.getByRole("button", { name: "Назначить себя" });
  await expect(field).toHaveCount(0);
  await expect(assign).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("Всего сотрудников: 0")).toBeVisible();
  await expect(assign).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Должности", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/account/profile");
  await page.getByRole("tab", { name: "История работы" }).click();
  await checkOption("Предприятие", company);
});

test("international phone in invitation registration", async ({ page }) => {
  await page.route("**/api/v2/session", route => route.fulfill({ json: { authenticated: false } }));
  await page.route("**/api/v2/enterprises/sample/invitations/resolve", route => route.fulfill({ json: {
    enterpriseName: "Мастерская", expiresAt: "2030-01-01T00:00:00Z",
    firstName: "Анна", lastName: "Тестова", email: "anna@example.test", phone: "+79990000001",
  } }));
  await page.goto("/invite#enterpriseId=sample&token=synthetic");
  const phone = page.locator('input[name="phone"]');
  await expect(phone).toHaveValue("+7 (999) 000-00-01");
  await checkPhoneInput(phone);
});
