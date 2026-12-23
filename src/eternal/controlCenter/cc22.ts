// Core 2.2.0, the Control Center's small rules with no imports (tested by cc22.test.mjs):
// where the Bluetooth tile goes, the PiP icon's mini screen, Now Playing's overlay rows and its quick-settings grid.

/** The pins with `pin` right after `sound` (or at the end), unless it's already there. */
export function placeBeside(ids: readonly string[], sound: string, pin: string): string[] {
  if (ids.includes(pin)) return [...ids];
  const at = ids.indexOf(sound);
  return at < 0 ? [...ids, pin] : [...ids.slice(0, at + 1), pin, ...ids.slice(at + 1)];
}

export type PipCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type PipSize = "small" | "medium" | "large";

/** The PiP icon's mini screen (16:9) inside its 40 × 30 drawing, in the corner in use and at the size in use. */
export function pipMini(corner: PipCorner = "bottom-right", size: PipSize = "medium") {
  const [w, h] = size === "small" ? [11, 6.2] : size === "large" ? [20, 11.2] : [15, 8.4];
  const left = corner.endsWith("left"), top = corner.startsWith("top");
  return { x: left ? 6 : 34 - w, y: top ? 6 : 24 - h, w, h };
}

/** Now Playing's overlay page: the levels (1.4.0's "compact" only while it's the one in use), then Corner and Skip. */
export function overlayRowIds(current: string): string[] {
  const levels = ["off", "fps", "graph", ...(current === "compact" ? ["compact"] : []), "full"];
  return [...levels.map((level) => `level:${level}`), "corner", "skip"];
}

/** Now Playing's extended view: rows of three value buttons, and the frame-rate approval as a row of its own. */
export function tileRows(ids: readonly string[], approval: boolean): string[][] {
  const rows = Array.from({ length: Math.ceil(ids.length / 3) }, (_, row) => ids.slice(row * 3, row * 3 + 3));
  return approval ? [...rows, ["fps-setup"]] : rows;
}

/** Core 3.0.0 (2.5.0 tour P1, the Control Center left blank): Now Playing's extended tiles sit on a six-part grid, two parts
 *  each, and a short last row stretches across (two tiles take three parts each, one takes all six). With dead tiles hidden
 *  (perfTiles.tsx's shownTiles) 7 or 8 tiles no longer leave a hole at the bottom right. */
export function tileSpans(count: number, cols = 3): number[] {
  const rest = count % cols;
  return Array.from({ length: Math.max(0, count) }, (_, index) => rest > 0 && index >= count - rest ? (2 * cols) / rest : 2);
}
