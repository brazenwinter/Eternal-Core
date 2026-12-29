// Core 3.4.0 (M34Sharper, YouTube trial): the log line for a report from Core's YouTube page. Pure, for node's tests.

export type PictureReport = { event: string; reason?: string; frames?: number; cpuMs?: number; doneMs?: number | null; dropped?: number | null;
  size?: string; out?: string; hdr?: boolean; sharper?: boolean; source?: string; timing?: boolean };

/** "[core:yt-picture] cost: 1920x1080 -> 3840x2160, HDR on, Sharper on, 0.42 ms to send a frame, about 2.10 ms on the card,
 *  1500 frames, 0 dropped, beside Cyberpunk 2077". Null for a report that says nothing. */
export function costLine(report: PictureReport, game: string | null): string | null {
  const beside = game ? `beside ${game}` : "no game running";
  switch (report.event) {
    case "ready": return "[core:yt-picture] the trial's pass is ready (WebGPU)";
    case "unavailable": return `[core:yt-picture] can't run here (${report.reason || "unknown"}); YouTube plays as it comes`;
    case "lost": return `[core:yt-picture] the card dropped the pass (${report.reason || "unknown"}); YouTube plays as it comes`;
    case "error": return `[core:yt-picture] a frame failed (${report.reason || "unknown"}); YouTube plays as it comes`;
    case "cost": {
      if (!report.frames) return null;
      const parts = [`${report.size ?? "?"} -> ${report.out ?? "?"}`, `HDR ${report.hdr ? "on" : report.source === "hdr" ? "left alone (made in HDR)" : "off"}`,
        `Sharper ${report.sharper ? "on" : "off"}`, `${(report.cpuMs ?? 0).toFixed(2)} ms to send a frame`];
      if (typeof report.doneMs === "number") parts.push(`about ${report.doneMs.toFixed(2)} ms until the card was done`);
      parts.push(`${report.frames} frames`);
      if (typeof report.dropped === "number") parts.push(`${report.dropped} dropped`);
      parts.push(beside);
      return `[core:yt-picture] cost over the last minute: ${parts.join(", ")}`;
    }
    default: return null;
  }
}
