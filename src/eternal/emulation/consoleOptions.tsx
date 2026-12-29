// Core 3.1.0 (board M31Console, "X: the console's own options"): one sheet for everything about a console, "For every game
// on this console": its emulator, its picture (the console's own page, board M31Graphics), less delay, black frames, startup
// screens, system files and Move this tab. One game can still differ (its own settings page).
import { useState } from "react";
import { emulatorPresets } from "../../emulator";
import { t } from "../../i18n";
import { openAsterSettings } from "../../settingsRoute";
import { toast, useStore } from "../../store";
import { OptionsSheet, SHEET_ICONS, sheetIcon, type SheetRow } from "../ui/OptionsSheet";
import { emulationConsoleName } from "../../components/EmulationConsoleMark";
import { consoleTitle } from "./consoleShort";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { useSaves } from "../saves/api";
import { startTabMove } from "./tabs";
import { useReadiness, fixConsole } from "./readiness";
import { stateLabel } from "./readinessRules";
import { RUN_AHEAD_CONSOLES, effectiveValue, runAheadOn, toggled, withRunAhead } from "./pictureModel";
import { savePicture } from "./picture";
import { lookOf, type Chip, type PageGame } from "./consoleModel";
import { ConsolePicture, FlashAsk } from "./consolePicture";
import { useXboxAsking, useXboxRows, XboxAsk } from "./xboxMove"; // Core 3.3.0
import type { SavedEmulatorProfile } from "../../emulator";

/** One list for every render: a selector that makes a new one each time never settles and takes the page down. */
const NO_PROFILES: SavedEmulatorProfile[] = [];

const LOOK_WORDS = { sharp: "Sharp", tube: "Tube TV", handheld: "Handheld screen" } as const;
/** Consoles whose start screen Core can skip (Settings › Emulation › Console startup screens). */
const INTRO_CONSOLES = new Set(["ps2", "gc"]);

