import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const SPIKE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../spike");

describe("browser scripts", () => {
  it.each(["sw.js", "notify.js"])("%s parses (node --check)", (file) => {
    expect(() => execFileSync(process.execPath, ["--check", path.join(SPIKE, file)], { stdio: "pipe" })).not.toThrow();
  });

  it("notify.js exposes window.OurNotify and is safe without push or audio", () => {
    const listeners: string[] = [];
    const window: Record<string, unknown> = {
      isSecureContext: false,
      addEventListener: (type: string) => listeners.push(type),
    };
    const navigator = { userAgent: "Mozilla/5.0 (X11; Linux x86_64)", platform: "Linux x86_64", maxTouchPoints: 0 };
    const posted: string[] = [];
    const fetch = (url: string) => (posted.push(url), Promise.resolve({ ok: true }));
    const button = { textContent: "", dataset: {} as Record<string, string>, disabled: false, setAttribute() {}, addEventListener() {} };
    runInNewContext(readFileSync(path.join(SPIKE, "notify.js"), "utf8"), { window, navigator, fetch, console });

    const api = window.OurNotify as {
      subscribeButton: (el: unknown) => void;
      chime: () => boolean;
      state: () => string;
    };
    expect(Object.keys(api).sort()).toEqual(["chime", "refresh", "setSender", "state", "subscribeButton"]);
    expect(api.chime()).toBe(false); // no Web Audio here: no error
    api.subscribeButton(button);
    expect(api.state()).toBe("unsupported");
    expect(button.dataset.notifyState).toBe("unsupported");
    expect(button.textContent).toMatch(/aren't available/);
    expect(listeners).toEqual(expect.arrayContaining(["pointerdown", "touchend"]));
    expect(posted).toContain("/api/log"); // no sender: logs over HTTP
  });

  it("notify.js tells an iPhone in Safari to add the app to the Home Screen", () => {
    const window: Record<string, unknown> = { isSecureContext: true, addEventListener() {}, matchMedia: () => ({ matches: false }) };
    const navigator = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", platform: "iPhone", maxTouchPoints: 5, standalone: false };
    const sent: unknown[] = [];
    const button = { textContent: "", dataset: {} as Record<string, string>, disabled: false, setAttribute() {}, addEventListener() {} };
    const hint = { textContent: "" };
    runInNewContext(readFileSync(path.join(SPIKE, "notify.js"), "utf8"), {
      window,
      navigator,
      matchMedia: window.matchMedia,
      fetch: () => Promise.reject(new Error("no fetch expected")),
      console,
    });
    const api = window.OurNotify as { subscribeButton: (el: unknown, o: unknown) => void; state: () => string };
    api.subscribeButton(button, { hint, send: (m: unknown) => sent.push(m) });
    expect(api.state()).toBe("needs-home-screen");
    expect(button.textContent).toBe("Add Our Cinema to your Home Screen first");
    expect(hint.textContent).toMatch(/Add to Home Screen/);
    expect(sent).toEqual([{ type: "log", check: "notify", event: "state", data: { state: "needs-home-screen" } }]);
  });
});
