// @ts-check
// A person in their seat: their avatar sitting on a small cloud.

import { createAvatar } from "./avatar.js";
import { avatarFor } from "./avatars.js";
import { cloudShape } from "./sky.js";

/**
 * @param {{ role: string, name: string }} person
 * @param {{ size?: number, label?: boolean, cloud?: number }} [opts]
 * @returns {HTMLDivElement}
 */
export function createSeat(person, opts = {}) {
  const seat = document.createElement("div");
  seat.className = "oc-seat";
  seat.dataset.role = person.role;
  seat.appendChild(createAvatar(avatarFor(person.role), { size: opts.size ?? 96, label: opts.label ? person.name : undefined }));
  const cloud = document.createElement("div");
  cloud.className = "oc-seat-cloud";
  cloud.appendChild(cloudShape(opts.cloud ?? 2));
  seat.appendChild(cloud);
  return seat;
}