const ICONS = {
  emulator: sheetIcon(<><rect x="3" y="7" width="18" height="11" rx="4" /><path d="M8 11v3M6.5 12.5h3M15.5 11.5h.01M17.5 13.5h.01" /></>),
  picture: SHEET_ICONS.image,
  delay: sheetIcon("M13 2 4 14h7l-1 8 9-12h-7z"),
  frames: sheetIcon(<><rect x="3" y="5" width="7" height="14" rx="1.5" /><rect x="14" y="5" width="7" height="14" rx="1.5" fill="currentColor" /></>),
  intro: SHEET_ICONS.play,
  files: SHEET_ICONS.folder,
  move: SHEET_ICONS.move,
  here: sheetIcon(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>),
  // Core 3.4.0 (board M34Emulation): the rows that left the page's top.
  status: sheetIcon(<><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>),
  order: sheetIcon("M4 7h16M4 12h10M4 17h6"),
  server: sheetIcon("M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18Z"),
  saves: sheetIcon(<><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></>),
  romm: sheetIcon(<><rect x="4" y="5" width="16" height="4" rx="1" /><rect x="4" y="11" width="16" height="4" rx="1" /><path d="M4 19h16" /></>),
  // Core 3.5.0 (board T34Emulation): the Start panel's Console options row.
  options: sheetIcon(<><circle cx="12" cy="12" r="3.2" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" /></>),
};

export function ConsoleOptions({ console, onClose, chips = [], chosen = null, onPick }: {
  console: string; onClose: () => void;
  /** Core 3.4.0 (tour 24): the console's games, its RomM collections and the one chosen, which left the page's top. 3.5.0: games is no longer read (no count). */
  games?: readonly PageGame[]; chips?: readonly Chip[]; chosen?: number | null; onPick?: (id: number | null) => void;
}) {
  const picture = useEternal("picture");
  const intros = useEternal("consoleIntros");
  const entry = useReadiness((state) => state.list?.find((item) => item.console === console));
  const versions = useSaves((state) => state.versions);
  const profiles = useStore((state) => state.settings?.aster?.emulatorProfiles) ?? NO_PROFILES;
  const [page, setPage] = useState(false);
  const [ask, setAsk] = useState(false);
  const xbox = useXboxRows(console);
  const xboxAsk = useXboxAsking();
  const name = consoleTitle(console, entry?.name, emulationConsoleName(console)); // Core 3.2.0 (tour E2)
  const profile = entry?.profileId ? profiles.find((item) => item.id === entry.profileId) : undefined;
  const preset = profile?.preset ?? entry?.emulator ?? undefined;
  const emulatorName = profile?.name || emulatorPresets.find((item) => item.id === preset)?.name || t("Not set up");
  const kept = !!preset && !!versions?.some((row) => row.id === preset);
  const scope = { console };
  const look = lookOf(console, effectiveValue(picture, "look", scope));
  const black = effectiveValue(picture, "blackFrames", scope);
  const ahead = RUN_AHEAD_CONSOLES.find((item) => item.id === console);

  const saveSync = useEternal("saveSync");
  const chip = chips.find((item) => item.id === chosen) ?? chips[0];
  // Core 3.4.0 (tour 24, board M34Emulation): what left the page's top, first: Status, Order, On your server, Saves, Picture
  // (and his RomM collections, when he has some for this console).
  const cleared: SheetRow[] = [
    { id: "status", icon: ICONS.status, label: t("Status"), sub: t("Emulator, BIOS and controllers"),
      value: entry ? t(entry.state === "ready" ? "All ready" : stateLabel(entry.state)) : t("Checking…"),
      run: () => { if (entry && entry.state !== "ready") fixConsole(entry); else if (entry) toast(t("{console} has what it needs", { console: name }), "good"); return "stay"; } },
    // Core 3.5.0 (T34Emulation): Order and Only on this PC moved to the console's Start panel (ConsoleStartPanel below).
    { id: "saves", icon: ICONS.saves, label: t("Saves"), sub: t(saveSync ? "With your RomM, each time you stop playing" : "On this PC only"),
      value: t(saveSync ? "Kept in step" : "Off"), chevron: true, run: () => { openAsterSettings("emulation"); } },
    { id: "picture", icon: ICONS.picture, label: t("Picture"),
      sub: t(effectiveValue(picture, "tuned", scope) ? "4K, sharp edges" : "The emulator's own size"), value: t(LOOK_WORDS[look]), chevron: true,
      run: () => { setPage(true); return "stay"; } },
    ...(chips.length > 1 && onPick ? [{ id: "romm", icon: ICONS.romm, label: t("From RomM"), sub: t("Your collections with this console's games"),
      value: chip ? t(chip.name) : undefined, // 3.5.0 (T34Emulation): no counts on a console's pages
      run: () => {
        const at = Math.max(0, chips.findIndex((item) => item.id === chosen));
        onPick(chips[(at + 1) % chips.length].id);
        return "stay" as const;
      } }] : []),
  ];
  const rows: SheetRow[] = [
    ...cleared,
    { id: "emulator", icon: ICONS.emulator, label: t("Emulator"), sub: t(kept ? "Kept up to date by Core" : profile ? "Its own updates" : "One press sets it up"),
      value: emulatorName, chevron: true,
      run: () => { if (entry && entry.state === "emulator") fixConsole(entry); else openAsterSettings("emulation"); } },
    ...xbox, // Core 3.3.0: from xemu to xbased and back, when he asks
    ...(ahead ? [{ id: "delay", icon: ICONS.delay, label: t("Less delay"), sub: t("Buttons answer a frame or two sooner"),
      value: t(runAheadOn(picture, console) ? "On" : "Off"),
      run: () => { const current = eternalSettings().picture; void savePicture(withRunAhead(current, console, !runAheadOn(current, console))); return "stay" as const; } }] : []),
    { id: "frames", icon: ICONS.frames, label: t("Black frames"), sub: t("Sharper movement, half the brightness"), value: t(black ? "On" : "Off"),
      run: () => {
        const current = eternalSettings().picture;
        if (!black && !current.flashWarned) { setAsk(true); return "stay"; }
        void savePicture(toggled(current, "blackFrames", scope));
        return "stay";
      } },
    ...(INTRO_CONSOLES.has(console) ? [{ id: "intro", icon: ICONS.intro, label: t("Startup screens"), sub: t("The console's own start screen, before the game"),
      value: t(intros ? "On" : "Off"), run: () => { void setEternal({ consoleIntros: !intros }); return "stay" as const; } }] : []),
    { id: "files", icon: ICONS.files, label: t("System files"), sub: entry ? (entry.state === "ready" ? t("Ready") : entry.line) : t("Checking…"),
      value: entry ? t(stateLabel(entry.state)) : undefined,
      run: () => { if (entry && entry.state !== "ready") fixConsole(entry); else toast(t("{console} has what it needs", { console: name }), "good"); } },
    { id: "move", icon: ICONS.move, label: t("Move this tab"), run: () => { onClose(); window.setTimeout(() => startTabMove(`emulation:${console}`), 0); } },
  ];

  return <>
    <OptionsSheet open={!page && !ask && !xboxAsk} title={t(name)} context={t("For every game on this console")} sections={[{ rows }]} onClose={onClose}
      initialId="status" note={t("Its emulator, picture and system files. One game can still differ.")} />
    {page && <ConsolePicture console={console} onClose={() => setPage(false)} />}
    {console === "xbox" && <XboxAsk onDone={onClose} />}
    <FlashAsk open={ask} onAnswer={(on) => {
      setAsk(false);
      const current = { ...eternalSettings().picture, flashWarned: true };
      void savePicture(on ? toggled(current, "blackFrames", scope) : current);
    }} />
  </>;
}

/** Core 3.5.0 (his 3.4.0 tour item 10, board T34Emulation): Start on a console's page. The console's name, "Options", then
 *  Order (last played or A to Z), Only on this PC (a switch, saved for each console) and Console options (everything
 *  else: emulator, picture, saves and your server). No count anywhere. The same sheet as X, from the right. */
export function ConsoleStartPanel({ console, title, onOptions, onClose }: { console: string; title: string; onOptions: () => void; onClose: () => void }) {
  const onlyHere = useEternal("consoleOnlyHere").includes(console);
  const az = (useEternal("consoleOrderAz") ?? []).includes(console);
  const rows: SheetRow[] = [
    { id: "order", icon: ICONS.order, label: t("Order"), value: t(az ? "A to Z" : "Last played"),
      run: () => {
        const list = (eternalSettings().consoleOrderAz ?? []).filter((id) => id !== console);
        void setEternal({ consoleOrderAz: az ? list : [...list, console] });
        return "stay";
      } },
    { id: "only-here", icon: ICONS.here, label: t("Only on this PC"), value: t(onlyHere ? "On" : "Off"),
      run: () => {
        const list = eternalSettings().consoleOnlyHere.filter((id) => id !== console);
        void setEternal({ consoleOnlyHere: onlyHere ? list : [...list, console] });
        return "stay";
      } },
    { id: "console-options", icon: ICONS.options, label: t("Console options"), sub: t("Emulator, picture, saves and your server"), chevron: true,
      run: () => { onOptions(); } },
  ];
  return <OptionsSheet open title={title} context={t("Options")} sections={[{ rows }]} onClose={onClose} initialId="order" />;
}
