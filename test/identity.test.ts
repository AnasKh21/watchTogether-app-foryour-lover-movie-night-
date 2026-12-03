import { describe, expect, it } from "vitest";
import { safeNext } from "../server/pages.js";
import { buildInvite, createIdentity, emptyIdentityData, isSecureRequest, parseCookies, PAIR_MAX_FAILURES, PAIR_WINDOW_MS, tokenCookie } from "../server/identity.js";
import { accessFor } from "../server/routes.js";

function setup(startMs = 1_000_000) {
  let now = startMs;
  let saved = 0;
  let n = 0;
  const id = createIdentity(emptyIdentityData(), {
    now: () => now,
    // deterministic "random" bytes so tokens differ but tests are stable
    randomBytes: (size) => Buffer.alloc(size, ++n),
    save: () => { saved++; },
  });
  return { id, advance: (ms: number) => (now += ms), saves: () => saved };
}

describe("people and tokens (two people, no sign-up)", () => {
  it("creates the owner once and keeps the same token", () => {
    const { id, saves } = setup();
    const a = id.ensureOwner();
    const b = id.ensureOwner();
    expect(a.token).toBe(b.token);
    expect(a.role).toBe("owner");
    expect(saves()).toBe(1);
  });

  it("creates exactly one partner; renaming keeps her link working", () => {
    const { id } = setup();
    id.ensureOwner();
    const her = id.setPartner("Lina");
    const again = id.setPartner("Lina ♥");
    expect(again.token).toBe(her.token);
    expect(again.name).toBe("Lina ♥");
    expect(id.people().filter((p) => p.role === "partner")).toHaveLength(1);
  });

  it("authenticates only exact tokens", () => {
    const { id } = setup();
    const me = id.ensureOwner();
    expect(id.authenticate(me.token)?.id).toBe(me.id);
    expect(id.authenticate(me.token.slice(0, -1))).toBeNull();
    expect(id.authenticate(undefined)).toBeNull();
    expect(id.authenticate("")).toBeNull();
  });

  it("lets a person rename themselves, trimmed and capped at 40 characters", () => {
    const { id } = setup();
    const me = id.ensureOwner();
    expect(id.rename(me.id, "  Anas  ")?.name).toBe("Anas");
    expect(id.rename(me.id, "x".repeat(60))?.name).toHaveLength(40);
    expect(id.rename(me.id, "   ")).toBeNull();
    expect(id.rename("nobody", "Anas")).toBeNull();
    expect(id.authenticate(me.token)?.name).toHaveLength(40);
  });

  it("knows who the partner of each person is", () => {
    const { id } = setup();
    const me = id.ensureOwner();
    const her = id.setPartner("Lina");
    expect(id.partnerOf(me)?.id).toBe(her.id);
    expect(id.partnerOf(her)?.id).toBe(me.id);
  });
});

// Eng review A4 + spec R2-5: a fresh install with no token shows "Who are
// you?" and takes a 6-character pair code shown in the other person's
// settings; 5 tries per 10 minutes.
describe("pair codes", () => {
  it("issues a 6-character code without look-alike characters", () => {
    const { id } = setup();
    id.ensureOwner();
    const her = id.setPartner("Lina");
    const code = id.pairCodeFor(her.id);
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    expect(id.pairCodeFor(her.id)).toBe(code);
  });

  it("re-binds the right person, accepts lowercase and spaces, then rotates the code", () => {
    const { id } = setup();
    id.ensureOwner();
    const her = id.setPartner("Lina");
    const code = id.pairCodeFor(her.id);
    const typed = ` ${code.slice(0, 3).toLowerCase()} ${code.slice(3)} `;
    expect(id.redeemPairCode(typed)).toEqual({ ok: true, person: expect.objectContaining({ id: her.id }) });
    expect(id.pairCodeFor(her.id)).not.toBe(code);
    expect(id.redeemPairCode(code)).toEqual({ ok: false, reason: "wrong" });
  });

  it("locks after 5 wrong tries in 10 minutes, even for the right code", () => {
    const { id, advance } = setup();
    id.ensureOwner();
    const her = id.setPartner("Lina");
    const code = id.pairCodeFor(her.id);
    expect(PAIR_MAX_FAILURES).toBe(5);
    expect(PAIR_WINDOW_MS).toBe(10 * 60_000);
    for (let i = 0; i < 5; i++) expect(id.redeemPairCode("ZZZZZZ")).toEqual({ ok: false, reason: "wrong" });
    expect(id.redeemPairCode(code)).toEqual({ ok: false, reason: "locked" });
    advance(10 * 60_000);
    expect(id.redeemPairCode(code).ok).toBe(true);
  });
});

