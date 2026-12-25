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
import { lookOf } from "./consoleModel";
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
};

export function ConsoleOptions({ console, onClose }: { console: string; onClose: () => void }) {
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

  const onlyHere = useEternal("consoleOnlyHere").includes(console);
  const rows: SheetRow[] = [
    // Core 3.3.0 (3.2.0 tour E2, board Tour32Tabs): every game shows by default, the ones on this PC first; this narrows
    // the page to those, saved for this console.
    { id: "only-here", icon: ICONS.here, label: t("Only on this PC"), sub: t("Off shows every game; saved for this console"),
      value: t(onlyHere ? "On" : "Off"),
      run: () => {
        const list = eternalSettings().consoleOnlyHere.filter((id) => id !== console);
        void setEternal({ consoleOnlyHere: onlyHere ? list : [...list, console] });
        return "stay";
      } },
    { id: "emulator", icon: ICONS.emulator, label: t("Emulator"), sub: t(kept ? "Kept up to date by Core" : profile ? "Its own updates" : "One press sets it up"),
      value: emulatorName, chevron: true,
      run: () => { if (entry && entry.state === "emulator") fixConsole(entry); else openAsterSettings("emulation"); } },
    ...xbox, // Core 3.3.0: from xemu to xbased and back, when he asks
    { id: "picture", icon: ICONS.picture, label: t("Picture"),
      sub: t(effectiveValue(picture, "tuned", scope) ? "4K, sharp edges" : "The emulator's own size"), value: t(LOOK_WORDS[look]), chevron: true,
      run: () => { setPage(true); return "stay"; } },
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
      initialId="only-here" note={t("Its emulator, picture and system files. One game can still differ.")} />
    {page && <ConsolePicture console={console} onClose={() => setPage(false)} />}
    {console === "xbox" && <XboxAsk onDone={onClose} />}
    <FlashAsk open={ask} onAnswer={(on) => {
      setAsk(false);
      const current = { ...eternalSettings().picture, flashWarned: true };
      void savePicture(on ? toggled(current, "blackFrames", scope) : current);
    }} />
  </>;
}
