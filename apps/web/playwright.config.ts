import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 45000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    browserName: "chromium",
    channel: "chrome",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "visual",
      testMatch: "personal-ecosystem.visual.spec.ts",
      use: { baseURL: "http://127.0.0.1:5173" },
    },
    {
      name: "integration",
      testMatch: ["personal-ecosystem.integration.spec.ts", "auth-theme.spec.ts", "auth-registration.spec.ts", "workspace-employees.integration.spec.ts"],
      use: { baseURL: process.env.NEIROOT_TEST_BASE_URL ?? "https://localhost:8443", ignoreHTTPSErrors: false },
    },
  ],
  webServer: process.env.NEIROOT_INTEGRATION
    ? undefined
    : { command: "npm run dev", url: "http://127.0.0.1:5173", reuseExistingServer: true },
});

