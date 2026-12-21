// Core 1.4.0, Game settings › HDR: Windows HDR on or off while one game runs, then back as it was. Uses Aster's
// own display commands (display_modes, set_display_hdr), on the display Aster's display settings use.
// Core 2.1.0 (Vonn's 2.0.0 tour: the HDR flicker, "as many pages should be in HDR as possible"): every switch of Windows
// HDR blanks an LG for one to three seconds, so Core switches it as little as it can. With Settings › Video › Keep HDR on
// (on by default) Windows HDR goes on once when Core starts and stays on: Core's pages are drawn in that one mode, and
// a game set to HDR On finds it on already. Only a game set to HDR Off turns it off while it runs, and back after.
// A game with no HDR choice (the default, "keep") never switches anything. Every switch Core makes is logged with why.
import { invoke } from "@tauri-apps/api/core";
import { api, isTauri } from "../../api";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { eternalSettings, setEternal } from "../settings";
import { coreGameSettings } from "./prefs";

type Modes = { selectedDisplay: string; displays: { id: string; name: string; hdr: boolean | null }[] };

/** The game whose HDR choice Core applied, and what Windows had before. */
let applied: { game: string; display: string; before: boolean } | null = null;
let known = new Set<string>();

async function hdrState(): Promise<{ display: string; on: boolean } | null> {
  const modes = await invoke<Modes>("display_modes", { display: null }).catch(() => null);
  const display = modes?.displays.find((entry) => entry.id === modes.selectedDisplay);
  return display && display.hdr != null ? { display: display.id, on: display.hdr } : null;
}

/** Every HDR switch Core makes goes through here, so the log says what switched it and when. */
async function setHdr(display: string, expected: boolean, enabled: boolean, why: string) {
  api.log("info", `[core] hdr: ${enabled ? "on" : "off"} (${why})`);
  await invoke("set_display_hdr", { display, expected, enabled })
    .catch((error) => api.log("warn", `[core] hdr: couldn't switch ${enabled ? "on" : "off"} (${why}): ${String(error)}`));
}

async function started(id: string) {
  const want = coreGameSettings(id).hdr;
  if (!want || applied) return;
  const now = await hdrState();
  if (!now) return;
  const enabled = want === "on";
  if (now.on === enabled) return;
  applied = { game: id, display: now.display, before: now.on };
  await setHdr(now.display, now.on, enabled, `game ${id} is set to HDR ${enabled ? "On" : "Off"} while it runs`);
}

async function stopped(id: string) {
  if (applied?.game !== id) return;
  const { display, before } = applied;
  applied = null;
  const now = await hdrState();
  if (!now || now.display !== display || now.on === before) return;
  // A game set to On leaves HDR on while Keep HDR on is set: Core's pages stay in the mode they're in.
  if (now.on && eternalSettings().keepHdrOn) return;
  await setHdr(display, now.on, before, `game ${id} ended, back as it was`);
}

/** Keep HDR on: once, when Core starts (and when the setting is switched on); never off again. */
async function keepOn(why: string) {
  if (!eternalSettings().keepHdrOn || applied) return;
  const now = await hdrState();
  if (!now) { api.log("info", "[core] hdr: this display doesn't offer HDR, nothing to keep on"); return; }
  if (now.on) { api.log("info", `[core] hdr: already on (${why})`); return; }
  await setHdr(now.display, false, true, why);
}

export function watchGameHdr() {
  if (!isTauri) return;
  let checked = false;
  let wanted = eternalSettings().keepHdrOn;
  useStore.subscribe((state, previous) => {
    // Once the settings are in: Keep HDR on at start, and again whenever it's switched on.
    if (state.settings && !checked) { checked = true; wanted = eternalSettings().keepHdrOn; void keepOn("Keep HDR on, at start"); }
    else if (state.settings !== previous.settings) {
      const now = eternalSettings().keepHdrOn;
      if (now && !wanted) void keepOn("Keep HDR on was switched on");
      wanted = now;
    }
    if (state.running === previous.running) return;
    const running = new Set(state.running.filter((entry) => entry.detected).map((entry) => entry.id));
    for (const id of running) if (!known.has(id)) void started(id);
    for (const id of known) if (!running.has(id)) void stopped(id);
    known = running;
  });
}

/** Settings › Video: Keep HDR on. */
export function hdrRows() {
  return [{ kind: "toggle" as const, id: "core-keep-hdr", label: t("Keep HDR on"),
    detail: t("Windows HDR goes on when Core starts and stays on, so the TV doesn't blank as pages and games change. A game set to HDR Off still turns it off while it runs."),
    value: eternalSettings().keepHdrOn, set: (keepHdrOn: boolean) => { void setEternal({ keepHdrOn }); } }];
}
