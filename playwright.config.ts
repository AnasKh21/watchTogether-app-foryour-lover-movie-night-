import { defineConfig } from "@playwright/test";

// Each run gets its own port, set once here and inherited by the workers, so
// two e2e runs (e.g. a subagent's and the main one) never share a server.
process.env.E2E_PORT ??= String(20000 + Math.floor(Math.random() * 20000));
const PORT = Number(process.env.E2E_PORT);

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
    baseURL: `http://localhost:${PORT}`,
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
    },
  },
});
