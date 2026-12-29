// Core 3.5.0 (drawing 50, A13Game): the two new rows of Game settings' Performance group, Windows power mode and Aster
// Vision, and Vision's question. Power mode is Aster 1.3's (game_power.rs reads settings.aster.gamePowerMode while the game
// runs and puts Windows' own back when it closes); Vision's switch is Core's own per game (vision.tsx).
import { useEffect, useState, type ReactNode } from "react";
import { patchAster } from "../../aster";
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { hasPowerModes, powerModeOptions } from "../../usePowerControls";
import { isEmulatedGame } from "../../views/libraryView";
import { useAntiCheat } from "../anticheat/anticheat";
import { settingNotSaved } from "../notices/problem";
import { useEternal } from "../settings";
import { setVision } from "./vision";
import { visionAsks, visionRow } from "./visionRules";

const toggle = (on: boolean) => <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>;

export function useVisionAndPowerRows(game: Game, pc: boolean): { rows: PanelRow[]; popup: ReactNode; asking: boolean } {
  const [powerModes, setPowerModes] = useState(false);
  useEffect(() => { let live = true; if (pc) void hasPowerModes().then((has) => { if (live) setPowerModes(has); }); return () => { live = false; }; }, [pc]);
  const mode = useStore((state) => state.settings?.aster?.gamePowerMode?.[game.id] ?? "");
  const vision = useEternal("asterVision");
  const checked = useEternal("asterVisionChecked");
  const emulated = isEmulatedGame(game);
  const answer = useAntiCheat(pc && game.installed && !emulated ? game.id : null);
  const [asking, setAsking] = useState(false);
  const on = vision[game.id] === true;
  const row = visionRow(answer, emulated, on);

  const setMode = (id: string) => {
    const next = { ...useStore.getState().settings?.aster?.gamePowerMode };
    if (id) next[game.id] = id; else delete next[game.id];
    const save = (): Promise<unknown> => patchAster({ gamePowerMode: next }).catch((error) => settingNotSaved(t("Windows power mode"), save, error, "game"));
    void save();
  };
  const switchVision = (next: boolean) => {
    const save = (): Promise<unknown> => setVision(game.id, next).catch((error) => settingNotSaved(t("Aster Vision"), save, error, "game"));
    void save();
  };

  const rows: PanelRow[] = [];
  if (pc && powerModes) rows.push({
    id: "power-mode", label: t("Windows power mode"), detail: t("While this game runs, then put back"),
    choice: { value: mode, options: [{ id: "", label: t("Same as Windows") }, ...powerModeOptions()], onSelect: setMode },
  });
  if (pc && game.installed) {
    const base = { id: "aster-vision", label: t("Aster Vision"), detail: t("Core's notices over exclusive full screen") };
    if (row.kind === "switch") rows.push({ ...base, checked: on, value: toggle(on),
      run: () => { if (on) switchVision(false); else if (visionAsks(checked[game.id])) setAsking(true); else switchVision(true); } });
    else if (row.kind === "checking") rows.push({ ...base, detail: t("Core is checking this game for anti-cheat"), value: "…", readOnly: true });
    else rows.push({ ...base, detail: t(row.detail), value: t(row.kind === "not-needed" ? "Not needed" : "Stays off"), readOnly: true });
  }

  const popup = asking ? <SettingsPopup label={t("Turn on Aster Vision?")} heading={t("Turn on Aster Vision?")}
    intro={<>{t("It lets Core show notices and the Control Center over this game without the TV changing mode. It works from inside the game.")}
      {" "}{t("Core found no anti-cheat here.")}{" "}{t("The first time, Core compares the frame rate before and after for a minute, and tells you.")}</>}
    // His agreed choice (28 Dec): Not now has the focus on the risky questions; the order is the drawing's.
    initialId="not-now" onClose={() => setAsking(false)} rows={[
      { id: "turn-on", label: t("Turn it on"), run: () => { setAsking(false); switchVision(true); } },
      { id: "not-now", label: t("Not now"), run: () => setAsking(false) },
    ]} /> : null;
  return { rows, popup, asking };
}
