// Core 2.2.0 (2.1.0 tour: "Downloads should make a progress bar under time and date to show progress at all times",
// board T21Activities): what the thin bar under the time and date shows. One download: its percent. Several: everything
// done over everything's size (byte counts where every download has them), else the mean of their percents. Paused when
// none of them moves. No imports, so node's test runner loads it as it stands.

export type BarRow = {
  kind: string;
  title: string;
  state: "queued" | "running" | "processing" | "paused" | "stopping";
  progress?: { done: number; total: number; unit: "bytes" | "items" | "percent" };
  speed?: number;
};

export type ClockBar = {
  /** 0..1 */
  fraction: number;
  /** The one download's name, or how many. */
  count: number;
  title: string;
  paused: boolean;
  /** Seconds left, where speeds say. */
  secondsLeft: number | null;
  /** 2.5.0 (T24Activities): every byte is down and Steam is installing (or waiting to): the bar breathes. */
  installing?: boolean;
};

/** A row the bar counts: a download or install under way, not a backup or a sound being made. */
export function isDownload(row: BarRow): boolean {
  if (row.state === "stopping") return false;
  return row.kind === "install" || row.kind === "stremio" || row.progress?.unit === "bytes";
}

export function clockBar(rows: readonly BarRow[]): ClockBar | null {
  const downloads = rows.filter(isDownload);
  if (!downloads.length) return null;
  const sized = downloads.filter((row) => row.progress && row.progress.total > 0);
  const allBytes = sized.length === downloads.length && sized.every((row) => row.progress!.unit === "bytes");
  let fraction = 0;
  if (allBytes) {
    const done = sized.reduce((sum, row) => sum + Math.min(row.progress!.done, row.progress!.total), 0);
    const total = sized.reduce((sum, row) => sum + row.progress!.total, 0);
    fraction = total > 0 ? done / total : 0;
  } else {
    fraction = downloads.reduce((sum, row) => sum + (row.progress && row.progress.total > 0 ? Math.min(1, row.progress.done / row.progress.total) : 0), 0) / downloads.length;
  }
  const moving = downloads.filter((row) => row.state === "running" || row.state === "processing");
  const speed = moving.reduce((sum, row) => sum + (row.speed ?? 0), 0);
  const remaining = allBytes ? sized.reduce((sum, row) => sum + Math.max(0, row.progress!.total - row.progress!.done), 0) : 0;
  return {
    fraction: Math.max(0, Math.min(1, fraction)),
    count: downloads.length,
    title: downloads[0].title,
    paused: !moving.length,
    secondsLeft: allBytes && speed > 0 && remaining > 0 ? remaining / speed : null,
    installing: allBytes && remaining === 0 && downloads.every((row) => row.kind === "install") && downloads.some((row) => row.state !== "paused"),
  };
}
