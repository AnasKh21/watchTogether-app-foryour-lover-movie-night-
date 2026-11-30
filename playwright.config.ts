import { defineConfig } from "@playwright/test";

// Two-seat end-to-end checks against a throwaway server (e2e/global-setup.ts).
// They use this laptop's live services (coturn, Jellyfin, prepared films), so
// they are not part of `make check`; the qa-tester agent runs them.
export default defineConfig({
  testDir: "e2e",
  workers: 1, // one shared room per server
  timeout: 120_000,
  retries: 0,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  use: {
    baseURL: "http://localhost:8099",
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
    },
  },
});
