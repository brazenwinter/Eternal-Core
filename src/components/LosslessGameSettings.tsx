import { useIsPresent } from "motion/react";
import { useState } from "react";
import { t } from "../i18n";
import { Layer, useInput } from "../input";
import { useLosslessGame, type LosslessControl } from "../losslessScaling";
import type { Game } from "../types";
import { AsterIcon } from "./AsterIcon";
import { GameWorkspace } from "./GameWorkspace";
import { useHints } from "./Hints";
import { PanelList, type PanelRow } from "./PanelList";
import { adjustLevel } from "./QuickSettingsControls";
import { SettingsContext } from "./SettingsContext";
import { SettingsShortcutIcon } from "./SettingsShortcutIcon";
import "./lossless-game-settings.css";

const AUTO = "lossless:auto";
/** Where each group of settings begins. */
const groups: Record<string, string> = { "lossless:frames": "Frame generation", "lossless:scaling": "Upscaling", "lossless:fps": "Display" };

/** Andrea, 27 Dec: a game's Lossless Scaling, opened from its Properties. The switch on top turns its profile on;
 *  the settings under it belong to this game alone, and rest while the switch is off. */
export function LosslessGameSettings({ game, onClose }: { game: Game; onClose: () => void }) {
  const present = useIsPresent();
  const { controls, note } = useLosslessGame(game.id, present);
  const [slider, setSlider] = useState<string>();
  const on = controls.some((control) => control.id === AUTO && control.kind === "toggle" && control.checked);
  const editing = on ? controls.find((control): control is Extract<LosslessControl, { kind: "level" }> =>
    control.id === slider && control.kind === "level") : undefined;
  useInput((action) => {
    if (!editing) return false;
    if (action === "a" || action === "b") return setSlider(undefined);
    return adjustLevel(editing, action) || "silent";
  }, Layer.modal + 1, present && !!editing);
  useHints([["dpadx", "Adjust"], ["a", "Done"], ["b", "Done"]], Layer.modal + 1, present && !!editing);
  const rows = controls.map((control): PanelRow => {
    const title = groups[control.id];
    // The group already has the name of its first setting.
    const label = title && title !== "Display" ? t("Technology") : control.label;
    const row = { id: control.id, label, disabled: control.id !== AUTO && !on, sectionTitle: title && t(title),
      leading: <SettingsShortcutIcon id={control.id} fallback={<AsterIcon name="video" />} /> };
    if (control.kind === "toggle") return { ...row, checked: control.checked, run: () => control.set(!control.checked),
      value: <span aria-hidden="true" className={`switch${control.checked ? " on" : ""}`}><span /></span> };
    if (control.kind === "level") return { ...row, hint: "Adjust", run: () => setSlider(editing === control ? undefined : control.id),
      scale: { value: control.value, max: control.scale.max, editing: editing === control, text: control.scale.text(control.value),
        onDirectChange: editing === control ? undefined : control.set, onChange: control.set } };
    return { ...row, value: control.options.find(({ id }) => id === control.value)?.label,
      choice: { value: control.value, options: control.options, onSelect: control.select } };
  });
  return <GameWorkspace game={game} title="Lossless Scaling" hero className="game-workspace-quick game-menu lossless-game-settings">
    {note && <p className="lossless-game-note">{note}</p>}
    <div className="lossless-game-body" data-on={on || undefined}>
      <PanelList title="Lossless Scaling" rows={rows} onClose={onClose} active={present} embedded inputPriority={Layer.modal}
        themedScroll settingsRows canonical syncFocus entryAnimation={false}
        onFocusRow={(id) => setSlider((open) => open === id ? open : undefined)}
        context={(row) => <SettingsContext item={{ id: row.id, label: row.label }} />} />
    </div>
  </GameWorkspace>;
}
