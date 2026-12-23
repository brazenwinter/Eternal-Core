// Core 2.0.0 (1.4.0 tour, board T15Library): the install mark on a Library tile. Vonn: "Install button underneath
// looks bad. On game focus it should just show the space it will take to install next to the install icon."
// - Not installed: only the download icon, in a small glass mark at the bottom left of the art.
// - Focused: the size it will take appears beside the icon ("42 GB"). Nothing under the tile, ever.
// - Downloading: a ring that fills, with the percent beside it, in the same spot (DownloadRing.tsx).
// Cover.tsx draws it with one line (marked `Core:`); Aster mode keeps Aster's round mark and bar.
import { t } from "../../i18n";
import type { Game, InstallProgress } from "../../types";
import { DOWNLOAD } from "../../components/Glyph";
import { size as sizeText } from "../../util";
import { DownloadMark } from "./DownloadRing";
import { allDown, steamPhase, steamPhaseMark } from "../devices/steamPhase";
import "./install.css";

/** A download's percent, or null while it hasn't a figure yet (queued, starting, waiting on Steam). */
export function downloadPercent(install: InstallProgress | undefined): number | null {
  if (!install) return null;
  if (install.state === "pending" || install.state === "client") return null;
  return install.total > 0 || install.percent > 0 ? install.percent : null;
}

/** 2.1.0 (board T20Library): the mark says the same step as the row: Starting, 42%, Installing, 2nd in line. */
function markOf(install: InstallProgress): { percent: number | null; label?: string } {
  const percent = downloadPercent(install);
  if (install.state === "installing") return { percent, label: t("Installing") };
  if (install.state === "paused") return { percent, label: t("Paused") };
  if (install.state !== "pending" && install.state !== "client") return { percent };
  const label = install.id.startsWith("steam:") ? steamPhaseMark(install.id) : undefined;
  // 2.5.0: every byte down, Steam not installing yet: a full ring that says so, never "Starting".
  if (install.id.startsWith("steam:") && allDown(install)) return { percent: 100, label: label ?? t("Downloaded") };
  return steamPhase(install.id)?.phase === "queued" ? { percent: 0, label } : { percent: null, label: label ?? t("Starting") };
}

export function CoreInstallMark({ game, install, focused }: { game: Game; install: InstallProgress | undefined; focused: boolean }) {
  if (install) return <DownloadMark className="core-install-mark" {...markOf(install)} />;
  const size = game.sizeBytes ? sizeText(game.sizeBytes) : "";
  return (
    <span className={`core-install-mark${focused && size ? " has-size" : ""}`} aria-label={size ? t("Not installed · {size}", { size }) : t("Not installed")}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{DOWNLOAD}</svg>
      {focused && size && <span className="core-install-size">{size}</span>}
    </span>
  );
}
