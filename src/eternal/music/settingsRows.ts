// Core 4.0.0: Settings › Music's own switches. Carry on after a film or a game (tour 13, musicHold.ts) and short fades
// on skips (tour 14, drawing 72: "Fades have a switch in Settings › Music, on at first"). Both on at first.
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";

type Row = { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void } | { kind: "group"; label: string };

export function musicRows(): Row[] {
  const settings = eternalSettings();
  return [
    { kind: "group", label: t("Playing") },
    { kind: "toggle", id: "core-music-resume", label: t("Carry on after a film or a game"),
      detail: t("Your song picks up where it stopped once the film or the game ends"),
      value: settings.musicResume !== false, set: (musicResume) => void setEternal({ musicResume }) },
    { kind: "toggle", id: "core-music-fades", label: t("Fades"),
      detail: t("A skip blends the sound over a third of a second; the name changes at once"),
      value: settings.musicFades !== false, set: (musicFades) => void setEternal({ musicFades }) },
  ];
}
