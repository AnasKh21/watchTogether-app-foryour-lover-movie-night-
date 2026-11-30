import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  authorizationHeader,
  createJellyfinClient,
  ensureJellyfin,
  hostPathFor,
  loadCredentials,
  saveCredentials,
  type JellyfinCredentials,
} from "../../server/library/jellyfin.js";
import { startFakeJellyfin, type FakeJellyfin } from "./fake-jellyfin.js";

const MEDIA = "/home/me/films";
let jf: FakeJellyfin;
let tmp: string;

beforeEach(async () => {
  jf = await startFakeJellyfin();
  tmp = mkdtempSync(path.join(tmpdir(), "oc-jf-"));
});
afterEach(async () => {
  await jf.close();
  rmSync(tmp, { recursive: true, force: true });
});

let counter = 0;
const randomBytes = (n: number) => Buffer.alloc(n, ++counter);

function setup(initial: JellyfinCredentials | null = null) {
  let stored = initial;
  const saves: JellyfinCredentials[] = [];
  const client = createJellyfinClient({ baseUrl: jf.url + "/", hostMediaDir: MEDIA, deviceId: "dev-1" });
  const deps = {
    client,
    load: () => (stored ? { ...stored } : null),
    save: (c: JellyfinCredentials) => {
      stored = { ...c };
      saves.push({ ...c });
    },
    randomBytes,
  };
  return { client, deps, saves, stored: () => stored };
}

describe("hostPathFor", () => {
  it("maps /media paths to the host media folder and refuses the rest", () => {
    expect(hostPathFor("/media/Heat (1995)/Heat.mkv", MEDIA)).toBe("/home/me/films/Heat (1995)/Heat.mkv");
    expect(hostPathFor("/media/../etc/passwd", MEDIA)).toBeNull();
    expect(hostPathFor("/mediafiles/x.mkv", MEDIA)).toBeNull();
    expect(hostPathFor("/media", MEDIA)).toBeNull();
  });
});

describe("authorizationHeader", () => {
  it("uses the MediaBrowser form, with the token when there is one", () => {
    expect(authorizationHeader("d1")).toBe('MediaBrowser Client="Our Cinema", Device="Our Cinema server", DeviceId="d1", Version="1.0.0"');
    expect(authorizationHeader("d1", "t")).toMatch(/, Token="t"$/);
  });
});

describe("ensureJellyfin", () => {
  it("completes the wizard, saves the password first, gets an API key and adds the Films library", async () => {
    const { client, deps, saves, stored } = setup();
    const creds = await ensureJellyfin(deps);

    expect(jf.state.wizardDone).toBe(true);
    expect(jf.state.users).toEqual([{ name: "ourcinema", password: creds.password, id: "user-1" }]);
    expect(creds.password).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // the password was on disk before the wizard set it
    expect(saves[0]!.password).toBe(creds.password);
    expect(saves[0]!.apiKey).toBeUndefined();
    const firstWizardCall = jf.requests.findIndex((r) => r.path === "/Startup/User" && r.method === "POST");
    expect(firstWizardCall).toBeGreaterThan(0);

    expect(creds).toMatchObject({ userName: "ourcinema", userId: "user-1", apiKey: "key-2" });
    expect(stored()).toEqual(creds);
    expect(jf.state.keys.map((k) => k.AppName)).toEqual(["Our Cinema"]);
    expect(jf.state.folders).toEqual([{ Name: "Films", Locations: ["/media"], CollectionType: "movies" }]);
    const add = jf.requests.find((r) => r.method === "POST" && r.path.startsWith("/Library/VirtualFolders"))!;
    expect(add.path).toContain("refreshLibrary=true");
    expect(add.auth).toContain('Token="key-2"');
    expect(client.hasAuth()).toBe(true);
  });

  it("is a no-op on the next start: no wizard, no new key, no second library", async () => {
    const first = setup();
    const creds = await ensureJellyfin(first.deps);
    const before = jf.requests.length;

    const again = setup(creds);
    const same = await ensureJellyfin(again.deps);
    expect(same).toEqual(creds);
    expect(again.saves).toEqual([]);
    const paths = jf.requests.slice(before).map((r) => `${r.method} ${r.path.split("?")[0]}`);
    expect(paths).toEqual(["GET /System/Info/Public", "GET /System/Info", "GET /Library/VirtualFolders"]);
    expect(jf.state.keys).toHaveLength(1);
    expect(jf.state.folders).toHaveLength(1);
  });

  it("logs in again for a new key when the saved one is refused", async () => {
    const creds = await ensureJellyfin(setup().deps);
    jf.state.keys = [];
    const s = setup(creds);
    const fresh = await ensureJellyfin(s.deps);
    expect(fresh.apiKey).not.toBe(creds.apiKey);
    expect(jf.state.keys).toHaveLength(1);
  });

  it("finds the key in GET /Auth/Keys when the server answers 204", async () => {
    jf.state.keysReturn204 = true;
    const creds = await ensureJellyfin(setup().deps);
    expect(creds.apiKey).toBe(jf.state.keys[0]!.AccessToken);
  });

  it("explains what to do when Jellyfin was set up by hand", async () => {
    jf.state.wizardDone = true;
    await expect(ensureJellyfin(setup().deps)).rejects.toThrow(/apiKey/);
  });

  it("keeps an existing library on /media", async () => {
    jf.state.folders.push({ Name: "Movies", Locations: ["/media/"], CollectionType: "movies" });
    await ensureJellyfin(setup().deps);
    expect(jf.state.folders).toHaveLength(1);
  });
});

