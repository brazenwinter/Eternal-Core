// Core 3.0.0 (review M6: "messages Core shows you aren't written to the log"): every warning notice he sees also lands
// in aster.log as one `[core:notice] shown:` line, so a tour log tells what he saw and when. One hook in Aster's
// notify() (src/notifications.ts). Problems from reportProblem (problem.ts) log themselves with their cause and fix.
// Text is scrubbed like any raw error (no address queries, tokens or keys).
import { coreLog } from "../downloads/log";
import { scrubDetail } from "./problemRules";

type Shown = { text: string; tone: string; category: string; media?: { brand?: string; detail?: string; gameId?: string } };

/** Which notices get a line: warnings, except the ones reportProblem already logged. */
export function logsNotice(notice: Shown): boolean {
  return notice.tone === "warn" && notice.media?.brand !== "problem";
}

export function logShownNotice(notice: Shown): void {
  if (!logsNotice(notice)) return;
  const detail = notice.media?.detail ? ` (${scrubDetail(notice.media.detail)})` : "";
  coreLog("warn", `[core:notice] shown (${notice.category}): ${scrubDetail(notice.text)}${detail}`);
}
