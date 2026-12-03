// @ts-check
// The two characters, one parameter object each. When the owner sends photos
// of himself and Jinane, only these values change: web/lib/avatar.js draws
// whatever is here. Keyed by role (the owner is Anas, the partner Jinane), so
// the names still come from the server.

/** @typedef {import("./avatar.js").AvatarParams} AvatarParams */

/** @type {Record<"owner" | "partner", AvatarParams>} */
export const AVATARS = {
  // Anas: the sun. Short crop, short beard, navy crew neck on a warm amber disc.
  owner: {
    skin: "#c68a5e",
    skinShade: "#a2683f",
    hair: { style: "crop", color: "#1d1512" },
    eyes: { shape: "almond", color: "#24160f" },
    brows: "straight",
    lips: "#97584a",
    beard: "short",
    outfit: { color: "#0d2a48", collar: "crew" },
    accessory: "none",
    accent: "#ffad3b",
    backdrop: "#ffe2b6",
  },
  // Jinane: the morning rose. Long waves with a side part, gold earrings,
  // a deep wine top on a rose disc.
  partner: {
    skin: "#e2ae89",
    skinShade: "#c08662",
    hair: { style: "waves", color: "#3a2118" },
    eyes: { shape: "almond", color: "#2a1912" },
    brows: "soft",
    lips: "#b94d62",
    beard: "none",
    outfit: { color: "#6e1d38", collar: "v" },
    accessory: "earrings",
    accent: "#ff6f96",
    backdrop: "#ffd6e1",
  },
};

/**
 * The avatar parameters for a person's role (falls back to the partner's).
 * @param {string | null | undefined} role
 * @returns {AvatarParams}
 */
export function avatarFor(role) {
  return role === "owner" ? AVATARS.owner : AVATARS.partner;
}
