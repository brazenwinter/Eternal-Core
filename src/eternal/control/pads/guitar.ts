// CRKD Gibson Les Paul, the Xbox model (Core 3.1.0, boards M31Guitar and M31GuitarParts): a plain drawing in the 640 × 360 box,
// body on the left, neck and headstock to the right. His own pictures of it stay on his PC (the pictures pack, photos/);
// this drawing is what everyone else sees. As an Xbox guitar it sends its frets as A B Y X and LB (green, red, yellow, blue,
// orange) and its strum bar as the D-pad (Microsoft's guitar table); the navigation hub repeats A B X Y beside its own stick.
import type { Pad, Part } from "./types";

/** The single-cutaway body, the neck and the headstock, one outline. */
const BODY = "M62 205 C58 140 110 98 180 102 C226 105 246 128 268 136 C280 140 292 146 304 149 L560 149 C574 143 598 134 626 131 "
  + "C634 131 636 137 634 146 L630 182 C629 189 624 192 616 191 C596 188 576 183 560 175 L304 175 C292 177 282 184 276 196 "
  + "C268 212 282 226 276 246 C262 296 206 320 150 316 C94 312 64 268 62 205 Z";

/** Fret wires along the neck, the two pickups and the bridge. */
const wires = Array.from({ length: 11 }, (_, n) => 326 + n * 22).map((x) => `M${x} 151 L${x} 173`).join(" ");
const DETAIL = `${wires} M196 140 h34 v44 h-34 Z M150 150 h34 v44 h-34 Z M118 176 L118 216 M290 162 L304 162`;

const fret = (id: string, x: number, tint: string): Part => ({ id, shape: "pill", x, y: 162, w: 8, h: 19, tint, view: "front" });
const small = (id: string, x: number, y: number, label: string, view: "front" | "back" = "front"): Part => ({ id, shape: "circle", x, y, w: 8, label, view });

export const pad: Pad = {
  kind: "guitar", label: "CRKD Gibson guitar", back: true, analog: true, rumble: false, sticks: ["ls"],
  names: [["a", "Green fret"], ["b", "Red fret"], ["y", "Yellow fret"], ["x", "Blue fret"], ["lb", "Orange fret"],
    ["up", "Strum up"], ["down", "Strum down"], ["left", "Back D-pad left"], ["right", "Back D-pad right"],
    ["ls", "Left stick"], ["rb", "RB"], ["lt", "LT"], ["rt", "RT"], ["l3", "Left stick press"],
    ["view", "View"], ["menu", "Menu"], ["capture", "Share"], ["home", "Xbox"]],
  body: { front: BODY, back: BODY },
  detail: { front: DETAIL },
  parts: [
    // The frets on the neck, green nearest the headstock, with a ring round all five for the Frets chip.
    { id: "frets", shape: "rect", x: 492, y: 162, w: 72, h: 32, view: "front" },
    fret("a", 548, "#2f9e5b"), fret("b", 520, "#c0392b"), fret("y", 492, "#d4a72c"), fret("x", 464, "#2f6fd1"), fret("lb", 436, "#e07a26"),
    // The strum bar across the body where the neck meets it, and the whammy bar below the bridge.
    { id: "dpad", shape: "pill", x: 236, y: 162, w: 11, h: 48, view: "front" },
    { id: "whammy", shape: "path", d: "M132 238 C120 256 104 272 84 288", open: true, x: 108, y: 264, view: "front" },
    // Tilt: the neck lifting, drawn as an arc over the headstock.
    { id: "tilt", shape: "path", d: "M584 122 Q610 96 636 112", open: true, x: 610, y: 108, view: "front" },
    // The navigation hub: its stick, A B X Y, the Xbox button in its dial, the right stick and CTRL.
    { id: "ls", shape: "stick", x: 104, y: 160, w: 12, view: "front" },
    small("hub-y", 150, 220, "Y"), small("hub-x", 134, 236, "X"), small("hub-b", 166, 236, "B"), small("hub-a", 150, 252, "A"),
    { id: "home", shape: "circle", x: 200, y: 222, w: 12, label: "", view: "front" },
    { id: "rs", shape: "stick", x: 104, y: 210, w: 10, view: "front" },
    small("ctrl", 236, 262, ""),
    // Behind the headstock, and on the lower edge (seen from the back): the D-pad, View, Share, Menu and the slider.
    { id: "backdpad", shape: "dpad", x: 598, y: 160, w: 30, label: "", view: "back" },
    small("view", 150, 300, "", "back"), small("capture", 176, 304, "", "back"), small("menu", 202, 304, "", "back"),
    { id: "slider", shape: "pill", x: 250, y: 300, w: 16, h: 12, label: "PC", view: "back" },
  ],
};
