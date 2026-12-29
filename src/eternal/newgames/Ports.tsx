// Core 3.4.0: Core's rows in a game's Options for the new-games drawings, and the sheets they open.
// - Launch with (drawing 5, board M33Ports): on a ROM game that has a native PC version. Each port Core knows, with what it
//   is ("PC port · up to 120 fps", "PC port · its own saves") and "In use" on the one Play starts, then "Your emulator".
//   A port he has also offers Mods (its Forge) and Set up or update (RecompLauncher, when it's installed). A port he hasn't
//   set up offers Set up the port: Core checks the ROM is there, then hands over to RecompLauncher in its own window. The
//   achievements line says which ports can earn RetroAchievements today (drawing 6, board M33PortAch).
// - Not today (drawing 2): on launch day, Home stops wearing the game until tomorrow.
// - VR or TV (drawing 8): a game that does both remembers the last choice.
import { create } from "zustand";
import { api } from "../../api";
import { t } from "../../i18n";
import { openGameDetails } from "../../store";
import type { Game } from "../../types";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { isVrGame, isVrOnlyGame } from "../vr";
import { portOpen } from "./api";
import { changeNewGames, localDay, useNewGames } from "./follows";
import { useLaunchNight } from "./LaunchNight";
import { portsOf, refreshPortFinds, usePortFinds } from "./launch";
import { PORTS, portAchievementState } from "./rules";

type Item = { id: string; label?: string; sub?: string; run: () => void; chevron?: boolean; checked?: boolean };

export const useLaunchWith = create<{ game: Game | null }>(() => ({ game: null }));

const consoleName = (id?: string | null) => ({ n64: "Nintendo 64", ps1: "PlayStation" } as Record<string, string>)[id ?? ""] ?? (id ?? "").toUpperCase();

/** Core's rows for a game's Options (game/options.tsx puts them first, as one hook line). */
export function useNewGameOptionItems(game: Game | null, close: () => void): Item[] {
  const { day } = useLaunchNight();
  useNewGames((state) => state.portChoice); // re-render when the choice changes
  const vr = useNewGames((state) => state.vrChoice);
  usePortFinds((state) => state.at);
  if (!game) return [];
  const items: Item[] = [];
  const { ports, choice, inLibrary } = portsOf(game);
  if (ports.length) {
    const port = PORTS.find((entry) => entry.id === choice);
    items.push({ id: "core-launch-with", label: t("Launch with"), chevron: true,
      sub: port ? t("Play starts {name}", { name: port.name }) : t("Play starts your emulator"),
      run: () => { close(); void refreshPortFinds(); useLaunchWith.setState({ game }); } });
  }
  // A PC port's own page: which original it earns achievements for.
  const ownPort = [...inLibrary.entries()].find(([, entry]) => entry.id === game.id)?.[0];
  if (ownPort) {
    const port = PORTS.find((entry) => entry.id === ownPort)!;
    items.push({ id: "core-port-of", label: t("PC port of {name}", { name: port.original }), run: () => {},
      sub: port.achievements ? t("Achievements earned in the port, in casual mode") : t("This port can't earn achievements yet. The emulator can") });
  }
  if (day && (day.id === game.id || (!!day.appid && day.appid === game.steamAppId))) {
    const dayId = day.id;
    items.push({ id: "core-not-today", label: t("Not today"), sub: t("Home stops wearing it until tomorrow"),
      run: () => { close(); changeNewGames((now) => ({ notToday: [...now.notToday, { id: dayId, day: localDay() }] })); api.log("info", `[core:newgames] launch day off for today: ${game.name}`); } });
  }
  if (isVrGame(game) && !isVrOnlyGame(game)) {
    const where = vr[game.id] ?? "vr";
    items.push({ id: "core-vr-or-tv", label: t("Play in"), sub: where === "vr" ? t("Your Steam Frame") : t("The TV"),
      run: () => changeNewGames((now) => ({ vrChoice: { ...now.vrChoice, [game.id]: where === "vr" ? "tv" : "vr" } })) });
  }
  return items;
}

/** The Launch with sheet (board M33Ports, "Options › Launch with"). */
export function LaunchWithSheet() {
  const game = useLaunchWith((state) => state.game);
  usePortFinds((state) => state.at);
  useNewGames((state) => (game ? state.portChoice[game.id] : undefined)); // re-render when the choice changes
  if (!game) return <OptionsSheet open={false} sections={[]} onClose={() => {}} />;
  const { ports, installed, choice, inLibrary, finds } = portsOf(game);
  const pick = (id: string) => { changeNewGames((now) => ({ portChoice: { ...now.portChoice, [game.id]: id } })); api.log("info", `[core:newgames] launch with: ${game.name} → ${id}`); return "stay" as const; };
  const rows: SheetRow[] = ports.map((port) => {
    const have = installed.includes(port.id);
    const achievements = portAchievementState(port, true);
    return { id: port.id, label: port.name, chosen: choice === port.id, value: choice === port.id ? t("In use") : undefined, disabled: !have,
      sub: have ? `${t(port.note)}${achievements === "works" ? ` · ${t("Achievements in the port")}` : ""}` : t("Not set up on this PC"),
      run: () => (have ? pick(port.id) : "stay") };
  });
  rows.push({ id: "emulator", label: t("Your emulator"), chosen: choice === "emulator", value: choice === "emulator" ? t("In use") : undefined,
    sub: t("{console}, with your picture settings", { console: consoleName(game.emulationPlatform) }), run: () => pick("emulator") });
  const current = ports.find((port) => port.id === choice);
  const more: SheetRow[] = [];
  if (current) {
    const portGame = inLibrary.get(current.id);
    if (portGame) more.push({ id: "mods", label: t("Mods"), sub: t("Open its page, Forge is there"), icon: SHEET_ICONS.sliders, chevron: true,
      run: () => { useLaunchWith.setState({ game: null }); openGameDetails(portGame); } });
  }
  if (finds.launcher) more.push({ id: "recomp", label: current ? t("Set up or update") : t("Set up the port"),
    sub: t("Opens RecompLauncher in its own window. Your ROM is read, never changed"), icon: SHEET_ICONS.download,
    run: () => { void portOpen(finds.launcher!).catch((error) => api.log("warn", `[core:newgames] RecompLauncher didn't open: ${String(error)}`)); } });
  else if (!installed.length) more.push({ id: "recomp-missing", label: t("Set up the port"), sub: t("RecompLauncher sets these up. It isn't on this PC yet"),
    icon: SHEET_ICONS.download, disabled: true, run: () => {} });
  return <OptionsSheet open title={t("Launch with")} context={game.name} onClose={() => useLaunchWith.setState({ game: null })}
    note={t("Pick once and Play remembers. Each port keeps its own saves.")}
    sections={[{ rows }, ...(more.length ? [{ title: current ? current.name : t("A PC port exists for this"), rows: more }] : [])]} />;
}
