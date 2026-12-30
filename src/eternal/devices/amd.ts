// The Radeon driver in Settings › System (src-tauri/src/eternal/amd_driver.rs): the graphics card (never the processor's
// graphics chip), its driver version and date, and (Core 3.5.0, his 3.4.0 tour item 31) the newest driver Core can find,
// inside Core: AMD's own page for the card first, Windows Update's offer when that page can't be read (and it says so).
// AMD Software has its own row; it installs new drivers. Core never downloads or installs drivers itself.
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { core } from "../coreApi";
import type { DeviceRow } from "./controllers";
import { newerToTell, newestWords, watchWords, type AmdNewest, type AmdWatch } from "./amdRules";
import { api } from "../../api";
import { notify } from "../../notifications";

export type AmdDriver = { name: string; version: string | null; driverVersion: string | null; software: boolean; date?: string | null };
export const useAmdDriver = create<{ driver: AmdDriver | null; read: boolean; newest: AmdNewest | null; checking: boolean;
  /** Core 4.0.0 (tour 22): AMD Software followed after he opened it (amd_driver.rs Watch). */
  watch: AmdWatch | null }>(() => ({ driver: null, read: false, newest: null, checking: false, watch: null }));

/** Core 3.5.0 (item 31): looks for the newest driver, once per press. */
export async function checkAmdNewest() {
  if (!isTauri || useAmdDriver.getState().checking) return;
  useAmdDriver.setState({ checking: true });
  try { useAmdDriver.setState({ newest: await core<AmdNewest | null>("amd_driver_newest") }); }
  catch (error) { console.warn("[core:driver] newest", error); }
  finally { useAmdDriver.setState({ checking: false }); }
}

export async function refreshAmdDriver() {
  if (!isTauri || useAmdDriver.getState().read) return;
  try { useAmdDriver.setState({ driver: await core<AmdDriver | null>("amd_driver_info"), read: true }); }
  catch (error) { console.warn("[core] amd driver", error); }
}

export function openAmdSoftware() {
  // Core 4.0.0 (tour 22): once it's open, Core follows the install (installing, then updated or restart to finish).
  void core("amd_software_open")
    .then(() => core("amd_watch_start", { target: useAmdDriver.getState().newest?.version ?? null }))
    .catch((error) => toast(errorText(error), "warn"));
}

const TOLD_KEY = "core.amdToldVersions";
let watching = false;
/** Core 4.0.0 (tour 22): started once (health.ts): the watch's changes, one look at AMD's page a day, and one quiet notice per
 *  newer driver. When the watch ends updated, the row's driver is read again. */
export function watchAmdDriver() {
  if (!isTauri || watching) return;
  watching = true;
  void core<AmdWatch>("amd_watch_state").then((watch) => useAmdDriver.setState({ watch })).catch(() => undefined);
  void import("@tauri-apps/api/event").then(({ listen }) => listen<AmdWatch>("core-amd-watch", ({ payload }) => {
    const before = useAmdDriver.getState().watch?.phase;
    useAmdDriver.setState({ watch: payload });
    if (payload.phase !== before) api.log("info", `[core:driver] row follows AMD Software: ${payload.phase}`);
    if (payload.phase === "updated" && before !== "updated") {
      useAmdDriver.setState({ read: false });
      void refreshAmdDriver();
      if (payload.version) notify(t("Graphics driver updated to {version}", { version: payload.version }), "good", "system", false, { silent: true });
    }
  })).catch(() => undefined);
  const look = async () => {
    await refreshAmdDriver();
    if (!useAmdDriver.getState().driver) return;
    await checkAmdNewest();
    let told: string[] = [];
    try { told = JSON.parse(localStorage.getItem(TOLD_KEY) ?? "[]"); } catch { /* fresh */ }
    const version = newerToTell(useAmdDriver.getState().newest, told);
    if (!version) return;
    localStorage.setItem(TOLD_KEY, JSON.stringify([...told, version].slice(-10)));
    api.log("info", `[core:driver] a newer driver is out (${version}); one quiet notice`);
    notify(t("Graphics driver {version} is out", { version }), "info", "system", false, { silent: true, detail: t("AMD Software installs it. Settings › System") });
  };
  window.setTimeout(() => void look(), 5 * 60_000);
  window.setInterval(() => void look(), 24 * 3600_000);
}

export function amdRows(): DeviceRow[] {
  const { driver, newest, checking, watch } = useAmdDriver.getState();
  if (!driver) return [];
  const words = watchWords(watch, Date.now() / 1000) ?? newestWords(newest, checking); // Core 4.0.0 (tour 22): follows AMD Software
  const installed = [driver.driverVersion && t("Driver {version}", { version: driver.driverVersion }), driver.date].filter(Boolean).join(" · ");
  return [
    { kind: "group", label: t("Graphics card") },
    { kind: "button", id: "core-amd-driver", label: driver.name, value: driver.version ?? driver.driverVersion ?? undefined,
      detail: installed || undefined, description: t("The driver installed now for your graphics card."), run: () => void checkAmdNewest() },
    { kind: "button", id: "core-amd-update", label: t("Check for driver updates"), value: t(words.value), detail: t(words.detail),
      description: t("Core looks on AMD's own page for this card. It says up to date only when AMD's page says so."), run: () => void checkAmdNewest() },
    ...(driver.software ? [{ kind: "button", id: "core-amd-software", label: t("AMD Software"),
      detail: t("Opens it. It installs new drivers itself"), run: openAmdSoftware } satisfies DeviceRow] : []),
  ];
}
