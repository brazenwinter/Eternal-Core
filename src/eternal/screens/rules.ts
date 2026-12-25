// Core 3.3.0 (board T25Screen): how the screens are drawn and named in Settings › Video. Pure, no imports: rules.test.mjs.

/** One screen that is on, as src-tauri/src/eternal/screen_choice.rs gives it. */
export type CoreScreen = {
  id: string; name: string; device: string; primary: boolean; x: number; y: number; width: number; height: number; hz: number; hdr: boolean | null;
};
export type ScreenStatus = { screens: CoreScreen[]; chosen: string | null; away: boolean; trying: number | null };

/** The settings' word for "whatever Windows has as its main screen" (Aster's own). */
export const WINDOWS_MAIN = "primary";

/** "4K", "1440p" for the usual sizes, else the pixels. */
export function sizeWord(width: number, height: number): string {
  const wide = Math.abs(width / height - 16 / 9) < 0.02;
  if (wide && height === 2160) return "4K";
  if (wide && [720, 1080, 1440].includes(height)) return `${height}p`;
  return `${width} × ${height}`;
}

/** The line under a screen's name: "4K · 120 Hz · HDR". HDR only while Windows has it on there. */
export function screenLine(screen: Pick<CoreScreen, "width" | "height" | "hz" | "hdr">): string {
  return [sizeWord(screen.width, screen.height), screen.hz > 1 ? `${screen.hz} Hz` : "", screen.hdr ? "HDR" : ""].filter(Boolean).join(" · ");
}

/** The screens' names, told apart where two are the same model. */
export function screenNames(screens: readonly Pick<CoreScreen, "id" | "name">[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const screen of screens) {
    const twins = screens.filter((other) => other.name === screen.name);
    names.set(screen.id, twins.length > 1 ? `${screen.name} (${twins.indexOf(screen) + 1})` : screen.name);
  }
  return names;
}

/** The screen Core uses: the chosen one, else Windows' main one. */
export function coreScreen(status: ScreenStatus): CoreScreen | undefined {
  return status.screens.find((screen) => screen.id === status.chosen) ?? status.screens.find((screen) => screen.primary) ?? status.screens[0];
}

export type Placed = { id: string; left: number; top: number; width: number; height: number };
/** Where each screen sits in the picture, in the box's own units: as in Windows, scaled to fit and centred, each shrunk a
 *  little about its own middle so neighbours don't touch. */
export function placeScreens(screens: readonly CoreScreen[], box: { width: number; height: number }, shrink = 0.92): Placed[] {
  if (!screens.length) return [];
  const left = Math.min(...screens.map((s) => s.x)), top = Math.min(...screens.map((s) => s.y));
  const right = Math.max(...screens.map((s) => s.x + s.width)), bottom = Math.max(...screens.map((s) => s.y + s.height));
  const scale = Math.min(box.width / (right - left), box.height / (bottom - top));
  const offX = (box.width - (right - left) * scale) / 2, offY = (box.height - (bottom - top) * scale) / 2;
  return screens.map((s) => {
    const width = s.width * scale, height = s.height * scale;
    return { id: s.id, left: offX + (s.x - left) * scale + width * (1 - shrink) / 2, top: offY + (s.y - top) * scale + height * (1 - shrink) / 2,
      width: width * shrink, height: height * shrink };
  });
}

/** True when a screen sits above another: the words under each then go inside, where nothing covers them. */
export function stacked(screens: readonly CoreScreen[]): boolean {
  return screens.some((a) => screens.some((b) => a !== b && b.y >= a.y + a.height * 0.6 && b.x < a.x + a.width && a.x < b.x + b.width));
}

/** Seconds left, never below zero; the bar's share of the 15. */
export const secondsLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / 1000));

/** What a kept choice saves. The first time he picks a screen, it is also Windows' main one while Gaming Mode is on (the
 *  board's switch, on): games that only open on the main screen follow too. Once he has set that switch, it stays his. */
export function keptPatch(display: string, mainInGaming: boolean | undefined): { outputDisplay: string; outputMainInGaming?: boolean } {
  return display !== WINDOWS_MAIN && mainInGaming === undefined ? { outputDisplay: display, outputMainInGaming: true } : { outputDisplay: display };
}