describe("credentials file", () => {
  it("is written with mode 0600 and read back", () => {
    const file = path.join(tmp, "jellyfin.json");
    const c: JellyfinCredentials = { deviceId: "d", userName: "ourcinema", password: "p", userId: "u", apiKey: "k" };
    saveCredentials(file, c);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(loadCredentials(file)).toEqual(c);
    expect(loadCredentials(path.join(tmp, "missing.json"))).toBeNull();
  });
});

describe("catalogue calls", () => {
  async function ready() {
    const s = setup();
    await ensureJellyfin(s.deps);
    return s.client;
  }

  it("lists films with metadata and the host path", async () => {
    jf.state.items.push(
      {
        Id: "i1",
        Name: "Heat",
        Path: "/media/Heat (1995)/Heat.mkv",
        ProductionYear: 1995,
        Overview: "Cops and robbers.",
        RunTimeTicks: 102_000_000_000,
        ImageTags: { Primary: "tag1" },
        ProviderIds: { Tmdb: "949" },
      },
      { Id: "i2", Name: "home", Path: "/elsewhere/home.mp4" },
    );
    const client = await ready();
    expect(await client.listFilms()).toEqual([
      {
        itemId: "i1",
        name: "Heat",
        year: 1995,
        overview: "Cops and robbers.",
        runtimeS: 10_200,
        imageTag: "tag1",
        containerPath: "/media/Heat (1995)/Heat.mkv",
        hostPath: "/home/me/films/Heat (1995)/Heat.mkv",
        tmdbId: 949,
      },
      { itemId: "i2", name: "home", year: null, overview: null, runtimeS: null, imageTag: null, containerPath: "/elsewhere/home.mp4", hostPath: null },
    ]);
    const list = jf.requests.find((r) => r.method === "GET" && r.path.startsWith("/Items?"))!;
    const q = new URL(list.path, "http://x").searchParams;
    expect(q.get("IncludeItemTypes")).toBe("Movie,Video");
    expect(q.get("Recursive")).toBe("true");
    expect(q.get("userId")).toBe("user-1");
  });

  it("lists text subtitle tracks, embedded and external, with language", async () => {
    jf.state.items.push({
      Id: "i1",
      Name: "Heat",
      Path: "/media/Heat.mkv",
      MediaSources: [
        {
          MediaStreams: [
            { Type: "Video", Index: 0 },
            { Type: "Subtitle", Index: 2, Codec: "PGSSUB", Language: "fre", IsTextSubtitleStream: false },
            { Type: "Subtitle", Index: 3, Codec: "subrip", Language: "eng", IsTextSubtitleStream: true, DisplayTitle: "English" },
            { Type: "Subtitle", Index: 4, Codec: "srt", Language: "spa", IsTextSubtitleStream: true, IsExternal: true, Path: "/media/Heat.es.srt" },
          ],
        },
      ],
    });
    const client = await ready();
    expect(await client.subtitleFiles("i1")).toEqual([
      { index: 3, language: "eng", codec: "subrip", title: "English", external: false, containerPath: null, hostPath: null },
      { index: 4, language: "spa", codec: "srt", title: null, external: true, containerPath: "/media/Heat.es.srt", hostPath: "/home/me/films/Heat.es.srt" },
    ]);
  });

  it("fetches posters with the token, null when there is none", async () => {
    jf.state.items.push({ Id: "i1", Name: "A", Path: "/media/a.mkv", ImageTags: { Primary: "t" } }, { Id: "i2", Name: "B", Path: "/media/b.mkv" });
    const client = await ready();
    const p = await client.poster("i1", { tag: "t", maxWidth: 300 });
    expect(p).toEqual({ body: Buffer.from("poster:i1:300"), contentType: "image/webp" });
    expect(jf.requests.at(-1)!.auth).toContain("Token=");
    expect(await client.poster("i2")).toBeNull();
  });
});
