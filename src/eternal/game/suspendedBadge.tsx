// Core 2.5.0 (2.4.0 tour: "playing icon is nice, should say suspended if it is in quick resume"): a Library or Emulation
// tile whose game sleeps in Quick Resume says so, with the moon and "Suspended" in rose, where a running game says
// Playing. A suspended game's process is still alive, so before this the tile said Playing. Cover.tsx draws it with
// one line (marked `Core 2.5.0`); Home keeps its own line under the art.
import { t } from "../../i18n";
import "./suspendedBadge.css";

const MOON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z" />
</svg>;

export function SuspendedBadge() {
  return <span className="cover-badge core-cover-suspended">{MOON}{t("Suspended")}</span>;
}
