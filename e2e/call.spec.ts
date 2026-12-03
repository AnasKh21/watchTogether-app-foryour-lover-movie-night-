import { expect, test } from "@playwright/test";
import { openSeats } from "./seats.js";

test("the camera call connects through the relay, relay-only", async ({ browser }) => {
  const { logs } = await openSeats(browser, "/sync.html");
  await expect
    .poll(() => logs().filter((e) => e.check === "call" && e.event === "pc-state" && e.data?.state === "connected").length, { timeout: 45_000 })
    .toBeGreaterThanOrEqual(2);
  // "ice-types" is logged after an async getStats() that follows "connected":
  // wait for it instead of reading the log once (a fast run used to see none).
  const iceTypes = () => logs().filter((e) => e.check === "call" && e.event === "ice-types");
  await expect.poll(() => iceTypes().length, { timeout: 15_000 }).toBeGreaterThan(0);
  const types = iceTypes();
  for (const t of types) expect(t.data).toMatchObject({ local: "relay", remote: "relay", relayOnly: true });
});
