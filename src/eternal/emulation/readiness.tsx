// Core 3.1.0 (Mark III plan, emulation item 4, "ready to play, before you press Play"; signed off 23 Dec 2026):
// - Settings › Emulation › Consoles: one row per console that has games here or on his RomM, DS always, each "Ready"
//   or the one thing it's missing (src-tauri/src/eternal/readiness.rs). A on a row fixes that one thing: sets up the
//   missing emulator with Core's own installer, opens the setup for RetroArch's core, or brings the BIOS from his own
//   RomM (romm_bios.rs, never a public collection).
// - The game page's Play button says why a file won't start (an encrypted 3DS game, an Xbox disc that isn't an XISO, a
//   zip the emulator can't open) and stops there, or that a BIOS is missing (rom_check.rs). No new page.
import { useEffect } from "react";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { create } from "zustand";
import { isTauri } from "../../api";
import { discoverEmulators, emulatorPresets, installEmulator, canInstallEmulator, createEmulatorProfile, persistEmulatorProfiles } from "../../emulator";
import { errorText, t } from "../../i18n";
import { toast, useStore } from "../../store";
import { openAsterSettings } from "../../settingsRoute";
import type { Game } from "../../types";
import { core, rommSignedIn, useCoreSecrets } from "../coreApi";
import { eternalSettings } from "../settings";
import { useRommLibrary } from "../romm/rommLibrary";
import { shortConsole } from "../romm/rommLibrary";
import { quiet } from "../notices/problem";
import { consolesToCheck, playLabel, actionLabel, readySummary, type ReadyState } from "./readinessRules";
import { consoleShortName, tileName } from "./consoleShort";
import { openCoreMove, setUpConsole } from "./coreSetup"; // Core 3.2.0 (tour E3/E5)
import { gameFileGone } from "./romGone"; // Core 4.0.0: a game whose file went while Core ran

export type ConsoleReady = { console: string; name: string; state: ReadyState; line: string; emulator: string | null; profileId: string | null };
export type PlayCheck = { blocking: boolean; note: string | null; line: string | null };

export const useReadiness = create<{ list: ConsoleReady[] | null; busy: string | null; checks: Record<string, PlayCheck>;
  /** Board M31Ready: the file that won't start, and Play anyway. */
  blocked: { line: string; play: () => void } | null }>(
  () => ({ list: null, busy: null, checks: {}, blocked: null }));

/** The consoles to check: games installed here, games on his RomM, and DS. */
function consoles(): string[] {
  const here = useStore.getState().games.filter((game) => game.installed && !game.hidden).map((game) => game.emulationPlatform);
  const server = useRommLibrary.getState().games.map((game) => game.console);
  return consolesToCheck([...here, ...server, ...(hasShadPs4() ? ["ps4"] : [])]); // Core 3.1.0: PS4 before its first game
}

/** Core 3.1.0: shadPS4 is set up, so the PS4 tab and its page show before any game is found. */
export function hasShadPs4(): boolean {
  return !!useStore.getState().settings?.aster?.emulatorProfiles?.some((profile) => profile.preset === "shadps4");
}

export async function refreshReadiness() {
  if (!isTauri) return;
  void import("./coreSetup").then(({ replaceDeadEmulators }) => replaceDeadEmulators()); // Core 3.4.0
  try { useReadiness.setState({ list: await core<ConsoleReady[]>("emulation_readiness", { consoles: consoles() }) }); }
  catch (error) { quiet("emulation", "the consoles' readiness wasn't read")(error); }
  void import("./coreSetup").then(({ offerMoveOnce }) => offerMoveOnce()); // Core 3.5.0 (tour 28): once, by itself
}

const presetName = (preset: string) => emulatorPresets.find((entry) => entry.id === preset)?.name ?? preset;

