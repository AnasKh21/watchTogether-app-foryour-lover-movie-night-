import { describe, expect, it } from "vitest";
import { bufferReader, computeFileHash } from "../../server/store/file-hash.js";
import { createFilmStore, emptyFilmStoreData, type FilmStoreData } from "../../server/store/films.js";

const HASH_A = "aaaaaaaaaaaaaaaa" + "1".repeat(48);
const HASH_B = "bbbbbbbbbbbbbbbb" + "2".repeat(48);

function setup(data: FilmStoreData = emptyFilmStoreData()) {
  const saved: string[] = [];
  const store = createFilmStore(data, { save: (d) => saved.push(JSON.stringify(d)) });
  return { store, saved };
}

// Eng review O7: app-owned Film records with an id that is stable across
// media-path changes; one JSON document, saved whole on every change.
describe("upsertByHash", () => {
  it("creates a film with the defaults and an id derived from the hash", () => {
    const { store, saved } = setup();
    const f = store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/Heat.mkv", tmdbId: 949 });
    expect(f).toEqual({
      id: "aaaaaaaaaaaaaaaa",
      fileHash: HASH_A,
      sourcePath: "/media/Heat.mkv",
      tmdbId: 949,
      prepState: "none",
      renditions: [],
      keep: false,
      lastNightAt: null,
    });
    expect(saved).toHaveLength(1);
    expect(JSON.parse(saved[0]!)).toEqual({ films: [f] });
  });

  it("keeps the same id when the file moves, and only updates sourcePath", () => {
    const { store } = setup();
    const before = store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/Heat.mkv" });
    store.setPrepState(before.id, "ready", ["main", "720p"]);
    store.setKeep(before.id, true);
    const after = store.upsertByHash({ fileHash: HASH_A, sourcePath: "/mnt/films/Heat (1995)/Heat.mkv" });
    expect(after.id).toBe(before.id);
    expect(after.sourcePath).toBe("/mnt/films/Heat (1995)/Heat.mkv");
    expect(after).toMatchObject({ prepState: "ready", renditions: ["main", "720p"], keep: true });
    expect(store.all()).toHaveLength(1);
  });

  it("keeps the id across a real move: same bytes read through a different path", async () => {
    const content = Buffer.alloc(3 * 1024 * 1024, 7);
    content.write("the end", content.length - 7);
    const { store } = setup();
    const a = store.upsertByHash({ fileHash: await computeFileHash(bufferReader(content)), sourcePath: "/old/film.mkv" });
    const b = store.upsertByHash({ fileHash: await computeFileHash(bufferReader(Buffer.from(content))), sourcePath: "/new/film.mkv" });
    expect(b.id).toBe(a.id);
    expect(store.get(a.id)?.sourcePath).toBe("/new/film.mkv");
  });

  it("does not save when nothing changed", () => {
    const { store, saved } = setup();
    store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv", jellyfinItemId: "j1" });
    store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv" });
    store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv", jellyfinItemId: "j1" });
    expect(saved).toHaveLength(1);
    expect(store.get("aaaaaaaaaaaaaaaa")?.jellyfinItemId).toBe("j1");
  });

  it("fills in metadata learnt later", () => {
    const { store } = setup();
    store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv" });
    const f = store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv", tmdbId: 12, jellyfinItemId: "j9" });
    expect(f).toMatchObject({ tmdbId: 12, jellyfinItemId: "j9" });
  });

  it("keeps different files apart", () => {
    const { store } = setup();
    store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv" });
    store.upsertByHash({ fileHash: HASH_B, sourcePath: "/media/b.mkv" });
    expect(store.all().map((f) => f.id)).toEqual(["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"]);
    expect(store.byHash(HASH_B)?.sourcePath).toBe("/media/b.mkv");
  });

  it("refuses two different hashes that share an id prefix", () => {
    const { store } = setup();
    store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv" });
    expect(() => store.upsertByHash({ fileHash: "aaaaaaaaaaaaaaaa" + "9".repeat(48), sourcePath: "/x" })).toThrow(/collision/);
  });

  it("refuses a hash that is not hex", () => {
    const { store } = setup();
    expect(() => store.upsertByHash({ fileHash: "not-a-hash", sourcePath: "/x" })).toThrow(RangeError);
  });

  it("works on a document loaded from disk", () => {
    const loaded: FilmStoreData = JSON.parse(
      JSON.stringify({
        films: [{ id: "aaaaaaaaaaaaaaaa", fileHash: HASH_A, sourcePath: "/a", prepState: "ready", renditions: ["main"], keep: false, lastNightAt: 5 }],
      }),
    );
    const { store } = setup(loaded);
    expect(store.upsertByHash({ fileHash: HASH_A, sourcePath: "/b" }).lastNightAt).toBe(5);
  });
});

describe("markNight, setKeep, setPrepState", () => {
  const withFilm = () => {
    const s = setup();
    const f = s.store.upsertByHash({ fileHash: HASH_A, sourcePath: "/media/a.mkv" });
    return { ...s, id: f.id };
  };

  it("records the last night and never moves it backwards", () => {
    const { store, id } = withFilm();
    expect(store.markNight(id, 2_000)?.lastNightAt).toBe(2_000);
    expect(store.markNight(id, 5_000)?.lastNightAt).toBe(5_000);
    expect(store.markNight(id, 3_000)?.lastNightAt).toBe(5_000);
  });

  it("toggles keep", () => {
    const { store, id } = withFilm();
    expect(store.setKeep(id, true)?.keep).toBe(true);
    expect(store.setKeep(id, false)?.keep).toBe(false);
  });

  it.each([
    ["queued", undefined, []],
    ["preparing", ["main"], ["main"]],
    ["ready", ["main", "720p"], ["main", "720p"]],
    ["failed", undefined, []],
  ] as const)("sets %s (renditions %j)", (state, renditions, expected) => {
    const { store, id } = withFilm();
    const f = store.setPrepState(id, state, renditions);
    expect(f?.prepState).toBe(state);
    expect(f?.renditions).toEqual(expected);
  });

  it("clears the renditions when the prepared copy is gone (state none)", () => {
    const { store, id } = withFilm();
    store.setPrepState(id, "ready", ["main", "720p"]);
    expect(store.setPrepState(id, "none")?.renditions).toEqual([]);
  });

  it("keeps the renditions list when the state moves without one", () => {
    const { store, id } = withFilm();
    store.setPrepState(id, "preparing", ["main"]);
    expect(store.setPrepState(id, "failed")?.renditions).toEqual(["main"]);
  });

  it("refuses an unknown state", () => {
    const { store, id } = withFilm();
    expect(() => store.setPrepState(id, "done" as never)).toThrow(RangeError);
  });

  it("returns null for an unknown film and saves nothing", () => {
    const { store, saved } = withFilm();
    const n = saved.length;
    expect(store.markNight("nope", 1)).toBeNull();
    expect(store.setKeep("nope", true)).toBeNull();
    expect(store.setPrepState("nope", "ready")).toBeNull();
    expect(saved).toHaveLength(n);
  });

  it("saves the whole document on every change", () => {
    const { store, saved, id } = withFilm();
    store.markNight(id, 9);
    store.setKeep(id, true);
    store.setPrepState(id, "queued");
    expect(saved).toHaveLength(4);
    expect(JSON.parse(saved.at(-1)!).films[0]).toMatchObject({ lastNightAt: 9, keep: true, prepState: "queued" });
  });
});
