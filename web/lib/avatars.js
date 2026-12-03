// @ts-check
// The two characters, one parameter object each. web/lib/avatar.js draws
// whatever is here. Keyed by role (the owner is Anas, the partner Jinane), so
// the names still come from the server.

/** @typedef {import("./avatar.js").AvatarParams} AvatarParams */

/** @type {Record<"owner" | "partner", AvatarParams>} */
export const AVATARS = {
  // Placeholder characters (random looks) until the owner sends avatars made in
  // an app. Each keeps its person's colour: the sun for Anas, the rose for Jinane.
  owner: {
    skin: "#8d5a3b",
    skinShade: "#6f4329",
    hair: { style: "curls", color: "#2b1d16" },
    eyes: { shape: "round", color: "#1e130d" },
    brows: "arched",
    lips: "#7a4436",
    beard: "stubble",
    outfit: { color: "#2f6f6a", collar: "open" },
    accessory: "glasses",
    accent: "#ffad3b",
    backdrop: "#ffe2b6",
  },
  partner: {
    skin: "#f0c7a6",
    skinShade: "#d39f7c",
    hair: { style: "bun", color: "#9a4a26" },
    eyes: { shape: "almond", color: "#3b5a36" },
    brows: "arched",
    lips: "#c4566a",
    beard: "none",
    outfit: { color: "#3b4fa0", collar: "crew" },
    accessory: "none",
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
