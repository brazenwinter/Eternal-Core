// Core 2.5.0 (his "Add all three", 22 Dec): Save a tour report, from Settings › Health and from Start on the Activities
// page. The page runs the Health checks (and hands over the Music self-check's last full run, if there is one); Rust
// (src-tauri/src/eternal/tour_report.rs) adds Windows' own reads, the Downloads check and, without a last Music run, a
// light one that plays nothing, then zips aster.log, its older copies, control-center-input.log and the self-checks,
// every line scrubbed, into Documents\Core tour reports\. Core sends it nowhere.
// 2.5.0 (voice item 8): the ears part's voice check goes in too (numbers and reasons only; Rust keeps only those fields).
import { create } from "zustand";
import { t } from "../../i18n";
import { toast } from "../../store";
import { core } from "../coreApi";
import { useMusicCheck } from "../music/musicCheck";
import { checkHealth } from "./health";

export type TourReport = { path: string; files: number; scrubbed: number };

/** `saving` while it runs; `saved` the last one's path, `failed` why the last one didn't save. */
export const useTourReport = create<{ saving: boolean; saved: string | null; failed: string | null }>(() => ({ saving: false, saved: null, failed: null }));

export async function saveTourReport(): Promise<TourReport | null> {
  if (useTourReport.getState().saving) return null;
  useTourReport.setState({ saving: true, failed: null });
  toast(t("Putting the tour report together. About a minute."), "info");
  try {
    const rows = await checkHealth().catch(() => []);
    const health = rows.map(({ id, group, state, title, detail }) => ({ id, group, state, title, detail }));
    const music = useMusicCheck.getState();
    // A build without the ears part has no voice check: Rust then writes "voice check unavailable".
    const voice = await core<unknown>("voice_check").catch(() => null);
    const report = await core<TourReport>("core_tour_report", {
      health, music: music.at && music.steps.length ? { at: new Date(music.at).toISOString(), steps: music.steps } : null, voice,
    });
    useTourReport.setState({ saved: report.path });
    toast(t("Saved to {path}", { path: report.path }), "good");
    return report;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error ?? "");
    useTourReport.setState({ failed: reason || t("Couldn't save it") });
    toast(t("The tour report didn't save: {reason}", { reason: reason || t("no reason given") }), "warn");
    return null;
  } finally {
    useTourReport.setState({ saving: false });
  }
}
