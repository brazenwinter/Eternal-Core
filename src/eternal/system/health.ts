// Core 1.4.0, Settings › System › Health: one list of checks, each with its state and, where Core can, the fix on
// the row itself. The PC-side probes are Rust (src-tauri/src/eternal/health.rs); the display, the sound output,
// emulators, RomM and controllers are read here, from what Core already knows. Anything wrong also goes to
// Activities, once a day per problem and never while a game or a stream runs.
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { api, isTauri, type ConnectedController } from "../../api";
import { chosenScreen } from "../screens/chosen"; // 3.3.0: the screen chosen for Core
import { readDisplayModes, previewDisplayMode, finishDisplayMode, setDisplayHdr } from "../../displayModes";
import { discoverEmulators, emulatorPresets, installEmulator, type SavedEmulatorProfile } from "../../emulator";
import { missingNames, type Dead } from "../emulation/missingRules"; // Core 3.5.0 (tour 28)
import { consolesOf, coreTargetFor, installerPreset } from "../emulation/coreSetupRules"; // Core 4.0.0 (tour 5): Set up
import { goneTargets, type GoneTarget } from "./healthFixRules"; // Core 4.0.0 (tour 5)
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { openAsterSettings } from "../../settingsRoute";
import { gamesRunning, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { forge, sizeText } from "../forge/api"; // Core 2.0.0: Forge's storage row
import { refreshRommPlatforms, rommReady, useRomm } from "../romm";
import { eternalSettings, setEternal } from "../settings";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export type HealthState = "ok" | "warn" | "bad" | "unknown";
export type HealthGroup = "display" | "signin" | "controllers" | "pc" | "apps";
export type HealthFix = { label: string; quick?: boolean; confirm?: string; run: () => Promise<unknown> };
export type HealthRow = { id: string; group: HealthGroup; state: HealthState; title: string; detail: string; fix?: HealthFix;
  /** Core 4.0.0 (tour 5): a second button beside the fix, e.g. "Forget it" next to "Set up". */
  alt?: HealthFix;
  /** Y on the row: keep what's there now as the normal state (the picture, the sound output). */
  keep?: () => Promise<unknown> };

type SystemHealth = {
  steamInstalled: boolean; steamRunning: boolean; steamSignedIn: boolean | null;
  losslessInstalled: boolean; losslessAdminMismatch: boolean;
  autoSignIn: boolean | null; bitlocker: string | null; setupScreensOff: boolean | null; driversHeld: boolean | null;
  wakeArmed: string[] | null; wakePossible: string[]; clockOffset: number | null;
};

export const GROUPS: [HealthGroup, string][] = [
  ["display", "Display and sound"], ["signin", "Sign-in"], ["controllers", "Controllers"], ["pc", "PC"], ["apps", "Apps"],
];

export const useHealth = create<{ rows: HealthRow[]; checkedAt: number | null; running: boolean }>(() => ({ rows: [], checkedAt: null, running: false }));

const list = (names: string[], max = 3) => names.length <= max ? names.join(", ")
  : t("{first} and {n} more", { first: names.slice(0, max).join(", "), n: names.length - max });

const time = (ms: number) => new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(ms);

async function displayRows(): Promise<HealthRow[]> {
  if (!isTauri) return [];
  try {
    const modes = await readDisplayModes(await chosenScreen());
    const shown = modes.displays?.find((display) => display.id === modes.selectedDisplay);
    const now = { name: shown?.name ?? t("This screen"), width: modes.current.width, height: modes.current.height, hz: modes.current.hz, hdr: shown?.hdr ?? null };
    const keep = () => setEternal({ healthDisplay: now });
    let normal = eternalSettings().healthDisplay;
    if (!normal) { normal = now; await keep(); }
    const mode = (m: { width: number; height: number; hz: number }) => `${m.width >= 3840 ? "4K" : `${m.width}×${m.height}`} ${m.hz} Hz`;
    const rows: HealthRow[] = [];
    if (normal.name !== now.name) {
      rows.push({ id: "display", group: "display", state: "warn", title: t("TV picture"),
        detail: t("{now} is the main screen, not {normal}", { now: now.name, normal: normal.name }), keep });
    } else if (normal.width !== now.width || normal.height !== now.height || normal.hz !== now.hz) {
      const target = { width: normal.width, height: normal.height, hz: normal.hz };
      rows.push({ id: "display", group: "display", state: "warn", title: t("TV picture"),
        detail: t("{mode} instead of {normal}", { mode: mode(now), normal: mode(target) }), keep,
        fix: { label: t("Put it back to {mode}", { mode: mode(target) }), quick: true, run: async () => {
          await previewDisplayMode(target, modes.selectedDisplay, modes.current);
          await finishDisplayMode(true, modes.selectedDisplay);
        } } });
    } else {
      rows.push({ id: "display", group: "display", state: "ok", title: t("TV picture"),
        detail: t("{name} is the main screen · {mode}", { name: now.name, mode: mode(now) }), keep });
    }
    if (normal.hdr !== null && now.hdr !== null && modes.selectedDisplay) {
      const display = modes.selectedDisplay;
      const wanted = normal.hdr;
      rows.push(now.hdr === wanted
        ? { id: "hdr", group: "display", state: "ok", title: "HDR", detail: t(wanted ? "On, as you saved it" : "Off, as you saved it"), keep }
        : { id: "hdr", group: "display", state: "warn", title: "HDR", detail: t(wanted ? "Off, but you keep it on" : "On, but you keep it off"), keep,
          fix: { label: t(wanted ? "Turn HDR back on" : "Turn HDR back off"), quick: true, run: async () => { // 3.3.0: kept, else Aster takes it back after 10 s
            if ((await setDisplayHdr(display, !!now.hdr, wanted)).preview) await finishDisplayMode(true, display);
          } } });
    }
    return rows;
  } catch {
    return [{ id: "display", group: "display", state: "unknown", title: t("TV picture"), detail: t("Windows didn't say") }];
  }
}

async function soundRow(): Promise<HealthRow[]> {
  if (!isTauri) return [];
  try {
    const endpoints = await api.audioEndpoints();
    const current = endpoints.outputs.find((output) => output.id === endpoints.currentOutput);
    if (!current) return [{ id: "sound", group: "display", state: "unknown", title: t("Sound output"), detail: t("No sound output is on") }];
    const keep = () => setEternal({ healthSound: { id: current.id, name: current.name } });
    let normal = eternalSettings().healthSound;
    if (!normal) { normal = { id: current.id, name: current.name }; await keep(); }
    if (normal.id === current.id) return [{ id: "sound", group: "display", state: "ok", title: t("Sound output"), detail: t("Playing on {name}", { name: current.name }), keep }];
    const target = endpoints.outputs.find((output) => output.id === normal.id);
    return [{ id: "sound", group: "display", state: "warn", title: t("Sound output"), detail: t("Playing on {name}", { name: current.name }), keep,
      fix: target ? { label: t("Put sound back on {name}", { name: target.name }), quick: true, run: () => api.setAudioEndpoint("output", target.id) } : undefined }];
  } catch {
    return [{ id: "sound", group: "display", state: "unknown", title: t("Sound output"), detail: t("Windows didn't say") }];
  }
}

function systemRows(health: SystemHealth | null, shell: boolean | null): HealthRow[] {
  const rows: HealthRow[] = [];
  const fixWith = (id: string, label: string, extra: Partial<HealthFix> = {}): HealthFix => ({ label, ...extra, run: () => core("health_fix", { id }) });
  if (!health) return [{ id: "pc", group: "pc", state: "unknown", title: t("This PC"), detail: t("Core couldn't read the PC's state") }];
  // Sign-in
  rows.push(health.autoSignIn === null ? { id: "autologon", group: "signin", state: "unknown", title: t("Windows signs in by itself"), detail: t("Windows didn't say") }
    : health.autoSignIn ? { id: "autologon", group: "signin", state: "ok", title: t("Windows signs in by itself"), detail: t("No password at the TV") }
    : { id: "autologon", group: "signin", state: "warn", title: t("Windows signs in by itself"), detail: t("Off: Windows waits for a password after a restart") });
  rows.push(!health.steamInstalled ? { id: "steam-signin", group: "signin", state: "unknown", title: t("Steam signed in"), detail: t("Steam isn't installed") }
    : !health.steamRunning ? { id: "steam-signin", group: "signin", state: "warn", title: t("Steam signed in"), detail: t("Steam isn't running"),
      fix: fixWith("steam", t("Start Steam"), { quick: true }) }
    : health.steamSignedIn ? { id: "steam-signin", group: "signin", state: "ok", title: t("Steam signed in"), detail: t("Running and signed in") }
    : { id: "steam-signin", group: "signin", state: "bad", title: t("Steam signed in"), detail: t("Steam runs, but nobody is signed in") });
  if (shell !== null) rows.push(shell ? { id: "shell", group: "signin", state: "ok", title: t("Core starts at sign-in"), detail: t("Core is the Gaming Mode shell") }
    : { id: "shell", group: "signin", state: "warn", title: t("Core starts at sign-in"), detail: t("Windows opens the desktop first: Settings › System") });
  // Controllers
  const armed = health.wakeArmed;
  rows.push(armed === null ? { id: "wake", group: "controllers", state: "unknown", title: t("Wake the PC from a controller"), detail: t("Windows didn't say") }
    : armed.length ? { id: "wake", group: "controllers", state: "ok", title: t("Wake the PC from a controller"), detail: t("{names} can wake it", { names: list(armed, 2) }) }
    : { id: "wake", group: "controllers", state: "warn", title: t("Wake the PC from a controller"), detail: t("No controller or receiver can wake it"),
      fix: health.wakePossible.length ? fixWith("wake", t("Let them wake it"), { confirm: t("Windows will ask first") }) : undefined });
  // PC
  const offset = health.clockOffset;
  rows.push(offset === null ? { id: "clock", group: "pc", state: "unknown", title: t("Clock in sync"), detail: t("Couldn't reach network time") }
    : Math.abs(offset) < 60 ? { id: "clock", group: "pc", state: "ok", title: t("Clock in sync"), detail: t("Within a minute of network time") }
    : { id: "clock", group: "pc", state: "warn", title: t("Clock in sync"),
      detail: t(offset > 0 ? "{n} minutes ahead of network time" : "{n} minutes behind network time", { n: Math.max(1, Math.round(Math.abs(offset) / 60)) }),
      fix: fixWith("clock", t("Sync now"), { quick: true }) });
  rows.push(health.driversHeld === null ? { id: "drivers", group: "pc", state: "unknown", title: t("Drivers kept out of Windows Update"), detail: t("Windows didn't say") }
    : health.driversHeld ? { id: "drivers", group: "pc", state: "ok", title: t("Drivers kept out of Windows Update"), detail: t("GPU and audio drivers only change when you say") }
    : { id: "drivers", group: "pc", state: "warn", title: t("Drivers kept out of Windows Update"), detail: t("Windows Update can replace your drivers"),
      fix: fixWith("drivers", t("Keep them out"), { confirm: t("Windows will ask first") }) });
  const bitlocker = health.bitlocker;
  rows.push(bitlocker === null ? { id: "bitlocker", group: "pc", state: "unknown", title: t("BitLocker recovery key"), detail: t("Windows didn't say") }
    : bitlocker === "off" || bitlocker === "decrypting" ? { id: "bitlocker", group: "pc", state: "ok", title: t("BitLocker recovery key"), detail: t("BitLocker is off: no key needed") }
    : bitlocker === "waiting" ? { id: "bitlocker", group: "pc", state: "warn", title: t("BitLocker recovery key"), detail: t("Encryption waits for its key to be saved to your Microsoft account") }
    : bitlocker === "suspended" ? { id: "bitlocker", group: "pc", state: "warn", title: t("BitLocker recovery key"), detail: t("BitLocker is paused: it turns back on at the next restart") }
    : { id: "bitlocker", group: "pc", state: "ok", title: t("BitLocker recovery key"), detail: t("On · check the key is at account.microsoft.com/devices/recoverykey") });
  rows.push(health.setupScreensOff === null ? { id: "nags", group: "pc", state: "unknown", title: t("Windows setup screens off"), detail: t("Windows didn't say") }
    : health.setupScreensOff ? { id: "nags", group: "pc", state: "ok", title: t("Windows setup screens off"), detail: t("No “finish setting up” after updates") }
    : { id: "nags", group: "pc", state: "warn", title: t("Windows setup screens off"), detail: t("Windows can show its setup and tips screens after an update"),
      fix: fixWith("setup-screens", t("Turn them off"), { quick: true }) });
  // Apps
  rows.push(!health.steamInstalled ? { id: "steam", group: "apps", state: "unknown", title: "Steam", detail: t("Not installed") }
    : health.steamRunning ? { id: "steam", group: "apps", state: "ok", title: "Steam", detail: t("Running") }
    : { id: "steam", group: "apps", state: "warn", title: "Steam", detail: t("Not running"), fix: fixWith("steam", t("Start Steam"), { quick: true }) });
  rows.push(!health.losslessInstalled ? { id: "lossless", group: "apps", state: "unknown", title: "Lossless Scaling", detail: t("Not installed") }
    // Core 4.0.0 (tour 5): a row Jarvis lists gets a press that does something. Core can't change how Lossless Scaling starts
    // (it never writes that program's settings), so the press opens Lossless Scaling, where its own switch is.
    : health.losslessAdminMismatch ? { id: "lossless", group: "apps", state: "warn", title: "Lossless Scaling",
      detail: t("Runs as administrator, so Windows may drop Core's key press. In its settings, turn off Run as administrator"),
      fix: fixWith("lossless-open", t("Open Lossless Scaling"), { confirm: t("Press again: it opens over Core") }) }
    : { id: "lossless", group: "apps", state: "ok", title: "Lossless Scaling", detail: t("Found") });
  return rows;
}

async function emulatorRows(): Promise<HealthRow[]> {
  if (!isTauri) return [];
  const profiles: SavedEmulatorProfile[] = useStore.getState().settings?.aster?.emulatorProfiles ?? [];
  try {
    const found = (await discoverEmulators()).emulators;
    const path = (text: string) => text.replace(/\//g, "\\").toLowerCase();
    const foundPaths = new Set(found.map((emulator) => path(emulator.executable)));
    const names = [...new Set([...found.map((emulator) => emulator.preset), ...profiles.map((profile) => profile.preset)])]
      .map((preset) => profiles.find((profile) => profile.preset === preset)?.name || preset).filter(Boolean);
    const gone = profiles.filter((profile) => profile.executable && !foundPaths.has(path(profile.executable)))
      .filter((profile) => !found.some((emulator) => emulator.preset === profile.preset));
    // Core 3.5.0 (tour 28): a gone emulator whose console now plays with its usual one (xemu to xbased) isn't missing; one
    // whose usual one isn't here yet names that one, since that's the emulator the console needs.
    const dead = gone.length ? await core<Dead[]>("emu_dead_emulators").catch(() => [] as Dead[]) : [];
    const copies = gone.length ? await core<{ preset: string; installed: boolean }[]>("emu_core_copies").catch(() => []) : [];
    const present = new Set([...found.map((emulator) => emulator.preset), ...copies.filter((copy) => copy.installed).map((copy) => copy.preset)]);
    // Core 4.0.0 (tour 5): the ones he told Health to forget aren't missing any more (their saved entry stays as it is).
    const forgotten = new Set(eternalSettings().healthForgotten);
    const kept = gone.filter((profile) => !forgotten.has(profile.id));
    const missing = missingNames(kept.map((profile) => ({ id: profile.id, preset: profile.preset, name: profile.name || profile.preset })), dead, present,
      (preset) => emulatorPresets.find((entry) => entry.id === preset)?.name ?? preset);
    // Core 4.0.0 (tour 5, his "Emulator found but not set up, no way to fix"): Set up puts Core's own checked copy of the
    // console's usual emulator in (xbased for his old xemu, as 3.4.0 decided) through Core's set-up path; Forget it stops asking.
    const targets = goneTargets(kept.map((profile) => ({ id: profile.id, preset: profile.preset, consoles: consolesOf(profile) })), dead, present,
      (console, preset) => !!coreTargetFor(console, preset), installerPreset);
    const rows: HealthRow[] = [missing.length
      ? { id: "emulators", group: "apps", state: "warn", title: t("Emulators"), detail: t("Set up but not found: {names}", { names: list(missing) }),
        fix: targets.length ? { label: t("Set up"), run: () => setUpGone(targets) } : undefined,
        alt: { label: t("Forget it"), run: () => setEternal({ healthForgotten: [...new Set([...eternalSettings().healthForgotten, ...kept.map((profile) => profile.id)])] }) } }
      : { id: "emulators", group: "apps", state: names.length ? "ok" : "unknown", title: t("Emulators"),
        detail: names.length ? t("{n} found: {names}", { n: names.length, names: list(names) }) : t("None found") }];
    const cemu = found.some((emulator) => emulator.preset === "cemu") || profiles.some((profile) => profile.preset === "cemu" && foundPaths.has(path(profile.executable)));
    rows.push(cemu ? { id: "cemu", group: "apps", state: "ok", title: "Cemu", detail: t("Found · Wii U games are ready") }
      : { id: "cemu", group: "apps", state: "bad", title: "Cemu", detail: t("Not found · Wii U games won't start"),
        fix: { label: t("Get Cemu"), confirm: t("Press again to download it"), run: () => installEmulator("cemu") } });
    return rows;
  } catch {
    return [{ id: "emulators", group: "apps", state: "unknown", title: t("Emulators"), detail: t("Core couldn't look") }];
  }
}

/** Core 4.0.0 (tour 5): Set up for emulators that are gone, one console after another. Core's own copy goes in first, so the set-up
 *  turns the gone entry into Core's copy in place (its game folder kept) instead of adding a second one (coreSetup.ts). */
async function setUpGone(targets: readonly GoneTarget[]) {
  const { refreshCoreCopies, setUpConsole } = await import("../emulation/coreSetup");
  for (const target of targets) {
    api.log("info", `[core:health] set up: ${target.console} with Core's ${target.preset}`);
    const copy = (await refreshCoreCopies()).find((entry) => entry.preset === target.preset);
    if (copy && !copy.installed) await installEmulator(target.preset, true);
    await setUpConsole({ console: target.console, name: target.console, state: "emulator", line: "", emulator: target.preset, profileId: target.id });
  }
}

/** Core 4.0.0 (tour 5): Core's own "Connect to RomM" page (a code to approve in RomM). He signs in there; Core never does. */
async function openRommSignIn() {
  const { openPair } = await import("../saves/screens");
  openPair();
}

async function rommRow(): Promise<HealthRow[]> {
  if (!eternalSettings().rommUrl) return [];
  if (!rommReady()) return [{ id: "romm", group: "apps", state: "warn", title: "RomM", detail: t("Core isn't signed in to your RomM"),
    fix: { label: t("Sign in"), run: openRommSignIn } }];
  const started = performance.now();
  await refreshRommPlatforms();
  const { error } = useRomm.getState();
  const ms = Math.round(performance.now() - started);
  return [error ? { id: "romm", group: "apps", state: "bad", title: "RomM", detail: error, fix: { label: t("Try again"), quick: true, run: refreshRommPlatforms } }
    : { id: "romm", group: "apps", state: "ok", title: "RomM", detail: t("Home server answers · {ms} ms", { ms }) }];
}

// ——— Core 2.0.0: Forge's storage (staged mods, patched ROMs, old versions, save copies) ———

async function forgeRow(): Promise<HealthRow[]> {
  if (!isTauri) return [];
  const space = await forge.storage().catch(() => null);
  if (!space || !space.total) return []; // Forge not used yet: no row
  // Free up space moves only what Forge keeps as a spare (a mod's old version, save copies past the newest three) to
  // the Recycle Bin, and only after a second press. Mods that are off stay: they're his to remove on the Forge page.
  const spare = space.spare.filter((item) => item.kind !== "off-mod");
  const bytes = spare.reduce((sum, item) => sum + item.bytes, 0);
  const detail = t("Forge uses {size}", { size: sizeText(space.total) });
  if (bytes < 1024 ** 3) return [{ id: "forge-storage", group: "pc", state: "ok", title: t("Mods storage"), detail }];
  return [{ id: "forge-storage", group: "pc", state: "warn", title: t("Mods storage"),
    detail: t("{detail} · {spare} in old mod versions and save copies", { detail, spare: sizeText(bytes) }),
    fix: { label: t("Free up space"), confirm: t("Press again: {size} to the Recycle Bin", { size: sizeText(bytes) }), run: () => forge.free(spare) } }];
}

// ——— Controllers Core has seen ———

let lastSeenWrite = 0;
export function noteControllers(list: ConnectedController[]) {
  const seen = { ...eternalSettings().healthControllers };
  const now = Date.now();
  let changed = false;
  for (const controller of list) {
    const name = controller.name?.trim();
    if (!name) continue;
    if (!seen[name] || now - seen[name] > 6 * 3600_000) { seen[name] = now; changed = true; }
  }
  if (changed && now - lastSeenWrite > 60_000) { lastSeenWrite = now; void setEternal({ healthControllers: seen }); }
}

function controllerRow(): HealthRow[] {
  const seen = eternalSettings().healthControllers;
  const names = Object.keys(seen);
  if (!names.length) return [{ id: "controllers", group: "controllers", state: "unknown", title: t("Expected controllers seen"), detail: t("Core hasn't seen a controller yet") }];
  const month = Date.now() - 30 * 86_400_000;
  const quiet = names.filter((name) => seen[name] < month).sort((a, b) => seen[a] - seen[b]);
  if (!quiet.length) return [{ id: "controllers", group: "controllers", state: "ok", title: t("Expected controllers seen"), detail: t("{names}, this month", { names: list(names) }) }];
  const first = quiet[0];
  return [{ id: "controllers", group: "controllers", state: "warn", title: t("Expected controllers seen"),
    detail: t("{name} not seen since {date}", { name: first, date: time(seen[first]) }),
    fix: { label: t("Stop expecting it"), run: async () => { const next = { ...eternalSettings().healthControllers }; delete next[first]; await setEternal({ healthControllers: next }); } } }];
}

// ——— Running the checks ———

let running: Promise<HealthRow[]> | null = null;
/** `fresh`: after a fix, a check already under way may have read the PC before the fix, so this waits for it and checks again
 *  (code check N0571, N1402). */
export async function checkHealth(fresh = false): Promise<HealthRow[]> {
  if (running && fresh) await running.catch(() => undefined);
  return startCheck();
}
function startCheck(): Promise<HealthRow[]> {
  if (running) return running;
  useHealth.setState({ running: true });
  running = (async () => {
    const [system, shell, display, sound, emulators, romm, forgeSpace] = await Promise.all([
      core<SystemHealth>("health_system").catch(() => null),
      isTauri ? invoke<boolean>("shell_mode_status").catch(() => null) : Promise.resolve(null),
      displayRows(), soundRow(), emulatorRows(), rommRow(), forgeRow(),
    ]);
    const all = [...display, ...sound, ...systemRows(system, shell), ...controllerRow(), ...emulators, ...romm, ...forgeSpace];
    const order = (row: HealthRow) => GROUPS.findIndex(([group]) => group === row.group);
    const rows = all.map((row, index) => ({ row, index })).sort((a, b) => order(a.row) - order(b.row) || a.index - b.index).map(({ row }) => row);
    useHealth.setState({ rows, checkedAt: Date.now(), running: false });
    return rows;
  })().finally(() => { running = null; useHealth.setState({ running: false }); });
  return running;
}

export async function runFix(row: HealthRow, which: "fix" | "alt" = "fix") {
  const fix = which === "alt" ? row.alt : row.fix;
  if (!fix) return;
  try {
    await fix.run();
    // Core 4.0.0: a press that only opens a page (RomM's sign-in, Lossless Scaling) or starts a set-up of its own says nothing here.
    if (row.id !== "cemu" && (which === "alt" || (row.id !== "romm" && row.id !== "lossless" && row.id !== "emulators"))) toast(t("Done"), "good");
  } catch (error) {
    toast(errorText(error), "warn");
  }
  await checkHealth(true);
}

/** The quick fixes (sound, the picture, the clock, setup screens, Steam), all at once. */
export async function fixQuickOnes() {
  for (const row of useHealth.getState().rows.filter((row) => row.state !== "ok" && row.fix?.quick)) {
    try { await row.fix!.run(); } catch (error) { toast(errorText(error), "warn"); }
  }
  await checkHealth(true);
}

export const problems = (rows: HealthRow[]) => rows.filter((row) => row.state === "warn" || row.state === "bad");

// ——— Activities ———

/** A on a Health notice in Activities: Settings › System, with the Health page open. */
export function openHealthPage() { openAsterSettings("system", "core-health"); }

const NOTICED_KEY = "core.healthNoticed";
function noticeProblems(rows: HealthRow[]) {
  if (!eternalSettings().healthNotices) return;
  const state = useStore.getState();
  if (gamesRunning(state).length || state.watching) return;
  let noticed: Record<string, number> = {};
  try { noticed = JSON.parse(localStorage.getItem(NOTICED_KEY) ?? "{}"); } catch { /* fresh start */ }
  const day = Date.now() - 20 * 3600_000;
  for (const row of problems(rows)) {
    const key = `${row.id}:${row.detail}`;
    if ((noticed[key] ?? 0) > day) continue;
    noticed[key] = Date.now();
    notify(`${row.title}: ${row.detail}`, "warn", "system", false, { brand: "setupChecklist", detail: t("Health"), open: "core-health" });
  }
  localStorage.setItem(NOTICED_KEY, JSON.stringify(Object.fromEntries(Object.entries(noticed).filter(([, at]) => at > Date.now() - 7 * 86_400_000))));
}

/** Started once: a check a minute and a half after Core starts, every six hours, and after the PC wakes. */
export function watchHealth() {
  if (!isTauri) return;
  // Core 4.0.0: the page's hang watch (tour 27) and the Radeon driver's daily look and install watch (tour 22) start here too.
  void import("./hangWatch").then(({ watchPageHangs }) => watchPageHangs());
  void import("../devices/amd").then(({ watchAmdDriver }) => watchAmdDriver());
  const run = () => void checkHealth().then(noticeProblems).catch(quiet("health", "the health check didn't run"));
  window.setTimeout(run, 90_000);
  window.setInterval(run, 6 * 3600_000);
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 15 * 60_000) window.setTimeout(run, 30_000);
  });
  // A long gap in the clock means the PC slept: check after waking.
  let tick = Date.now();
  window.setInterval(() => {
    const now = Date.now();
    if (now - tick > 5 * 60_000) window.setTimeout(run, 30_000);
    tick = now;
  }, 60_000);
  // Controllers Core sees, for "Expected controllers seen" (and the Home Assistant bridge).
  const poll = () => void api.connectedControllers().then(noteControllers).catch(() => {});
  window.setTimeout(poll, 20_000);
  window.setInterval(poll, 120_000);
}
