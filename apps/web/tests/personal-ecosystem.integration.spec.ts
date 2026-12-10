import { moveRow } from "./hold-drag";
import { execFileSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

test("the Compose site reaches the v2 API and redirects guests to Keycloak", async ({ page }) => {
  const session = await page.request.get("/api/v2/session");
  expect(session.status()).toBe(200);
  expect(await session.json()).toEqual({ authenticated: false });

  const personal = await page.request.get("/api/v2/me/ecosystem");
  expect(personal.status()).toBe(401);
  expect(await personal.json()).toMatchObject({ code: "unauthenticated" });
  expect((await page.request.get("/api/v2/me/ecosystem/name")).status()).toBe(401);

  const sessionRequest = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/v2/session" && response.status() === 200,
  );
  await page.goto("/");
  await sessionRequest;
  await expect(page.locator("#kc-login")).toBeVisible();
});

test("first login and navigation settings persist for the current account", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const base = new URL(baseURL!).origin;
  const realm = base + "/auth/realms/neiroot";
  const admin = base + "/auth/admin/realms/neiroot/users";
  const config = readFileSync(process.env.NEIROOT_TEST_ENV_FILE ?? "../../.env", "utf8");
  const secret = config.match(/^KEYCLOAK_PROVISIONER_SECRET=(.+)$/m)?.[1].trim();
  if (!secret) throw Error("Test provisioning client configuration is missing");
  const auth = await fetch(realm + "/protocol/openid-connect/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: "neiroot-provisioner",
      client_secret: secret,
    }),
  });
  expect(auth.status).toBe(200);
  const { access_token: token } = await auth.json();
  const adminHeaders = { Authorization: "Bearer " + token };
  const compose = JSON.parse(process.env.NEIROOT_TEST_COMPOSE_ARGS ?? '["compose"]') as string[];
  const sql = (input: string) => execFileSync("docker", [
    ...compose, "exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "core", "-At", "-v", "ON_ERROR_STOP=1",
  ], { cwd: "../..", input, encoding: "utf8" }).trim();

  const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
  const emails: string[] = [];
  const password = "PersonalEcosystemSynthetic!42";
  const ecosystemPath = "/api/v2/me/ecosystem";
  const ecosystemName = async (page: Page) => {
    const response = await page.request.get(base + ecosystemPath + "/name");
    expect(response.status()).toBe(200);
    return response.json();
  };
  const menuPath = "/api/v2/me/navigation";
  const modules = ["ecosystem", "money", "sales", "settings"];
  const moduleOrder = (page: Page) => page.locator('[data-nav-list="modules"]').evaluateAll(
    rows => rows.map(row => row.getAttribute("data-nav-id")),
  );
  const newPage = async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    contexts.push(context);
    return context.newPage();
  };
  const register = async (path: string) => {
    const email = `personal-${randomUUID()}@example.test`;
    emails.push(email);
    const phone = "+7" + randomInt(9_000_000_000, 10_000_000_000);
    const page = await newPage();
    await page.goto(base + path);
    await page.getByRole("link", { name: "Зарегистрироваться", exact: true }).click();
    const next = page.getByRole("button", { name: "Далее", exact: true });
    await expect(next).toBeVisible();
    await page.locator("#lastName").fill("Тест");
    await page.locator("#firstName").fill("Кабинет");
    await next.click();
    await expect(page.locator("#username")).toBeVisible();
    await page.locator("#username").fill(phone);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.locator("#password-confirm").fill(password);
    await page.getByRole("button", { name: "Зарегистрироваться", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Назовите личную экосистему" })).toBeVisible();
    return { page, email, phone };
  };
  const session = async (page: Page) => (await page.request.get(base + "/api/v2/session")).json();
  const ecosystem = async (page: Page) => (await page.request.get(base + ecosystemPath)).json();
  const menu = async (page: Page) => (await page.request.get(base + menuPath)).json();
  const put = async (page: Page, path: string, data: unknown) => page.request.put(base + path, {
    data, headers: { Origin: base, "X-CSRF-Token": (await session(page)).csrfToken },
  });

  try {
    const { page, email, phone } = await register("/enterprises/" + randomUUID());
    expect(await ecosystemName(page)).toEqual({ name: null });
    const [personal, concurrent] = await Promise.all([ecosystem(page), ecosystem(page)]);
    expect(personal).toEqual({ id: expect.any(String), name: null, enterprises: [] });
    expect(concurrent).toEqual(personal);

    await page.goto(base + "/enterprises/" + randomUUID());
    const name = page.getByRole("textbox", { name: "Название экосистемы" });
    await expect(name).toBeFocused();
    await expect(page.getByRole("button", { name: "Сохранить" })).toBeDisabled();
    expect((await put(page, ecosystemPath + "/name", { name: "   " })).status()).toBe(422);
    expect((await page.request.get(base + menuPath)).status()).toBe(403);
    expect((await put(page, menuPath + "/modules", { items: modules })).status()).toBe(403);
    await name.fill("Моя тестовая экосистема");
    await page.reload();
    await expect(name).toHaveValue("Моя тестовая экосистема");
    await name.press("Enter");
    await expect(page).toHaveURL(base + "/ecosystem/structure");
    await expect(page.getByText("В вашей экосистеме пока нет предприятий.")).toBeVisible();
    const ready = await ecosystem(page);
    expect(ready).toEqual({ ...personal, name: "Моя тестовая экосистема" });
    expect((await put(page, ecosystemPath + "/name", { name: ready.name })).status()).toBe(204);

    await page.getByRole("link", { name: "Настройки личной экосистемы" }).click();
    await name.fill("Новое тестовое название");
    await name.press("Enter");
    await expect(page).toHaveURL(base + "/ecosystem/structure");
    expect(await ecosystem(page)).toEqual({ ...personal, name: "Новое тестовое название" });
    expect(await ecosystemName(page)).toEqual({ name: "Новое тестовое название" });

    const companyMove = page.locator('[data-move-list="ecosystem"][data-move-id="employees"]');
    await expect(companyMove).toBeEnabled();
    await companyMove.press("Space");
    await companyMove.press("ArrowUp");
    await companyMove.press("Enter");
    await expect(page.getByText("Порядок меню сохранён.", { exact: true })).toBeAttached();
    expect((await menu(page)).sections.ecosystem.slice(0, 3)).toEqual(["structure", "employees", "businesses"]);

    const source = page.locator('[data-move-list="modules"][data-move-id="settings"]');
    const target = page.locator('[data-nav-list="modules"][data-nav-id="ecosystem"]');
    await moveRow(page, source, target, 0.01);
    const moved = ["settings", "ecosystem", "money", "sales"];
    await expect.poll(() => moduleOrder(page)).toEqual(moved);
    await expect.poll(async () => (await menu(page)).modules).toEqual(moved);
    await expect(page).toHaveURL(base + "/ecosystem/structure");
    await page.reload();
    await expect.poll(() => moduleOrder(page)).toEqual(moved);

    const other = await register("/");
    await other.page.getByRole("textbox", { name: "Название экосистемы" }).fill("Другая экосистема");
    await other.page.getByRole("button", { name: "Сохранить" }).click();
    await expect(other.page).toHaveURL(base + "/ecosystem/structure");
    expect((await ecosystem(other.page)).id).not.toBe(personal.id);
    expect(await ecosystemName(other.page)).toEqual({ name: "Другая экосистема" });
    expect((await menu(other.page)).modules).toEqual(modules);
    expect((await put(other.page, menuPath + "/modules", { items: moved, subject: (await session(page)).subject })).status()).toBe(400);
    expect((await put(other.page, menuPath + "/modules", { items: ["company", "sales"] })).status()).toBe(422);
    expect((await put(other.page, menuPath + "/modules/ecosystem/sections", { items: ["catalog"] })).status()).toBe(422);
    expect((await other.page.request.put(base + menuPath + "/modules", { data: { items: moved }, headers: { Origin: base } })).status()).toBe(403);

    for (const username of [email, phone]) {
      const device = await newPage();
      await device.goto(base);
      await device.locator("#username").fill(username);
      await device.locator("#password").fill(password);
      await device.locator("#kc-login").click();
      await expect(device).toHaveURL(base + "/ecosystem/structure");
      expect(await ecosystem(device)).toEqual({ ...personal, name: "Новое тестовое название" });
      await expect.poll(() => moduleOrder(device)).toEqual(moved);
      await device.setViewportSize({ width: 390, height: 844 });
      await device.getByRole("button", { name: "Открыть меню" }).click();
      await expect(device.getByRole("dialog", { name: "Главное меню" })).toBeVisible();
      await expect.poll(() => moduleOrder(device)).toEqual(moved);
      await expect(device.locator('[data-move-list="modules"]').first()).toHaveCSS("opacity", "0");
    }
  } finally {
    for (const context of contexts) {
      try {
        const response = await context.request.get(base + "/api/v2/session");
        if (response.ok()) {
          const current = await response.json();
          if (current.authenticated) {
            await context.request.post(base + "/api/auth/logout", {
              headers: { Origin: base, "X-CSRF-Token": current.csrfToken },
            });
          }
        }
      } finally {
        await context.close();
      }
    }
    for (const email of emails) {
      const response = await fetch(admin + "?exact=true&email=" + encodeURIComponent(email), { headers: adminHeaders });
      expect(response.status).toBe(200);
      for (const { id } of await response.json() as { id: string }[]) {
        expect(id).toMatch(/^[a-f0-9-]{36}$/);
        sql(`BEGIN;
DELETE FROM settings.account_navigation_orders WHERE subject='${id}';
DELETE FROM ecosystem.personal_ecosystems WHERE subject='${id}';
COMMIT;`);
        const removed = await fetch(admin + "/" + id, { method: "DELETE", headers: adminHeaders });
        expect(removed.status).toBe(204);
      }
    }
  }
});
