// Core 2.5.0: Settings › Audio, under the microphone's level: the controller's mic (system/mic.ts, mic.rs), and Core's own
// listening (voice item 8): where the listening model is (not here yet, downloading, on this PC), with Download when it
// isn't. Nothing is removed from here: no permanent deletes.
import { useEffect } from "react";
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";
import { downloadVoiceModel, refreshVoiceModel, useVoiceModel } from "../voice/model";
import { modelValue } from "../voice/panelRules";

/** The row's value, live while Settings shows it (it reads the model's state again every second while it downloads). */
function ListeningValue() {
  const model = useVoiceModel((state) => state.model);
  const checked = useVoiceModel((state) => state.checked);
  useEffect(() => { void refreshVoiceModel(); }, []);
  if (!checked) return null;
  return <>{t(modelValue(model))}</>;
}

/** Core 3.2.0 (M32Mics): the Microphones page (MicsPage.tsx). */
export const MICS_FLOW = "core:mics";

export function micRows(setFlow?: (flow: string) => void) {
  const listening = {
    kind: "button" as const, id: "core-voice-model", label: t("Core's own listening"),
    detail: t("Jarvis understands you on this PC, and nothing is sent to Microsoft. Core keeps no recording or transcript. Until it's downloaded, voice works as before."),
    value: <ListeningValue />,
    run: () => {
      const state = useVoiceModel.getState().model?.state;
      if (state === "none" || state === "failed") void downloadVoiceModel("settings");
      else void refreshVoiceModel();
    },
  };
  const page = { kind: "button" as const, id: "core-mics", label: t("Microphones"),
    detail: t("Which mic is live, how loud you are, and which one wins"), run: () => setFlow?.(MICS_FLOW) };
  return [...(setFlow ? [page as unknown as { kind: "toggle"; id: string; label: string; value: boolean; set: (value: boolean) => void }] : []),
    { kind: "toggle" as const, id: "core-controller-mic", label: t("Use the controller's mic when plugged in"),
    detail: t("A DualSense plugged in by USB becomes the mic while it's in. A mic you pick yourself always wins."),
    value: eternalSettings().controllerMic, set: (controllerMic: boolean) => void setEternal({ controllerMic }) },
  // Settings renders a row's value as given (system/rows.tsx does the same); settingsRows.ts types it as text.
  listening as unknown as { kind: "toggle"; id: string; label: string; value: boolean; set: (value: boolean) => void }];
}
