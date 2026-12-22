// The shapes a controller drawing is made of (Drawing.tsx). Every drawing sits in one box, 640 × 360, front and back.
import type { Kind } from "../api";

export type Part = {
  id: string;
  /** Shape: a round button, a pill, a stick (well + cap), the D-pad, a trigger along the top edge, a rectangle, or
   *  an exact outline (`d`), which is how a traced control drops in. */
  shape: "circle" | "pill" | "stick" | "dpad" | "trigger" | "rect" | "path";
  x: number; y: number; w?: number; h?: number;
  /** For "path": the outline in the 640 × 360 box. `open` draws it as a line (a bumper's band), not a filled shape. */
  d?: string;
  open?: boolean;
  /** Degrees, round the part's own centre (the DualSense's Create and Options lean in). */
  rotate?: number;
  label?: string;
  view: "front" | "back";
  /** Fill of a coloured face button (GameCube A green, B red…). */
  tint?: string;
};

/** A traced drawing (Core 2.3.0, his photos): the SVG's inner markup in its own viewBox, every input a group with
 *  `data-part` (its id on the board), and the board's name for each input. */
export type PadArt = { viewBox: string; label: string; parts: Record<string, string>; markup: string };

/** Which traced input(s) each of Core's control ids lights (the D-pad's four directions light the whole D-pad). */
export type ArtMap = Record<string, string | string[]>;

export type Pad = {
  kind: Kind;
  label: string;
  /** Control id → its name on this pad, in the order the strip lists them. */
  names: [string, string][];
  back: boolean;
  /** Analog triggers (pull rows); false for the N64 pad and the arcade stick. */
  analog: boolean;
  /** The GameCube pad's light-shield stops. */
  shield?: boolean;
  /** Leverless: what left and right together send. */
  socd?: boolean;
  rumble: boolean;
  sticks: ("ls" | "rs")[];
  /** Body outline(s), front and back. A traced outline replaces `front` (and `back`) as one path in the same box. */
  body: { front: string; back?: string };
  /** Thin lines that aren't controls (a light bar, a speaker grille), front and back. */
  detail?: { front?: string; back?: string };
  parts: Part[];
  /** No tuning (the Wii Remote: Dolphin owns its pointer and motion). */
  noTuning?: boolean;
  /** 2.3.0: the traced drawing, front (and back where the pad has a traced back), and Core's ids on it. When set, it
   *  replaces `body` and `parts` in every drawing; `parts` still says which controls sit on the back. */
  art?: { front: PadArt; back?: PadArt; map: ArtMap; variants?: { id: string; label: string; front: PadArt; map?: ArtMap }[] };
};
