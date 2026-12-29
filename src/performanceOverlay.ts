import type { AsterSettings } from "./types";

/** What the performance overlay shows. The first is what it opens with until another is chosen. */
export const OVERLAY_STYLES = ["full", "usage", "graph", "fps"] as const;
export const OVERLAY_COLORS = ["white", "yellow", "green", "cyan"] as const;
export type OverlayStyle = typeof OVERLAY_STYLES[number];
export type OverlayColor = typeof OVERLAY_COLORS[number];
type Saved = Pick<AsterSettings, "performanceOverlay" | "performanceOverlayStyle" | "performanceOverlayBackground" | "performanceOverlayColor">;

export function overlayLook(saved: Saved | undefined) {
  const shown = OVERLAY_STYLES.find((style) => style === saved?.performanceOverlay);
  const background = saved?.performanceOverlayBackground;
  return {
    on: !!shown,
    style: shown ?? OVERLAY_STYLES.find((style) => style === saved?.performanceOverlayStyle) ?? OVERLAY_STYLES[0],
    background: typeof background === "number" && Number.isFinite(background) ? Math.min(100, Math.max(0, Math.round(background))) : 100,
    color: OVERLAY_COLORS.find((color) => color === saved?.performanceOverlayColor) ?? OVERLAY_COLORS[0],
  };
}

/** On and off keep the style that was chosen. */
export function overlaySwitched(saved: Saved | undefined): Saved {
  const { on, style } = overlayLook(saved);
  return { performanceOverlay: on ? "off" : style, performanceOverlayStyle: style };
}

/** A style chosen while the overlay is off is the one it will open with. */
export function overlayStyled(saved: Saved | undefined, style: OverlayStyle): Saved {
  return { performanceOverlayStyle: style, ...(overlayLook(saved).on ? { performanceOverlay: style } : {}) };
}
