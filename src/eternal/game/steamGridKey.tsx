// Core 2.5.0 (2.4.0 tour, his yes to Question 2): Settings › Customization › Box art › SteamGridDB key. His own free key,
// typed here and kept in Windows' Credential Manager ("steamgriddb-key"); Core never shows or reads it back, only whether
// it's set. Empty removes it. Opened as Settings' flow "core:emulation:steamgriddb-key" (CoreSettings.tsx).
import { TextPrompt } from "../../components/TextPrompt";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { saveCoreSecret } from "../coreApi";

export const STEAMGRID_FLOW = "core:emulation:steamgriddb-key";

export function SteamGridKeyFlow({ onClose }: { onClose: () => void }) {
  const done = async (value: string | null) => {
    if (value !== null) {
      try {
        await saveCoreSecret("steamgriddb-key", value);
        toast(value.trim() ? t("Key saved. Clean box art comes in as the tiles are looked at again.") : t("Key removed. Box scans stay as they are."), "good");
      } catch (error) { toast(errorText(error), "warn"); }
    }
    onClose();
  };
  return <TextPrompt title={t("SteamGridDB key")} masked initial=""
    hint={t("Your own free key, from your SteamGridDB account's API page. It's kept in Windows' Credential Manager. Leave it empty to remove it.")}
    onDone={(value) => void done(value)} />;
}
