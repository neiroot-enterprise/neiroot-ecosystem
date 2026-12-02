import { expect, test } from "@playwright/test";

test("the Compose site reaches the v2 API and redirects guests to Keycloak", async ({ page }) => {
  const session = await page.request.get("/api/v2/session");
  expect(session.status()).toBe(200);
  expect(await session.json()).toEqual({ authenticated: false });

  const personal = await page.request.get("/api/v2/me/ecosystem");
  expect(personal.status()).toBe(401);
  expect(await personal.json()).toMatchObject({ code: "unauthenticated" });

  const sessionRequest = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/v2/session" && response.status() === 200,
  );
  await page.goto("/");
  await sessionRequest;
  await expect(page.locator("#kc-login")).toBeVisible();
});
