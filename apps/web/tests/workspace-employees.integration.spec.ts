import { execFileSync } from "node:child_process";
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

async function joinInvited(page: Page, base: string, url: string, account: ReturnType<typeof person>, count = 1, readGroup?: () => Promise<void>) {
  await page.goto(url);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirmPassword"]').fill(password);
  await page.getByRole("button", { name: "Создать аккаунт", exact: true }).click();
  await expect.poll(async () => (await page.locator("#username").inputValue()).replace(/[ ()-]/g, "")).toBe(account.phone);
  await page.locator("#password").fill(password);
  await page.locator("#kc-login").click();
  await page.getByRole("textbox", { name: "Название моей экосистемы" }).fill("Кабинет сотрудника");
  await page.getByRole("button", { name: count === 1 ? "Сохранить и принять приглашение" : "Сохранить и открыть приглашения" }).click();
  await expect(page).toHaveURL(base + "/ecosystem/structure");
  if (count > 1) {
    const accept = page.getByRole("button", { name: "Принять", exact: true });
    for (let remaining = count; remaining > 0; remaining--) {
      await expect(accept).toHaveCount(remaining);
      const decision = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/accept"));
      const reads = readGroup && page.waitForRequest(r => r.method() === "POST" && r.url().endsWith("/accept")).then(readGroup);
      await accept.first().click();
      const [response] = await Promise.all([decision, reads]);
      expect(response.ok(), "Accept invitation while reading group").toBe(true);
    }
    await expect(accept).toHaveCount(0);
  }
}

function employeeRequests(base: string) {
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
    expect(response.ok(), String(response.status())).toBe(true);
    return response.json();
  };
  return {request, create};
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
  const {request, create} = employeeRequests(base);

  return { base, contexts, pageFor, request, create };
}

