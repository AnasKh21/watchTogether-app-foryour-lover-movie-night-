import { describe, expect, it } from "vitest";
import {
  DENIED_PEER_RANGES,
  ipv4ToInt,
  isTailnetIp,
  RELAY_MAX_PORT,
  RELAY_MIN_PORT,
  renderTurnserverConf,
} from "../../server/rtc/turnserver-conf.js";

const INPUT = {
  tailscaleIp: "100.101.102.103",
  realm: "tail1234.ts.net",
  secret: "ab".repeat(32),
};

const lines = (conf: string) => conf.split("\n").filter((l) => l && !l.startsWith("#"));

/** [start, end] as integers for an IPv4 "a.b.c.d" or "a.b.c.d-e.f.g.h"; null for IPv6. */
function v4Range(spec: string): [number, number] | null {
  const [a = "", b = a] = spec.split("-");
  const lo = ipv4ToInt(a);
  const hi = ipv4ToInt(b);
  return lo === null || hi === null ? null : [lo, hi];
}

const TAILNET: [number, number] = [ipv4ToInt("100.64.0.0")!, ipv4ToInt("100.127.255.255")!];
const overlaps = (x: [number, number], y: [number, number]) => x[0] <= y[1] && y[0] <= x[1];

describe("constants", () => {
  // 41 ports ran out: every reconnect/Resync takes new relay ports while the
  // old ones stay held ~10 min ("no available ports" in coturn's log).
  it("relays on UDP 49160-49999 (840 ports, room for reconnects)", () => {
    expect(RELAY_MIN_PORT).toBe(49160);
    expect(RELAY_MAX_PORT).toBe(49999);
    expect(RELAY_MAX_PORT - RELAY_MIN_PORT + 1).toBeGreaterThanOrEqual(800);
  });
});

describe("renderTurnserverConf", () => {
  const conf = renderTurnserverConf(INPUT);
  const l = lines(conf);

  it("listens on 3478 at the Tailscale IP and relays from it", () => {
    expect(l).toContain("listening-port=3478");
    expect(l).toContain("listening-ip=100.101.102.103");
    // the PC test seat (Windows browser, no Tailscale) reaches the relay on loopback
    expect(l).toContain("listening-ip=127.0.0.1");
    expect(l).toContain("relay-ip=100.101.102.103");
    expect(l).toContain("relay-ip=100.101.102.103");
    expect(l).toContain("external-ip=100.101.102.103");
    expect(l).toContain("min-port=49160");
    expect(l).toContain("max-port=49999");
  });

  it("uses TURN REST credentials with the tailnet as realm", () => {
    expect(l).toContain("use-auth-secret");
    expect(l).toContain(`static-auth-secret=${"ab".repeat(32)}`);
    expect(l).toContain("realm=tail1234.ts.net");
    expect(l.some((x) => /^(user|lt-cred-mech)\b/.test(x))).toBe(false);
  });

  it("has fingerprint, no-multicast-peers and no TLS (no-cli is deprecated in coturn 4.19)", () => {
    for (const k of ["fingerprint", "no-multicast-peers", "no-tls", "no-dtls"]) expect(l).toContain(k);
    expect(l).not.toContain("no-cli");
    expect(l.some((x) => /^(cert|pkey|tls-listening-port)=/.test(x))).toBe(false);
  });

  it("allows the whole tailnet 100.64.0.0/10 and the laptop itself", () => {
    expect(l).toContain("allowed-peer-ip=100.64.0.0-100.127.255.255");
    expect(l).toContain("allowed-peer-ip=100.101.102.103");
  });

  it("never denies any part of 100.64.0.0/10", () => {
    const denied = l.filter((x) => x.startsWith("denied-peer-ip=")).map((x) => x.slice("denied-peer-ip=".length));
    expect(denied.length).toBe(DENIED_PEER_RANGES.length);
    for (const d of denied) {
      const r = v4Range(d);
      if (r) expect(overlaps(r, TAILNET), d).toBe(false);
    }
  });

  it("still denies the LAN and Docker ranges (no open relay into the house)", () => {
    for (const r of ["10.0.0.0-10.255.255.255", "172.16.0.0-172.31.255.255", "192.168.0.0-192.168.255.255"]) {
      expect(l).toContain(`denied-peer-ip=${r}`);
    }
  });

  it("accepts a custom port range", () => {
    const c = lines(renderTurnserverConf({ ...INPUT, minPort: 50000, maxPort: 50010 }));
    expect(c).toContain("min-port=50000");
    expect(c).toContain("max-port=50010");
  });

  it("refuses inputs that would break or inject into the file", () => {
    expect(() => renderTurnserverConf({ ...INPUT, tailscaleIp: "192.168.1.5" })).toThrow();
    expect(() => renderTurnserverConf({ ...INPUT, tailscaleIp: "100.64.0.1\nno-auth" })).toThrow();
    expect(() => renderTurnserverConf({ ...INPUT, realm: "tail.ts.net\nno-auth" })).toThrow();
    expect(() => renderTurnserverConf({ ...INPUT, realm: "" })).toThrow();
    expect(() => renderTurnserverConf({ ...INPUT, secret: "short" })).toThrow();
    expect(() => renderTurnserverConf({ ...INPUT, secret: "ab".repeat(32) + "\nno-auth" })).toThrow();
    expect(() => renderTurnserverConf({ ...INPUT, minPort: 49200, maxPort: 49160 })).toThrow();
  });
});

describe("isTailnetIp", () => {
  it.each([
    ["100.64.0.0", true],
    ["100.127.255.255", true],
    ["100.63.255.255", false],
    ["100.128.0.0", false],
    ["100.1.2", false],
    ["100.64.0.256", false],
  ] as const)("%s → %s", (ip, want) => {
    expect(isTailnetIp(ip)).toBe(want);
  });
});
