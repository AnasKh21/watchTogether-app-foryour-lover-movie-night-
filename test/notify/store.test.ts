import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createPushStore, emptyPushData, loadPushData, MAX_PER_PERSON, type PushData } from "../../server/notify/store.js";

const keys = { p256dh: "p", auth: "a" };
const sub = (n: number) => ({ endpoint: `https://web.push.apple.com/dev${n}`, keys });

function setup() {
  let t = 1000;
  const saves: PushData[] = [];
  const store = createPushStore(emptyPushData(), {
    now: () => t++,
    save: (d) => saves.push(JSON.parse(JSON.stringify(d)) as PushData),
  });
  return { store, saves };
}

describe("push store", () => {
  it("adds per person and saves", () => {
    const { store, saves } = setup();
    expect(store.add("me", sub(1))).toBe(1);
    expect(store.add("her", sub(2))).toBe(1);
    expect(store.list("me")).toEqual([{ ...sub(1), addedAt: 1000 }]);
    expect(store.list("her").map((s) => s.endpoint)).toEqual([sub(2).endpoint]);
    expect(store.list("nobody")).toEqual([]);
    expect(saves).toHaveLength(2);
  });

  it("dedupes by endpoint, refreshing keys and moving it to the newest slot", () => {
    const { store } = setup();
    store.add("me", sub(1));
    store.add("me", sub(2));
    expect(store.add("me", { ...sub(1), keys: { p256dh: "p2", auth: "a2" } })).toBe(2);
    expect(store.list("me").map((s) => [s.endpoint, s.keys.p256dh])).toEqual([
      [sub(2).endpoint, "p"],
      [sub(1).endpoint, "p2"],
    ]);
  });

  it("moves an endpoint to the person who subscribed it last", () => {
    const { store } = setup();
    store.add("me", sub(1));
    store.add("her", sub(1));
    expect(store.list("me")).toEqual([]);
    expect(store.list("her")).toHaveLength(1);
    expect(store.data().people).not.toHaveProperty("me");
  });

  it(`keeps at most ${MAX_PER_PERSON} per person, newest wins`, () => {
    const { store } = setup();
    for (let i = 1; i <= 7; i++) store.add("me", sub(i));
    expect(store.list("me").map((s) => s.endpoint)).toEqual([3, 4, 5, 6, 7].map((i) => sub(i).endpoint));
  });

  it("removes one endpoint, only for its person when given, saving only on change", () => {
    const { store, saves } = setup();
    store.add("me", sub(1));
    store.add("her", sub(2));
    const before = saves.length;
    expect(store.remove(sub(2).endpoint, "me")).toBe(false);
    expect(store.remove("https://web.push.apple.com/none")).toBe(false);
    expect(saves).toHaveLength(before);
    expect(store.remove(sub(2).endpoint, "her")).toBe(true);
    expect(store.list("her")).toEqual([]);
    expect(saves).toHaveLength(before + 1);
  });

  it("removes many with one save", () => {
    const { store, saves } = setup();
    store.add("me", sub(1));
    store.add("me", sub(2));
    store.add("her", sub(3));
    const before = saves.length;
    expect(store.removeMany([sub(1).endpoint, sub(3).endpoint, "https://x/unknown"])).toBe(2);
    expect(saves).toHaveLength(before + 1);
    expect(store.list("me").map((s) => s.endpoint)).toEqual([sub(2).endpoint]);
    expect(store.removeMany([])).toBe(0);
    expect(saves).toHaveLength(before + 1);
  });

  it("loads data/push.json, or starts empty", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "oc-push-"));
    try {
      const file = path.join(tmp, "push.json");
      expect(loadPushData(file)).toEqual(emptyPushData());
      writeFileSync(file, JSON.stringify({ people: { me: [{ ...sub(1), addedAt: 5 }] } }));
      expect(createPushStore(loadPushData(file)).list("me")).toHaveLength(1);
      writeFileSync(file, JSON.stringify({ people: [] }));
      expect(loadPushData(file)).toEqual(emptyPushData());
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
