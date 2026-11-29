import { defineConfig, devices } from "@playwright/test";

const port = process.env.E2E_PORT ?? "3100";
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  // Specs with in-process workers share the database and job queues.
  workers: 1,
  use: { baseURL },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "chromium-headed",
      outputDir: "artifacts",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        screenshot: "on",
      },
    },
  ],
  webServer: {
    // Start Next directly: on Windows a corepack -> pnpm -> next chain is not torn down and hangs the run.
    command: `node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port ${port}`,
    cwd: "apps/web",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    env: { PROVIDER_MODE: "fake" },
  },
});
