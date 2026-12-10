import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { E2E_ENV, E2E_PORT } from "./e2e/env";

/**
 * One end-to-end happy path against a production build (`next build && next start`) on
 * its own port and database, so it can run next to `npm run dev`.
 * Locally it uses the installed Google Chrome; CI installs Playwright's Chromium.
 */
const hasChrome = existsSync("/Applications/Google Chrome.app") || existsSync("/usr/bin/google-chrome");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    storageState: "e2e/.auth/state.json",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], ...(hasChrome && !process.env.CI ? { channel: "chrome" } : {}), viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    command: `npx next build && npx next start --port ${E2E_PORT}`,
    url: `http://localhost:${E2E_PORT}`,
    env: E2E_ENV,
    timeout: 240_000,
    reuseExistingServer: !process.env.CI,
  },
});
