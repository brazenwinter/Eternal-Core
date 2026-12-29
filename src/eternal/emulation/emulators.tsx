// Core 1.4.0, Settings › Emulation (review, 20 Dec):
// - every emulator Core finds on this PC is listed, not only those saved during guided setup (Settings.tsx shows
//   the saved profiles); one not set up yet says "Not set up" and A sets it up in one press (RetroArch, which needs
//   a core per console, opens the guided setup instead);
// - one shortcut scheme for every emulator (board T13Emu): hold Select and press R1 save state, L1 load state,
//   R2 fast-forward, L2 rewind, the D-pad's sides change the slot; no quit combo. Written into each emulator's own
//   settings by src-tauri/src/eternal/emulator_hotkeys.rs, again at each start (an emulator update can reset them);
// - Core's in-game menu: Select + Start over an emulator (or Home) opens Core, whose menu then has Save state,
//   Load state, the slot, Fast-forward, Rewind and Screenshot for the game in front.
import { AnimatePresence } from "motion/react";
import { type ReactNode } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { EmulatorMark } from "../../components/EmulatorMark";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { createEmulatorProfile, discoverEmulators, emulatorPresets, folderOf, persistEmulatorProfiles, type DiscoveredEmulator } from "../../emulator";
import { errorText, t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { nextDisc, useDiscState } from "./discs"; // Core 3.1.0 (item 10)
import { canChange } from "./discRules";

type Status = { id: string; preset: string; name: string; state: "applied" | "partly" | "unsupported" | "waiting" | "running"; detail: string };

export const useEmulationSettings = create<{ found: DiscoveredEmulator[] | null; statuses: Status[] | null }>(() => ({ found: null, statuses: null }));

const pathKey = (path: string) => path.replace(/\//g, "\\").toLowerCase();

export async function refreshFoundEmulators() {
  if (!isTauri) return;
  try { useEmulationSettings.setState({ found: (await discoverEmulators()).emulators }); } catch { useEmulationSettings.setState({ found: [] }); }
}

export async function applyEmulatorShortcuts(apply: boolean) {
  if (!isTauri) return;
  try { useEmulationSettings.setState({ statuses: await core<Status[]>("emulator_hotkeys", { apply }) }); } catch { /* not in the app */ }
}

/** One press: the emulator found on this PC becomes a set-up emulator, with its own game folder when it has one. */
async function setUp(found: DiscoveredEmulator, setFlow: (flow: string) => void) {
  const preset = emulatorPresets.find((entry) => entry.id === found.preset);
  // RetroArch plays each console through its own core, chosen in the guided setup.
  if (!preset || found.preset === "retroarch") return setFlow("emulationLibrarySetup");
  const profile = { ...createEmulatorProfile(preset), executable: found.executable, ...(found.romFolders[0] ? { folder: found.romFolders[0] } : {}) };
  try {
    await persistEmulatorProfiles((list) => list.some((entry) => pathKey(entry.executable) === pathKey(found.executable)) ? list : [...list, profile]);
    toast(t("{name} is set up. Its games show after the next library refresh.", { name: preset.name }), "good");
    if (eternalSettings().emulatorHotkeys) void applyEmulatorShortcuts(true);
  } catch (error) { toast(errorText(error), "warn"); }
}

type Row = { kind: "button" | "toggle" | "group"; id?: string; label: string; detail?: string; value?: unknown; leading?: ReactNode;
  run?: () => void; set?: (value: boolean) => void };

/** The emulators found on this PC that aren't set up yet, for after the set-up ones. */
export function foundEmulatorRows(setFlow: (flow: string) => void): Row[] {
  const found = useEmulationSettings.getState().found ?? [];
  const saved = new Set((useStore.getState().settings?.aster?.emulatorProfiles ?? []).map((profile) => pathKey(profile.executable)));
  const seen = new Set<string>();
  return found.filter((entry) => !saved.has(pathKey(entry.executable)) && !seen.has(entry.preset + pathKey(entry.executable)) && seen.add(entry.preset + pathKey(entry.executable)))
    .map((entry): Row => ({ kind: "button", id: "core-emu-found-" + entry.preset + "-" + pathKey(entry.executable).replace(/[^a-z0-9]+/g, "-").slice(-40),
      leading: <EmulatorMark preset={entry.preset} />, label: emulatorPresets.find((preset) => preset.id === entry.preset)?.name ?? entry.preset,
      detail: folderOf(entry.executable), value: t("Not set up"), run: () => void setUp(entry, setFlow) }));
}

const STATE_LABEL: Record<Status["state"], string> = {
  applied: "Set", partly: "Partly", unsupported: "Not supported", waiting: "Not yet", running: "Waiting",
};

export function shortcutRows(setFlow: (flow: string) => void): Row[] {
  const on = eternalSettings().emulatorHotkeys;
  const statuses = useEmulationSettings.getState().statuses ?? [];
  const set = statuses.filter((status) => status.state === "applied").length;
  const partly = statuses.filter((status) => status.state === "partly").length;
  return [
    { kind: "group", label: t("Shortcuts") },
    { kind: "toggle", id: "core-emu-shortcuts", label: t("One shortcut scheme for every emulator"),
      detail: t("Hold Select, then R1 save state, L1 load state, R2 fast-forward, L2 rewind, left and right change the slot. No quit combo: Select + Start opens Core's menu, which closes the game."),
      value: on, set: (emulatorHotkeys) => { void setEternal({ emulatorHotkeys }); if (emulatorHotkeys) void applyEmulatorShortcuts(true); } },
    ...(on ? [{ kind: "button" as const, id: "core-emu-shortcuts-each", label: t("Shortcuts in each emulator"),
      value: statuses.length ? [set ? t("{n} set", { n: set }) : "", partly ? t("{n} partly", { n: partly }) : ""].filter(Boolean).join(" · ") || t("Not yet") : undefined,
      run: () => { void applyEmulatorShortcuts(false); setFlow("core:emulation:shortcuts"); } }] : []),
  ];
}

function ShortcutsPage({ onClose }: { onClose: () => void }) {
  const statuses = useEmulationSettings((state) => state.statuses) ?? [];
  const rows: PanelRow[] = [
    ...statuses.map((status): PanelRow => ({ id: "emu-" + status.id, label: status.name, leading: <EmulatorMark preset={status.preset} />,
      detail: status.detail || undefined, value: t(STATE_LABEL[status.state]), readOnly: true })),
    { id: "apply", label: t("Set them now"), detail: t("Close an emulator first: it saves its own settings when it closes"),
      run: () => void applyEmulatorShortcuts(true).then(() => toast(t("Shortcuts set where Core could"), "good")) },
  ];
  return <SettingsPopup label={t("Shortcuts in each emulator")} heading={t("Shortcuts in each emulator")} rows={rows} initialId="apply" onClose={onClose}
    intro={t("Set again each time Core starts, so an emulator update can't undo them.")} />;
}

export function CoreEmulatorFlow({ flow, onClose }: { flow: string; onClose: () => void }) {
  return <AnimatePresence>{flow === "core:emulation:shortcuts" && <ShortcutsPage key="shortcuts" onClose={onClose} />}</AnimatePresence>;
}

// ——— Core's in-game menu ———

const ICON = (d: string, fill = false) => fill ? <path d={d} fill="currentColor" stroke="none" /> : <path d={d} />;
export const CORE_EMULATOR_ICONS: Record<string, ReactNode> = {
  "core-emu-save": ICON("M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6"),
  "core-emu-load": ICON("M12 4v11M7 10l5 5 5-5M5 20h14"),
  "core-emu-slot": ICON("M4 7h16M4 12h16M4 17h10M18 15l2 2-2 2"),
  "core-emu-fast": ICON("M4 6l8 6-8 6zM12 6l8 6-8 6z", true),
  "core-emu-rewind": ICON("M20 6l-8 6 8 6zM12 6l-8 6 8 6z", true),
  "core-emu-shot": <><rect x="3" y="6" width="18" height="13" rx="2.5" /><circle cx="12" cy="12.5" r="3.2" /><path d="M8.5 6l1.5-2h4l1.5 2" /></>,
  // Core 3.1.0 (emulation item 10): Change disc.
  "core-emu-disc": <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.2" /><path d="M15.5 6.5a6.5 6.5 0 0 1 2.4 3.2" /></>,
};

// Core 3.4.0: RetroArch's own notices are off, so Core shows what the row did (it answers the words when it should).
const run = (action: string) => () => void core<string | null>("emulator_action", { action })
  .then((notice) => { if (notice) toast(t(notice)); })
  .catch((error) => toast(errorText(error), "warn"));

/** The rows Core's menu adds while an emulated game is the one running (Save state first). Each gives the game
 *  the screen back, then presses the emulator's own shortcut. */
export function useCoreEmulatorMenuItems(game: Game | null | undefined): { id: string; label: string; icon: string; run: () => void }[] {
  const on = useEternal("emulatorHotkeys");
  const discs = useDiscState(game); // Core 3.1.0 (item 10): Change disc where Core can put the next disc in
  if (!on || !isTauri || !game?.emulationPlatform) return [];
  const disc = discs && canChange(discs) ? [{ id: "core-emu-disc", icon: "core-emu-disc", label: `${t("Change disc")} · ${discs.current}/${discs.discs}`,
    run: () => void nextDisc(game.id) }] : [];
  return [
    ...disc,
    { id: "core-emu-save", icon: "core-emu-save", label: t("Save state"), run: run("save") },
    { id: "core-emu-load", icon: "core-emu-load", label: t("Load state"), run: run("load") },
    { id: "core-emu-slot", icon: "core-emu-slot", label: t("Next save slot"), run: run("next") },
    { id: "core-emu-fast", icon: "core-emu-fast", label: t("Fast-forward"), run: run("fastForward") },
    { id: "core-emu-rewind", icon: "core-emu-rewind", label: t("Rewind"), run: run("rewind") },
    { id: "core-emu-shot", icon: "core-emu-shot", label: t("Screenshot"), run: run("screenshot") },
  ];
}

/** At start: the shortcuts written again (an emulator update can put its own back). */
export function watchEmulatorShortcuts() {
  if (!isTauri) return;
  window.setTimeout(() => { if (eternalSettings().emulatorHotkeys) void applyEmulatorShortcuts(true); }, 30_000);
}