describe("the share link", () => {
  it("accepts a Tailscale https link and refuses anything else", () => {
    const { id } = setup();
    expect(id.setShareLink("https://login.tailscale.com/admin/invite/abc123")).toBe(true);
    expect(id.data().shareLink).toBe("https://login.tailscale.com/admin/invite/abc123");
    expect(id.setShareLink("http://login.tailscale.com/admin/invite/abc")).toBe(false);
    expect(id.setShareLink("https://evil.example/tailscale.com")).toBe(false);
    expect(id.setShareLink("not a url")).toBe(false);
  });
});

describe("buildInvite", () => {
  it("lists the three steps in order with the three links", () => {
    const text = buildInvite({
      partnerName: "Lina",
      ownerName: "Anas",
      shareLink: "https://login.tailscale.com/admin/invite/abc",
      joinUrl: "https://laptop.tail1234.ts.net/join/TOKEN",
    });
    const store = text.indexOf("https://apps.apple.com/app/tailscale/id1470499037");
    const share = text.indexOf("https://login.tailscale.com/admin/invite/abc");
    const join = text.indexOf("https://laptop.tail1234.ts.net/join/TOKEN");
    expect(text).toContain("Lina");
    expect(text).toContain("Anas");
    expect(store).toBeGreaterThan(-1);
    expect(share).toBeGreaterThan(store);
    expect(join).toBeGreaterThan(share);
  });
});

describe("accessFor (token required on every route except the way in)", () => {
  it.each([
    ["/join/abc", "public"],
    ["/manifest/abc.webmanifest", "public"],
    ["/who", "public"],
    ["/api/pair", "public"],
    ["/style.css", "public"],
    ["/icon.svg", "public"],
    ["/", "person"],
    ["/spike.js", "person"],
    ["/media/film.mp4", "person"],
    ["/api/media", "person"],
    ["/api/log", "person"],
    ["/ws", "person"],
    ["/settings", "person"],
    ["/api/me", "person"],
    ["/setup", "owner"],
    ["/api/invite", "owner"],
    ["/api/partner", "owner"],
    ["/api/restart", "owner"],
  ] as const)("%s → %s", (path, expected) => {
    expect(accessFor(path)).toBe(expected);
  });
});

describe("parseCookies", () => {
  it("reads the token cookie among others", () => {
    expect(parseCookies("a=1; oc_token=xyz; b=2").oc_token).toBe("xyz");
    expect(parseCookies(undefined)).toEqual({});
  });
});

// The PC test link is plain http://localhost: a cookie marked Secure is
// dropped there, so the ticket "doesn't stick". Secure only over HTTPS.
describe("ticket cookie", () => {
  it("is Secure on the Tailscale HTTPS address", () => {
    expect(isSecureRequest("desktop-aglkolu.tail611980.ts.net", undefined)).toBe(true);
    expect(tokenCookie("abc", true)).toContain("; Secure");
  });

  it("is not Secure on localhost over plain http", () => {
    expect(isSecureRequest("localhost:8080", undefined)).toBe(false);
    expect(isSecureRequest("127.0.0.1:8080", undefined)).toBe(false);
    expect(tokenCookie("abc", false)).not.toContain("Secure");
  });

  it("trusts an https forwarded protocol", () => {
    expect(isSecureRequest("localhost:8080", "https")).toBe(true);
  });

  it("is HttpOnly, long-lived and scoped to the whole app", () => {
    const c = tokenCookie("a b", true);
    expect(c).toMatch(/^oc_token=a%20b; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Lax; Secure$/);
  });
});

describe("safeNext (where the ticket page continues to)", () => {
  it.each([
    ["/sync.html", "/sync.html"],
    ["/", "/"],
    [null, "/"],
    ["https://evil.example", "/"],
    ["//evil.example", "/"],
    ["/x?y=<script>", "/"],
    ["javascript:alert(1)", "/"],
  ])("%s → %s", (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });
});
