import { describe, expect, it } from "vitest";
import { mergeWslConfig, WSL2_SETTINGS } from "../../ops/wslconfig.js";

describe("WSL2_SETTINGS", () => {
  it("asks for mirrored networking and no idle shutdown", () => {
    expect(WSL2_SETTINGS).toEqual([
      ["networkingMode", "mirrored"],
      ["vmIdleTimeout", "-1"],
    ]);
  });
});

describe("mergeWslConfig", () => {
  it("writes a fresh [wsl2] section into an empty file", () => {
    expect(mergeWslConfig("")).toEqual({ text: "[wsl2]\nnetworkingMode=mirrored\nvmIdleTimeout=-1\n", changed: true });
  });

  it("keeps other keys, comments and sections, adding ours inside [wsl2]", () => {
    const before = "# mine\n[wsl2]\nmemory=8GB\nprocessors=4\n\n[experimental]\nautoMemoryReclaim=gradual\n";
    const { text, changed } = mergeWslConfig(before);
    expect(changed).toBe(true);
    expect(text).toBe(
      "# mine\n[wsl2]\nmemory=8GB\nprocessors=4\nnetworkingMode=mirrored\nvmIdleTimeout=-1\n\n[experimental]\nautoMemoryReclaim=gradual\n",
    );
  });

  it("appends [wsl2] after other sections when it is missing", () => {
    const { text } = mergeWslConfig("[experimental]\nsparseVhd=true");
    expect(text).toBe("[experimental]\nsparseVhd=true\n\n[wsl2]\nnetworkingMode=mirrored\nvmIdleTimeout=-1\n");
  });

  it("replaces a different value (NAT) and is case-insensitive about names", () => {
    const { text } = mergeWslConfig("[WSL2]\nnetworkingmode = NAT\nvmIdleTimeout=60000\n");
    expect(text).toBe("[WSL2]\nnetworkingMode=mirrored\nvmIdleTimeout=-1\n");
  });

  it("changes nothing when already set, even with different spacing or no final newline", () => {
    for (const before of [
      "[wsl2]\nnetworkingMode=mirrored\nvmIdleTimeout=-1\n",
      "[wsl2]\r\nnetworkingMode = Mirrored\r\nvmIdleTimeout = -1",
    ]) {
      expect(mergeWslConfig(before)).toEqual({ text: before, changed: false });
    }
  });

  it("is stable when run twice", () => {
    const once = mergeWslConfig("[wsl2]\nmemory=4GB\n").text;
    expect(mergeWslConfig(once)).toEqual({ text: once, changed: false });
  });

  it("keeps Windows line endings and a BOM", () => {
    const { text } = mergeWslConfig("﻿[wsl2]\r\nmemory=4GB\r\n");
    expect(text).toBe("﻿[wsl2]\r\nmemory=4GB\r\nnetworkingMode=mirrored\r\nvmIdleTimeout=-1\r\n");
  });

  it("does not take a commented-out line or another section's key as ours", () => {
    const before = "[wsl2]\n# networkingMode=NAT\n[other]\nvmIdleTimeout=5\n";
    expect(mergeWslConfig(before).text).toBe(
      "[wsl2]\n# networkingMode=NAT\nnetworkingMode=mirrored\nvmIdleTimeout=-1\n[other]\nvmIdleTimeout=5\n",
    );
  });

  it("fixes our keys in a second [wsl2] section too", () => {
    const { text } = mergeWslConfig("[wsl2]\nmemory=4GB\n[wsl2]\nnetworkingMode=nat\n");
    expect(text).toBe("[wsl2]\nmemory=4GB\nvmIdleTimeout=-1\n[wsl2]\nnetworkingMode=mirrored\n");
  });
});
