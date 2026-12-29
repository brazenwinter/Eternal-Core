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
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { useResume } from "../resume/api";
import { coreGameSettings } from "./prefs";

type Modes = { selectedDisplay: string; displays: { id: string; name: string; hdr: boolean | null }[] };

/** The game whose HDR choice Core applied, and what Windows had before. */
let applied: { game: string; display: string; before: boolean } | null = null;
let known = new Set<string>();

/** 3.3.0 (T25Screen): on the screen chosen for Core and games, else Windows' main one. `away` says the chosen one isn't on yet
 *  (a TV still waking up): nothing is switched on the screen that's left, and `onScreen` below looks again when it's here. */
let away = false;
async function hdrState(): Promise<{ display: string; on: boolean } | null> {
  const screens = await core<{ chosen: string | null; away: boolean; trying: number | null }>("core_screens").catch(() => null);
  away = !!screens?.away;
  if (away || screens?.trying != null) return null; // a screen being tried for 15 s keeps its own HDR
  const modes = await invoke<Modes>("display_modes", { display: screens?.chosen ?? null }).catch(() => null);
  const display = modes?.displays.find((entry) => entry.id === modes.selectedDisplay);
  return display && display.hdr != null ? { display: display.id, on: display.hdr } : null;
}

/** Every HDR switch Core makes goes through here, so the log says what switched it and when. */
async function setHdr(display: string, expected: boolean, enabled: boolean, why: string) {
  api.log("info", `[core] hdr: ${enabled ? "on" : "off"} (${why})`);
  // 3.3.0: Aster's command only tries it and takes it back after 10 s unless it is kept (its own dialog asks), so every
  // switch Core made came undone by itself. Core means its own switches: kept at once.
  await invoke<{ preview?: boolean }>("set_display_hdr", { display, expected, enabled })
    .then((shown) => shown?.preview ? invoke("finish_display_mode", { keep: true, display }) : undefined)
    .catch((error) => api.log("warn", `[core] hdr: couldn't switch ${enabled ? "on" : "off"} (${why}): ${String(error)}`));
}

/** 3.4.0 (N0397): starts and stops run one after another, so a game that ends while Core is still switching for it is
 *  put back once that switch has landed, never skipped. */
let turn: Promise<void> = Promise.resolve();
function inTurn(work: () => Promise<void>) {
  turn = turn.then(work).catch((error) => api.log("warn", `[core] hdr: ${String(error)}`));
}

async function started(id: string) {
  const want = coreGameSettings(id).hdr;
  if (!want || applied) return;
  const now = await hdrState();
  if (!now || !known.has(id)) return; // it ended while Core was looking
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

// ---- Core 2.4.0 (2.3.0 tour, Boot): HDR switches before the boot animation, not during it ------------------------
// Switching Windows HDR blanks an LG for one to three seconds, so the start's switch used to eat the keyhole's beam. The
// boot (motion/boot.tsx) now waits on this gate: open at once when nothing needs switching, else once the switch is made
// and the TV has had LG_BLANK_MS to come back. The boot never waits longer than its own cap (boot.tsx).
export const LG_BLANK_MS = 2600;
type Gate = "waiting" | "open";
let gate: Gate = "waiting";
const gateListeners = new Set<() => void>();
function openGate(why: string) {
  if (gate === "open") return;
  gate = "open";
  api.log("info", `[core:boot] hdr gate open: ${why}`);
  gateListeners.forEach((listen) => listen());
}
/** Calls `ready` once the start's HDR switch (if any) is done; returns a way to stop listening. */
export function whenBootHdrReady(ready: () => void): () => void {
  if (gate === "open" || !isTauri) { ready(); return () => {}; }
  gateListeners.add(ready);
  return () => { gateListeners.delete(ready); };
}

/** Keep HDR on: once, when Core starts (and when the setting is switched on); never off again. */
async function keepOn(why: string, atStart = false) {
  if (!eternalSettings().keepHdrOn || applied) {
    if (!atStart) return;
    await hdrState(); // 3.3.0: the boot waits for the chosen screen with Keep HDR on off too
    if (away) api.log("info", "[core:boot] the chosen screen isn't on yet, waiting for it"); else openGate("Keep HDR on is off");
    return;
  }
  const now = await hdrState();
  if (!now && away) { api.log("info", "[core] hdr: the chosen screen isn't on yet, waiting for it"); return; } // 3.3.0: the boot's own cap holds
  if (!now) { api.log("info", "[core] hdr: this display doesn't offer HDR, nothing to keep on"); if (atStart) openGate("no HDR on this display"); return; }
  if (now.on) { api.log("info", `[core] hdr: already on (${why})`); if (atStart) openGate("HDR already on"); return; }
  await setHdr(now.display, false, true, why);
  if (atStart) window.setTimeout(() => openGate("switched on, the TV has had time to come back"), LG_BLANK_MS);
}

/** 3.3.0: the chosen screen came on (or another was chosen): Keep HDR on looks at it, and a boot still waiting goes on. */
function onScreen({ here }: { here?: boolean }) {
  if (here) void keepOn("Keep HDR on, on the chosen screen", gate === "waiting");
}

export function watchGameHdr() {
  if (!isTauri) return;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ here?: boolean }>("core-screens", ({ payload }) => onScreen(payload ?? {}))).catch(() => {});
  let checked = false;
  let wanted = eternalSettings().keepHdrOn;
  useStore.subscribe((state, previous) => {
    // Once the settings are in: Keep HDR on at start, and again whenever it's switched on.
    if (state.settings && !checked) { checked = true; wanted = eternalSettings().keepHdrOn; void keepOn("Keep HDR on, at start", true); }
    else if (state.settings !== previous.settings) {
      const now = eternalSettings().keepHdrOn;
      if (now && !wanted) void keepOn("Keep HDR on was switched on");
      wanted = now;
    }
    if (state.running === previous.running) return;
    follow();
  });
  // 3.4.0 (N1268): a suspended game is no longer playing, so its HDR choice comes off (and goes on again as it resumes).
  useResume.subscribe((state, previous) => { if (state.suspended !== previous.suspended) follow(); });
}

function follow() {
  const suspended = new Set(useResume.getState().suspended.map((entry) => entry.id));
  const running = new Set(useStore.getState().running.filter((entry) => entry.detected && !suspended.has(entry.id)).map((entry) => entry.id));
  for (const id of running) if (!known.has(id)) inTurn(() => started(id));
  for (const id of known) if (!running.has(id)) inTurn(() => stopped(id));
  known = running;
}

/** Settings › Video: Keep HDR on. */
export function hdrRows() {
  return [{ kind: "toggle" as const, id: "core-keep-hdr", label: t("Keep HDR on"),
    detail: t("Windows HDR goes on when Core starts and stays on, so the TV doesn't blank as pages and games change. A game set to HDR Off still turns it off while it runs."),
    value: eternalSettings().keepHdrOn, set: (keepHdrOn: boolean) => { void setEternal({ keepHdrOn }); } }];
}
