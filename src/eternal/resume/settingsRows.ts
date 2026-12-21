// Core 2.1.0: Quick Resume's switch, in Settings › Customization › Launch beside Warp (settingsRows.ts places it).
// Each game's own "Never suspend" lives with the game (resume/api.ts `setNeverSuspend`).
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";

export function quickResumeRows() {
  const prefs = eternalSettings();
  return [
    { kind: "toggle" as const, id: "core-quick-resume", label: t("Quick Resume"),
      detail: t("Close game suspends it instead, and sleep keeps your place. Online and anti-cheat games always close."),
      value: prefs.quickResume, set: (quickResume: boolean) => void setEternal({ quickResume }) },
  ];
}
