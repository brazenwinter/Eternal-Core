// Core 3.4.0 (board M34Sharper, YouTube): HDR for ordinary video and a sharper picture, a trial, both off at first. The
// pass itself runs inside Core's YouTube page (src-tauri/src/eternal/yt_picture.js); this file holds the two switches
// (Settings › Video, labelled as a trial) and writes the page's minute-by-minute cost into the log beside the game that
// is running, so the trial on his PC can say whether it runs well. If it doesn't, it doesn't ship.
import { api, isTauri } from "../../api";
import { patchAster } from "../../aster";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { settingNotSaved } from "../notices/problem";
import { gameInFront } from "./state";
import { costLine, type PictureReport } from "./ytPictureRules";

declare module "../../types" {
  interface AsterSettings {
    /** Core 3.4.0: the YouTube trial's two switches (absent: both off). */
    coreYouTubePicture?: { hdr?: boolean; sharper?: boolean };
  }
}

export function ytPicture() {
  const saved = useStore.getState().settings?.aster?.coreYouTubePicture;
  return { hdr: saved?.hdr === true, sharper: saved?.sharper === true };
}

export async function setYtPicture(change: { hdr?: boolean; sharper?: boolean }) {
  const next = { ...ytPicture(), ...change };
  try { await patchAster({ coreYouTubePicture: next }); }
  catch (error) { settingNotSaved(t("YouTube's picture"), () => setYtPicture(change), error, "yt-picture"); return; }
  if (isTauri) void core<boolean>("yt_picture_set", next).catch(() => {});
}

/** Settings › Video: the two switches, each working without the other. */
export function ytPictureRows() {
  const now = ytPicture();
  return [
    { kind: "group" as const, label: t("YouTube, a trial") },
    { kind: "toggle" as const, id: "core-yt-hdr", label: t("HDR for ordinary video"), detail: t("Brighter lights and deeper color. A video made in HDR is left alone."),
      value: now.hdr, set: (value: boolean) => void setYtPicture({ hdr: value }) },
    { kind: "toggle" as const, id: "core-yt-sharper", label: t("Sharper picture"), detail: t("Below 4K only. Its cost beside a game goes in the log."),
      value: now.sharper, set: (value: boolean) => void setYtPicture({ sharper: value }) },
  ];
}

let watching = false;
/** One log line per report from the page, with the game that is running (or none). */
export function watchYtPicture() {
  if (watching || !isTauri) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<PictureReport>("core-yt-picture", ({ payload }) => {
    const state = useStore.getState();
    const id = gameInFront(state);
    const game = id ? state.games.find((entry) => entry.id === id)?.name ?? id : null;
    const line = costLine(payload, game);
    if (line) api.log(payload.event === "unavailable" || payload.event === "error" || payload.event === "lost" ? "warn" : "info", line);
  })).catch(() => { watching = false; });
}
