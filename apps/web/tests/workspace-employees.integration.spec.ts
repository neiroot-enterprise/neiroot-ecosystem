import { randomInt, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext, type Dialog, type Page } from "@playwright/test";

const password = "WorkspaceEmployeeSynthetic!42";
const personal = "/api/v2/me/ecosystem";

function person(firstName: string) {
  return {
    firstName, lastName: "Тест",
    email: `employee-${randomUUID()}@example.test`,
    phone: "+7" + randomInt(9_000_000_000, 10_000_000_000),
  };
}

async function register(page: Page, account: ReturnType<typeof person>, url: string) {
  await page.goto(url);
  await page.getByRole("link", { name: "Зарегистрироваться", exact: true }).click();
  await page.locator("#lastName").fill(account.lastName);
  await page.locator("#firstName").fill(account.firstName);
  await page.getByRole("button", { name: "Далее", exact: true }).click();
  await page.locator("#username").fill(account.phone);
  await page.locator("#email").fill(account.email);
  await page.locator("#password").fill(password);
  await page.locator("#password-confirm").fill(password);
  await page.getByRole("button", { name: "Зарегистрироваться", exact: true }).click();
}

async function namePersonalEcosystem(page: Page, name: string) {
  const title = page.getByRole("textbox", { name: "Название экосистемы" });
  await expect(title).toBeVisible();
  await title.fill(name);
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
}