test("employees join an isolated enterprise by invitation with new and existing accounts", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(230_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Иван"), base + "/");
    const ownerName = owner.getByRole("textbox", { name: "Название экосистемы" });
    await expect(ownerName).toHaveAttribute("placeholder", "Например, Экосистема Ивана");
    await ownerName.press("Tab");
    await expect(ownerName).not.toBeFocused();
    await expect(ownerName).toHaveValue("");
    await expect(owner.getByRole("button", { name: "Сохранить", exact: true })).toBeDisabled();
    await namePersonalEcosystem(owner, "Моя экосистема");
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
    await expect(owner.getByRole("button", { name: "Назначить себя" })).toHaveCount(0);
    await owner.reload();
    await expect(owner.getByText("Всего сотрудников: 1")).toBeVisible();
    await expect(owner.getByRole("button", { name: "Назначить себя" })).toHaveCount(0);
    const own = (await (await request(owner, "GET", aPath + "/employees/access")).json()).employeeId;
    await owner.getByRole("link", { name: "Тест Иван", exact: true }).click();
    const ownerAssignments = owner.getByRole("region", { name: "Назначения и роли" });
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByText("Без отдела и должности", { exact: true })).toBeVisible();
    await owner.getByRole("link", { name: "Список сотрудников", exact: true }).click();
    await expect(owner).toHaveURL(base + employeesPath);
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
    const regular = person("Алексей");
    const payload = { ...regular, role: "user", mode: "invite" };
    for (const [invalid, status] of [
      [{mode:"password", password}, 400], [{mode:"password"}, 422], [{password}, 400],
    ] as const) {
      const rejected = await request(owner, "POST", aPath + "/employees", {...payload, ...invalid}, randomUUID());
      expect(rejected.status()).toBe(status);
    }
    const key = randomUUID();
    const created = await create(owner, aPath + "/employees", payload, key);
    expect(created.employee.accessState).toBe("pending");
    expect((await create(owner, aPath + "/employees", payload, key)).employee.id).toBe(created.employee.id);
    expect((await request(owner, "POST", aPath + "/employees", { ...payload, role: "admin" }, key)).status()).toBe(409);

    const invitee = person("Приглашение");
    await owner.goto(base + employeesPath);
    await owner.getByRole("link", { name: "Добавить сотрудника", exact: true }).click();
    await owner.locator("#lastName").fill(invitee.lastName);
    await owner.locator("#firstName").fill(invitee.firstName);
    await owner.locator("#phone").fill(invitee.phone);
    await owner.locator("#email").fill(invitee.email);
    const invitationResponse = owner.waitForResponse(response =>
      new URL(response.url()).pathname === aPath + "/employees" && response.request().method() === "POST");
    await owner.getByRole("button", { name: "Создать приглашение", exact: true }).click();
    const formResponse = await invitationResponse;
    expect(formResponse.status()).toBe(201);
    const invitation = await formResponse.json();
    await expect(owner.getByRole("heading", { name: "Приглашение создано" })).toBeVisible();
    await owner.getByRole("link", { name: "Карточка сотрудника", exact: true }).click();
    await expect(owner.getByRole("heading", { name: "Тест Приглашение", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByText("Без отдела и должности", { exact: true })).toBeVisible();
    const invitationPath = aPath + `/employees/${invitation.employee.id}/invitation`;
    const pending = await (await request(owner, "GET", aPath + "/employees/" + invitation.employee.id)).json();
    const expectedPeriod = pending.places.find((place:{enterpriseId:string})=>place.enterpriseId === a.id).period.id;
    const periodQuery = "?periodId=" + expectedPeriod;
    const refresh = await request(owner, "POST", invitationPath + "/refresh" + periodQuery, undefined, randomUUID());
    expect(refresh.status()).toBe(200);
    expect((await refresh.json()).invitationUrl).toBe(invitation.invitationUrl);
    const version = (await refresh.json()).version;
    expect(version).toBeTruthy();
    const seen = invitationPath + periodQuery + "&invitationVersion=" + encodeURIComponent(version);
    expect((await request(owner, "DELETE", invitationPath + periodQuery, undefined, randomUUID())).status()).toBe(409);
    expect((await request(owner, "DELETE", seen, undefined, randomUUID())).status()).toBe(204);
    const stale = await request(owner, "POST", seen, undefined, randomUUID());
    expect(stale.status()).toBe(409);
    expect((await stale.json()).code).toBe("invitation_changed");
    expect((await request(owner, "POST", invitationPath + "/refresh" + periodQuery, undefined, randomUUID())).status()).toBe(410);
    const issued = await create(owner, invitationPath + periodQuery + "&invitationVersion=revoked", undefined);
    expect(issued.version).not.toBe(version);
    expect((await request(owner, "DELETE", seen, undefined, randomUUID())).status()).toBe(409);
    expect(issued.invitationUrl).not.toBe(invitation.invitationUrl);
    const invitationUrl = new URL(issued.invitationUrl);
    const token = new URLSearchParams(invitationUrl.hash.slice(1)).get("token");
    expect((await request(owner, "POST", bPath + "/invitations/resolve", { token })).status()).toBe(404);

    const employee = await pageFor();
    await joinInvited(employee, base, created.invitationUrl, regular);
    await employee.getByRole("link", { name: "Мастерская А", exact: true }).click();
    await expect(employee).toHaveURL(base + employeesPath + "/" + created.employee.id);
    await expect(employee.getByRole("heading", { name: "Тест Алексей", exact: true })).toBeVisible();
    const visibleDirectory = await request(employee, "GET", aPath + "/employees");
    expect(visibleDirectory.status()).toBe(200);
    const colleague = (await visibleDirectory.json()).items.find((item:{id:string}) => item.id === own);
    expect(colleague).toBeDefined();
    for (const field of ["role","accessState","invitationState"]) expect(colleague).not.toHaveProperty(field);
    const colleagueCard = await request(employee, "GET", aPath + `/employees/${own}`);
    expect(colleagueCard.status()).toBe(200);
    for (const place of (await colleagueCard.json()).places) {
      for (const field of ["role","displayStatus","invitationState","connected"]) expect(place).not.toHaveProperty(field);
    }
    expect((await request(employee, "GET", aPath + "/employees?status=pending")).status()).toBe(403);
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
      expect((await request(employee, "GET", aPath + "/employees?status=pending")).status()).toBe(status);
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
    expect((await phone.inputValue()).replace(/[ ()-]/g, "")).toBe(invitee.phone);
    await expect(invited.getByRole("button", { name: "У меня уже есть аккаунт" })).toBeVisible();
    await expect(email).toHaveValue(invitee.email);
    await expect(invited.getByText("Роль в экосистеме")).toHaveCount(0);
    expect(await invited.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await invited.setViewportSize({ width: 1280, height: 900 });
    expect((await surname.boundingBox())?.y).toBe((await phone.boundingBox())?.y);
    await expect(invited.getByRole("button", { name: "Войти", exact: true })).toBeVisible();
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

    const corrected = { ...person("Вера"), lastName: "Исправленная фамилия" };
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
    await expect(invited.getByRole("heading", { name: "Аккаунт создан" })).toBeVisible();
    await expect(invited.getByRole("button", { name: "Войти и продолжить" })).toBeVisible();
    await expect(invited.locator("#password")).toBeFocused();
    expect((await invited.locator("#username").inputValue()).replace(/[ ()-]/g, "")).toBe(corrected.phone);
    await expect(invited.locator("#kc-registration")).toHaveCount(0);
    expect(invited.url()).not.toContain(corrected.phone.slice(1));
    expect((await request(invited, "POST", registerPath, registration)).status()).toBe(204);

    const employeePath = aPath + "/employees/" + invitation.employee.id;
    const ownerEmployee = async () => (await (await request(owner, "GET", employeePath)).json());
    expect(await ownerEmployee()).toMatchObject(invitee);
    await owner.goto(base + employeesPath + "/" + invitation.employee.id);
    await expect(owner.getByRole("heading", { name: "Тест Приглашение", exact: true })).toBeVisible();
    expect((await request(employee, "POST", aPath + "/invitations/accept", { token })).status()).toBe(403);
    // A failed login redirect must not trigger another registration.
    await invited.route("**/api/auth/login", route => route.abort(), { times: 1 });
    await invited.goto(invitationUrl.toString());
    await expect(invited.getByText("Не удалось открыть страницу входа.", { exact: false })).toBeVisible();
    await expect(invited.getByRole("button", { name: "Создать аккаунт" })).toHaveCount(0);
    const oauthStart = invited.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/auth/login" && response.status() === 200);
    await invited.getByRole("button", { name: "Повторить вход" }).press("Enter");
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
    await expect(invited.getByRole("heading", { name: "Вас приглашает «Мастерская А»" })).toBeVisible();
    const ecosystemName = invited.getByRole("textbox", { name: "Название моей экосистемы" });
    const saveAndAccept = invited.getByRole("button", { name: "Сохранить и принять приглашение" });
    await expect(ecosystemName).toHaveAttribute("placeholder", "Например, Экосистема Веры");
    await ecosystemName.press("Tab");
    await expect(ecosystemName).not.toBeFocused();
    await expect(ecosystemName).toHaveValue("");
    await expect(saveAndAccept).toBeDisabled();
    await ecosystemName.fill("Работа");
    await expect(saveAndAccept).toBeEnabled();
    await ecosystemName.clear();
    await expect(saveAndAccept).toBeDisabled();
    await ecosystemName.fill("Моя экосистема");
    await expect(invited.getByText("Вы вошли как " + corrected.lastName + " " + corrected.firstName, { exact: true })).toBeVisible();
    await expect(invited.getByText("Действует до", { exact: false })).toHaveCount(0);
    expect((await request(invited, "POST", aPath + "/invitations/accept", { token })).status()).toBe(403);
    await invited.reload();
    await expect(ecosystemName).toHaveValue("Моя экосистема");
    await saveAndAccept.click();
    await expect(invited).toHaveURL(base + "/ecosystem/structure");
    const ownerSpace = await (await request(owner, "GET", personal)).json();
    const invitedSpace = await (await request(invited, "GET", personal)).json();
    expect(ownerSpace.name).toBe("Моя экосистема");
    expect(invitedSpace.name).toBe(ownerSpace.name);
    expect(invitedSpace.id).not.toBe(ownerSpace.id);
    expect(invitedSpace.enterprises.map((item: { id: string }) => item.id)).not.toContain(b.id);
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
    const previousViewport = employee.viewportSize();
    await employee.setViewportSize({ width: 320, height: 640 });
    await employee.goto(existingInvitation.invitationUrl);
    await expect(employee.getByText("Войдите с email, указанным в приглашении.", { exact: true })).toBeVisible();
    await expect(employee.getByRole("button", { name: "Принять приглашение" })).toHaveCount(0);
    await expect(employee.getByRole("heading", { name: "Назовите личную экосистему" })).toHaveCount(0);
    await expect(employee.getByText("Приглашение в команду", { exact: true })).toHaveCSS("text-align", "center");
    await expect(employee.getByText(existingAccount.email, { exact: true })).toHaveCSS("display", "block");
    expect(await employee.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    if (previousViewport) await employee.setViewportSize(previousViewport);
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
    await expect(directory.getByRole("row", { name: /Тест Алексей/ })).toContainText("Мастерская А");
    await expect(directory.getByRole("row", { name: /Тест Существующий/ })).toContainText("Мастерская Б");
    await expect(owner.getByText("Всего сотрудников: 4")).toBeVisible();

    await owner.getByRole("link", { name: "Добавить сотрудника", exact: true }).click();
    await expect(owner.getByRole("combobox", {name: "Предприятие"})).toContainText("Выберите предприятие");
    await owner.getByRole("link", {name: "Отмена", exact: true}).click();
    await expect(owner).toHaveURL(base + "/ecosystem/employees");
    await expect(owner.getByText("Всего сотрудников: 4")).toBeVisible();
    const filter = owner.getByRole("combobox", { name: "Предприятие", exact: true });
    await filter.press("Space");
    await owner.getByRole("option", { name: "Мастерская Б", exact: true }).click();
    await expect(owner.getByText("Найдено сотрудников: 1 из 1")).toBeVisible();
    await expect(directory.getByRole("row", { name: /Тест Алексей/ })).toHaveCount(0);
    await expect(directory.getByRole("link", { name: "Тест Существующий", exact: true })).toHaveAttribute(
      "href", `/ecosystem/businesses/${b.id}/employees/${existingInvitation.employee.id}`);

    await filter.click();
    await owner.getByRole("option", { name: "Все предприятия", exact: true }).click();
    await owner.getByRole("textbox", { name: "Поиск сотрудников" }).fill("Алексей");
    await expect(owner.getByText("Найдено сотрудников: 1 из 4")).toBeVisible();
    await expect(directory.getByRole("row", { name: /Тест Алексей/ })).toContainText("Мастерская А");
    await expect(directory.getByRole("row", { name: /Тест Существующий/ })).toHaveCount(0);

    await invited.getByRole("link", { name: "Список сотрудников", exact: true }).click();
    await expect(invited.getByText("Мастерская А", { exact: true }).filter({ visible: true }).last()).toBeVisible();
    await expect(invited.getByText("Всего сотрудников: 3")).toBeVisible();
    await expect(invited.getByRole("link", { name: "Тест Алексей", exact: true })).toBeVisible();
    await expect(invited.getByRole("link", { name: "Добавить сотрудника", exact: true })).toHaveCount(0);

    const c = await create(owner, "/api/v2/enterprises", { name: "Мастерская без отделов" });
    const worker = await pageFor();
    await worker.goto(base + "/");
    await worker.locator("#username").fill(regular.email);
    await worker.locator("#password").fill(password);
    await worker.locator("#kc-login").click();
    await expect(worker.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();

    await owner.goto(base + employeesPath + "/" + created.employee.id);
    const dialog = owner.getByRole("dialog", { name: "Назначить" });
    const openAdd = async (target: string) => {
      await ownerAssignments.getByRole("button", { name: "Действия", exact: true }).click();
      await owner.getByRole("menuitem", { name: /^Назначить/ }).click();
      await dialog.getByRole("combobox", { name: "Предприятие", exact: true }).click();
      await owner.getByRole("option", { name: target, exact: true }).click();
    };
    const add = dialog.getByRole("button", { name: "Назначить", exact: true });
    const addWithoutDepartment = async (targetId: string, name: string) => {
      await openAdd(name);
      await expect(add).toBeEnabled();
      await expect(dialog.getByText("Без отдела и должности")).toBeVisible();
      const saved = owner.waitForResponse(response => new URL(response.url()).pathname ===
        assignmentsPath.replace(/\/assignments$/, "/assignment-operations"));
      await add.press("Enter");
      const operation = await saved;
      expect(operation.status()).toBe(200);
      expect(await operation.json()).toMatchObject({ state: "completed" });
      const operationKey = (await operation.request().allHeaders())["idempotency-key"];
      const replay = await request(owner, "POST", new URL(operation.url()).pathname, operation.request().postDataJSON(), operationKey);
      expect(replay.status()).toBe(200);
      expect(await replay.json()).toMatchObject({ state: "completed" });
      await expect(dialog.getByRole("textbox", { name: "Ссылка-приглашение" })).toHaveCount(0);
      const notice = ownerAssignments.getByRole("status").filter({hasText: "Назначение добавлено."});
      await expect(notice).toBeVisible();
      await expect(notice).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await notice.screenshot({path: test.info().outputPath("added-" + owner.viewportSize()?.width + ".png")});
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
    expect(await owner.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await owner.screenshot({ path: test.info().outputPath("assignments-mobile-dark.png"), fullPage: true, animations: "disabled" });

    await openAdd("Мастерская Б");
    await expect(add).toBeDisabled();
    await dialog.getByRole("button", { name: "Добавить назначение" }).click();
    await dialog.getByRole("combobox", { name: /Отдел/ }).click();
    await expect(owner.getByRole("option", { name: "Без отдела", exact: true })).toHaveCount(0);
    const departmentOption = owner.getByRole("option", { name: "Чужой отдел", exact: true });
    await departmentOption.click();
    await expect(departmentOption).toHaveCount(0);
    const draftDepartment = dialog.getByRole("combobox", { name: /Отдел/ });
    await draftDepartment.click();
    await expect(draftDepartment).toHaveAttribute("aria-expanded", "true");
    await expect(owner.getByRole("option", { name: "Без отдела", exact: true })).toBeVisible();
    await owner.keyboard.press("Escape");
    await expect(draftDepartment).toContainText("Чужой отдел");
    await add.click();
    await expect(ownerAssignments.getByText("Назначение добавлено.", { exact: true })).toBeVisible();
    await owner.keyboard.press("Escape");
    await owner.reload();
    await expect(ownerAssignments.getByText("Чужой отдел", { exact: true })).toBeVisible();
    await expect(ownerAssignments.getByText("Первый отдел", { exact: true })).toBeVisible();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская без отделов", exact: true })).toBeVisible();

    expect((await request(owner, "PATCH", employeePath + "/role", { role: "admin", periodId:expectedPeriod })).status()).toBe(204);
    const restrictedAssignments = await request(invited, "GET", assignmentsPath + "/other-enterprises");
    expect(restrictedAssignments.status()).toBe(200);
    expect(await restrictedAssignments.json()).toEqual({ items: [] });
    const forbiddenAssignment = await request(invited, "POST", assignmentsPath.replace(/\/assignments$/, "/assignment-operations"), {
      sourceDepartmentId: "", targetEnterpriseId: b.id, targetDepartmentId: foreign.id, keepSource: true,
    }, randomUUID());
    expect(forbiddenAssignment.status()).toBe(403);

    const multiple = person("Несколько предприятий");
    const multiBody = { ...multiple, role: "user", mode: "invite",
      additionalEmployments: [{enterpriseId:b.id, role:"user"}] };
    const multiKey = randomUUID();
    const multiCreated = await create(owner, aPath + "/employees", multiBody, multiKey);
    const multiRetry = await create(owner, aPath + "/employees", multiBody, multiKey);
    expect(multiRetry.employee.id).toBe(multiCreated.employee.id);
    expect((await request(owner, "POST", aPath + "/employees", { ...multiBody, additionalEmployments: [{enterpriseId:c.id,role:"user"}] }, multiKey)).status()).toBe(409);
    const batchInvite = await pageFor();
    await joinInvited(batchInvite, base, multiCreated.invitationUrl, multiple, 2);
    await owner.goto(base + "/ecosystem/businesses/" + a.id + "/employees/" + multiCreated.employee.id);
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская А", exact: true })).toBeVisible();
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская Б", exact: true })).toBeVisible();
    await openAdd("Мастерская без отделов");
    await expect(add).toBeEnabled();
    await add.press("Enter");
    await expect(ownerAssignments.getByText("Назначение добавлено.", { exact: true })).toBeVisible();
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
    const multiDirectory = await batchDirectory(owner);
    expect(multiDirectory.total).toBe(1);
    expect(multiDirectory.items[0].places).toEqual(expect.arrayContaining([
      expect.objectContaining({enterpriseId:a.id, employeeId:multiCreated.employee.id}),
    ]));
    expect(multiDirectory.items[0].enterprises).toEqual(expect.arrayContaining([
      { id: a.id, name: a.name }, { id: b.id, name: b.name }, { id: c.id, name: c.name },
    ]));
    expect((await batchDirectory(owner, b.id)).items[0].enterprises).toEqual([{ id: b.id, name: b.name }]);
    expect(await batchDirectory(invited, b.id)).toMatchObject({ items: [], total: 0 });

    await owner.goto(base + `/ecosystem/businesses/${b.id}/employees`);
    await owner.getByRole("link", { name: "Тест Несколько предприятий", exact: true }).click({ timeout: 10_000 });
    await expect(ownerAssignments.getByRole("link", { name: "Мастерская Б", exact: true })).toBeVisible();
    await batchInvite.reload();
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
    const {employee,invitationUrl}=await create(owner,aPath+"/employees",{...regular,role:"user",mode:"invite"})
    const singleRecipient = await pageFor()
    await joinInvited(singleRecipient,base,invitationUrl,regular)
    await singleRecipient.goto(invitationUrl)
    await expect(singleRecipient.getByRole("heading", { name: "Приглашение принято", exact: true })).toBeVisible()
    await expect(singleRecipient.getByRole("status")).toContainText("«Мастерская А»")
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
    const elena = {...person("Елена"),lastName:"Иванова"};
    const multi = await create(owner, aPath + "/employees", {
      ...elena, role:"user", mode:"invite", additionalEmployments:[{enterpriseId:b.id,role:"user"}],
    })
    const recipient = await pageFor()
    await joinInvited(recipient,base,multi.invitationUrl,elena,2)
    await recipient.goto(multi.invitationUrl)
    await expect(recipient.getByRole("heading", { name: "Все приглашения приняты" })).toBeVisible()
    await expect(recipient.getByRole("status")).toContainText("«Мастерская А» и «Мастерская Б»")
    const receiptToken = new URLSearchParams(new URL(multi.invitationUrl).hash.slice(1)).get("token")
    const hidden = await request(owner, "POST", aPath + "/invitations/receipt", { token: receiptToken })
    expect(hidden.status()).toBe(404)
    const visitor = await pageFor()
    await visitor.goto(multi.invitationUrl)
    await expect(visitor.getByRole("button", { name: "Войти", exact: true })).toBeVisible()
    await expect(visitor.locator("body")).not.toContainText("Мастерская А")
    await recipient.getByRole("button", { name: "В личную экосистему" }).click()
    await expect(recipient).toHaveURL(base + "/ecosystem/structure")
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
    const lists = await Promise.all(["/ecosystem/employees", employeesPath].map(async route => {
      const tab = await owner.context().newPage();
      await tab.goto(base + route + "?departmentId=" + first.id);
      await expect(tab.getByText("Ничего не найдено", {exact:true})).toBeVisible();
      return tab;
    }));
    await owner.bringToFront();
    await add(first.name)
    await save()
    // Check both background tabs before focusing either one.
    for (const tab of lists) {
      await expect(tab.getByRole("link", {name: "Тест Анна", exact:true})).toBeVisible();
    }
    const combined=await read()
    expect(combined.role).toBe("admin")
    expect(combined.assignments).toHaveLength(1)
    await open()
    await choose("Роль","Пользователь")
    await button("Снять назначение").click()
    await save()
    expect((await read()).role).toBe("user")
    for (const tab of lists) {
      await expect(tab.getByText("Ничего не найдено", {exact:true})).toBeVisible();
      await tab.close();
    }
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
    const issued=await create(owner,aPath+"/employees",{...operator,role:"user",mode:"invite"})
    const operatorId=issued.employee.id
    const worker=await pageFor()
    await joinInvited(worker,base,issued.invitationUrl,operator)
    const operatorPath=aPath+"/employees/"+operatorId
    const operatorPeriod=(await (await request(owner,"GET",operatorPath)).json()).places[0].period.id
    await policy("departments",second.id,["assign_branch"])
    const operatorBody={periodId:operatorPeriod,add:[{departmentId:second.id}]}
    expect((await request(owner,"PATCH",operatorPath+"/assignments",operatorBody,randomUUID())).status()).toBe(204)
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

test("employee creation keeps independent roles and placements in two enterprises", async ({ page, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires disposable Compose");
  const base = new URL(baseURL!).origin;
  await register(page, person("Владелец"), base + "/");
  await namePersonalEcosystem(page, "Кабинет владельца");
  await expect(page).toHaveURL(base + "/ecosystem/structure");
  const session = await (await page.request.get(base + "/api/v2/session")).json();
  const post = (url:string, data:unknown, key:string = randomUUID()) => page.request.post(base+url,{
    data, headers: { Origin:base, "X-CSRF-Token":session.csrfToken,"Idempotency-Key":key },
  });
  const create = async (path:string, name:string) => {
    const response = await post(path,{name});
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const path = "/api/v2/enterprises";
  const a = await create(path,"Мастерская");
  const b = await create(path,"Студия");
  const first = await create(path+"/"+a.id+"/departments","Продажи");
  const second = await create(path+"/"+b.id+"/departments","Дизайн");
  const job = await create(path+"/"+b.id+"/positions","Дизайнер");
  const url = path+"/"+a.id+"/employees";
  const candidate = person("Анна");
  const employment = {enterpriseId:b.id,role:"admin",placements:[{departmentId:second.id,positionId:job.id}]};
  const data = {...candidate,role:"user",mode:"invite",additionalEmployments:[employment]};

  expect((await post(url,{...data,additionalEmployments:[employment,employment]})).status()).toBe(422);
  expect((await post(url,{...data,additionalEmployments:[{...employment,placements:[{departmentId:first.id}]}]})).status()).toBe(404);

  await page.goto(base+"/ecosystem/businesses/"+a.id+"/employees/new");
  await expect(page.getByText("Задать пароль",{exact:true})).toHaveCount(0);
  await page.locator("#lastName").fill(candidate.lastName);
  await page.locator("#firstName").fill(candidate.firstName);
  await page.locator("#phone").fill(candidate.phone);
  await page.locator("#email").fill(candidate.email);
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("Добавить предприятие").click();
  await button("Студия").click();
  const pencil = (name: string) => button(`Изменить роль и назначения в «${name}»`);
  const sheet = page.getByRole("dialog", { name: "Роль и назначения" });
  await pencil("Студия").press("Enter");
  await expect(sheet.getByRole("button", {name: "Готово"})).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(pencil("Студия")).toBeFocused();
  const select = async (label: string, option: string) => {
    await sheet.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", {name: option, exact: true}).click();
  };
  async function assign(name: string, department: string, position?: string) {
    await pencil(name).click();
    if (position) await select("Роль", "Администратор");
    await button("Добавить назначение").click();
    await select("Отдел", department);
    if (position) await select("Должность", position);
    await button("Готово").click();
    await expect(sheet).toBeHidden();
  }
  await assign("Мастерская", "Продажи");
  await assign("Студия", "Дизайн", "Дизайнер");
  await pencil("Студия").click();
  await button("Снять назначение").click();
  await button("Отменить снятие назначения").click();
  await expect(button("Готово")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.setViewportSize({width:1280,height:1400});
  await page.locator("form").evaluate(node=>node.scrollIntoView({block:"center"}));
  await page.getByRole("button",{name:"Убрать «Мастерская»"}).hover();
  const section = page.getByRole("heading",{name:"Места работы",exact:true}).locator("../..");
  await section.screenshot({path:test.info().outputPath("creation.png")});
  await page.getByRole("button",{name:"Включить тёмную тему"}).first().click();
  await page.setViewportSize({width:390,height:1400});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await section.screenshot({path:test.info().outputPath("mobile.png")});
  const submitted = page.waitForResponse(r=>new URL(r.url()).pathname===url&&r.request().method()==="POST");
  await button("Создать приглашение").click();
  const response = await submitted;
  expect(response.status(), response.ok() ? "" : await response.text()).toBe(201);
  const body = response.request().postDataJSON();
  expect(body.additionalEmployments).toEqual([employment]);
  const key = (await response.request().allHeaders())["idempotency-key"];
  const retry = await post(url,body,key);
  expect((await retry.json()).employee.id).toBe((await response.json()).employee.id);
  expect((await post(url,{...body,additionalEmployments:[{...employment,role:"user"}]},key)).status()).toBe(409);
  const card = await (await page.request.get(base+url+"/"+(await response.json()).employee.id)).json();
  expect(card.places).toEqual(expect.arrayContaining([
    expect.objectContaining({enterpriseId:a.id,role:"user",assignments:expect.arrayContaining([expect.objectContaining({department:expect.objectContaining({id:first.id})})])}),
    expect.objectContaining({enterpriseId:b.id,role:"admin",assignments:expect.arrayContaining([expect.objectContaining({department:expect.objectContaining({id:second.id}),position:expect.objectContaining({id:job.id})})])}),
  ]));
  expect(body.mode).toBe("invite");
  expect(body).not.toHaveProperty("password");
  const created = await response.json();
  const groupPath = url + "/" + created.employee.id + "/invitation-group";
  const group = await (await page.request.get(base + groupPath)).json();
  expect(group.grouped).toBe(true);
  expect(group.invitationUrl === created.invitationUrl).toBe(true);
  expect(group.places.map((p: {state:string})=>p.state)).toEqual(["pending","pending"]);
  const rotate = { action:"renew", enterpriseIds:[a.id,b.id], version:group.version };
  const rotationKey = randomUUID();
  const rotated = await (await post(groupPath, rotate, rotationKey)).json();
  expect(rotated.invitationUrl !== group.invitationUrl).toBe(true);
  expect((await (await post(groupPath, rotate, rotationKey)).json()).version).toBe(rotated.version);
  expect((await post(groupPath, rotate)).status()).toBe(409);
  const cancel = { action:"cancel", enterpriseIds:[b.id], version:rotated.version };
  const partial = await (await post(groupPath, cancel)).json();
  expect(partial.invitationUrl === rotated.invitationUrl).toBe(true);
  expect(partial.places.map((p: {state:string})=>p.state)).toEqual(["pending","revoked"]);
  expect((await post(groupPath,{...cancel,action:"repeat",enterpriseIds:[a.id]})).status()).toBe(409);
  const resumed = await (await post(groupPath,{...cancel,action:"repeat"})).json();
  expect(resumed.places.map((p: {state:string})=>p.state)).toEqual(["pending","pending"]);

});

test("pending contacts replace the invitation; old links remain invalid", async ({ page, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires disposable Compose");
  const base = new URL(baseURL!).origin;
  await register(page, person("Владелец"), base + "/");
  await namePersonalEcosystem(page, "Кабинет владельца");
  await expect(page).toHaveURL(base + "/ecosystem/structure");
  const session = await (await page.request.get(base+"/api/v2/session")).json();
  const post = (url:string, data:unknown) => page.request.post(base+url,{
    data, headers: { Origin:base, "X-CSRF-Token":session.csrfToken,"Idempotency-Key":randomUUID() },
  });
  const a = await (await post("/api/v2/enterprises",{name:"Студия"})).json();
  const path = "/api/v2/enterprises/"+a.id;
  const list = base+"/ecosystem/businesses/"+a.id+"/employees";
  const first = person("Анна"), second = person("Олег");
  const hire = async (data:ReturnType<typeof person>) => {
    const response = await post(path+"/employees",{...data,mode:"invite",role:"user"});
    expect(response.status()).toBe(201);
    return response.json();
  };
  const initial = await hire(first);
  await hire(second);
  await page.goto(list+"/new");
  await page.locator("#phone").fill(first.phone);
  await expect(page.getByRole("link",{name:"Открыть карточку"})).toBeVisible();
  const create = page.getByRole("button", { name: "Создать приглашение", exact: true });
  await expect(create).toBeDisabled();
  await expect(page.locator("#phone")).toHaveAttribute("aria-describedby", "contact-match");
  await page.locator("#email").fill(first.email);
  await expect(page.locator("#email")).toHaveAttribute("aria-describedby", "contact-match");
  await expect(page.getByRole("link", { name: "Открыть карточку" })).toHaveCount(1);
  await page.locator("#email").fill(second.email);
  await expect(page.getByText("Контактные данные совпадают с данными других сотрудников.")).toBeVisible();
  await expect(page.getByRole("link",{name:"Открыть карточку"})).toHaveCount(0);
  await page.reload();
  await page.goto(list+"/"+initial.employee.id);
  const resolve = (url:string) => post(path+"/invitations/resolve",{ token:new URLSearchParams(new URL(url).hash.slice(1)).get("token") });
  const corrected = person("Новый");
  await page.locator("#employee-personal-email").fill(corrected.email);
  const saved = page.waitForResponse(r=>r.request().method()==="PATCH" && r.url().endsWith(initial.employee.id));
  await page.getByRole("button",{name:"Сохранить",exact:true}).click();
  const patch = await saved;
  expect(patch.status()).toBe(200);
  const replaced = await patch.json();
  expect(replaced.invitationReplaced).toBe(true);
  await expect(page.getByText("Ссылка обновлена",{exact:true})).toBeVisible();
  expect((await resolve(initial.invitationUrl)).ok()).toBe(false);
  expect((await (await resolve(replaced.invitationUrl)).json()).email).toBe(corrected.email);
  const renew = page.getByRole("button", { name: "Обновить ссылку", exact: true });
  const confirmation = page.getByRole("alertdialog", { name: "Обновить ссылку приглашения?" });
  await renew.click();
  await expect(confirmation.getByRole("button", { name: "Отмена" })).toBeFocused();
  await page.keyboard.press("Escape");
  expect((await resolve(replaced.invitationUrl)).status()).toBe(200);
  await renew.click();
  const otherTab = await page.context().newPage();
  await otherTab.goto(list+"/"+initial.employee.id);
  await otherTab.getByRole("button", { name: "Отменить приглашение", exact: true }).click();
  const staleDialog = otherTab.getByRole("alertdialog", { name: "Отменить приглашение?" });
  await expect(staleDialog).toBeVisible();
  const rotation = page.waitForResponse(r => r.request().method() === "POST" &&
    new URL(r.url()).pathname.endsWith("/invitation"));
  await confirmation.getByRole("button", { name: "Обновить" }).click();
  const rotated = await (await rotation).json();
  await staleDialog.getByRole("button", { name: "Отменить", exact: true }).click();
  await expect(staleDialog).toBeHidden();
  const connection = otherTab.getByRole("region", { name: "Подключение сотрудника" });
  await expect(connection.getByText("Ссылка обновлена", { exact: true })).toBeVisible();
  await expect(connection.getByRole("status")).toHaveCount(1);
  await expect.poll(() => connection.evaluate((node, link) =>
    Array.from(node.querySelectorAll("input,textarea")).some(field =>
      (field as HTMLInputElement).value === link), rotated.invitationUrl)).toBe(true);
  await otherTab.close();
  expect((await resolve(replaced.invitationUrl)).status()).toBe(410);
  expect((await resolve(rotated.invitationUrl)).status()).toBe(200);
  await page.getByRole("button",{name:"Отменить приглашение"}).click();
  await expect(page.getByRole("button", { name: "Оставить", exact: true })).toBeFocused();
  await page.getByRole("button",{name:"Отменить",exact:true}).click();
  await expect(page.getByRole("button",{name:"Пригласить повторно",exact:true})).toBeVisible();
  expect((await resolve(rotated.invitationUrl)).status()).toBe(410);
  const issued = page.waitForResponse(r=>r.request().method()==="POST" && new URL(r.url()).pathname.endsWith("/invitation"));
  await page.getByRole("button",{name:"Пригласить повторно",exact:true}).click();
  const renewed = await (await issued).json();
  expect((await resolve(renewed.invitationUrl)).status()).toBe(200);
  expect((await resolve(replaced.invitationUrl)).ok()).toBe(false);
});

test("a conflict rolls back both invitations and allows a clean retry", async ({page, baseURL}) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires disposable Compose");
  const base = new URL(baseURL!).origin;
  await register(page, person("Владелец"), base + "/");
  await namePersonalEcosystem(page, "Предприятия владельца");
  await expect(page).toHaveURL(base + "/ecosystem/structure");
  const session = await (await page.request.get(base+"/api/v2/session")).json();
  const send = (path:string, data:unknown, key:string = randomUUID(), method="POST") =>
    page.request.fetch(base+path,{method, data, headers:{Origin:base,"X-CSRF-Token":session.csrfToken,"Idempotency-Key":key}});
  const path = "/api/v2/enterprises";
  const a = await (await send(path,{name:"Первое"})).json();
  const b = await (await send(path,{name:"Второе"})).json();
  const first = path+"/"+a.id+"/employees", second = path+"/"+b.id+"/employees";
  const candidate = person("Проверка");
  const pending = await (await send(second,{...candidate,role:"user",mode:"invite"})).json();
  const key = randomUUID();
  const body = {...candidate,role:"user",mode:"invite",additionalEmployments:[{enterpriseId:b.id,role:"admin"}]};
  const conflict = await send(first,body,key);
  expect(conflict.status()).toBe(409);

  const search = async (endpoint:string) => (await (await page.request.get(base+endpoint+"?search="+encodeURIComponent(candidate.email))).json());
  const before = await search(first);
  expect(before.total).toBe(0);
  const target = await search(second);
  expect(target.total).toBe(1);
  expect(target.items[0].id).toBe(pending.employee.id);
  expect(target.items[0].role).toBe("user");
  const replacement = person("Другая");
  const correction = await send(second+"/"+pending.employee.id,{
    periodId:target.items[0].places[0].period.id,email:replacement.email,phone:replacement.phone,
  },randomUUID(),"PATCH");
  expect(correction.status()).toBe(200);
  const retry = await send(first,body,key);
  expect(retry.status()).toBe(201);
  expect((await retry.json()).invitationUrl).toBeTruthy();
  expect((await search(first)).total).toBe(1);
  const after = await search(second);
  expect(after.total).toBe(1);
  expect(after.items[0].role).toBe("admin");
  expect(after.items[0].id).not.toBe(pending.employee.id);
});

test("employee lists isolate contacts, count people and match a single assignment", async ({page: owner, browser, baseURL}) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(90000);
  const base = new URL(baseURL!).origin;
  const {request, create} = employeeRequests(base);
  const employee = await browser.newPage();
  try {
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет владельца");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Мастерская А" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Северный центр производственной логистики" });
    const aPath = `/api/v2/enterprises/${a.id}`;
    const bPath = `/api/v2/enterprises/${b.id}`;
    const employeesPath = `/ecosystem/businesses/${a.id}/employees`;
    const first = await create(owner, aPath + "/departments", { name: "Первый отдел" });
    const second = await create(owner, aPath + "/departments", { name: "Второй отдел" });
    const list = "/api/v2/me/employees";
    const local = aPath + "/employees";
    const get = async (path:string, page=owner) => {
      const r=await request(page,"GET",path);
      expect(r.status(),path.split("?")[0]).toBe(200);
      return r.json();
    };
    const position = await create(owner,aPath+"/positions",{name:"Координатор"});
    const regular = { ...person("Анна"), email: "anna-" + randomUUID().slice(0,8) + "@example.test" };
    const invitation = await create(owner,local, {...regular,role:"user",mode:"invite",additionalEmployments:[{enterpriseId:b.id,role:"user"}],
      placements:[{departmentId:first.id,positionId:position.id},{departmentId:second.id}]});
    const groupPath = local + "/" + invitation.employee.id + "/invitation-group";
    await joinInvited(employee, base, invitation.invitationUrl, regular, 2, async () => {
      // The sender may refresh the group while the recipient is accepting either invitation.
      for (let i = 0; i < 4; i++) {
        const response = await owner.request.get(base + groupPath);
        expect(response.status()).toBe(200);
        expect((await response.json()).places).toHaveLength(2);
      }
    });
    expect((await get(groupPath)).places.map((place: {state: string}) => place.state)).toEqual(["accepted", "accepted"]);
    await create(owner,local,{...person("Илья"),email:"ilya-" + randomUUID().slice(0,8) + "@example.test",role:"user",mode:"invite"});
    for (const offset of [0, 1]) {
      const result = await get(list + "?limit=1&offset=" + offset);
      expect(result).toMatchObject({total: 2, categoryTotal: 2});
      expect(result.items).toHaveLength(1);
    }
    const anna=await get(list+"?search=Анна");
    expect(anna).toMatchObject({total:1,categoryTotal:2});
    const places: {enterpriseId: string; employeeId: string; period: {id:string}; assignments: unknown[]}[] = anna.items[0].places;
    expect(places).toHaveLength(2);
    const place=places.find(p=>p.enterpriseId===a.id)!;
    expect(place.assignments).toHaveLength(2);
    const pair="?positionId="+position.id+"&departmentId=";
    for(const url of [list,local]){
      expect(await get(url+pair+first.id)).toMatchObject({total:1,categoryTotal:2});
      expect(await get(url+pair+second.id)).toMatchObject({total:0,categoryTotal:2});
      expect(await get(url+"?status=pending")).toMatchObject({total:1,categoryTotal:2});
    }
    await owner.goto(base+"/ecosystem/employees");
    await expect(owner.getByText("Всего сотрудников: 2")).toBeVisible();
    const visible = (text: string) => owner.getByText(text, {exact:true}).filter({visible:true});
    await expect(visible("Подключён")).toHaveCount(2);
    const group = owner.locator("tbody").filter({has: visible("Подключён")});
    const rows = group.locator("tr");
    await expect(rows).toHaveCount(3);
    for (const row of [rows.first(), rows.last()]) {
      await row.hover();
      await expect(group).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(row).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    }
    const table = owner.getByRole("table");
    expect(await table.evaluate(el => el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
    await owner.screenshot({path:test.info().outputPath("working.png")});
    await owner.goto(base + employeesPath + pair + second.id);
    await expect(visible("Найдено сотрудников: 0 из 2")).toBeVisible();
    await expect(visible("Ничего не найдено")).toBeVisible();
    await owner.getByRole("button",{name:"Сбросить фильтры"}).click();
    await expect(visible("Всего сотрудников: 2")).toBeVisible();
    await owner.goto(base + employeesPath + pair + first.id);
    await owner.getByRole("textbox", { name: "Поиск сотрудников" }).fill("Анна");
    await owner.getByRole("link", { name: "Тест Анна", exact: true }).click();
    await owner.getByRole("link", { name: "Список сотрудников", exact: true }).click();
    await expect(owner).toHaveURL(base + employeesPath + pair + first.id);
    await expect(owner.getByRole("textbox", { name: "Поиск сотрудников" })).toHaveValue("Анна");
    const profile=await get("/api/v2/me/profile",employee);
    const phone=profile.contacts.find((c: {kind:string})=>c.kind==="phone");
    const patch=await request(employee,"PATCH","/api/v2/me/profile",{version:profile.version,visibility:[{contactId:phone.id,mode:"except",excludedEnterpriseIds:[a.id]}]});
    expect(patch.status()).toBe(200);
    const search="?search="+encodeURIComponent(regular.phone);
    expect(await get(local+search)).toMatchObject({total:0,categoryTotal:2});
    expect(await get(bPath+"/employees"+search)).toMatchObject({total:1,categoryTotal:1});
    expect(JSON.stringify(await get(local))).not.toContain(regular.phone);
    await owner.goto(base + employeesPath);
    await owner.getByRole("textbox", { name: "Поиск сотрудников" }).fill(regular.phone);
    await expect(visible("Найдено сотрудников: 0 из 2")).toBeVisible();
    await expect(visible("Тест Анна")).toHaveCount(0);
    expect((await request(employee,"GET",local+"?status=dismissed")).status()).toBe(403);
    const dismissal=await create(owner,local+"/"+place.employeeId+"/dismissals",{periodId:place.period.id});
    expect(dismissal.state).toBe("completed");
    for(const url of [list,local]){
      expect(await get(url+pair+first.id+"&status=dismissed")).toMatchObject({total:1,categoryTotal:1});
      expect(await get(url+pair+second.id+"&status=dismissed")).toMatchObject({total:0,categoryTotal:1});
      expect(await get(url+"?status=dismissed&search="+encodeURIComponent(regular.email))).toMatchObject({total:0,categoryTotal:1});
    }
    await owner.goto(base+"/ecosystem/employees?status=all");
    await expect(owner.getByText("Найдено сотрудников: 2 из 2")).toBeVisible();
    await expect(owner.getByText("Уволен",{exact:true}).filter({visible:true})).toBeVisible();
    const toggle = async () => {
      await owner.getByRole("button",{name:"Настроить столбцы"}).click();
      await owner.getByRole("menuitemcheckbox",{name:"Предприятия"}).click();
      await owner.keyboard.press("Escape");
    };
    await toggle();
    await expect(table.getByRole("columnheader",{name:"Предприятия"})).toHaveCount(0);
    await expect(table.getByRole("cell").filter({hasText:"Уволен"})).toContainText("Мастерская А");
    await toggle();
    await expect(table.getByRole("cell").filter({hasText:"Уволен"})).not.toContainText("Мастерская А");
    await expect(owner.getByRole("menu")).toHaveCount(0);
    await owner.keyboard.press("Tab");
    await owner.mouse.move(10,10);
    await owner.screenshot({path:test.info().outputPath("all.png"), animations:"disabled"});
    await owner.setViewportSize({width:390,height:844});
    await owner.getByRole("button",{name:"Фильтры (1)"}).click();
    await owner.getByRole("combobox",{name:"Статус"}).click();
    await owner.getByRole("option",{name:"Уволенные"}).click();
    await owner.getByRole("button",{name:"Применить"}).click();
    await expect(visible("Найдено сотрудников: 1 из 1")).toBeVisible();
    await expect(visible("Уволен")).toBeVisible();
    await expect(visible("Северный центр производственной логистики")).toHaveCount(0);
    await expect(owner.locator("[data-slot=sheet-content]")).toHaveCount(0);
    await owner.screenshot({path:test.info().outputPath("former.png"), animations:"disabled"});
  } finally {
    await employee.close();
  }
});

test("work transfers bind both periods, preserve independent work and replay safely", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет владельца");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const company = async (name: string) => {
      const { id } = await create(owner, "/api/v2/enterprises", { name });
      return { id, url: "/api/v2/enterprises/" + id };
    };
    const a = await company("Исходное");
    const b = await company("Второе");
    const c = await company("Третье");
    const get = async (url: string, page = owner) => {
      const response = await request(page, "GET", url);
      expect(response.status(), await response.text()).toBe(200);
      return response.json();
    };
    const hire = async (accept: boolean) => {
      const account = person("Анна");
      const { employee, invitationUrl } = await create(owner, a.url + "/employees", {
        ...account, role: "user", mode: "invite",
      });
      if (accept) await joinInvited(await pageFor(), base, invitationUrl, account);
      const url = a.url + "/employees/" + employee.id;
      return { url, periodId: (await get(url)).places[0].period.id };
    };
    const pending = await hire(false);
    for (const kind of ["add", "transfer"]) {
      const response = await request(owner, "POST", pending.url + "/assignment-operations",
        { kind, periodId: pending.periodId, targetEnterpriseId: b.id }, randomUUID());
      expect(response.status(), await response.text()).toBe(409);
    }
    const independent = person("Наталья");
    const connected = await create(owner, a.url + "/employees", { ...independent, mode: "invite", role: "user" });
    await joinInvited(await pageFor(), base, connected.invitationUrl, independent);
    const waiting = await create(owner, b.url + "/employees", { ...independent, mode: "invite", role: "user" });
    const independentPath = a.url + "/employees/" + connected.employee.id;
    const sourcePeriod = (await get(independentPath)).places[0].period.id;
    for (const kind of ["add", "transfer"]) {
      const result = await request(owner, "POST", independentPath + "/assignment-operations",
        { kind, periodId: sourcePeriod, targetEnterpriseId: b.id }, randomUUID());
      expect(result.status(), await result.text()).toBe(409);
    }
    const token = new URLSearchParams(new URL(waiting.invitationUrl).hash.slice(1)).get("token");
    expect((await request(owner, "POST", b.url + "/invitations/resolve", { token })).status()).toBe(200);
    expect((await get(independentPath)).places[0].period).toMatchObject({ id: sourcePeriod, state: "open" });
    const { url, periodId } = await hire(true);
    const operations = url + "/assignment-operations";
    const targets = () => get(url + "/assignment-targets");
    const dep = await create(owner, b.url + "/departments", { name: "Продажи" });
    const pos = await create(owner, b.url + "/positions", { name: "Менеджер" });
    const add = { kind: "add", periodId, targetEnterpriseId: b.id };
    const reject = async (input: object, status: number, key = randomUUID()) => {
      const response = await request(owner, "POST", operations, input, key);
      expect(response.status(), await response.text()).toBe(status);
    };
    expect(await targets()).toContainEqual(expect.objectContaining({ enterpriseId: b.id, canTransfer: true, previouslyEmployed: false }));
    await reject({ ...add, periodId: randomUUID() }, 409);
    await reject({ ...add, placements: [{}, {}] }, 422);
    const placements = [{ positionId: pos.id }, { departmentId: dep.id, positionId: pos.id }];
    await reject({ ...add, placements: [placements[0], placements[0]] }, 422);
    const key = randomUUID();
    const first = await create(owner, operations, { ...add, placements }, key);
    expect(first).toMatchObject({ kind: "add", state: "completed", allowedActions: [] });
    expect(await create(owner, operations, { ...add, placements }, key)).toEqual(first);
    await reject(add, 409, key);
    const second = first.places.find((p: { enterpriseId: string }) => p.enterpriseId === b.id);
    const bCard = b.url + "/employees/" + second.employeeId;
    const activeB = async () => (await get(bCard)).places.find((p: { enterpriseId: string }) => p.enterpriseId === b.id);
    expect((await activeB()).assignments).toHaveLength(2);
    expect(await targets()).toContainEqual(expect.objectContaining({ enterpriseId: b.id, canTransfer: false, targetPeriodId: second.periodId }));
    expect(await get(url + "/assignment-targets?kind=transfer")).not.toContainEqual(expect.objectContaining({ enterpriseId: b.id }));
    const transfer = { ...add, kind: "transfer" };
    const rejectedKey = randomUUID();
    await reject(transfer, 409, rejectedKey);
    const extra = { ...add, placements: [{ departmentId: dep.id }] };
    await reject(extra, 409);
    await reject({ ...extra, targetPeriodId: randomUUID() }, 409);
    await create(owner, operations, { ...extra, targetPeriodId: second.periodId });
    expect((await activeB()).assignments).toHaveLength(3);
    await create(owner, operations, { ...add, targetEnterpriseId: c.id });
    await create(owner, bCard + "/dismissals", { periodId: second.periodId });
    expect(await targets()).toContainEqual(expect.objectContaining({ enterpriseId: b.id, previouslyEmployed: true, canTransfer: true }));
    await reject(transfer, 409, rejectedKey);
    await reject({ ...extra, targetPeriodId: second.periodId }, 409);
    const moveKey = randomUUID();
    const moved = await create(owner, operations, transfer, moveKey);
    expect(moved).toMatchObject({ kind: "transfer", state: "completed", version: 2, allowedActions: [] });
    expect(await create(owner, operations, transfer, moveKey)).toEqual(moved);
    expect(await get(a.url + "/employee-operations/" + moved.operationId)).toEqual(moved);
    expect((await get(a.url + "/employee-operations")).items).toEqual([]);
    const localReceipt = await get(b.url + "/employee-operations/" + moved.operationId);
    expect(localReceipt.places).toHaveLength(1);
    expect(localReceipt.places[0].enterpriseId).toBe(b.id);
    const current = await activeB();
    expect(current.period.id).not.toBe(second.periodId);
    expect(current.assignments).toHaveLength(0);
    expect(current.role).toBe("user");
    expect((await get(bCard)).places).toContainEqual(expect.objectContaining({ enterpriseId: c.id, period: expect.objectContaining({ state: "open" }) }));
    await create(owner, url + "/rehire", { previousPeriodId: periodId });
    const d = await company("Свободное предприятие");
    await reject({ ...transfer, targetEnterpriseId: d.id }, 409);
    const reopened = (await get(url)).places.find((p: { enterpriseId: string }) => p.enterpriseId === a.id);
    expect(reopened.period.id).not.toBe(periodId);
    expect(reopened.period.state).toBe("open");
    expect(await targets()).toContainEqual(expect.objectContaining({ enterpriseId: d.id, canTransfer: true }));
    await reject({ ...extra, periodId: reopened.period.id, targetPeriodId: second.periodId }, 409);
    expect((await activeB()).period.id).toBe(current.period.id);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("delegated hiring is scoped and dismissal rights are checked independently", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет владельца");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Первое" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Второе" });
    const src = "/api/v2/enterprises/" + a.id;
    const dst = "/api/v2/enterprises/" + b.id;
    const job = await create(owner, dst + "/positions", { name: "Кадровик" });
    const department = await create(owner, dst + "/departments", { name: "Продажи" });
    const operator = person("Кадровик");
    const { employee: staff, invitationUrl: staffUrl } = await create(owner, src + "/employees", {
      ...operator, mode: "invite", role: "user",
      additionalEmployments: [{ enterpriseId: b.id, role: "user", placements: [{ positionId: job.id }] }],
    });
    const actor = await pageFor();
    await joinInvited(actor, base, staffUrl, operator, 2);
    const anna = person("Анна");
    const { employee, invitationUrl } = await create(owner, src + "/employees", {
      ...anna, mode: "invite", role: "user",
    });
    await joinInvited(await pageFor(), base, invitationUrl, anna);
    const path = src + "/employees/" + employee.id;
    const periodId = (await (await request(owner, "GET", path)).json()).places[0].period.id;
    await expect(actor).toHaveURL(base + "/ecosystem/structure");
    const targets = async () => (await request(actor, "GET", path + "/assignment-targets")).json();
    const send = async (input: object, status: number) => {
      const response = await request(actor, "POST", path + "/assignment-operations",
        { kind: "add", periodId, targetEnterpriseId: b.id, ...input }, randomUUID());
      expect(response.status(), await response.text()).toBe(status);
      return response.json();
    };
    expect(await targets()).toEqual([]);
    await send({}, 403);
    const policy = dst + "/positions/" + job.id + "/permissions";
    const { version } = await (await request(owner, "GET", policy)).json();
    expect((await request(owner, "PUT", policy, { permissions: ["hire"], previewVersion: version }, randomUUID())).ok()).toBe(true);
    expect(await targets()).toEqual([expect.objectContaining({ enterpriseId: b.id, canTransfer: false })]);
    await send({ kind: "transfer" }, 403);
    await send({ placements: [{ departmentId: department.id }] }, 403);
    const result = await send({}, 200);
    expect(result.state).toBe("completed");
    expect((await targets())[0].targetPeriodId).toBeTruthy();
    const own = src + "/employees/" + staff.id;
    const ownPeriod = (await (await request(owner, "GET", own)).json()).places.find((p: { enterpriseId: string }) => p.enterpriseId === a.id).period.id;
    expect((await request(actor, "POST", own + "/assignment-operations", {
      kind: "transfer", periodId: ownPeriod, targetEnterpriseId: b.id,
    }, randomUUID())).status()).toBe(403);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("employee card reconciles a lost transfer response and offers a new period on return", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  const { base, contexts, pageFor, create } = workspaceSession(browser, baseURL);
  try {
    const page = await pageFor();
    await register(page, person("Владелец"), base + "/");
    await namePersonalEcosystem(page, "Кабинет владельца");
    await expect(page).toHaveURL(base + "/ecosystem/structure");
    const company = (name: string) => create(page, "/api/v2/enterprises", { name });
    const a = await company("Север");
    const b = await company("Балтика");
    const c = await company("Вектор");
    await company("Восток");
    const elena = person("Елена");
    const { employee, invitationUrl } = await create(page, "/api/v2/enterprises/" + a.id + "/employees", {
      ...elena, mode: "invite", role: "user",
      additionalEmployments: [{ enterpriseId: c.id, role: "admin" }],
    });
    await joinInvited(await pageFor(), base, invitationUrl, elena, 2);
    const keys: string[] = [];
    await page.route("**/assignment-operations", async route => {
      const headers = await route.request().allHeaders();
      keys.push(headers["idempotency-key"]);
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      if (keys.length === 1) return route.abort("connectionreset");
      await route.fulfill({ response });
    });
    // The other workplace answers first. It must not become the transfer origin.
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/" + a.id + "/employees/*/assignment-targets?kind=add", async route => {
      await gate;
      await route.continue();
    }, { times: 1 });
    const otherTargets = page.waitForResponse(r => r.url().includes(c.id + "/employees/") && r.url().includes("/assignment-targets"));
    await page.goto(base + "/ecosystem/businesses/" + a.id + "/employees/" + employee.id);
    await otherTargets;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const transfer = async (source: string) => {
      await button("Действия").press("Enter");
      if (source === "Север") {
        await expect(page.getByRole("menuitem", { name: /^Назначить/ })).toBeVisible();
        try {
          await expect(page.getByRole("menuitem", { name: /^Перевести/ })).toBeDisabled({ timeout: 1500 });
        } finally {
          release();
        }
      }
      const move = page.getByRole("menuitem", { name: /^Перевести/ });
      await expect(move).toBeEnabled();
      await move.press("Enter");
      if (source === "Север") await expect(page.getByRole("combobox", { name: "Откуда", exact: true })).toContainText(source);
      await page.getByRole("combobox", { name: "Откуда", exact: true }).click();
      await page.getByRole("option", { name: source, exact: true }).click();
      await page.getByRole("combobox", { name: "Куда", exact: true }).click();
      await expect(page.getByRole("option", { name: "Вектор" })).toHaveCount(0);
    };
    await transfer("Север");
    await page.getByRole("option", { name: "Балтика" }).click();
    await expect(button("Перевести")).toBeEnabled();
    await button("Перевести").press("Enter");
    await expect(page.getByText("Ответ не получен")).toBeVisible();
    await button("Проверить состояние").click();
    await expect(page.getByText("Перевод оформлен.")).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    await page.reload();
    const card = page.getByRole("region", { name: "Назначения и роли" });
    await expect(card.getByRole("link", { name: "Балтика" })).toHaveCount(1);
    await expect(card.getByRole("link", { name: "Север" })).toHaveCount(0);
    await expect(card.getByText("Администратор")).toBeVisible();
    await expect(card.getByText("Сотрудник не найден.")).toHaveCount(0);
    await page.setViewportSize({ width: 360, height: 640 });
    await transfer("Балтика");
    await page.getByRole("option", { name: "Север" }).click();
    const warning = page.getByText("Сотрудник ранее работал в этом предприятии.");
    await expect(warning).toBeVisible();
    await page.getByRole("combobox", { name: "Куда", exact: true }).click();
    await page.getByRole("option", { name: "Восток" }).click();
    await expect(warning).toHaveCount(0);
    expect(keys).toHaveLength(2);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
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
    const { employee, invitationUrl } = await create(owner, employees, { ...account, role: "user", mode: "invite" });
    await joinInvited(await pageFor(), base, invitationUrl, account);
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
    const heading = rehire.getByRole("heading", { name: "Назначения", exact: true });
    const add = rehire.getByRole("button", { name: "Добавить назначение" });
    await expect(heading).toBeVisible();
    await add.hover();
    const tooltip = owner.locator('[data-slot="tooltip-content"]').filter({ hasText: "Добавить назначение" });
    await expect(tooltip).toBeInViewport({ ratio: 1 });
    const titleBox = (await heading.boundingBox())!;
    const addBox = (await add.boundingBox())!;
    expect(addBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
    expect(Math.abs(addBox.y + addBox.height / 2 - titleBox.y - titleBox.height / 2)).toBeLessThan(2);
    const department = rehire.getByRole("combobox").first();
    await add.click();
    await expect(department).toBeVisible();
    await expect(department).not.toBeFocused();
    await department.press("Escape");
    await expect(add).toBeFocused();
    await owner.keyboard.press("Enter");
    await expect(department).toBeFocused();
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
      const { employee, invitationUrl } = await create(owner, employees, { ...account, role, mode: "invite" });
      const page = await pageFor();
      await joinInvited(page, base, invitationUrl, account);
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
    const { employee, invitationUrl } = await create(owner, root + "/employees", { ...account, role: "admin", mode: "invite" });
    const path = root + "/employees/" + employee.id;
    const worker = await pageFor();
    await joinInvited(worker, base, invitationUrl, account);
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
      if (index === 0) {
        const denied = await request(owner, "POST", root + "/restore",
          { mode: "basic", version: preview.version, name: " ВЕКТОР " }, randomUUID());
        expect(denied.status()).toBe(409);
        expect((await denied.json()).code).toBe("enterprise_name_taken");
        expect((await create(owner, root + "/restore-preview", undefined)).version).toBe(preview.version);
      }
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
    const { employee, invitationUrl } = await create(owner, root + "/employees", {
      ...account, role: "user", mode: "invite",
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
    await joinInvited(worker, base, invitationUrl, account);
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

test("subdepartment preview groups descendants and searches without restoring", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(100_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет подотделов");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const company = await create(owner, "/api/v2/enterprises", { name: "Филиал" });
    const path = "/api/v2/enterprises/" + company.id + "/departments";
    const add = (name: string, parentId?: string) => create(owner, path, {name, parentId});
    const archive = async (id: string) => {
      expect((await request(owner, "POST", path + "/" + id + "/archive")).ok()).toBe(true);
    };
    for (const count of [0, 3, 4, 8, 9]) {
      const root = await add("Группа " + count);
      for (let i = 0; i < count; i++) await add("Отдел " + i, root.id);
      if (count === 9) {
        const separate = await add("Розница", root.id);
        await add("Север", separate.id);
        await archive(separate.id);
      }
      await archive(root.id);
    }
    await owner.goto(base + "/ecosystem/businesses/" + company.id);
    const addDepartment = owner.getByRole("button", { name: "Добавить отдел", exact: true });
    await expect(addDepartment).toBeVisible();
    for (const state of ["Архив", "Все", "Архив"]) {
      await owner.getByRole("combobox", { name: "Состояние" }).click();
      await owner.getByRole("option", { name: state, exact: true }).click();
      if (state === "Архив") await expect(addDepartment).toHaveCount(0);
      else await expect(addDepartment).toBeVisible();
    }
    const dialog = owner.getByRole("dialog", { name: "Восстановить отдел" });
    for (const count of [0, 3, 4, 8, 9]) {
      await owner.getByRole("button", {name: "Восстановить отдел Группа " + count, exact:true}).click();
      await expect(dialog.getByRole("radio")).toHaveCount(2);
      await expect(dialog.getByText("Подотделы", { exact:true })).toHaveCount(count ? 1 : 0);
      const group = dialog.getByRole("button", {name:/Восстановятся/});
      await expect(group).toHaveCount(count > 3 ? 1 : 0);
      if (count > 3) {
        await expect(group).toHaveAttribute("aria-expanded", "false");
        await group.press("Enter");
      }
      await expect(dialog.getByText(/^Отдел \d+$/)).toHaveCount(count);
      const search = dialog.getByPlaceholder("Найти подотдел");
      await expect(search).toHaveCount(count >= 9 ? 1 : 0);
      if (count === 9) {
        await expect(dialog.getByText("Розница › Север")).toBeVisible();
        await dialog.getByRole("radio", {name:"С назначениями"}).click();
        await search.fill("отдел 7");
        await search.press("Enter");
        await expect(dialog.getByText(/^Отдел \d+$/)).toHaveCount(1);
        await expect(dialog.getByText("Розница › Север")).toBeVisible();
        await search.fill("Несуществующий");
        await expect(dialog.getByText("Ничего не найдено")).toBeVisible();
        await dialog.getByRole("button", {name:"Восстановить",exact:true}).click();
        await expect(dialog).toBeHidden();
        const all = (await (await request(owner,"GET",path+"?status=all")).json()).items;
        expect(all.find((d:{name:string})=>d.name==="Север").effectiveArchived).toBe(true);
        expect(all.find((d:{name:string})=>d.name==="Отдел 8").effectiveArchived).toBe(false);
      } else {
        await owner.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      }
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("enterprise names are unique in the owner's active catalog, including concurrent restore", async ({ browser, baseURL }) => {
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1", "Requires a disposable Compose cluster");
  test.setTimeout(100_000);
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет названий");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const path = "/api/v2/enterprises";
    const key = randomUUID();
    const original = await create(owner, path, { name: " Север   2 " }, key);
    expect((await create(owner, path, { name: "Север 2" }, key)).id).toBe(original.id);
    const second = await pageFor();
    await register(second, person("Владелец"), base + "/");
    await namePersonalEcosystem(second, "Другой кабинет");
    await expect(second).toHaveURL(base + "/ecosystem/structure");
    expect((await create(second, path, { name: "Север 2" })).id).not.toBe(original.id);
    expect(original.name).toBe("Север 2");
    const root = path + "/" + original.id;
    const conflict = async (response: Awaited<ReturnType<typeof request>>) => {
      expect(response.status()).toBe(409);
      expect((await response.json()).code).toBe("enterprise_name_taken");
    };
    await conflict(await request(owner, "POST", path, { name: " СЕВЕР  2 " }, randomUUID()));
    const other = await create(owner, path, { name: "Се вер 2" });
    const rename = (name: string) => request(owner, "PATCH", path + "/" + other.id, { name });
    await conflict(await rename("север  2"));
    expect((await request(owner, "POST", root + "/archive")).ok()).toBe(true);
    await create(owner, path, { name: "Север 2" });
    await owner.goto(base + "/ecosystem/businesses/" + original.id);
    await owner.getByRole("button", { name: "Восстановить", exact: true }).click();
    const dialog = owner.getByRole("dialog");
    const input = dialog.getByLabel("Новое название предприятия");
    const confirm = dialog.getByRole("button", { name: "Восстановить" });
    await expect(input).toHaveValue("Север 2");
    const warning = dialog.getByText("Это название уже занято. Попробуйте другое.", { exact: true });
    await expect(input).toHaveAccessibleDescription("Это название уже занято. Попробуйте другое.");
    await expect(warning).toBeVisible();
    await expect(dialog.getByText(/связанной организации/)).toHaveCount(0);
    await input.fill("Север2");
    await expect(dialog.getByText("Название свободно.")).toBeVisible();
    await expect(warning).toBeHidden();
    await expect(confirm).toBeDisabled();
    const mode = dialog.getByRole("radio", { name: "С базовым доступом" });
    await mode.press("Space");
    await expect(confirm).toBeEnabled();
    expect((await rename("Север2")).ok()).toBe(true);
    await confirm.click();
    await expect(warning).toBeVisible();
    await expect(input).toHaveValue("Север2");
    await expect(mode).toBeChecked();
    await expect(confirm).toBeDisabled();
    await input.fill("Север  3");
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(owner.getByRole("heading", { name: "Север 3" })).toBeVisible();
    const restored = await (await request(owner, "GET", root)).json();
    expect(restored).toMatchObject({ id: original.id, name: "Север 3", archived: false });
    const results = await Promise.all([rename("Север 4"), request(owner, "PATCH", root, { name: "север  4" })]);
    expect(results.map(r => r.status()).sort()).toEqual([200, 409]);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test("revoked transfer authority stays manual after restoration, even on a scheduled reconciliation", async ({ browser, baseURL }) => {
  const compose = process.env.NEIROOT_TEST_COMPOSE_ARGS;
  test.skip(process.env.NEIROOT_TEST_ISOLATED_WORKSPACES !== "1" || !compose, "Requires isolated Compose with SQL fault injection");
  const { base, contexts, pageFor, request, create } = workspaceSession(browser, baseURL);
  try {
    const owner = await pageFor();
    await register(owner, person("Владелец"), base + "/");
    await namePersonalEcosystem(owner, "Кабинет владельца");
    await expect(owner).toHaveURL(base + "/ecosystem/structure");
    const a = await create(owner, "/api/v2/enterprises", { name: "Север" });
    const b = await create(owner, "/api/v2/enterprises", { name: "Балтика" });
    const sql = (enterprise: string, input: string) => execFileSync("docker", [
      ...JSON.parse(compose!), "exec", "-T", "postgres", "psql", "-U", "postgres",
      "-d", "enterprise_" + enterprise.replaceAll("-", ""), "-At", "-v", "ON_ERROR_STOP=1",
    ], { cwd: "../..", input, encoding: "utf8" }).trim();
    const src = "/api/v2/enterprises/" + a.id + "/employees";
    const operator = person("Руководитель");
    const admin = await create(owner, src, {
      ...operator, mode: "invite", role: "admin", additionalEmployments: [{ enterpriseId: b.id, role: "admin" }],
    });
    const actor = await pageFor();
    await joinInvited(actor, base, admin.invitationUrl, operator, 2);
    const anna = person("Анна");
    const worker = await create(owner, src, { ...anna, mode: "invite", role: "user" });
    await joinInvited(await pageFor(), base, worker.invitationUrl, anna);
    const period = async (id: string) => (await (await request(owner, "GET", src + "/" + id)).json())
      .places.find((p: {enterpriseId: string}) => p.enterpriseId === a.id).period.id;
    const periodId = await period(worker.employee.id);
    const managerPeriod = await period(admin.employee.id);
    const role = async (role: string) => expect((await request(owner, "PATCH", src + "/" + admin.employee.id + "/role",
      { role, periodId: managerPeriod })).status()).toBe(204);
    const path = src + "/" + worker.employee.id + "/assignment-operations";
    const body = { kind: "transfer", targetEnterpriseId: b.id, periodId };
    const key = randomUUID();
    sql(a.id, `CREATE FUNCTION fail_source() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.kind='transfer' AND NEW.state='completed' THEN RAISE EXCEPTION 'fixture'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fault BEFORE UPDATE ON ecosystem.employment_operations FOR EACH ROW EXECUTE FUNCTION fail_source();`);
    let receipt;
    try {
      const partial = await request(actor, "POST", path, body, key);
      expect(partial.status()).toBe(202);
      receipt = await partial.json();
      expect(receipt.state).toBe("target_assigned");
      await role("user");
    } finally {
      sql(a.id, "DROP TRIGGER fault ON ecosystem.employment_operations; DROP FUNCTION fail_source()");
    }
    const target = "ecosystem.assignment_operations WHERE state='target_assigned'";
    await expect.poll(() => sql(b.id, "SELECT manual_only FROM " + target), { timeout: 50000 }).toBe("t");
    await role("admin");
    sql(b.id, "UPDATE ecosystem.assignment_operations SET retry_at=now() WHERE manual_only");
    await expect.poll(() => sql(b.id, "SELECT manual_only AND retry_at>now()+interval '29 min' FROM " + target),
      { timeout: 45000 }).toBe("t");
    await request(actor, "POST", path, body, key);
    expect(sql(a.id, "SELECT state FROM ecosystem.employment_operations WHERE kind='transfer'")).toBe("pending");
    const action = "/api/v2/enterprises/" + a.id + "/employee-operations/" + receipt.operationId + "/continue";
    const confirmed = await create(owner, action, {version: receipt.version});
    expect(confirmed.state).toBe("completed");
    expect(sql(a.id, "SELECT completed_by<>initiator FROM ecosystem.employment_operations WHERE kind='transfer'")).toBe("t");
    expect(sql(b.id, "SELECT count(*) FROM ecosystem.assignment_operations WHERE state='completed'")).toBe("1");
  } finally {
    await Promise.all(contexts.map(c => c.close()));
  }
});
