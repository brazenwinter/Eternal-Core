// Settings › Controllers › Capture (Core 3.0.0): the last 30 seconds' own switch, under Core's capture rows. Home + left
// stick up in a PC game saves them as a clip; keeping them ready means recording all the time, so it's off until he turns
// it on (ingame/clip.rs logs what it costs as [core:clip]).
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";

export function ingameRows() {
  const rows: { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }[] = [
    { kind: "toggle", id: "core-clip-last30", label: t("Keep the last 30 seconds"),
      detail: t("Home + left stick up in a PC game saves them as a clip. Core records while you play, so it costs a few frames."),
      value: eternalSettings().clipLast30, set: (clipLast30) => void setEternal({ clipLast30 }) },
  ];
  return rows;
}
