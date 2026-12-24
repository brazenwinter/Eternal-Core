// Settings › Controllers › Capture (Core 1.4.0): the capture button, where captures go, and Game Bar's own
// captures (Game Bar hears the Xbox pad's Share button too, so one press would make two screenshots).
import { create } from "zustand";
import { FolderPicker } from "../../components/FolderPicker";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { isTauri } from "../../api";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { inOneDrive, ONEDRIVE_REFUSED } from "../system/folders"; // Core 3.2.0: never OneDrive (his rule)

type Status = { folder: string | null; gameBarFolder: string | null; gameBarCaptures: boolean };
const useCaptureStatus = create<{ status: Status | null }>(() => ({ status: null }));

export async function refreshCaptureStatus() {
  if (!isTauri) return;
  try { useCaptureStatus.setState({ status: await core<Status>("capture_status") }); } catch { /* shown as unknown */ }
}

const shortFolder = (path: string) => path.split(/[\\/]/).filter(Boolean).slice(-2).join(" › ");

export function captureRows(setFlow: (flow: string) => void) {
  const prefs = eternalSettings();
  const status = useCaptureStatus.getState().status;
  if (!status) void refreshCaptureStatus();
  // 3.2.0: the folder Core really saves to (Rust: the one he picked unless it's in OneDrive, else Core's own folder on this PC).
  const folder = status?.folder || "";
  const own = !prefs.captureFolder || (!!status?.folder && status.folder !== prefs.captureFolder);
  const rows: ({ kind: "group"; label: string } | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
    | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void })[] = [
    { kind: "group", label: t("Capture") },
    { kind: "toggle", id: "core-capture-button", label: t("Capture button"),
      detail: t("Press for a screenshot, hold to record a clip. Share on Xbox, Create on PlayStation, Capture on Switch."),
      value: prefs.captureButton, set: (captureButton) => void setEternal({ captureButton }) },
    { kind: "button", id: "core-capture-folder", label: t("Where captures go"), value: folder ? shortFolder(folder) : undefined,
      detail: own ? t("Core's own folder on this PC, never OneDrive") : undefined, run: () => setFlow("core:media:folder") },
  ];
  if (status) rows.push({ kind: "button", id: "core-capture-gamebar", label: t("Game Bar's captures"),
    value: status.gameBarCaptures ? t("On") : t("Off"),
    detail: status.gameBarCaptures ? t("Game Bar hears the Xbox pad's Share button too. Turn its captures off so one press makes one capture.")
      : t("Off, so the capture button is Core's alone. Turn them back on here."),
    run: () => {
      const on = !status.gameBarCaptures;
      void core("capture_game_bar_set", { on }).then(() => {
        void setEternal({ captureGameBarAsked: true });
        toast(on ? t("Game Bar's captures are back on.") : t("Game Bar's captures are off. The capture button is Core's now."));
        return refreshCaptureStatus();
      }).catch((error) => toast(errorText(error), "warn"));
    } });
  return rows;
}

/** Settings' "Where captures go": a folder, or back to Core's own folder on this PC (3.2.0: never Videos, never OneDrive). */
export function CaptureFolderFlow({ onClose }: { onClose: () => void }) {
  return <FolderPicker title={t("Where captures go")} footerNote={t("Press B to keep Core's own folder on this PC")}
    initial={eternalSettings().captureFolder || null}
    onDone={(path) => {
      if (path && inOneDrive(path)) { toast(t(ONEDRIVE_REFUSED), "warn"); onClose(); return; }
      if (path) void setEternal({ captureFolder: path }).then(refreshCaptureStatus);
      else if (eternalSettings().captureFolder) void setEternal({ captureFolder: "" }).then(refreshCaptureStatus);
      onClose();
    }} />;
}
