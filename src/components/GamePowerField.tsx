import { t } from "../i18n";
import { powerModeOptions } from "../usePowerControls";
import { AsterIcon } from "./AsterIcon";
import { GameChoiceField } from "./GameChoiceField";

/** «Power mode» among a game's Properties: the Windows mode used only while that game runs. */
export function GamePowerField({ mode, ...field }: {
  mode: string; selected: boolean; open: boolean;
  onOpen: () => void; onClose: () => void; onSelect: () => void; onChoose: (mode: string) => void;
}) {
  return <GameChoiceField id="property-power" label={t("Power mode")} icon={<AsterIcon name="battery" />} value={mode}
    options={[{ id: "", label: t("Same as Windows") }, ...powerModeOptions()]} {...field} />;
}
