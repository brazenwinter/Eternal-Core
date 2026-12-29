// Core 3.2.0 (his 3.1.0 tour, E3 and E5, board Tour31Cores; his Forge note "all emulators should be set up from core so the
// pages work"): Core sets up every emulator itself, with its own checked copy (emulator_portable.rs pins each official
// download with a SHA-256). EmuDeck's copies are never touched: their saves and settings are copied in first, after a
// restore point (src-tauri/src/eternal/emu_move.rs), and nothing is moved or deleted.
//
// - `setUpConsole(entry)` (E3): the console page's one button, "Set up Super Nintendo", and the Consoles rows in Settings.
//   It installs Core's copy (RetroArch with its checked cores pack, Xenia Canary, Dolphin…), copies the saves of a copy he
//   already set up for that console, points the console's emulator at Core's copy (its program path set explicitly), and
//   brings missing system files from his RomM.
// - `moveRows()` / `startMoving()` (E5): the Move from EmuDeck to Core screen (MoveFromEmuDeck.tsx); each console carries
//   on in Activities while he does something else.
// An emulator Core has no checked copy of (Snes9x, Mupen64Plus on their own) isn't moved: its console stays on the readiness
// button. Log lines: `[core:setup] …`.
import { create } from "zustand";
import { trackActivityTransfer } from "../../activityTransfers";
import { isTauri } from "../../api";
import { createEmulatorProfile, discoverEmulators, emulationTexturePack, emulatorPresets, installEmulator, persistEmulatorProfiles, withRetroArchCore,
  type SavedEmulatorProfile } from "../../emulator";
import { errorText, t } from "../../i18n";
import { openAsterSettings } from "../../settingsRoute";
import { toast, useStore } from "../../store";
import { core, rommSignedIn, useCoreSecrets } from "../coreApi";
import { coreLog } from "../downloads/log";
import { reportProblem } from "../notices/problem";
import { eternalSettings, setEternal } from "../settings";
import { CHECKED, RETROARCH_CORES, consolesOf, coreTargetFor, distinctPrograms, emulatorLabel, groupName, missingCores, moveName, moveRows as rowsOf, samePath,
  SAVES_BESIDE_GAMES, type MoveRow } from "./coreSetupRules";
import { refreshReadiness, useReadiness, type ConsoleReady } from "./readiness";

export type CoreCopy = { preset: string; executable: string; installed: boolean; cores: Record<string, string> };
export type Moved = { point: string | null; saves: number; states: number; settings: number; checked: number; kept: number; failed: string[] };
type Profile = SavedEmulatorProfile & { coreMovedFrom?: string };

/** Each console's move: waiting, its step, done or what stopped it (for the screen and Activities). */
export type MoveStep = { state: "waiting" | "running" | "done" | "failed"; line: string };
export const useCoreMove = create<{
  open: boolean; copies: CoreCopy[] | null; picked: Record<string, boolean>; steps: Record<string, MoveStep>;
}>(() => ({ open: false, copies: null, picked: {}, steps: {} }));

const log = (line: string) => coreLog("info", `[core:setup] ${line}`);
const profiles = (): Profile[] => (useStore.getState().settings?.aster?.emulatorProfiles ?? []) as Profile[];

export async function refreshCoreCopies(): Promise<CoreCopy[]> {
  if (!isTauri) return [];
  try {
    const copies = await core<CoreCopy[]>("emu_core_copies");
    useCoreMove.setState({ copies });
    return copies;
  } catch (error) {
    coreLog("warn", "[core:setup] Core's own copies weren't read", error);
    return useCoreMove.getState().copies ?? [];
  }
}

/** Core's own copy of `preset`, installed from its checked package when it isn't there yet. `consoles`: what it has to play;
 *  Core 3.3.0: a RetroArch set up before 3.3.0 has no core for the newer consoles, so the installer adds the missing ones
 *  (it only adds cores to a copy that's there; settings and saves stay). */
