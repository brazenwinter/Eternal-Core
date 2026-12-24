// Core 3.1.0 (his small controller icons, signed off 23 Dec, "Lock them in"): which of the thirteen small drawings in
// ./icons/ a pad gets. One box 44 x 34, line 2, body 14% fill, currentColor; 28 px tall in a battery chip at 1080p, 37 px
// in a notice, never under 20 px. Every place Core shows a SMALL controller goes through here (PadIcon.tsx), so a kind
// never shows two different drawings. Plain TypeScript with no imports, so node's test runner loads it as is.

/** The drawings, by file name (icons/<name>.svg). */
export const PAD_ICONS = ["dualsense", "xbox", "steam", "pro3", "arcade", "n64", "gamecube", "wii", "wiinun", "guitar", "pad", "thor", "portal"] as const;
export type PadIconName = (typeof PAD_ICONS)[number];

/** Smallest the drawings may be shown, in 1080p px (the README's rule). */
export const PAD_ICON_MIN_PX = 20;
/** Their sizes at 1080p: a battery chip, a notice. */
export const PAD_ICON_CHIP_PX = 28;
export const PAD_ICON_NOTICE_PX = 37;

const BY_KIND: Readonly<Record<string, PadIconName>> = {
  dualsense: "dualsense",
  xbox: "xbox",
  steam: "steam", steam2026: "steam",
  pro3: "pro3",
  arcade: "arcade",
  n64: "n64",
  gamecube: "gamecube",
  wiimote: "wii", wii: "wii",
  guitar: "guitar",
  // Handhelds Core may list (the Handhelds page, 3.1.0): an AYN Thor and a PlayStation Portal.
  thor: "thor", portal: "portal",
};

/** The drawing for a pad kind (kinds.json's names; "wiimote" with a Nunchuk in is "wiinun"); anything else is "pad". */
export function padIconName(kind: string | null | undefined, extra?: { nunchuk?: boolean }): PadIconName {
  const name = BY_KIND[kind ?? ""] ?? "pad";
  return name === "wii" && extra?.nunchuk ? "wiinun" : name;
}

/** An icon's SVG text with every currentColor set to one colour (for a picture that can't inherit it, as a data: URL). */
export function tintedSvg(svg: string, color: string): string {
  return svg.replace(/currentColor/g, color);
}

/** As a data: URL (a notice's picture is an <img>, which can't take currentColor). */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