function workspaceSession(browser: Browser, baseURL?: string) {
  const base = new URL(baseURL!).origin;
  const contexts: BrowserContext[] = [];
  const pageFor = async (mobile = false) => {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    });
    contexts.push(context);
    return context.newPage();
  };
  const request = async (page: Page, method: string, url: string, data?: unknown, key?: string) => {
    const session = await (await page.request.get(base + "/api/v2/session")).json();
    return page.request.fetch(base + url, {
      method, data, headers: {
        Origin: base,
        ...(session.csrfToken ? { "X-CSRF-Token": session.csrfToken } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
    });
  };
  const create = async (owner: Page, url: string, data: unknown, key: string = randomUUID()) => {
    const response = await request(owner, "POST", url, data, key);
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };

  return { base, contexts, pageFor, request, create };
}

test("employees join an isolated enterprise using both identity flows", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(230_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет владельца");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Мастерская А" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Мастерская Б" });
    const aPath = `/api/v2/enterprises/${a.id}`;
    const bPath = `/api/v2/enterprises/${b.id}`;
    const employeesPath = `/ecosystem/businesses/${a.id}/employees`;
    const first = await create(owner, aPath + "/departments", { name: "Первый отдел" });
    const second = await create(owner, aPath + "/departments", { name: "Второй отдел" });
    const foreign = await create(owner, bPath + "/departments", { name: "Чужой отдел" });

    await owner.goto(base + "/settings/access?enterprise=" + a.id + "&kind=positions");
    const action = (name: string) => owner.getByRole("button", { name, exact: true });
    await action("Создать должность").click();
    await owner.getByLabel("Название должности").fill("Координатор");
    await action("Создать").click();
    await expect(action("Координатор")).toHaveAttribute("aria-pressed", "true");
    const duplicate = await request(owner, "POST", aPath + "/positions", { name: "  кООРДИНАТОР " }, randomUUID());
    expect(duplicate.status()).toBe(409);
    expect((await duplicate.json()).code).toBe("position_name_taken");
    await create(owner, bPath + "/positions", { name: "Координатор" });
    const hire = owner.getByRole("checkbox", { name: "Создание и приглашение сотрудников" });
    await hire.press("Space");
    await action("Далее").click();
    await expect(owner.getByRole("heading", { name: "Сохранить изменения полномочий?" })).toBeVisible();
    await action("Назад").click();
    await expect(owner.getByText("Черновик · Изменения не сохранены")).toBeVisible();
    await expect(hire).toBeChecked();
    const prompts: string[] = [];
    const recordPrompt = async (dialog: Dialog) => {
      prompts.push(dialog.type());
      await dialog.accept();
    };
    owner.on("dialog", recordPrompt);
    await owner.reload();
    owner.off("dialog", recordPrompt);
    expect(prompts).toEqual([]);
    await expect(action("Координатор")).toHaveAttribute("aria-pressed", "true");
    await expect(hire).not.toBeChecked();
    await hire.press("Space");
    await action("Далее").click();
    await action("Сохранить").click();
    await expect(owner.getByText("Полномочия сохранены")).toBeVisible();
    await expect(owner).toHaveURL(/object=/);
    await owner.reload();
    await expect(action("Координатор")).toHaveAttribute("aria-pressed", "true");
    await expect(hire).toBeChecked();
    await action("Переместить в архив").click();
    await action("В архив").click();
    const stateFilter = owner.getByRole("combobox", { name: "Состояние" });
    await expect(owner.getByText("Должность «Координатор» перемещена в архив")).toBeVisible();
    await expect(stateFilter).toContainText("Действующие");
    await expect(action("Координатор · Архив")).toHaveCount(0);
    await stateFilter.click();
    await owner.getByRole("option", {name: "Архив", exact: true}).click();
    await expect(action("Координатор · Архив")).toBeVisible();

    await owner.goto(base + `/ecosystem/businesses/${a.id}`);
    await owner.getByRole("tab", { name: "Сотрудники" }).click();
    await expect(owner).toHaveURL(base + employeesPath);
    await expect(owner.getByText("Всего сотрудников: 0")).toBeVisible();
    await owner.getByRole("button", { name: "Назначить себя" }).click();
    await owner.getByRole("button", { name: "Назначить", exact: true }).click();
    await expect(owner.getByText("Всего сотрудников: 1")).toBeVisible();
    const own = (await (await request(owner, "GET", aPath + "/employees/access")).json()).employeeId;
    await owner.getByRole("link", { name: "Тест Владелец", exact: true }).click();
    const ownerAssignments = owner.getByRole("region", { name: "Назначения и роли" });
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByText("Без отдела и должности", { exact: true })).toBeVisible();
    await owner.getByRole("link", { name: "Список сотрудников", exact: true }).click();
    const firstAssignment = await request(owner, "PUT", aPath + "/employees/owner/assignments", { departmentId: first.id });
    expect(firstAssignment.status(), await firstAssignment.text()).toBe(200);
    const secondAssignment = await request(owner, "PUT", aPath + "/employees/owner/assignments", { departmentId: second.id });
    expect(secondAssignment.status(), await secondAssignment.text()).toBe(200);
    expect((await secondAssignment.json()).id).toBe(own);
    expect((await (await request(owner, "GET", aPath + "/employees")).json()).total).toBe(1);
    const ownAssignments = await request(owner, "GET", aPath + `/employees/${own}/assignments`);
    expect((await ownAssignments.json()).items.map((item: { departmentId: string | null }) => item.departmentId)).toEqual(expect.arrayContaining([first.id, second.id]));
    expect((await request(owner, "PATCH", aPath + `/employees/${own}/role`, { role: "user" })).status()).toBe(403);

    const otherTab = await owner.context().newPage();
    await otherTab.goto(base + `/ecosystem/businesses/${b.id}/employees`);
    await expect(otherTab.getByText("Всего сотрудников: 0")).toBeVisible();
    await expect(owner.getByText("Всего сотрудников: 1")).toBeVisible();
    const regular = person("Пароль");
    const payload = { ...regular, role: "user", mode: "password", password };
    const key = randomUUID();
    const created = await create(owner, aPath + "/employees", payload, key);
    expect(created.employee.accessState).toBe("active");
    expect((await create(owner, aPath + "/employees", payload, key)).employee.id).toBe(created.employee.id);
    expect((await request(owner, "POST", aPath + "/employees", { ...payload, role: "admin" }, key)).status()).toBe(409);

    const invitee = person("Приглашение");
    await owner.getByRole("link", { name: "Добавить сотрудника", exact: true }).click();
    await owner.locator("#lastName").fill(invitee.lastName);
    await owner.locator("#firstName").fill(invitee.firstName);
    await owner.locator("#phone").fill(invitee.phone);
    await owner.locator("#email").fill(invitee.email);
    const invitationResponse = owner.waitForResponse(response =>
      new URL(response.url()).pathname === aPath + "/employees" && response.request().method() === "POST");
    await owner.getByRole("button", { name: "Создать сотрудника", exact: true }).click();
    const formResponse = await invitationResponse;
    expect(formResponse.status()).toBe(201);
    const invitation = await formResponse.json();
    await expect(owner.getByRole("heading", { name: "Сотрудник создан" })).toBeVisible();
    await owner.getByRole("link", { name: "Карточка сотрудника", exact: true }).click();
    await expect(owner.getByRole("heading", { name: "Тест Приглашение", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByText("Без отдела и должности", { exact: true })).toBeVisible();
    const invitationPath = aPath + `/employees/${invitation.employee.id}/invitation`;
    const refresh = await request(owner, "POST", invitationPath + "/refresh");
    expect(refresh.status()).toBe(200);
    expect((await refresh.json()).invitationUrl).toBe(invitation.invitationUrl);
    expect((await request(owner, "DELETE", invitationPath)).status()).toBe(204);
    expect((await request(owner, "POST", invitationPath + "/refresh")).status()).toBe(410);
    const issued = await create(owner, invitationPath, undefined);
    expect(issued.invitationUrl).not.toBe(invitation.invitationUrl);
    const invitationUrl = new URL(issued.invitationUrl);
    const token = new URLSearchParams(invitationUrl.hash.slice(1)).get("token");
    expect((await request(owner, "POST", bPath + "/invitations/resolve", { token })).status()).toBe(404);

    const employee = await pageFor();
    await employee.goto(base + "/");
    await employee.locator("#username").fill(regular.email);
    await employee.locator("#password").fill(password);
    await employee.locator("#kc-login").click();
    await expect(employee.getByRole("heading", { name: "Назовите личную экосистему" })).toBeVisible();
    expect((await request(employee, "GET", aPath + "/employees/access")).status()).toBe(403);
    await namePersonalEcosystem(employee, "Кабинет по паролю");
    await employee.getByRole("link", { name: "Мастерская А", exact: true }).click();
    await expect(employee).toHaveURL(base + employeesPath + "/" + created.employee.id);
    await expect(employee.getByRole("heading", { name: "Тест Пароль", exact: true })).toBeVisible();
    expect((await request(employee, "GET", aPath + "/employees")).status()).toBe(403);
    expect((await request(employee, "GET", aPath + `/employees/${own}`)).status()).toBe(404);
    expect((await request(employee, "GET", bPath + `/employees/${created.employee.id}`)).status()).toBe(404);
    expect((await request(employee, "PUT", aPath + "/employees/owner/assignments", { departmentId: null })).status()).toBe(403);
    expect((await request(employee, "POST", aPath + "/invitations/accept", { token })).status()).toBe(403);
    const employeePathA = aPath + `/employees/${created.employee.id}`;
    const rolePath = employeePathA + "/role";
    await expect(employee.getByRole("button", { name: /Изменить роль/ })).toHaveCount(0);
    await owner.goto(base + employeesPath + "/" + created.employee.id);
    const card = await (await request(owner, "GET", employeePathA)).json();
    const periodId = card.places.find((place: { enterpriseId: string }) => place.enterpriseId === a.id).period.id;
    const pencil = ownerAssignments.getByRole("button", { name: "Изменить роль и назначения в «Мастерская А»" });
    const roleDialog = owner.getByRole("dialog", { name: "Роль и назначения", exact: true });
    const saveRole = roleDialog.getByRole("button", { name: "Сохранить", exact: true });
    async function selectRole(name: string) {
      await pencil.press("Enter");
      await expect(saveRole).toBeDisabled();
      await roleDialog.getByRole("combobox", { name: /Роль/ }).click();
      await owner.getByRole("option", { name, exact: true }).click();
    }
    await pencil.click();
    await expect(roleDialog).toBeVisible();
    await owner.keyboard.press("Escape");
    await expect(roleDialog).toBeHidden();
    await selectRole("Администратор");
    await expect(saveRole).toBeEnabled();
    await roleDialog.getByRole("button", { name: "Отмена" }).click();
    await owner.getByRole("button", { name: "Отменить", exact: true }).click();
    await expect(roleDialog).toBeHidden();
    await expect(ownerAssignments.getByText("Пользователь", { exact: true })).toBeVisible();
    for (const [label, role, status] of [["Администратор", "admin", 200], ["Пользователь", "user", 403]] as const) {
      await selectRole(label);
      const response = owner.waitForResponse(r => r.request().method() === "PATCH" && new URL(r.url()).pathname === rolePath);
      await saveRole.click();
      const saved = await response;
      expect(saved.request().postDataJSON()).toEqual({ role, periodId });
      expect(saved.status()).toBe(204);
      await expect(ownerAssignments.getByText(label, { exact: true })).toBeVisible();
      expect((await request(employee, "GET", aPath + "/employees")).status()).toBe(status);
    }

    const assignmentsPath = aPath + `/employees/${created.employee.id}/assignments`;
    expect((await request(owner, "PATCH", assignmentsPath, { add: [{ departmentId: first.id }, { departmentId: foreign.id }], remove: [] })).status()).toBe(404);
    expect((await (await request(employee, "GET", assignmentsPath)).json()).items).toEqual([
      { departmentId: null, departmentName: "", archived: false },
    ]);
    expect((await request(owner, "PATCH", assignmentsPath, { add: [{}], remove: [] })).status()).toBe(422);
    await owner.goto(base + employeesPath + "/" + created.employee.id);
    await pencil.click();
    const editor = owner.getByRole("dialog", { name: "Роль и назначения", exact: true });
    await expect(editor.getByRole("heading", { name: "Роль и назначения", exact: true })).toBeFocused();
    const addAssignment = editor.getByRole("button", { name: "Добавить назначение" });
    await expect(addAssignment).toBeVisible();
    await owner.keyboard.press("Tab");
    await expect(editor.getByRole("combobox", { name: /Роль/ })).toBeFocused();
    await owner.keyboard.press("Tab");
    await expect(addAssignment).toBeFocused();
    await addAssignment.press("Enter");
    await editor.getByRole("combobox", { name: "Отдел" }).click();
    await owner.getByRole("option", { name: "Первый отдел", exact: true }).click();
    await expect(editor.getByRole("button", { name: "Добавить", exact: true })).toHaveCount(0);
    await editor.getByRole("button", { name: "Сохранить", exact: true }).click();
    await expect(editor).toBeHidden();
    await employee.reload();
    await expect(employee.getByText("Первый отдел", { exact: true })).toBeVisible();

    const invited = await pageFor(true);
    await invited.goto(base + "/invite");
    await expect(invited.getByText("Откройте исходную ссылку, которую вам отправили.")).toBeVisible();
    await expect(invited.getByText("Приглашение не найдено.")).toHaveCount(0);
    const resolveInvitation = await request(invited, "POST", aPath + "/invitations/resolve", { token });
    expect(resolveInvitation.headers()["cache-control"]).toContain("no-store");
    const initial = await resolveInvitation.json();
    expect(initial).toMatchObject({ ...invitee, accountCreated: false });
    expect(initial).not.toHaveProperty("role");

    await invited.goto(invitationUrl.toString());
    await expect(invited).toHaveURL(base + "/invite");
    const surname = invited.getByRole("textbox", { name: "Фамилия", exact: true });
    const firstName = invited.getByRole("textbox", { name: "Имя", exact: true });
    const phone = invited.getByRole("textbox", { name: "Телефон", exact: true });
    const email = invited.getByRole("textbox", { name: "Email", exact: true });
    await expect(surname).toHaveValue(invitee.lastName);
    await expect(firstName).toHaveValue(invitee.firstName);
    await expect(phone).toHaveValue(invitee.phone);
    await expect(email).toHaveValue(invitee.email);
    await expect(invited.getByText("Роль в экосистеме")).toHaveCount(0);
    expect(await invited.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await invited.setViewportSize({ width: 1280, height: 900 });
    expect((await surname.boundingBox())?.y).toBe((await firstName.boundingBox())?.y);
    await invited.screenshot({ path: test.info().outputPath("invite-desktop-light.png") });
    await invited.setViewportSize({ width: 390, height: 844 });
    await invited.evaluate(() => localStorage.setItem("neiroot-theme", "dark"));
    await invited.reload();
    await expect(invited.locator("html")).toHaveClass(/dark/);
    await expect(email).toHaveValue(invitee.email);
    await invited.screenshot({ path: test.info().outputPath("invite-mobile-dark.png"), fullPage: true });
    await surname.focus();
    await invited.keyboard.press("Tab");
    await expect(firstName).toBeFocused();

    const corrected = { ...person("Исправленное имя"), lastName: "Исправленная фамилия" };
    const registerPath = aPath + "/invitations/register";
    const registration = { ...corrected, middleName: "", password, token };
    expect((await request(invited, "POST", registerPath, { ...registration, role: "owner" })).status()).toBe(400);
    expect((await request(invited, "POST", bPath + "/invitations/register", registration)).status()).toBe(404);
    expect((await request(invited, "POST", registerPath, { ...registration, phone: regular.phone })).status()).toBe(409);

    await surname.fill(corrected.lastName);
    await firstName.fill(corrected.firstName);
    await phone.fill(corrected.phone);
    await email.fill(corrected.email);
    await invited.getByLabel("Пароль", { exact: true }).fill(password);
    await invited.getByLabel("Повторите пароль", { exact: true }).fill("DifferentPassword!42");
    await invited.getByRole("button", { name: "Создать аккаунт", exact: true }).click();
    await expect(invited.getByText("Пароли не совпадают.")).toBeVisible();
    await invited.getByLabel("Повторите пароль", { exact: true }).fill(password);
    await invited.getByRole("button", { name: "Создать аккаунт", exact: true }).click();
    await expect(invited.getByRole("button", { name: "Войти и продолжить" })).toBeVisible();
    await expect(invited.getByText("Аккаунт создан. Войдите со своим паролем, чтобы принять приглашение.")).toBeVisible();
    await expect(invited.getByText("Действует до", { exact: false })).toHaveCount(0);
    expect((await request(invited, "POST", registerPath, registration)).status()).toBe(204);

    const employeePath = aPath + "/employees/" + invitation.employee.id;
    const ownerEmployee = async () => (await (await request(owner, "GET", employeePath)).json());
    expect(await ownerEmployee()).toMatchObject(invitee);
    await owner.goto(base + employeesPath + "/" + invitation.employee.id);
    await expect(owner.getByRole("heading", { name: "Тест Приглашение", exact: true })).toBeVisible();
    expect((await request(employee, "POST", aPath + "/invitations/accept", { token })).status()).toBe(403);
    await invited.reload();
    const oauthStart = invited.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/auth/login" && response.status() === 200);
    await invited.getByRole("button", { name: "Войти и продолжить" }).click();
    const start = await oauthStart;
    expect(start.request().method()).toBe("POST");
    await expect(invited.locator("#kc-login")).toBeVisible();
    expect(invited.url()).not.toContain(token);
    // Keycloak shares the application origin in Compose. Drop this tab's saved
    // link to prove the callback itself restores the original invitation.
    await invited.evaluate(() => sessionStorage.removeItem("neiroot-enterprise-invitation"));
    await invited.locator("#username").fill(corrected.email);
    await invited.locator("#password").fill(password);
    await invited.locator("#kc-login").click();
    await expect(invited).toHaveURL(base + "/invite");
    await expect(invited.getByRole("heading", { name: "Назовите личную экосистему" })).toBeVisible();
    await expect(invited.getByText("Вы вошли как " + corrected.lastName + " " + corrected.firstName, { exact: true })).toBeVisible();
    await expect(invited.getByText("Действует до", { exact: false })).toHaveCount(0);
    expect((await request(invited, "POST", aPath + "/invitations/accept", { token })).status()).toBe(403);
    await invited.reload();
    await namePersonalEcosystem(invited, "Кабинет по приглашению");
    await expect(invited).toHaveURL(base + "/ecosystem/structure");
    await invited.getByRole("link", { name: "Мастерская А", exact: true }).click();
    await expect(invited.getByRole("heading", { name: corrected.lastName + " " + corrected.firstName, exact: true })).toBeVisible();
    expect(await ownerEmployee()).toMatchObject({ ...corrected, id: invitation.employee.id, role: invitation.employee.role });
    const creationKey = formResponse.request().headers()["idempotency-key"];
    expect(creationKey).toBeTruthy();
    const originalRequest = { ...invitee, middleName: "", role: invitation.employee.role, mode: "invite" };
    expect((await create(owner, aPath + "/employees", originalRequest, creationKey)).employee.id).toBe(invitation.employee.id);
    expect((await request(owner, "POST", aPath + "/employees", { ...originalRequest, ...corrected }, creationKey)).status()).toBe(409);
    await owner.bringToFront();
    await expect(owner.getByRole("heading", { name: corrected.lastName + " " + corrected.firstName, exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(invited.locator("html")).toHaveClass(/dark/);
    await expect(invited.getByRole("link", { name: "Список сотрудников", exact: true })).toBeVisible();
    expect((await request(invited, "POST", aPath + "/invitations/accept", { token })).status()).toBe(200);
    expect((await request(invited, "POST", registerPath, registration)).status()).toBe(409);
    expect((await request(invited, "GET", personal)).status()).toBe(200);

    const existing = await pageFor();
    const existingAccount = person("Существующий");
    await register(existing, existingAccount, base + "/");
    await namePersonalEcosystem(existing, "Готовый личный кабинет");
    await expect(existing).toHaveURL(base + "/ecosystem/structure");
    const ready = await (await request(existing, "GET", personal)).json();
    const existingInvitation = await create(owner, bPath + "/employees", { ...existingAccount, role: "user", mode: "invite" });
    const existingToken = new URLSearchParams(new URL(existingInvitation.invitationUrl).hash.slice(1)).get("token");
    const existingRegistration = await request(existing, "POST", bPath + "/invitations/register", { ...existingAccount, middleName: "", password, token: existingToken });
    expect(existingRegistration.status()).toBe(409);
    expect((await existingRegistration.json()).code).toBe("account_exists");
    await employee.goto(existingInvitation.invitationUrl);
    await expect(employee.getByText("Войдите с email, указанным в приглашении.", { exact: true })).toBeVisible();
    await expect(employee.getByRole("button", { name: "Принять приглашение" })).toHaveCount(0);
    await expect(employee.getByRole("heading", { name: "Назовите личную экосистему" })).toHaveCount(0);
    const newLogin = employee.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/auth/login" && response.status() === 200);
    await employee.getByRole("button", { name: "Войти другим аккаунтом" }).press("Space");
    expect((await newLogin).request().method()).toBe("POST");
    await expect(employee.locator("#kc-login")).toBeVisible();
    expect(new URL(employee.url()).searchParams.get("prompt")).toBe("login");
    await employee.locator("#username").fill(existingAccount.email);
    await employee.locator("#password").fill(password);
    await employee.locator("#kc-login").click();
    await expect(employee).toHaveURL(base + "/invite");
    await expect(employee.getByText("Вы вошли как " + existingAccount.lastName + " " + existingAccount.firstName, { exact: true })).toBeVisible();
    await expect(employee.getByRole("heading", { name: "Назовите личную экосистему" })).toHaveCount(0);
    await expect(employee.getByText("Вас пригласили в предприятие «Мастерская Б»", { exact: true })).toBeVisible();
    await employee.getByRole("button", { name: "Принять приглашение" }).click();
    await expect(employee).toHaveURL(base + "/ecosystem/structure");
    const joined = await (await request(employee, "GET", personal)).json();
    expect(joined).toMatchObject({ id: ready.id, name: ready.name, enterprises: [{ id: b.id, role: "user" }] });

    await owner.goto(base + "/ecosystem/employees");
    const directory = owner.getByRole("table");
    await expect(directory.getByRole("columnheader", { name: "Предприятия", exact: true })).toBeAttached();
    await expect(directory.getByRole("row", { name: /Тест Пароль/ })).toContainText("Мастерская А");
    await expect(directory.getByRole("row", { name: /Тест Существующий/ })).toContainText("Мастерская Б");
    await expect(owner.getByText("Всего сотрудников: 4")).toBeVisible();

    await owner.getByRole("button", { name: "Добавить сотрудника", exact: true }).click();
    const picker = owner.getByRole("dialog", { name: "Выберите предприятия" });
    await picker.getByRole("checkbox", { name: "Мастерская А", exact: true }).check();
    await expect(picker.getByRole("link", { name: "Продолжить", exact: true })).toHaveAttribute("href", employeesPath + "/new");
    await owner.screenshot({ path: test.info().outputPath("employee-enterprise-picker-desktop.png"), animations: "disabled" });
    await owner.keyboard.press("Escape");
    await expect(picker).toBeHidden();

    const filter = owner.getByRole("combobox", { name: "Предприятие", exact: true });
    await filter.press("Space");
    await owner.getByRole("option", { name: "Мастерская Б", exact: true }).click();
    await expect(owner.getByText("Всего сотрудников: 1")).toBeVisible();
    await expect(directory.getByRole("row", { name: /Тест Пароль/ })).toHaveCount(0);
    await expect(directory.getByRole("link", { name: "Тест Существующий", exact: true })).toHaveAttribute(
      "href", `/ecosystem/businesses/${b.id}/employees/${existingInvitation.employee.id}`);

    await filter.click();
    await owner.getByRole("option", { name: "Все предприятия", exact: true }).click();
    await owner.getByRole("textbox", { name: "Поиск сотрудников" }).fill("Пароль");
    await expect(owner.getByText("Всего сотрудников: 1")).toBeVisible();
    await expect(directory.getByRole("row", { name: /Тест Пароль/ })).toContainText("Мастерская А");
    await expect(directory.getByRole("row", { name: /Тест Существующий/ })).toHaveCount(0);

    await invited.getByRole("link", { name: "Список сотрудников", exact: true }).click();
    await expect(invited.getByText("Мастерская А", { exact: true }).filter({ visible: true }).last()).toBeVisible();
    await expect(invited.getByText("Всего сотрудников: 1")).toBeVisible();
    await expect(invited.getByText("Тест Пароль", { exact: true })).toHaveCount(0);
    await expect(invited.getByRole("link", { name: "Добавить сотрудника", exact: true })).toHaveCount(0);

    const c = await create(owner, "/api/v2/enterprises", { name: "Мастерская без отделов" });
    const worker = await pageFor();
    await worker.goto(base + "/");
    await worker.locator("#username").fill(regular.email);
    await worker.locator("#password").fill(password);
    await worker.locator("#kc-login").click();
    await expect(worker.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();

    await owner.goto(base + employeesPath + "/" + created.employee.id);
    const dialog = owner.getByRole("dialog", { name: "Добавить назначение" });
    const openAdd = async (target: string) => {
      await ownerAssignments.getByRole("button", { name: "Действия", exact: true }).click();
      await owner.getByRole("menuitem", { name: /^Назначить/ }).click();
      await dialog.getByRole("combobox", { name: "Предприятие", exact: true }).click();
      await owner.getByRole("option", { name: target, exact: true }).click();
    };
    const add = dialog.getByRole("button", { name: "Добавить назначение", exact: true });
    const addWithoutDepartment = async (targetId: string, name: string) => {
      await openAdd(name);
      await expect(add).toBeEnabled();
      await expect(dialog.getByRole("combobox", { name: "Отдел", exact: true })).toContainText("Без привязки к отделу");
      const saved = owner.waitForResponse(response => new URL(response.url()).pathname ===
        assignmentsPath.replace(/\/assignments$/, "/assignment-operations"));
      await add.press("Enter");
      const operation = await saved;
      expect(operation.status()).toBe(200);
      expect(await operation.json()).toEqual({ state: "completed" });
      const operationKey = (await operation.request().allHeaders())["idempotency-key"];
      const replay = await request(owner, "POST", new URL(operation.url()).pathname, operation.request().postDataJSON(), operationKey);
      expect(replay.status()).toBe(200);
      expect(await replay.json()).toEqual({ state: "completed" });
      await expect(dialog.getByRole("textbox", { name: "Ссылка-приглашение" })).toHaveCount(0);
      await expect(dialog.getByText("Назначение добавлено.", { exact: true })).toBeVisible();
      await owner.keyboard.press("Escape");
      await expect(owner.getByRole("dialog")).toBeHidden();
      await expect(ownerAssignments.getByRole("listitem").filter({ has: owner.getByRole("link", { name, exact: true }) }))
        .toContainText("Без отдела и должности");
      const access = await request(worker, "GET", `/api/v2/enterprises/${targetId}/employees/access`);
      expect(access.status()).toBe(200);
      const targetEmployee = (await access.json()).employeeId;
      const targetAssignments = await request(worker, "GET", `/api/v2/enterprises/${targetId}/employees/${targetEmployee}/assignments`);
      expect(await targetAssignments.json()).toEqual({
        items: [{ departmentId: null, departmentName: "", archived: false }],
      });
    };
    await addWithoutDepartment(b.id, "Мастерская Б");
    await owner.setViewportSize({ width: 390, height: 844 });
    await owner.evaluate(() => localStorage.setItem("neiroot-theme", "dark"));
    await owner.reload();
    await expect(owner.locator("html")).toHaveClass(/dark/);
    await addWithoutDepartment(c.id, "Мастерская без отделов");
    expect(await owner.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await owner.screenshot({ path: test.info().outputPath("assignments-mobile-dark.png"), fullPage: true, animations: "disabled" });

    await openAdd("Мастерская Б");
    await dialog.getByRole("combobox", { name: "Отдел", exact: true }).click();
    await owner.getByRole("option", { name: "Чужой отдел", exact: true }).click();
    await add.click();
    await expect(dialog.getByText("Назначение добавлено.", { exact: true })).toBeVisible();
    await owner.keyboard.press("Escape");
    await owner.reload();
    await expect(ownerAssignments.getByText("Чужой отдел", { exact: true })).toBeVisible();
    await expect(ownerAssignments.getByText("Первый отдел", { exact: true })).toBeVisible();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская без отделов", exact: true })).toBeVisible();

    expect((await request(owner, "PATCH", employeePath + "/role", { role: "admin" })).status()).toBe(204);
    const restrictedAssignments = await request(invited, "GET", assignmentsPath + "/other-enterprises");
    expect(restrictedAssignments.status()).toBe(200);
    expect(await restrictedAssignments.json()).toEqual({ items: [] });
    const forbiddenAssignment = await request(invited, "POST", assignmentsPath.replace(/\/assignments$/, "/assignment-operations"), {
      sourceDepartmentId: "", targetEnterpriseId: b.id, targetDepartmentId: foreign.id, keepSource: true,
    }, randomUUID());
    expect(forbiddenAssignment.status()).toBe(403);

    await owner.goto(base + "/ecosystem/employees");
    await owner.getByRole("button", { name: "Добавить сотрудника", exact: true }).click();
    await picker.getByRole("checkbox", { name: "Мастерская А", exact: true }).press("Space");
    await picker.getByRole("checkbox", { name: "Мастерская Б", exact: true }).check();
    await owner.screenshot({ path: test.info().outputPath("employee-enterprise-picker-mobile.png"), animations: "disabled" });
    await picker.getByRole("link", { name: "Продолжить", exact: true }).click();
    await expect(owner.getByRole("heading", { name: "Новый сотрудник" })).toBeVisible();
    await expect(owner.getByRole("listitem").filter({ hasText: /^Мастерская Б$/ })).toBeVisible();
    const multiple = person("Несколько предприятий");
    await owner.locator("#lastName").fill(multiple.lastName);
    await owner.locator("#firstName").fill(multiple.firstName);
    await owner.locator("#phone").fill(multiple.phone);
    await owner.locator("#email").fill(multiple.email);
    const multiResponse = owner.waitForResponse(response => new URL(response.url()).pathname === aPath + "/employees" &&
      response.request().method() === "POST");
    await owner.getByRole("button", { name: "Создать сотрудника", exact: true }).click();
    const multiSaved = await multiResponse;
    expect(multiSaved.status()).toBe(201);
    const multiCreated = await multiSaved.json();
    const multiKey = (await multiSaved.request().allHeaders())["idempotency-key"];
    const multiBody = multiSaved.request().postDataJSON();
    expect(multiBody.additionalEnterpriseIds).toEqual([b.id]);
    const multiRetry = await create(owner, aPath + "/employees", multiBody, multiKey);
    expect(multiRetry.employee.id).toBe(multiCreated.employee.id);
    expect((await request(owner, "POST", aPath + "/employees", { ...multiBody, additionalEnterpriseIds: [c.id] }, multiKey)).status()).toBe(409);
    await owner.getByRole("link", { name: "Карточка сотрудника", exact: true }).click();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская Б", exact: true })).toBeVisible();
    await openAdd("Мастерская без отделов");
    await add.press("Enter");
    await expect(dialog.getByText("Назначение добавлено.", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("textbox", { name: "Ссылка-приглашение" })).toHaveCount(0);
    await owner.keyboard.press("Escape");
    await expect(owner.getByRole("dialog")).toBeHidden();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская без отделов", exact: true })).toBeVisible();

    await owner.setViewportSize({ width: 1280, height: 900 });
    const batchDirectory = async (viewer: Page, filter = "") => {
      const query = new URLSearchParams({ search: multiple.email, limit: "1" });
      if (filter) query.set("enterpriseId", filter);
      const response = await request(viewer, "GET", `/api/v2/me/employees?${query}`);
      expect(response.status(), await response.text()).toBe(200);
      return response.json();
    };
    const pendingDirectory = await batchDirectory(owner);
    expect(pendingDirectory.total).toBe(1);
    expect(pendingDirectory.items[0].employee.id).toBe(multiCreated.employee.id);
    expect(pendingDirectory.items[0].enterprises).toEqual(expect.arrayContaining([
      { id: a.id, name: a.name }, { id: b.id, name: b.name }, { id: c.id, name: c.name },
    ]));
    expect((await batchDirectory(owner, b.id)).items[0].enterprises).toEqual([{ id: b.id, name: b.name }]);
    expect(await batchDirectory(invited, b.id)).toEqual({ items: [], total: 0 });

    await owner.goto(base + `/ecosystem/businesses/${b.id}/employees`);
    await owner.getByRole("link", { name: "Тест Несколько предприятий", exact: true }).click({ timeout: 10_000 });
    await expect(owner.getByText("Сотрудник подключится по приглашению из исходной карточки.", { exact: true })).toBeVisible();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская Б", exact: true })).toBeVisible();
    const batchInvite = await pageFor();
    const batchToken = new URLSearchParams(new URL(multiCreated.invitationUrl).hash.slice(1)).get("token");
    expect((await request(batchInvite, "POST", aPath + "/invitations/register", { ...multiple, middleName: "", password, token: batchToken })).status()).toBe(204);
    await batchInvite.goto(multiCreated.invitationUrl);
    await batchInvite.getByRole("button", { name: "Войти и продолжить" }).click({ timeout: 10_000 });
    await batchInvite.locator("#username").fill(multiple.email);
    await batchInvite.locator("#password").fill(password);
    await batchInvite.locator("#kc-login").click();
    await namePersonalEcosystem(batchInvite, "Кабинет нескольких назначений");
    await expect(batchInvite).toHaveURL(base + "/ecosystem/structure");
    const batchParticipation = await (await request(batchInvite, "GET", personal)).json();
    expect(batchParticipation.enterprises.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([a.id, b.id, c.id]));
    expect(batchParticipation.enterprises).toHaveLength(3);
    const connectedDirectory = await batchDirectory(batchInvite);
    expect(connectedDirectory.total).toBe(1);
    expect(connectedDirectory.items[0].enterprises).toHaveLength(3);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("period assignments preserve access boundaries and independent grants", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(230_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет владельца");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Мастерская А" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Мастерская Б" });
    const aPath = `/api/v2/enterprises/${a.id}`;
    const bPath = `/api/v2/enterprises/${b.id}`;
    const employeesPath = `/ecosystem/businesses/${a.id}/employees`;
    const first = await create(owner, aPath + "/departments", { name: "Первый отдел" });
    const second = await create(owner, aPath + "/departments", { name: "Второй отдел" });
    const foreign = await create(owner, bPath + "/departments", { name: "Чужой отдел" });

    const job=await create(owner,aPath+"/positions",{name:"Менеджер"})
    const other=await create(owner,aPath+"/positions",{name:"Наставник"})
    const regular=person("Анна")
    const {employee}=await create(owner,aPath+"/employees",{...regular,role:"user",mode:"password",password})
    const path=aPath+"/employees/"+employee.id
    const read=async()=> (await (await request(owner,"GET",path)).json()).places.find((p:{enterpriseId:string})=>p.enterpriseId===a.id)
    const periodId=(await read()).period.id
    const patch=async (data:object,status=204,actor=owner,key=randomUUID())=>{
      const response=await request(actor,"PATCH",path+"/assignments",{periodId,...data},key)
      expect(response.status(),await response.text()).toBe(status)
    }
    const policy=async(kind:string,id:string,permissions:string[])=>{
      const url=aPath+"/"+kind+"/"+id+"/permissions"
      const {version}=await (await request(owner,"GET",url)).json()
      const response=await request(owner,"PUT",url,{permissions,previewVersion:version},randomUUID())
      expect(response.ok(),await response.text()).toBeTruthy()
    }
    await policy("departments",first.id,["hire"])
    await policy("positions",job.id,["hire"])
    const rights=async()=> (await (await request(owner,"GET",path+"/permissions")).json()).filter((r:{action:string})=>r.action==="hire")
    await owner.goto(base+employeesPath+"/"+employee.id)
    const panel=owner.getByRole("dialog",{name:"Роль и назначения",exact:true})
    const open=async()=>{await owner.getByRole("region",{name:"Назначения и роли"}).getByRole("button",{name:/^Изменить (роль и )?назначения в «Мастерская А»/}).click();await expect(panel.getByRole("heading",{name:"Роль и назначения"})).toBeFocused()}
    const button=(name:string)=>panel.getByRole("button",{name,exact:true}).first()
    const choose=async(label:string,name:string)=>{
      await panel.getByRole("combobox",{name:label}).click()
      await owner.getByRole("option",{name,exact:true}).click()
    }
    const add=async(dep?:string,pos?:string)=>{
      await button("Добавить назначение").click()
      if(dep)await choose("Отдел",dep)
      if(pos)await choose("Должность",pos)
      await expect(button("Добавить")).toHaveCount(0)
    }
    const save=async()=>{
      const answer=owner.waitForResponse(r=>r.request().method()==="PATCH" && r.url().endsWith("/assignments"))
      await button("Сохранить").click()
      const res=await answer
      expect(res.status(),await res.text()).toBe(204)
      await expect(panel).toBeHidden()
    }
    const multi = await create(owner, aPath + "/employees", {
      ...person("Елена"), firstName: "Елена", lastName: "Иванова",
      role: "user", mode: "password", password, additionalEnterpriseIds: [b.id],
    })
    await owner.goto(base + employeesPath + "/" + multi.employee.id)
    const secondPencil = owner.getByRole("button", { name: "Изменить роль и назначения в «Мастерская Б»" })
    await secondPencil.click()
    await expect(panel.getByText("Мастерская Б", { exact: true })).toBeVisible()
    await choose("Роль", "Администратор")
    const roleSaved = owner.waitForResponse(r => r.request().method() === "PATCH" &&
      new URL(r.url()).pathname.startsWith(bPath + "/employees/") && r.url().endsWith("/role"))
    await button("Сохранить").click()
    expect((await roleSaved).status()).toBe(204)
    await expect(panel).toBeHidden()
    await owner.reload()
    await open()
    await expect(panel.getByRole("combobox", { name: /Роль/ })).toContainText("Пользователь")
    await button("Отмена").click()
    await secondPencil.click()
    await expect(panel.getByRole("combobox", { name: /Роль/ })).toContainText("Администратор")
    await button("Отмена").click()
    await owner.goto(base + employeesPath + "/" + employee.id)
    await open()
    await choose("Роль","Администратор")
    await add(first.name)
    await save()
    const combined=await read()
    expect(combined.role).toBe("admin")
    expect(combined.assignments).toHaveLength(1)
    await open()
    await choose("Роль","Пользователь")
    await button("Снять назначение").click()
    await save()
    expect((await read()).role).toBe("user")
    await open()
    await expect(button("Добавить назначение")).toBeVisible()
    await owner.keyboard.press("Tab")
    await expect(panel.getByRole("combobox",{name:/Роль/})).toBeFocused()
    await owner.keyboard.press("Tab")
    await expect(button("Добавить назначение")).toBeFocused()
    await button("Добавить назначение").press("Enter")
    await expect(button("Сохранить")).toBeDisabled()
    await choose("Отдел","Первый отдел")
    await expect(button("Сохранить")).toBeEnabled()
    await add(undefined,"Менеджер")
    await add("Первый отдел","Наставник")
    await add("Первый отдел","Менеджер")
    await add("Первый отдел","Менеджер")
    await expect(panel.getByText("Такое назначение уже есть.")).toBeVisible()
    const disabledSave = button("Сохранить")
    await expect(disabledSave).toBeDisabled()
    // A real pointer click hits the container behind a disabled button.
    const box = await disabledSave.boundingBox()
    if (!box) throw new Error("Не видна кнопка сохранения")
    await owner.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(panel.getByText("Такое назначение уже есть.")).toBeVisible()
    await expect(panel.getByRole("combobox",{name:"Отдел"})).toContainText("Первый отдел")
    await expect(panel.getByRole("combobox",{name:"Должность"})).toContainText("Менеджер")
    await expect(disabledSave).toBeDisabled()
    await button("Отменить добавление").click()
    await save()
    const assignments=(await read()).assignments
    expect(assignments).toHaveLength(4)
    const groups = owner.getByRole("region", { name: "Назначения и роли" }).locator("dl")
    await expect(groups).toHaveCount(4)
    await expect(groups.locator("dd")).toHaveCount(8)
    expect(await groups.evaluateAll(nodes => {
      const [first, second] = nodes.map(node => node.getBoundingClientRect())
      const starts = nodes.flatMap(node => Array.from(node.querySelectorAll("dd"), el => el.getBoundingClientRect().left))
      return new Set(starts).size === 1 && second.top - first.bottom === 12
    })).toBe(true)
    expect((await rights())[0].sources.length).toBeGreaterThan(1)
    await patch({remove:[assignments[0].id],add:[{departmentId:foreign.id}]},404)
    await patch({role:"admin",add:[{positionId:job.id}]},409)
    expect((await read()).role).toBe("user")
    await patch({periodId:randomUUID(),remove:[assignments[0].id]},409)
    expect((await read()).assignments).toEqual(assignments)
    await open()
    await panel.evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished))
    })
    const geometry = (selector: string) => panel.locator(selector).evaluateAll(nodes =>
      nodes.slice(0, 2).map(node => {
        const { top, height, left } = node.getBoundingClientRect()
        return { top, height, left }
      }))
    const beforeEdit = await geometry("dl dd")
    await button("Изменить назначение").click()
    await expect(button("Готово")).toHaveCount(0)
    expect(await geometry("label:not(:text-is('Роль:')) + button")).toEqual(beforeEdit)
    await expect(panel.locator("dl")).toHaveCount(3)
    await expect(panel.getByRole("combobox",{name:"Отдел"})).toBeFocused()
    await panel.screenshot({path:test.info().outputPath("edit.png"),animations:"disabled"})
    await panel.getByRole("heading",{name:"Назначения",exact:true}).click()
    await button("Снять назначение").click()
    await expect(panel.getByRole("note")).toContainText("могут сохраниться")
    await button("Отменить снятие назначения").click()
    await expect(button("Сохранить")).toBeDisabled()
    await owner.setViewportSize({width:390,height:844})
    await owner.evaluate(()=>localStorage.setItem("neiroot-theme","dark"))
    await owner.reload()
    await open()
    await button("Снять назначение").click()
    await panel.screenshot({path:test.info().outputPath("remove.png"),animations:"disabled"})
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().width<=innerWidth)).toBe(true)
    await save()
    expect(await rights()).toHaveLength(1)
    await open()
    for(let i=0;i<3;i++)await button("Снять назначение").click()
    await expect(panel.getByRole("note")).toContainText("Выбранная роль сохранится")
    await save()
    expect(await rights()).toHaveLength(0)
    expect(await read()).toMatchObject({assignments:[],period:{id:periodId,state:"open"},role:"user"})
    await patch({add:[{departmentId:first.id},{positionId:job.id}]})
    expect((await rights())[0].sources).toHaveLength(2)
    const pair=(await read()).assignments
    await patch({remove:[pair[0].id]})
    expect((await rights())[0].sources).toHaveLength(1)
    await patch({remove:[pair[1].id]})
    expect(await rights()).toHaveLength(0)
    const key=randomUUID()
    await patch({add:[{departmentId:second.id}]},204,owner,key)
    await patch({add:[{departmentId:second.id}]},204,owner,key)
    const direct=(await read()).assignments
    expect(direct).toHaveLength(1)
    await owner.reload()
    await open()
    await button("Изменить назначение").click()
    await choose("Отдел","Без отдела")
    await choose("Должность","Наставник")
    await expect(button("Сохранить")).toBeEnabled()
    await panel.getByRole("heading",{name:"Назначения",exact:true}).click()
    await owner.keyboard.press("Escape")
    await owner.getByRole("button",{name:"Продолжить",exact:true}).click()
    await expect(panel.getByText("Назначение будет изменено")).toBeVisible()
    await save()
    await owner.reload()
    await expect(owner.getByText("Наставник",{exact:true})).toBeVisible()
    expect((await read()).assignments).toMatchObject([{position:{id:other.id}}])
    expect((await (await request(owner,"GET",path+"/assignments")).json()).items).toHaveLength(1)
    const replacement=(await read()).assignments[0]
    await patch({remove:[direct[0].id]},409)
    expect((await read()).assignments).toEqual([replacement])
    const operator=person("Руководитель")
    const operatorId=(await create(owner,aPath+"/employees",{...operator,role:"user",mode:"password",password})).employee.id
    const operatorPath=aPath+"/employees/"+operatorId
    const operatorPeriod=(await (await request(owner,"GET",operatorPath)).json()).places[0].period.id
    await policy("departments",second.id,["assign_branch"])
    const operatorBody={periodId:operatorPeriod,add:[{departmentId:second.id}]}
    expect((await request(owner,"PATCH",operatorPath+"/assignments",operatorBody,randomUUID())).status()).toBe(204)
    const worker=await pageFor()
    await worker.goto(base+"/")
    await worker.locator("#username").fill(operator.email)
    await worker.locator("#password").fill(password)
    await worker.locator("#kc-login").click()
    await namePersonalEcosystem(worker,"Кабинет руководителя")
    await worker.goto(base+employeesPath+"/"+operatorId)
    await expect(worker.getByRole("heading",{name:"Тест Руководитель"})).toBeVisible()
    await expect(worker.getByRole("region",{name:"Назначения и роли"}).getByRole("button",{name:/^Изменить (роль и )?назначения в «Мастерская А»/})).toHaveCount(0)
    expect((await request(worker,"PATCH",operatorPath+"/assignments",{periodId:operatorPeriod,add:[{departmentId:second.id,positionId:job.id}]},randomUUID())).status()).toBe(403)
    await patch({add:[{departmentId:first.id}]},403,worker)
    await patch({add:[{departmentId:second.id,positionId:job.id}]},403,worker)
    await patch({add:[{positionId:other.id}]},403,worker)
    await patch({replace:[{assignmentId:replacement.id,target:{departmentId:second.id}}]},403,worker)
    expect((await read()).assignments).toEqual([replacement])
    const child=await create(owner,aPath+"/departments",{name:"Подотдел",parentId:second.id})
    await patch({role:"admin",add:[{departmentId:child.id}]},403,worker)
    expect((await read()).role).toBe("user")
    await patch({add:[{departmentId:child.id}]},204,worker)
    const before=(await read()).assignments
    expect(before).toHaveLength(2)
    await worker.goto(base+employeesPath+"/"+employee.id)
    const region=worker.getByRole("region",{name:"Назначения и роли"})
    await region.getByRole("button", { name: "История работы в «Мастерская А»" }).click()
    const historyPanel = worker.getByRole("dialog", { name: "История работы" })
    const period = historyPanel.getByRole("button", { name: /Назначения в доступных отделах/ }).first()
    await expect(period).toHaveAttribute("aria-expanded", "false")
    await period.press("Enter")
    await expect(historyPanel.getByText("Подотдел", { exact: true })).toBeVisible()
    await expect(historyPanel.getByText(/Первый отдел/)).toHaveCount(0)
    await worker.keyboard.press("Escape")
    await expect(historyPanel).toBeHidden()
    await region.getByRole("button",{name:/^Изменить (роль и )?назначения в «Мастерская А»/}).click()
    const narrow=worker.getByRole("dialog",{name:/^(Роль и назначения|Назначения)$/})
    await expect(narrow.getByRole("combobox",{name:/Роль/})).toHaveCount(0)
    await expect(narrow.getByRole("button",{name:"Снять назначение"})).toHaveCount(1)
    await narrow.getByRole("button",{name:"Снять назначение"}).click()
    await policy("departments",second.id,[])
    const refusal=worker.waitForResponse(r=>r.request().method()==="PATCH" && r.url().endsWith("/assignments"))
    await narrow.getByRole("button",{name:"Сохранить"}).click()
    expect((await refusal).status()).toBe(403)
    await expect(narrow).toBeVisible()
    expect((await read()).assignments).toEqual(before)
  } finally { await Promise.all(contexts.map(context=>context.close())) }
});

test("dismissal requires a fresh selection and closes only the chosen workplace", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(100_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет увольнения");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Север" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Вектор" });
    const employees = "/api/v2/enterprises/" + a.id + "/employees";
    const account = person("Елена");
    const { employee } = await create(owner, employees, { ...account, role: "user", mode: "password", password });
    const path = employees + "/" + employee.id;
    const added = await create(owner, path + "/assignment-operations", {
      sourceDepartmentId: "", targetEnterpriseId: b.id, targetDepartmentId: null, keepSource: true,
    });
    expect(added.state).toBe("completed");
    const card = async () => (await (await request(owner, "GET", path)).json()).places;
    const actions = owner.getByRole("button", { name: "Действия", exact: true });
    const panel = owner.getByRole("dialog", { name: "Уволить сотрудника" });
    const confirm = panel.getByRole("button", { name: "Уволить", exact: true });
    const open = async (count: number) => {
      await actions.click();
      const item = owner.getByRole("menuitem", { name: /^Уволить/ });
      await expect(item).toHaveAttribute("data-variant", "destructive");
      await item.click();
      await expect(panel.getByRole("radio")).toHaveCount(count);
      await expect(panel.getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(confirm).toBeDisabled();
    };
    const dismiss = async (name: string) => {
      await panel.getByRole("radio", { name }).press("Space");
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect(panel).toBeHidden();
      if (name === "Север") await expect(owner.getByText("Работа на предприятии «Север» завершена.")).toBeVisible();
    };
    await owner.goto(base + "/ecosystem/businesses/" + a.id + "/employees/" + employee.id);
    await open(2);
    await panel.getByText("Север", { exact: true }).click();
    await panel.getByRole("button", { name: "Отмена" }).click();
    await open(2);
    const dismissalResponse = owner.waitForResponse(response => response.url().endsWith("/dismissals"));
    await dismiss("Север");
    const operation = await (await dismissalResponse).json();
    expect(operation.state).toBe("completed");
    const cancelPath = (enterprise: string) =>
      "/api/v2/enterprises/" + enterprise + "/employee-operations/" + operation.operationId + "/cancel";
    // An owner of both enterprises cannot address the operation through another tenant
    // or reopen an already closed period by submitting a new decision.
    expect((await request(owner, "POST", cancelPath(b.id), { version: operation.version }, randomUUID())).status()).toBe(404);
    expect((await request(owner, "POST", cancelPath(a.id), { version: operation.version }, randomUUID())).status()).toBe(409);
    await expect(owner.getByRole("button", { name: "Рассмотреть запрос" })).toHaveCount(0);
    const personalData = owner.getByRole("region", { name: "Личные данные" });
    await expect(personalData).toContainText(account.email);
    const phone = new RegExp(account.phone.slice(1).split("").join("\\D*"));
    await expect(personalData).toContainText(phone);
    expect(await card()).toEqual(expect.arrayContaining([
      expect.objectContaining({ enterpriseId: a.id, displayStatus: "dismissed" }),
      expect.objectContaining({ enterpriseId: b.id, allowedActions: expect.arrayContaining(["dismiss"]) }),
    ]));
    await owner.setViewportSize({ width: 390, height: 640 });
    await open(1);
    await dismiss("Вектор");
    const finished = owner.getByText("Работа завершена", { exact: true });
    await expect(finished).toBeVisible();
    await expect(personalData).toHaveCount(0);
    await expect(owner.getByRole("heading", { name: "Тест Елена" })).toBeVisible();
    await expect(actions).toBeVisible();
    await owner.locator("summary").filter({ hasText: "Прежние места работы" }).click();
    await expect(owner.getByRole("button", { name: /История работы в/ })).toHaveCount(2);
    await owner.getByRole("button", { name: /К началу списка/ }).click();
    await expect(owner.getByRole("button", { name: /История работы в/ })).toHaveCount(0);
    const previous = (await card()).find((place: { enterpriseId: string }) => place.enterpriseId === a.id);
    await actions.click();
    await expect(owner.getByRole("menuitem", { name: /^Уволить/ })).toHaveCount(0);
    await owner.getByRole("menuitem", { name: /^Принять повторно/ }).click();
    const rehire = owner.getByRole("dialog", { name: "Принять повторно" });
    const accept = rehire.getByRole("button", { name: "Принять повторно", exact: true });
    await expect(accept).toBeDisabled();
    await rehire.getByRole("radio", { name: "Север" }).press("Space");
    await rehire.getByRole("button", { name: "Добавить назначение" }).press("Enter");
    await expect(rehire.getByRole("combobox").first()).toBeFocused();
    await expect(accept).toBeEnabled();
    const saved = owner.waitForResponse(response => response.url().endsWith("/rehire"));
    await accept.click();
    const response = await saved;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).toEqual({ previousPeriodId: previous.period.id, placements: [] });
    expect((await response.json()).invitationUrl).toBeUndefined();
    await expect(rehire).toBeHidden();
    const history = await (await request(owner, "GET", path + "/history")).json();
    expect(history.total).toBe(2);
    expect(history.items[0].period.state).toBe("open");
    expect(history.items[0].assignments).toEqual([]);
    expect(history.items[1].period.id).toBe(previous.period.id);
    expect(await card()).toEqual(expect.arrayContaining([
      expect.objectContaining({ enterpriseId: a.id, role: "user", employeeId: employee.id }),
      expect.objectContaining({ enterpriseId: b.id, displayStatus: "dismissed" }),
    ]));
    await expect(personalData).toContainText(account.email);
    await expect(personalData).toContainText(phone);
    await expect(finished).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("manual work access applies to one open period and checks the current actor", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(100_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет доступа");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Север" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Вектор" });
    const employees = "/api/v2/enterprises/" + a.id + "/employees";
    const add = async (name: string, role: string) => {
      const account = person(name);
      const { employee } = await create(owner, employees, { ...account, role, mode: "password", password });
      const page = await pageFor();
      await page.goto(base + "/");
      await page.locator("#username").fill(account.email);
      await page.locator("#password").fill(password);
      await page.locator("#kc-login").click();
      await namePersonalEcosystem(page, "Кабинет " + name);
      await expect(page).toHaveURL(base + "/ecosystem/structure");
      return { page, id: employee.id, path: employees + "/" + employee.id };
    };
    const worker = await add("Ирина", "user");
    const admin = await add("Иван", "admin");
    await create(owner, worker.path + "/assignment-operations", {
      sourceDepartmentId: "", targetEnterpriseId: b.id, targetDepartmentId: null, keepSource: true,
    });
    const place = async (path: string) => (await (await request(owner, "GET", path)).json()).places
      .find((item: { enterpriseId: string }) => item.enterpriseId === a.id);
    const before = await place(worker.path);
    const command = (item: typeof before, action: string) => ({ periodId: item.period.id, version: item.workAccessVersion, action });
    const pause = command(before, "suspend");
    const url = worker.path + "/work-access";
    const adminUrl = admin.path + "/work-access";
    const pauseAdmin = command(await place(admin.path), "suspend");
    expect((await request(admin.page, "POST", adminUrl, pauseAdmin)).status()).toBe(403);
    expect((await request(worker.page, "POST", url, pause)).status()).toBe(403);
    expect((await request(owner, "POST", url, pauseAdmin)).status()).toBe(409);
    await owner.goto(base + "/ecosystem/businesses/" + a.id + "/employees/" + worker.id);
    const feedPath = "/api/v2/me/notifications";
    const feed = async (viewer: Page) => (await request(viewer, "GET", feedPath)).json();
    await worker.page.goto(base + "/ecosystem/businesses/" + a.id + "/employees/" + worker.id);
    await expect(worker.page.getByRole("heading", { name: "Тест Ирина" })).toBeVisible();
    const panel = owner.getByRole("dialog", { name: "Управление рабочим доступом" });
    await owner.getByRole("button", { name: "Действия", exact: true }).click();
    await owner.getByRole("menuitem", { name: /^Управлять доступом/ }).click();
    await expect(panel.getByRole("radio")).toHaveCount(2);
    await expect(panel.getByRole("button", { name: "Подтвердить" })).toBeDisabled();
    await panel.getByRole("radio", { name: /Север/ }).press("Space");
    await panel.getByRole("button", { name: "Приостановить", exact: true }).click();
    await expect(panel).toBeHidden();
    const held = await place(worker.path);
    expect(held).toMatchObject({ workAccessSuspended: true, role: before.role, period: before.period, assignments: before.assignments });
    expect(held.suspensionReason).toBeUndefined();
    await expect(worker.page.getByRole("heading", { name: "Рабочий доступ приостановлен" })).toBeVisible({ timeout: 16_000 });
    await expect(worker.page.getByText("За разъяснениями обратитесь к представителю предприятия «Север».")).toBeVisible();
    await worker.page.getByRole("link", { name: "Уведомления", exact: true }).click();
    await expect(worker.page.getByRole("heading", { name: "История уведомлений" })).toBeVisible();
    const historyFeed = await feed(worker.page);
    expect(historyFeed.requests).toEqual([]);
    expect(historyFeed.history).toHaveLength(1);
    expect(historyFeed.history[0]).toMatchObject({ kind: "suspended", enterpriseId: a.id, unread: true });
    expect(historyFeed.history[0].employeeId).toBeUndefined();
    await worker.page.getByRole("button", { name: "Отметить все как прочитанные" }).click();
    await expect(worker.page.locator("[data-notification-count]")).toHaveCount(0);
    await worker.page.reload();
    await expect(worker.page.getByRole("heading", { name: "Рабочий доступ приостановлен" })).toBeVisible();
    expect((await feed(worker.page)).history[0].unread).toBe(false);
    expect((await feed(owner)).history[0].unread).toBe(true);
    expect((await request(worker.page, "GET", employees + "/access")).status()).toBe(403);
    expect((await request(worker.page, "GET", "/api/v2/enterprises/" + b.id + "/employees/access")).status()).toBe(200);
    const history = await request(worker.page, "GET", "/api/v2/me/employment-history");
    expect(history.status()).toBe(200);
    expect(await history.text()).toContain(before.period.id);
    expect((await request(admin.page, "POST", url, command(held, "resume"))).status()).toBe(200);
    expect((await request(worker.page, "GET", employees + "/access")).status()).toBe(200);
    expect((await request(owner, "POST", url, pause)).status()).toBe(409);
    expect((await request(owner, "POST", adminUrl, pauseAdmin)).status()).toBe(200);
    expect((await request(admin.page, "POST", url, command(await place(worker.path), "suspend"))).status()).toBe(403);
    expect((await request(owner, "POST", adminUrl, command(await place(admin.path), "resume"))).status()).toBe(200);
    const current = await place(worker.path);
    await create(admin.page, url, command(current, "suspend"));
    const old = await place(worker.path);
    await create(owner, worker.path + "/dismissals", { periodId: old.period.id });
    expect((await feed(worker.page)).history[0]).toMatchObject({ kind: "dismissed", enterpriseId: a.id });
    await create(owner, worker.path + "/rehire", { previousPeriodId: old.period.id, placements: [] });
    expect((await feed(worker.page)).history[0]).toMatchObject({ kind: "rehired", unread: true });
    const rehired = await place(worker.path);
    expect(rehired.period.id).not.toBe(old.period.id);
    expect(rehired.workAccessSuspended).toBe(false);
    expect((await request(owner, "POST", url, command(old, "resume"))).status()).toBe(409);
    expect((await request(worker.page, "GET", employees + "/access")).status()).toBe(200);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("enterprise archive restores previous or basic access only in the selected enterprise", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(100_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет архива");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Север" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Вектор" });
    const root = "/api/v2/enterprises/" + a.id;
    const department = await create(owner, root + "/departments", { name: "Продажи" });
    const account = person("Мария");
    const { employee } = await create(owner, root + "/employees", { ...account, role: "admin", mode: "password", password });
    const path = root + "/employees/" + employee.id;
    const worker = await pageFor();
    await worker.goto(base + "/");
    await worker.locator("#username").fill(account.email);
    await worker.locator("#password").fill(password);
    await worker.locator("#kc-login").click();
    await namePersonalEcosystem(worker, "Кабинет Марии");
    await expect(worker).toHaveURL(base + "/ecosystem/structure");
    await create(owner, path + "/assignment-operations", {
      sourceDepartmentId: "", targetEnterpriseId: b.id, targetDepartmentId: null, keepSource: true,
    });
    const read = async () => (await (await request(owner, "GET", path)).json()).places
      .find((place: { enterpriseId: string }) => place.enterpriseId === a.id);
    const periodId = (await read()).period.id;
    const patch = await request(owner, "PATCH", path + "/assignments",
      { periodId, add: [{ departmentId: department.id }] }, randomUUID());
    expect(patch.status(), await patch.text()).toBe(204);
    const before = await read();
    expect(before.assignments).toHaveLength(1);
    expect(before.role).toBe("admin");
    await owner.goto(base + "/ecosystem/businesses/" + a.id);
    const button = (name: string) => owner.getByRole("button", { name, exact: true });
    const archive = owner.getByRole("alertdialog");
    const restore = owner.getByRole("dialog", { name: /Восстановить предприятие/ });
    const confirm = restore.getByRole("button", { name: "Восстановить", exact: true });
    await worker.goto(base + "/ecosystem/businesses/" + a.id + "/employees/" + employee.id);
    const heading = worker.getByRole("heading", { name: "Тест Мария" });
    await expect(heading).toBeVisible();
    for (const [index, mode] of ["resume", "basic", "resume"].entries()) {
      if (index === 1) {
        await owner.setViewportSize({ width: 390, height: 700 });
        await button("Включить тёмную тему").click();
      }
      await button("В архив").press("Enter");
      await expect(archive.getByRole("button", { name: "Отмена" })).toBeFocused();
      await archive.screenshot({ path: test.info().outputPath("archive-" + index + ".png"), animations: "disabled" });
      await button("Архивировать").click();
      await expect(owner.getByText("В архиве · Только просмотр")).toBeVisible();
      if (!index) await expect(heading).toBeHidden({ timeout: 15_000 });
      expect([403, 404, 409]).toContain((await request(worker, "GET", path)).status());
      const history = await request(worker, "GET", "/api/v2/me/employment-history");
      expect(history.status()).toBe(200);
      expect(await history.text()).toContain(periodId);
      expect((await request(owner, "GET", path)).ok()).toBe(true);
      expect((await request(owner, "PATCH", root, { name: "Изменение в архиве" })).ok()).toBe(false);
      expect((await request(worker, "GET", "/api/v2/enterprises/" + b.id + "/employees/access")).ok()).toBe(true);
      expect([403, 404]).toContain((await request(worker, "POST", root + "/restore-preview")).status());
      const preview = await create(owner, root + "/restore-preview", undefined);
      expect((await request(owner, "POST", root + "/restore", { version: preview.version }, randomUUID())).status()).toBe(422);
      expect((await request(owner, "POST", root + "/restore", { mode: "basic", version: preview.version + 1 }, randomUUID())).status()).toBe(409);
      await button("Восстановить").click();
      await restore.getByRole("radio").first().click();
      await owner.keyboard.press("Escape");
      await expect(restore).toBeHidden();
      await button("Восстановить").click();
      await expect(restore.getByRole("radio")).toHaveCount(2);
      await expect(restore.getByRole("radio", { checked: true })).toHaveCount(0);
      await expect(confirm).toBeDisabled();
      await restore.getByRole("radio", { name: mode === "resume" ? "С прежними полномочиями" : "С базовым доступом" }).press("Space");
      await expect(confirm).toBeEnabled();
      await restore.screenshot({ path: test.info().outputPath("restore-" + index + ".png"), animations: "disabled" });
      await confirm.click();
      await expect(restore).toBeHidden();
      await expect(button("В архив")).toBeVisible();
      expect(await read()).toMatchObject({ role: index ? "user" : "admin", period: { id: periodId, state: "open" },
        assignments: index ? [] : before.assignments });
      expect((await request(worker, "GET", root + "/employees/access")).ok()).toBe(true);
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("department archive previews merged assignments and clears only the restored branch", async ({ browser, baseURL }, info) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(100_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет отделов");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const company = await create(owner, "/api/v2/enterprises", { name: "Филиал" });
    const root = "/api/v2/enterprises/" + company.id;
    const departments = root + "/departments";
    const sales = await create(owner, departments, { name: "Продажи" });
    const child = await create(owner, departments, { name: "Опт", parentId: sales.id });
    const separate = await create(owner, departments, { name: "Розница", parentId: sales.id });
    const job = await create(owner, root + "/positions", { name: "Координатор" });
    const account = person("Анна");
    const { employee } = await create(owner, root + "/employees", {
      ...account, role: "user", mode: "password", password,
    });
    const path = root + "/employees/" + employee.id;
    const read = async () => (await (await request(owner, "GET", path)).json()).places[0];
    const periodId = (await read()).period.id;
    const patch = await request(owner, "PATCH", path + "/assignments", {
      periodId, add: [{ departmentId: sales.id }, { departmentId: sales.id, positionId: job.id },
        { departmentId: child.id }, { departmentId: separate.id }],
    }, randomUUID());
    expect(patch.status(), await patch.text()).toBe(204);
    const policy = departments + "/" + sales.id + "/permissions";
    const { version } = await (await request(owner, "GET", policy)).json();
    expect((await request(owner, "PUT", policy, { permissions: ["hire"], previewVersion: version }, randomUUID())).ok()).toBe(true);
    const canHire = async () => (await (await request(owner, "GET", path + "/permissions")).json())
      .some((right: {action:string}) => right.action === "hire");
    expect(await canHire()).toBe(true);
    const worker = await pageFor();
    await worker.goto(base + "/");
    await worker.locator("#username").fill(account.email);
    await worker.locator("#password").fill(password);
    await worker.locator("#kc-login").click();
    await namePersonalEcosystem(worker, "Кабинет Анны");
    await expect(worker).toHaveURL(base + "/ecosystem/structure");
    const salesURL = departments + "/" + sales.id;
    expect((await request(worker, "POST", salesURL + "/archive")).status()).toBe(403);
    const archive = async (target: string) => {
      const result = await request(owner, "POST", target + "/archive", undefined, randomUUID());
      expect(result.ok(), await result.text()).toBe(true);
    };
    await archive(departments + "/" + separate.id);
    await owner.goto(base + "/ecosystem/businesses/" + company.id);
    const filter = async (name: string) => {
      await owner.getByRole("combobox", { name: "Состояние" }).click();
      await owner.getByRole("option", { name, exact: true }).click();
    };
    const dialog = owner.getByRole("dialog", { name: "Восстановить отдел" });
    const confirm = dialog.getByRole("button", { name: "Восстановить", exact: true });
    const show = async () => {
      await owner.getByRole("button", { name: "Восстановить отдел Продажи" }).click();
      await expect(dialog.getByRole("radio")).toHaveCount(2);
      await expect(confirm).toBeDisabled();
    };
    const archiveSales = async () => {
      await owner.getByRole("button", { name: "Действия отдела Продажи" }).click();
      await owner.getByRole("menuitem", { name: "В архив", exact: true }).click();
      const alert = owner.getByRole("alertdialog");
      await expect(alert.getByRole("button", { name: "Отмена" })).toBeFocused();
      await alert.screenshot({path: info.outputPath("archive.png"), animations:"disabled"});
      await alert.getByRole("button", { name: "Архивировать" }).click();
      await expect(alert).toBeHidden();
      await filter("Архив");
      await show();
    };
    await archiveSales();
    expect(await canHire()).toBe(false);
    expect((await request(worker, "POST", salesURL + "/restore-preview")).status()).toBe(403);
    const initial = await create(owner, salesURL + "/restore-preview", undefined);
    expect((await request(worker, "POST", salesURL + "/restore", {
      mode: "resume", version: initial.version, name: "Продажи",
    }, randomUUID())).status()).toBe(403);
    await expect(dialog.getByText(/Назначений к восстановлению — 3/)).toBeVisible();
    await dialog.getByRole("radio", { name: "С назначениями" }).press("Space");
    await archive(root + "/positions/" + job.id);
    await confirm.click();
    await expect(dialog.getByText(/Назначений после объединения — 2 из 3/)).toBeVisible();
    await expect(confirm).toBeDisabled();
    await expect(dialog.getByRole("radio", {checked:true})).toHaveCount(0);
    await owner.keyboard.press("Escape");
    await show();
    await dialog.getByRole("radio", { name: "С назначениями" }).click();
    await dialog.screenshot({path: info.outputPath("merge.png"), animations:"disabled"});
    await confirm.click();
    await expect(dialog).toBeHidden();
    const status = async (id: string) => (await (await request(owner,"GET",departments+"?status=all")).json()).items
      .find((item: {id:string}) => item.id === id).effectiveArchived;
    expect(await status(child.id)).toBe(false);
    expect(await status(separate.id)).toBe(true);
    expect(await canHire()).toBe(true);
    const restored = await read();
    expect(restored.assignments.filter((a: {department?:{id:string}}) => a.department?.id === sales.id)).toHaveLength(1);
    await filter("Действующие");
    await owner.setViewportSize({width:390,height:700});
    await owner.getByRole("button",{name:"Включить тёмную тему"}).click();
    await archiveSales();
    await dialog.getByRole("radio", { name: "Без назначений" }).click();
    await dialog.getByLabel("Наименование").fill("Сбыт");
    await dialog.screenshot({path: info.outputPath("clear.png"), animations:"disabled"});
    await confirm.click();
    await expect(dialog).toBeHidden();
    await filter("Действующие");
    await expect(owner.getByText("Сбыт", {exact:true})).toBeVisible();
    expect(await canHire()).toBe(false);
    const cleared = await read();
    expect(cleared).toMatchObject({role:"user",period:{id:periodId,state:"open"}});
    expect(cleared.assignments.every((a: {department?:{id:string}}) => a.department?.id === separate.id)).toBe(true);
    const preview = await create(owner, departments + "/" + separate.id + "/restore-preview", undefined);
    expect(preview.departmentRestore.assignments).toBe(1);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
