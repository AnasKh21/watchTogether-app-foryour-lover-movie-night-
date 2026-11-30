import { expect, test } from "@playwright/test";
import { openSeats } from "./seats.js";

test("the camera call connects through the relay, relay-only", async ({ browser }) => {
  const { logs } = await openSeats(browser, "/sync.html");
  await expect
    .poll(() => logs().filter((e) => e.check === "call" && e.event === "pc-state" && e.data?.state === "connected").length, { timeout: 45_000 })
    .toBeGreaterThanOrEqual(2);
  const types = logs().filter((e) => e.check === "call" && e.event === "ice-types");
  expect(types.length).toBeGreaterThan(0);
  for (const t of types) expect(t.data).toMatchObject({ local: "relay", remote: "relay", relayOnly: true });
});