/** One press: Core's own installer, then the emulator becomes a set-up emulator (RetroArch then opens the setup for its core). */
async function setUpEmulator(preset: string, setFlow: (flow: string) => void) {
  if (!canInstallEmulator(preset)) {
    toast(t("Core can't install {name} by itself. Set it up in Settings › Emulation", { name: presetName(preset) }), "warn");
    return;
  }
  useReadiness.setState({ busy: preset });
  try {
    await installEmulator(preset, false);
    const found = (await discoverEmulators()).emulators.find((entry) => entry.preset === preset);
    if (preset === "retroarch" || !found) {
      setFlow("emulationLibrarySetup");
      return;
    }
    const template = emulatorPresets.find((entry) => entry.id === preset);
    // Core 3.1.0 (PS4): shadPS4 gets his PS4 game folder (made if needed, and told to shadPS4) and its sys_modules folder.
    const folder = found.romFolders[0] ?? (preset === "shadps4" ? (await ps4Setup(found.executable))?.folder ?? undefined : undefined);
    if (template) {
      const key = (path: string) => path.replace(/\//g, "\\").toLowerCase();
      await persistEmulatorProfiles((list) => list.some((entry) => key(entry.executable) === key(found.executable)) ? list
        : [...list, { ...createEmulatorProfile(template), executable: found.executable, ...(folder ? { folder } : {}) }]);
    }
    // N1348: its shortcuts for Core's in-game menu are written now, as Settings › Emulation does, not 30 s after the next start.
    if (eternalSettings().emulatorHotkeys) void import("./emulators").then(({ applyEmulatorShortcuts }) => applyEmulatorShortcuts(true)).catch(quiet("emulation", "the emulator's shortcuts weren't written"));
    toast(t("{name} is set up. Its games show after the next library refresh.", { name: presetName(preset) }), "good");
  } catch (error) {
    toast(errorText(error), "warn");
  } finally {
    useReadiness.setState({ busy: null });
    void refreshReadiness();
  }
}

/** Core 3.1.0 (PS4): shadPS4's game folder and firmware modules folder (src-tauri/src/eternal/ps4.rs). */
export type Ps4Setup = { folder: string | null; modules: { folder: string | null; found: number; missing: string[] }; toldShadps4: boolean };
export async function ps4Setup(executable: string): Promise<Ps4Setup | null> {
  const root = useStore.getState().settings?.aster?.emulationRoot ?? null;
  return core<Ps4Setup>("ps4_setup", { executable, emulationRoot: root }).catch((error) => { quiet("emulation", "shadPS4's folders weren't set up")(error); return null; });
}

async function biosFromRomm(entry: ConsoleReady) {
  const url = eternalSettings().rommUrl;
  // Core 3.3.0: paired by code counts as connected; a system file only ever comes from his own RomM or the BIOS folder.
  if (!url || !rommSignedIn(useCoreSecrets.getState().set)) {
    toast(t("Put {console}'s BIOS in the BIOS folder (Settings › Emulation), or connect your RomM", { console: shortConsole(entry.name) }), "warn");
    return;
  }
  useReadiness.setState({ busy: entry.console });
  try {
    const result = await core<{ line: string; failed: number }>("romm_fetch_bios", { address: url, console: entry.console });
    toast(result.line, result.failed ? "warn" : "good");
  } catch (error) {
    toast(errorText(error), "warn");
  } finally {
    useReadiness.setState({ busy: null });
    void refreshReadiness();
  }
}

/** Core 3.1.0 (board M31Console): the console page's one press that fixes what's missing (outside Settings, its own setup opens
 *  in Settings › Emulation). */
export function fixConsole(entry: ConsoleReady, setFlow?: (flow: string) => void) {
  const flow = setFlow ?? (() => openAsterSettings("emulation"));
  if (useReadiness.getState().busy) return;
  // Core 3.2.0 (tour E3/E4): a missing emulator or core is one press with Core's own checked copy (coreSetup.ts); only an
  // emulator Core has no checked copy of keeps the old route.
  if (entry.state === "emulator" || entry.state === "core") {
    void setUpConsole(entry).then((done) => {
      if (done) return;
      if (entry.state === "emulator" && entry.emulator) void setUpEmulator(entry.emulator, flow);
      else flow("emulationLibrarySetup");
    });
  }
  else if (entry.state === "bios" && entry.console === "ps4") toast(t("Copy the firmware modules from your own PS4 into shadPS4's sys_modules folder. Core never downloads them."), "info");
  else if (entry.state === "bios" && entry.console === "xbox") toast(t("Choose this file in xemu under Machine › Settings › System. Core never downloads it."), "info"); // 3.3.0: only xemu asks for one
  else if (entry.state === "bios") void biosFromRomm(entry);
}

type Row = { kind: "button" | "group"; id?: string; label: string; detail?: string; value?: string; run?: () => void };

/** Settings › Emulation › Consoles, after the other emulation rows. */
export function readinessRows(setFlow: (flow: string) => void): Row[] {
  const { list, busy } = useReadiness.getState();
  if (!list?.length) return [];
  // Board M31Ready: "14 ready · 3 need something", each console with its emulator and the one thing in the way, and the
  // word of its one button (Get it, Set up, What to add); the same line shows on the console's own page.
  const romm = !!eternalSettings().rommUrl && rommSignedIn(useCoreSecrets.getState().set);
  const profiles = useStore.getState().settings?.aster?.emulatorProfiles ?? [];
  const emulatorOf = (entry: ConsoleReady) => profiles.find((profile) => profile.id === entry.profileId)?.name
    ?? (entry.emulator ? presetName(entry.emulator) : null);
  const ordered = [...list].sort((a, b) => Number(a.state === "ready") - Number(b.state === "ready"));
  return [
    { kind: "group", label: `${t("Consoles")} · ${t(readySummary(list.map((entry) => entry.state)))}` },
    ...ordered.map((entry): Row => {
      const emulator = emulatorOf(entry);
      return {
        kind: "button", id: "core-ready-" + entry.console,
        label: tileName(entry.console) ? consoleShortName(entry.console, entry.name) : shortConsole(entry.name), // 3.3.0: the board's names for the four new systems
        value: busy && (busy === entry.console || busy === entry.emulator) ? t("Working on it…") : t(actionLabel(entry.state, romm)),
        detail: entry.state === "ready" ? emulator ?? undefined
          : entry.state === "emulator" ? `${t("No emulator yet")} · ${entry.line}` : emulator ? `${emulator} · ${entry.line}` : entry.line,
        run: () => fixConsole(entry, setFlow),
      };
    }),
    // Core 3.2.0 (tour E5, board Tour31Cores): every console on Core's own checked copy, EmuDeck left as it is.
    ...(profiles.length ? [{ kind: "button" as const, id: "core-move-emudeck", label: t("Move from EmuDeck to Core"),
      detail: t("Core's own checked copy of each emulator. Your saves come along; EmuDeck stays as it is"), run: openCoreMove }] : []),
  ];
}

/** The game page: the Play check for an installed emulated game (asked once per page visit). */
export function usePlayCheck(game: Game | null | undefined): PlayCheck | undefined {
  const id = game && game.installed && game.emulationPlatform && game.id.startsWith("custom:") ? game.id : null;
  const check = useReadiness((state) => id ? state.checks[id] : undefined);
  useEffect(() => {
    if (!id || !isTauri) return;
    let live = true;
    // Core 4.0.0 (his 29 Dec Xbox 360 note): a game whose file went while Core ran leaves first (romGone.ts), and its page
    // moves to the RomM server's tile with Install.
    void gameFileGone(useStore.getState().games.find((entry) => entry.id === id)).then((gone) => gone ? undefined
      : core<PlayCheck>("emulation_play_check", { id }).then((found) => {
        if (live) useReadiness.setState((state) => ({ checks: { ...state.checks, [id]: found } }));
      })).catch(quiet("emulation", "the Play check didn't run"));
    return () => { live = false; };
  }, [id]);
  return check;
}

type PlayAction = { id: string; label: string; run: () => void };

/** The Play button with the check: "Play · Can't start" stops with the reason; "Play · BIOS missing" says so and plays. */
export function withPlayCheck<A extends PlayAction>(actions: A[], check: PlayCheck | undefined): A[] {
  if (!check?.line) return actions;
  return actions.map((action) => {
    if (action.id !== "play" || action.label !== t("Play")) return action;
    const line = check.line!;
    return { ...action, label: playLabel(t("Play"), check.note ? t(check.note) : null),
      run: () => {
        if (check.blocking) { useReadiness.setState({ blocked: { line, play: action.run } }); return; } // board M31Ready: it says why
        toast(line, "warn");
        action.run();
      } };
  });
}

/** Board M31Ready: "This file won't start", why (a locked 3DS or DS file, an Xbox disc in the wrong format, a zip the
 *  emulator can't open), and Try anyway. Mounted once (CoreViews.tsx). */
export function PlayBlockedSheet() {
  const blocked = useReadiness((state) => state.blocked);
  const close = () => useReadiness.setState({ blocked: null });
  return <OptionsSheet open={!!blocked} title={t("This file won't start")} context={blocked?.line} onClose={close} initialId="needs"
    note={t("Core says why before you press Play. A copy of your own game in the right form will work.")}
    sections={[{ rows: [
      { id: "needs", label: t("See what it needs"), sub: t("Settings › Emulation › Consoles"), icon: SHEET_ICONS.list, run: () => openAsterSettings("emulation") },
      { id: "anyway", label: t("Try anyway"), sub: t("The emulator may still open it"), icon: SHEET_ICONS.play, run: () => { const play = blocked?.play; close(); play?.(); } },
    ] }]} />;
}