// Core 2.5.0, the Control Center's small rules with no imports (tested by cc25.test.mjs). His 2.4.0 tour, signed off 22 Dec.

/** Now Playing's "Right now" frame-rate line (his 2.4.0 tour: a steady 60 fps drew a flat filled band that read as a
 *  progress bar, because the scale ran from 0 to the peak). Scaled around the middle value (±20%), so a steady rate is a
 *  calm line across the middle and a dip shows as a dip; values past the band are held at its edge. The path only, no fill. */
export function frameRateLine(values: readonly number[], width = 682, height = 58): string | null {
  const list = values.filter((value) => Number.isFinite(value));
  if (list.length < 2) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const middle = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const span = Math.max(middle * .2, 1);
  const pad = 4;
  const y = (value: number) => {
    const share = (Math.min(Math.max(value, middle - span), middle + span) - (middle - span)) / (span * 2);
    return height - pad - share * (height - pad * 2);
  };
  return `M${list.map((value, at) => `${(at * width / (list.length - 1)).toFixed(1)},${y(value).toFixed(1)}`).join(" L")}`;
}

export type UpNextRow = { id: string; title: string; detail?: string; art?: string };

/** The Player's extended Up next (his 2.4.0 tour: "should show more than just 1 up next"): at most five, the first one
 *  saying when it plays ("Next · plays in 4 min", or when the episode ends while that isn't known), the rest as they are. */
export function upNextRows<T extends UpNextRow>(list: readonly T[], firstIn: string | null, limit = 5): (T & { lead?: string })[] {
  return list.slice(0, limit).map((row, at) => at === 0 ? { ...row, lead: firstIn ? `Next · plays in ${firstIn}` : "Next · plays when this ends" } : row);
}

/** "4 min", "45 s": how long until the playing video ends, for the first Up next row. Null when it isn't known. */
export function playsIn(position: number | null | undefined, duration: number | null | undefined): string | null {
  if (position == null || !duration || !Number.isFinite(position) || !Number.isFinite(duration) || duration <= position) return null;
  const left = Math.round(duration - position);
  return left < 60 ? `${left} s` : `${Math.round(left / 60)} min`;
}
