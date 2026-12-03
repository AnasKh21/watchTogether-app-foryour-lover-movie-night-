// @ts-check
// Home: the sky, whether she is here, and the two ways into the evening.
// Presence comes from the server's "presence" messages (any page open counts).

import { mountSky } from "./lib/sky.js";
import { createSocket } from "./lib/socket.js";
import { createSeat } from "./lib/seat.js";

/** @typedef {import("../shared/protocol").ServerMessage} ServerMessage */
/** @typedef {import("../shared/protocol").PresencePerson} PresencePerson */

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

mountSky({ time: "day", veil: true });

$("today").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** @type {string | null} */
let me = null;
/** @type {PresencePerson | null} */
let shownPartner = null;
let wasHere = false;

/** @param {PresencePerson[]} people */
function showPresence(people) {
  const partner = me ? people.find((p) => p.id !== me) ?? null : null;
  const dot = $("presenceDot");
  const text = $("presenceText");
  if (!partner) {
    text.textContent = "Nobody else has a ticket yet";
    dot.className = "oc-dot is-away";
    $("partnerSeat").replaceChildren();
    return;
  }
  dot.dataset.role = partner.role;
  dot.className = partner.here ? "oc-dot" : "oc-dot is-away";
  text.textContent = partner.here ? `${partner.name} is here` : `${partner.name} isn't here yet`;

  const holder = $("partnerSeat");
  if (!shownPartner || shownPartner.id !== partner.id || shownPartner.name !== partner.name) {
    const seat = createSeat(partner, { size: 120, cloud: 2 });
    const name = document.createElement("p");
    name.className = "home-partner-name";
    name.textContent = partner.name;
    holder.replaceChildren(seat, name);
  }
  const seat = /** @type {HTMLElement | null} */ (holder.querySelector(".oc-seat"));
  seat?.classList.toggle("is-away", !partner.here);
  // she just arrived: her seat lands
  if (partner.here && !wasHere && shownPartner) {
    holder.classList.remove("arrived");
    void holder.offsetWidth;
    holder.classList.add("arrived");
  }
  wasHere = partner.here;
  shownPartner = partner;
}

const socket = createSocket({
  onOpen: () => socket.send({ type: "presence-watch" }),
  onClose: () => {
    $("presenceText").textContent = "Reconnecting to the cinema";
    $("presenceDot").className = "oc-dot is-away";
  },
  onMessage: (/** @type {ServerMessage} */ msg) => {
    if (msg.type === "hello") me = msg.you;
    else if (msg.type === "presence") showPresence(msg.people);
  },
});
socket.connect();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") socket.revive();
});
