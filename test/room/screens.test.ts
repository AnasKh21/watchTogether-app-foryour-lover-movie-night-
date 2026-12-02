import { describe, expect, it } from "vitest";
import { createScreens } from "../../server/room/screens.js";

describe("screens: hidden only when every screen is hidden", () => {
  it("one screen hidden → hidden", () => {
    const s = createScreens();
    s.open("her", "phone");
    expect(s.hide("her", "phone")).toBe(true);
  });

  it("a background PC tab doesn't count while her phone is visible", () => {
    const s = createScreens();
    s.open("her", "phone");
    s.open("her", "pc");
    expect(s.hide("her", "pc")).toBe(false);
    expect(s.hide("her", "phone")).toBe(true);
  });

  it("a screen that beats again is visible again", () => {
    const s = createScreens();
    s.open("her", "phone");
    s.open("her", "pc");
    s.hide("her", "pc");
    s.hide("her", "phone");
    s.show("her", "phone");
    expect(s.hide("her", "pc")).toBe(false);
  });

  it("closing the only visible screen leaves her hidden; closing the last one does not", () => {
    const s = createScreens();
    s.open("her", "phone");
    s.open("her", "pc");
    s.hide("her", "pc");
    expect(s.close("her", "phone")).toBe(true);
    expect(s.close("her", "pc")).toBe(false); // no screens left: that's "disconnected", not hidden
  });

  it("people are independent, and unknown screens are ignored", () => {
    const s = createScreens();
    s.open("me", "a");
    s.open("her", "b");
    expect(s.hide("me", "zzz")).toBe(false);
    expect(s.hide("me", "a")).toBe(true);
    s.show("her", "b");
    expect(s.close("her", "b")).toBe(false);
  });

  it("visible: open and not hidden; unknown or closed screens are not visible", () => {
    const s = createScreens();
    s.open("her", "phone");
    expect(s.visible("her", "phone")).toBe(true);
    s.hide("her", "phone");
    expect(s.visible("her", "phone")).toBe(false);
    s.show("her", "phone");
    expect(s.visible("her", "phone")).toBe(true);
    s.close("her", "phone");
    expect(s.visible("her", "phone")).toBe(false);
    expect(s.visible("me", "x")).toBe(false);
  });
});
