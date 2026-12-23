// Core 2.4.0: Settings › Health › Music, the self-check (review 2.3.0, "Music self-check"): signed in, the count in
// each list, then YouTube Music's own player in Core's page, silently: a song, playback while the page stays hidden,
// a Next, the gap as one song runs into the next, an upload, each with its time; then the backup player (amber while
// it's in use). A red line names the broken step. The steps run in Rust (src-tauri/src/eternal/music_check.rs) and
// are written to the log too. 2.5.0: "Page driver installed" and "Page messages reach Core" come first (a red line
// names the broken half), and the backup player is checked on its own.
import { create } from "zustand";
import { t } from "../../i18n";
import type { PanelRow } from "../../components/PanelList";
import { PanelRowAction } from "../../components/PanelList";
import { core } from "../coreApi";
import { useMusic } from "../../music";
import { usePodcastPlayer } from "./podcastPlayer";
import { useYtmPlayer } from "./playerEngine";

export type MusicCheckStep = { id: string; state: "ok" | "warn" | "bad" | "skip"; title: string; detail: string; ms?: number | null };
export const useMusicCheck = create<{ steps: MusicCheckStep[]; running: boolean; at: number | null }>(() => ({ steps: [], running: false, at: null }));

/** Whether the player steps may borrow YouTube Music's player in Core's page: nothing plays anywhere in Core (a song
 *  paused in it is put back, paused, after the check). */
function quiet() {
  const ytm = useYtmPlayer.getState().now;
  return !useMusic.getState().playing && !usePodcastPlayer.getState().playing && !ytm?.playing;
}

export async function runMusicCheck() {
  if (useMusicCheck.getState().running) return;
  useMusicCheck.setState({ running: true });
  try {
    const answer = await core<{ steps: MusicCheckStep[] }>("music_self_check", { quiet: quiet() });
    useMusicCheck.setState({ steps: answer?.steps ?? [], at: Date.now() });
  } catch (error) {
    useMusicCheck.setState({ steps: [{ id: "run", state: "bad", title: t("Music self-check"), detail: String(error ?? "failed") }], at: Date.now() });
  } finally { useMusicCheck.setState({ running: false }); }
}

const time = (ms?: number | null) => typeof ms === "number" ? ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms` : null;

/** The Music section of Settings › Health: a row that runs the check, then one row per step. */
export function useMusicCheckRows(dot: (state: "ok" | "warn" | "bad" | "unknown") => PanelRow["leading"]): PanelRow[] {
  const { steps, running, at } = useMusicCheck();
  const rows: PanelRow[] = [{
    id: "core-health-music-run", sectionTitle: t("Music"), label: running ? t("Checking Music…") : at ? t("Check Music again") : t("Check Music"),
    detail: running ? t("A song, a Next and an upload in YouTube Music's own player, silently. About a minute.")
      : at ? t("{ok} of {n} steps OK", { ok: steps.filter((step) => step.state === "ok").length, n: steps.length })
      : t("Signed in, the page's driver and messages, your lists, YouTube Music's own player (a song, a Next, the gap, an upload) and the backup player."),
    value: running ? t("Working…") : <PanelRowAction label={t("Run")} />, run: () => void runMusicCheck(),
  }];
  steps.forEach((step, index) => rows.push({
    id: `core-health-music-${step.id}-${index}`, leading: dot(step.state === "skip" ? "unknown" : step.state), label: step.title,
    detail: <span className={`core-health-line is-${step.state}`}>{[step.detail, time(step.ms)].filter(Boolean).join(" · ")}</span>, readOnly: true,
  }));
  return rows;
}
