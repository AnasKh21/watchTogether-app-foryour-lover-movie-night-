import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AWAY_AFTER_MS } from "../../server/room/room.js";

// The theatre page's heartbeat and the room's "away" limit live in two files.
// With only two beats of margin, two late beats on a busy phone falsely paused
// the film for both ("you stepped away"). Keep at least four beats of margin.
describe("heartbeat margin", () => {
  it("the page beats at least 4 times within the away limit", () => {
    const src = readFileSync(new URL("../../spike/sync.js", import.meta.url), "utf8");
    const m = /const BEAT_INTERVAL_MS = (\d+);/.exec(src);
    expect(m, "spike/sync.js must declare BEAT_INTERVAL_MS").not.toBeNull();
    const beat = Number(m![1]);
    expect(AWAY_AFTER_MS / beat).toBeGreaterThanOrEqual(4);
  });
});
