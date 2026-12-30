// Core 3.5.0 (tour note 14, board T34Xbox): Settings › Accounts, under Xbox: "Xbox messages in Core", off until he turns it
// on, and "Last game each friend played". Shown only while an Xbox account is signed in.
import { t } from "../../i18n";
import { useStore } from "../../store";
import { eternalSettings, setEternal } from "../settings";

export function xboxMessageRows() {
  if (!useStore.getState().accounts?.xboxGamertag) return [];
  const settings = eternalSettings();
  return [
    { kind: "toggle" as const, id: "core-xbox-messages", label: t("Xbox messages in Core"),
      detail: t("Uses your Xbox sign-in. Microsoft may close this way in"), value: settings.xboxMessages === true,
      set: (xboxMessages: boolean) => void setEternal({ xboxMessages, xboxMessagesAsked: true }) }, // 4.0.0: a choice either way
    { kind: "toggle" as const, id: "core-xbox-last-played", label: t("Last game each friend played"),
      value: settings.xboxLastPlayed !== false, set: (xboxLastPlayed: boolean) => void setEternal({ xboxLastPlayed }) },
  ];
}