async function ensureCopy(preset: string, consoles: readonly string[], step: (line: string) => void): Promise<CoreCopy> {
  let copy = (await refreshCoreCopies()).find((entry) => entry.preset === preset);
  if (!copy) throw new Error(t("Core has no checked copy of {name}", { name: emulatorLabel(preset) }));
  if (!copy.installed) {
    step(t("Installing Core's checked copy of {name}", { name: emulatorLabel(preset) }));
    log(`${preset}: installing Core's checked copy`);
    await installEmulator(preset, true);
    copy = (await refreshCoreCopies()).find((entry) => entry.preset === preset);
    if (!copy?.installed) throw new Error(t("{name} didn't install", { name: emulatorLabel(preset) }));
  }
  const missing = missingCores(preset, consoles, copy.cores);
  if (missing.length) {
    step(t("Installing the emulator core it needs"));
    log(`${preset}: Core's copy has no core for ${missing.join(", ")}; adding the missing cores`);
    await installEmulator(preset, true);
    copy = (await refreshCoreCopies()).find((entry) => entry.preset === preset) ?? copy;
  }
  return copy;
}

/** A saved emulator pointed at Core's copy: its program path set explicitly, RetroArch's core taken from Core's pack. */
function pointedAt(profile: Profile, copy: CoreCopy, console: string | null): Profile {
  let args = profile.arguments;
  if (profile.preset === "retroarch") {
    const core = console ? copy.cores[console] : undefined;
    if (!core) throw new Error(t("Core's RetroArch has no core for this console"));
    args = withRetroArchCore(args.some((arg) => /\{rom/.test(arg)) ? args : [...args, "{rom}"], core);
  }
  return { ...profile, executable: copy.executable, arguments: args, coreMovedFrom: profile.coreMovedFrom ?? profile.executable };
}

const romm = () => !!eternalSettings().rommUrl && rommSignedIn(useCoreSecrets.getState().set);

/** System files from his own RomM for each console that still needs them (romm_bios.rs, hash-checked). */
async function biosFromRomm(consoles: readonly string[], step: (line: string) => void) {
  if (!romm()) return;
  await refreshReadiness();
  const list = useReadiness.getState().list ?? [];
  for (const console of consoles) {
    if (list.find((entry) => entry.console === console)?.state !== "bios" || console === "ps4" || console === "xbox") continue; // 3.3.0: xemu's files are named in its own settings
    step(t("System files from your RomM"));
    try {
      const result = await core<{ line: string; failed: number }>("romm_fetch_bios", { address: eternalSettings().rommUrl, console });
      log(`${console}: system files from RomM: ${result.line}`);
    } catch (error) { coreLog("warn", `[core:setup] ${console}: system files from RomM didn't come`, error); }
  }
}

async function copyIn(preset: string, from: string, into: string, step: (line: string) => void): Promise<Moved> {
  step(t("Copying saves and settings"));
  const moved = await core<Moved>("emu_move_copy", { preset, from, into });
  log(`${preset}: ${moved.saves} saves, ${moved.states} states, ${moved.settings} settings copied, ${moved.checked} checked, ${moved.failed.length} failed`);
  if (moved.failed.length) throw new Error(t("{n} files didn't copy cleanly, so Core still plays from the copy you had", { n: moved.failed.length }));
  return moved;
}

function fitsConsole(profile: Profile, console: string) { return consolesOf(profile).includes(console); }

/** The game folder for a console: the one a saved emulator for it already reads, else the one Core found, else (Core 3.4.0,
 *  his "Azahar has no game folder yet") one Core makes beside the other console folders (console_folder.rs). */
async function folderFor(console: string): Promise<string | undefined> {
  const known = profiles().find((profile) => fitsConsole(profile, console) && profile.folder)?.folder;
  if (known) return known;
  try {
    const found = (await discoverEmulators()).romPlatforms?.find((entry) => entry.platform === console)?.folder;
    if (found) return found;
  } catch { /* falls through to making one */ }
  return makeConsoleFolder(console);
}

async function makeConsoleFolder(console: string): Promise<string | undefined> {
  try { return (await core<string | null>("emu_console_folder", { console })) ?? undefined; }
  catch (error) { coreLog("warn", `[core:setup] ${console}: no game folder made`, error); return undefined; }
}

/** Core 3.4.0: the console's game folder (made when there is none) linked to each emulator saved for it that has none.
 *  Answers the folder, or null when Core can't tell where his games are kept. */
export async function linkConsoleFolder(console: string): Promise<string | null> {
  const folder = await folderFor(console);
  if (!folder) return null;
  const without = profiles().filter((profile) => fitsConsole(profile, console) && !profile.folder);
  if (without.length) {
    await persistEmulatorProfiles((list) => list.map((profile) => without.some((one) => one.id === profile.id) ? { ...profile, folder } : profile));
    log(`${console}: game folder linked to ${without.length} emulator(s)`);
  }
  return folder;
}

type DeadEmulator = { id: string; preset: string; console: string; usual: string };
let replacing = false;
/** Core 3.4.0 (his "Original Xbox games found but not added"): a saved emulator whose program is gone (an xemu he removed)
 *  is replaced by the console's usual one when Core's own copy of it is here (xbased for the Xbox), with a notice. Nothing
 *  is installed for it and nothing is deleted. Runs at set-up and after each scan. */
export async function replaceDeadEmulators(): Promise<void> {
  if (!isTauri || replacing) return;
  replacing = true;
  try {
    const dead = await core<DeadEmulator[]>("emu_dead_emulators");
    if (!dead.length) return;
    const copies = await refreshCoreCopies();
    for (const entry of dead) {
      const copy = copies.find((one) => one.preset === entry.usual && one.installed);
      const template = emulatorPresets.find((preset) => preset.id === entry.usual);
      if (!copy || !template || entry.usual === "retroarch") {
        log(`${entry.console}: its ${entry.preset} is gone and Core's ${entry.usual} isn't here yet, so it stays as it is`);
        continue;
      }
      await persistEmulatorProfiles((list) => list.map((profile) => profile.id !== entry.id ? profile : {
        ...createEmulatorProfile(template), id: profile.id, executable: copy.executable, platform: entry.console,
        ...(profile.folder ? { folder: profile.folder } : {}), coreMovedFrom: profile.executable,
      } as Profile));
      const name = moveName(entry.console);
      log(`${entry.console}: ${entry.preset} was gone; now plays with Core's ${entry.usual}`);
      toast(t("{console} now plays with {name}: the emulator it used isn't on this PC any more", { console: name, name: emulatorLabel(entry.usual) }), "info");
    }
  } catch (error) {
    coreLog("warn", "[core:setup] emulators that are gone weren't checked", error);
  } finally {
    replacing = false;
  }
}

/** E3 (board Tour31Cores): "Set up <console>". Core's own copy, saves of a copy he had copied in first, the console pointed
 *  at Core's copy, system files from RomM. Answers false when Core has no checked copy for it (the old route then runs). */
export async function setUpConsole(entry: ConsoleReady): Promise<boolean> {
  const target = coreTargetFor(entry.console, entry.emulator);
  if (!target) return false;
  if (useReadiness.getState().busy) return true;
  if (moving) { toast(t("Another move or set-up is running. Try again when it's done."), "warn"); return true; } // N1333
  const name = moveName(entry.console);
  useReadiness.setState({ busy: entry.console });
  const job = trackActivityTransfer({ id: `core:setup:${entry.console}`, kind: "batch", state: "running", icon: "emulator",
    title: t("Setting up {console}", { console: name }), secondary: t("Core's checked copy"), open: () => openAsterSettings("emulation") });
  const step = (line: string) => job.update({ secondary: line });
  log(`${entry.console}: set up with Core's ${target.preset}${target.core ? ` (${target.core})` : ""}`);
  try {
    await replaceDeadEmulators();
    const copy = await ensureCopy(target.preset, [entry.console], step);
    const same = profiles().filter((profile) => profile.preset === target.preset && fitsConsole(profile, entry.console));
    // The saves of the copy he had for it (or, for RetroArch, any RetroArch Core doesn't own) come in first.
    const external = (profile: Profile) => !samePath(profile.executable, copy.executable);
    // Core 3.3.0: every copy that's about to be switched, not only the first, so none is left behind with its saves.
    const theirs = same.filter(external);
    if (!theirs.length) theirs.push(...profiles().filter((profile) => profile.preset === target.preset && external(profile)).slice(0, 1));
    for (const program of distinctPrograms(theirs)) await copyIn(target.preset, program, copy.executable, step);
    step(t("Setting {console} up", { console: name }));
    if (same.length) {
      await persistEmulatorProfiles((list) => list.map((profile) => same.some((one) => one.id === profile.id) ? pointedAt(profile as Profile, copy, entry.console) : profile));
      await linkConsoleFolder(entry.console); // Core 3.4.0: never left without a game folder
    } else {
      const template = emulatorPresets.find((preset) => preset.id === target.preset);
      if (!template) throw new Error(t("Core has no checked copy of {name}", { name: emulatorLabel(target.preset) }));
      const folder = await folderFor(entry.console);
      const fresh: Profile = { ...createEmulatorProfile(template), executable: copy.executable, platform: entry.console, ...(folder ? { folder } : {}) };
      const made = target.preset === "retroarch"
        ? { ...pointedAt(fresh, copy, entry.console), extensions: [...(RETROARCH_CORES[entry.console]?.extensions ?? [])], coreMovedFrom: undefined }
        : fresh;
      await persistEmulatorProfiles((list) => [...list, made]);
    }
    await biosFromRomm([entry.console], step);
    toast(t("{console} is set up with Core's checked copy of {name}", { console: name, name: emulatorLabel(target.preset) }), "good");
    log(`${entry.console}: set up with Core's ${target.preset}`);
  } catch (error) {
    reportProblem({ what: t("{console} isn't set up yet", { console: name }), why: errorText(error), area: "setup", error,
      action: { label: t("Try again"), run: () => void setUpConsole(entry) } });
  } finally {
    job.finish();
    useReadiness.setState({ busy: null });
    void refreshReadiness();
  }
  return true;
}

// ——— E5: Move from EmuDeck to Core ———

/** The screen's rows: every saved emulator that isn't Core's own, with the consoles it plays. */
export function moveRows(): MoveRow[] {
  const copies = useCoreMove.getState().copies;
  if (copies === null) return []; // N1335: until Core's own copies are read, none of them is offered as one to move
  const executables = Object.fromEntries(copies.map((copy) => [copy.preset, copy.executable]));
  const known = useReadiness.getState().list?.map((entry) => entry.console) ?? null;
  return rowsOf(profiles(), executables, known);
}

/** Core 3.5.0 (his 3.4.0 tour item 28, "still says emulator not added after adding them all in forge"): the move to Core's
 *  copies only ran once he met Forge's message. Core now offers it by itself, once: when readiness is read and a console
 *  still plays from an old copy Core can move, one notice says so and A opens Move from EmuDeck. Never again after that
 *  (the setting remembers it was offered); the move itself still waits for his press. */
let offering = false;
export async function offerMoveOnce(): Promise<void> {
  if (!isTauri || offering || eternalSettings().coreMoveOffered) return;
  offering = true;
  try {
    await refreshCoreCopies();
    const rows = moveRows().filter((row) => row.checked);
    if (!rows.length) return;
    const consoles = [...new Set(rows.flatMap((row) => row.consoles))];
    await setEternal({ coreMoveOffered: true });
    coreLog("info", `[core:setup] offered the move once: ${consoles.length} console(s) still on old emulator copies (${consoles.join(", ")})`);
    reportProblem({ area: "emulation",
      what: t(consoles.length === 1 ? "{consoles} still plays from your old emulator" : "{consoles} still play from your old emulators", { consoles: groupName(consoles) }),
      why: t("Core's own copies bring codes, packs and its fixes, and the saves come along."),
      action: { label: t("Move them"), run: openCoreMove } });
  } catch (error) {
    coreLog("warn", "[core:setup] the move offer wasn't made", error);
  } finally {
    offering = false;
  }
}

export function openCoreMove() {
  useCoreMove.setState({ open: true });
  void refreshCoreCopies();
  void refreshReadiness();
}
export const closeCoreMove = () => useCoreMove.setState({ open: false });

function setStep(id: string, step: MoveStep) { useCoreMove.setState((state) => ({ steps: { ...state.steps, [id]: step } })); }

let moving = false;
/** The copies already copied in this run (preset and program), so RetroArch's saves come over once for all its consoles. */
const copiedIn = new Map<string, Moved>();
/** Starts moving the chosen rows, one console after another; each shows in Activities. Leaving the screen doesn't stop it. */
export function startMoving(rows: readonly MoveRow[]): boolean {
  const chosen = rows.filter((row) => row.checked && useCoreMove.getState().picked[row.profileId] !== false);
  if (!chosen.length) return false;
  // N1332, N1333: one job at a time, a move or a set-up; the screen says so instead of closing as if it had started.
  if (moving || useReadiness.getState().busy) {
    toast(t("Another move or set-up is running. Try again when it's done."), "warn");
    return false;
  }
  for (const row of chosen) setStep(row.profileId, { state: "waiting", line: t("Waiting") });
  moving = true;
  copiedIn.clear(); // Core 3.3.0: a later move copies again, so what was saved since comes along
  log(`moving ${chosen.length} from EmuDeck to Core's own copies`);
  void (async () => {
    const moved: string[] = [];
    const stayed: string[] = [];
    try {
      for (const row of chosen) (await moveOne(row) ? moved : stayed).push(groupName(row.consoles));
    } finally {
      moving = false;
      void refreshReadiness();
      // Core 3.4.0 (his 3.3.0 tour, 32): one list of what moved and what stayed, once every console is done.
      if (chosen.length > 1) {
        const line = [moved.length ? t("Moved to Core: {list}", { list: moved.join(", ") }) : "",
          stayed.length ? t("Stayed as they were: {list}", { list: stayed.join(", ") }) : ""].filter(Boolean).join(" · ");
        if (line) toast(line, stayed.length ? "warn" : "good");
      }
      log(`move finished: ${moved.length} moved (${moved.join(", ") || "none"}), ${stayed.length} stayed (${stayed.join(", ") || "none"})`);
    }
  })();
  return true;
}

async function moveOne(row: MoveRow): Promise<boolean> {
  const name = groupName(row.consoles);
  const job = trackActivityTransfer({ id: `core:move:${row.profileId}`, kind: "batch", state: "running", icon: "emulator",
    title: t("Moving {console}", { console: name }), secondary: t("Core's checked copy"), open: openCoreMove });
  const step = (line: string) => { job.update({ secondary: line }); setStep(row.profileId, { state: "running", line }); };
  try {
    const profile = profiles().find((entry) => entry.id === row.profileId);
    if (!profile) throw new Error(t("That emulator isn't set up any more"));
    if (!CHECKED.has(profile.preset)) throw new Error(t("Core has no checked copy of {name}", { name: emulatorLabel(profile.preset) }));
    const copy = await ensureCopy(profile.preset, row.consoles.slice(0, 1), step);
    if (samePath(profile.executable, copy.executable)) throw new Error(t("That one is already Core's own copy")); // N1335
    const key = `${profile.preset}|${profile.executable.toLowerCase()}`;
    const moved = copiedIn.get(key) ?? await copyIn(profile.preset, profile.executable, copy.executable, step);
    copiedIn.set(key, moved);
    step(t("Switching to Core's copy"));
    await persistEmulatorProfiles((list) => list.map((entry) => entry.id === row.profileId ? pointedAt(entry as Profile, copy, row.consoles[0] ?? null) : entry));
    await biosFromRomm(row.consoles, step); // N0364: after the switch, so the files go to Core's copy
    const kept = moved.saves + moved.states;
    const line = SAVES_BESIDE_GAMES.has(profile.preset) && !kept && !moved.kept ? t("{name} · its saves stay beside the games", { name: emulatorLabel(profile.preset) }) // 3.3.0: unless they were in one folder (EmuDeck's), which was copied
      : t("{name} · {n} saves kept", { name: emulatorLabel(profile.preset), n: kept });
    setStep(row.profileId, { state: "done", line });
    toast(t("{console} is ready", { console: name }) + " · " + line, "good");
    log(`${row.consoles.join(",")}: moved to Core's ${profile.preset}; the old copy is left as it was`);
    void forgeCheck(row.consoles);
    return true;
  } catch (error) {
    setStep(row.profileId, { state: "failed", line: errorText(error) });
    reportProblem({ what: t("{console} wasn't moved", { console: name }), why: errorText(error), area: "setup", error });
    return false;
  } finally {
    job.finish();
  }
}

/** Core 3.3.0 (3.2.0 tour F1, "still says the emulator isn't set up"): after a move, Forge's check on one game of each console
 *  moved, logged, so the next tour shows whether Core's copy now passes ("Forge check passed") or why not. Reads only. */
async function forgeCheck(consoles: readonly string[]) {
  for (const console of consoles) {
    const game = useStore.getState().games.find((entry) => entry.emulationPlatform === console);
    if (!game) continue;
    try {
      const answer = await emulationTexturePack(game.id);
      const passed = answer.state !== "unsupported";
      log(`${console}: Forge check ${passed ? "passed" : "didn't pass"} on one game (textures ${answer.state}${answer.reason ? `, reason ${answer.reason}` : ""}${answer.serial ? `, id ${answer.serial}` : ""})`);
    } catch (error) { coreLog("warn", `[core:setup] ${console}: Forge check couldn't run`, error); }
  }
}

/** Core 3.3.0 (3.2.0 tour F1): Forge's "Move to Core's copy" on a game that still plays from an old copy. The same move as
 *  the Move from EmuDeck screen, for that one saved emulator, on his press. Null once it has started, else why not, in words. */
export async function moveProfileToCore(profileId: string): Promise<string | null> {
  await Promise.all([refreshCoreCopies(), refreshReadiness()]).catch(() => undefined);
  const row = moveRows().find((entry) => entry.profileId === profileId);
  if (!row || !row.checked || moving) {
    log(`forge: no move for that emulator (${!row ? "not found" : !row.checked ? "no checked copy" : "a move is running"})`);
    return t(!row ? "That emulator isn't set up any more" : !row.checked ? "Core has no checked copy of this emulator." : "Another move is running. Try again when it's done.");
  }
  // Core 3.4.0 (his 3.3.0 tour, 32): every console still on an old copy moves in the same go, this one first.
  const rest = moveRows().filter((entry) => entry.checked && entry.profileId !== row.profileId && useCoreMove.getState().picked[entry.profileId] !== false);
  useCoreMove.setState((state) => ({ picked: { ...state.picked, [row.profileId]: true } }));
  log(`forge: moving ${1 + rest.length} consoles to Core's copies`);
  return startMoving([row, ...rest]) ? null : t("Another move or set-up is running. Try again when it's done.");
}
