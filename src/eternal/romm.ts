// RomM in Core: the consoles on Vonn's server, and downloading a console's games. Since 1.3.0 they go into the
// game folder Aster's own library refresh reads for that console (src-tauri/src/eternal/romm_target.rs), and
// Core asks that refresh for the console quietly, with one notice of its own at the end.
import { create } from "zustand";
import { activityProgress, trackActivityTransfer } from "../activityTransfers";
import { errorText, t } from "../i18n";
import { openAsterSettings } from "../settingsRoute";
import { toast, useStore } from "../store";
import { core, rommSignedIn, useCoreSecrets } from "./coreApi";
import { missingLine, rommLog, scanConsoleQuietly } from "./romm/rommLibrary";
import { eternalSettings } from "./settings";

export type RommPlatform = { id: number; name: string; romCount: number; console?: string | null };
type Progress = { running: boolean; console?: string | null; done: number; total: number; downloaded: number; skipped: number; current?: string | null; error?: string | null; failed?: number;
  missing?: Parameters<typeof missingLine>[0] | null };

export const useRomm = create<{ platforms: RommPlatform[]; error: string | null; loading: boolean; progress: Progress | null }>(
  () => ({ platforms: [], error: null, loading: false, progress: null }));

export function rommReady() {
  const secrets = useCoreSecrets.getState().set;
  return !!eternalSettings().rommUrl && rommSignedIn(secrets); // 3.1.0: or paired by code
}

export async function refreshRommPlatforms() {
  if (!rommReady()) return useRomm.setState({ platforms: [], error: null, loading: false });
  useRomm.setState({ loading: true });
  try {
    const platforms = await core<RommPlatform[]>("romm_platforms", { address: eternalSettings().rommUrl });
    useRomm.setState({ platforms, error: null, loading: false });
  } catch (error) {
    useRomm.setState({ platforms: [], error: errorText(error), loading: false });
  }
}

let watching = false;
export async function downloadRommPlatform(platform: RommPlatform) {
  if (!platform.console) return toast(t("Core can't play {name} games yet", { name: platform.name }), "warn");
  try {
    const aster = useStore.getState().settings?.aster;
    if (!aster?.emulation || aster.emulation.libraryRemoved || !aster.emulatorProfiles?.length)
      return toast(t("Set up emulation in Settings › Emulation first, then install from RomM"), "warn");
    rommLog(`console ${platform.console}: download every game asked for`);
    await core("romm_download", { address: eternalSettings().rommUrl, platform: platform.id, console: platform.console });
  } catch (error) {
    return toast(errorText(error), "warn");
  }
  if (watching) return;
  watching = true;
  const job = trackActivityTransfer({ id: "core:romm", kind: "cache", state: "running", title: t("RomM: {name}", { name: platform.name }),
    icon: "rescan", open: () => openAsterSettings("emulation") });
  const tick = async () => {
    const progress = await core<Progress>("romm_progress").catch(() => null);
    useRomm.setState({ progress });
    if (progress?.running) {
      job.update({ progress: activityProgress(progress.done, progress.total, "items"), secondary: progress.current ?? undefined });
      window.setTimeout(() => void tick(), 1500);
      return;
    }
    watching = false;
    job.finish();
    // Core 3.4.0 (N0187): a game that failed doesn't stop the rest, so the ones that came are still added.
    if (progress?.error) toast(progress.failed ? t("{n} RomM games didn't download. {error}", { n: progress.failed, error: progress.error }) : progress.error, "warn");
    if (progress && (!progress.error || progress.downloaded)) {
      // One notice: what's ready to play, else what the console's emulator lacks.
      const added = progress.console ? await scanConsoleQuietly(progress.console).catch(() => 0) : 0;
      if (added) toast(added === 1 ? t("1 game from RomM is ready to play") : t("{n} games from RomM are ready to play", { n: added }), "good");
      else if (progress.missing) toast(missingLine(progress.missing), "warn");
      else toast(t("Your RomM games for this console are already in the library"), "info");
    }
  };
  void tick();
}
