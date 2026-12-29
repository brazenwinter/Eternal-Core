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
import { newestWords, type AmdNewest } from "./amdRules";

export type AmdDriver = { name: string; version: string | null; driverVersion: string | null; software: boolean; date?: string | null };
export const useAmdDriver = create<{ driver: AmdDriver | null; read: boolean; newest: AmdNewest | null; checking: boolean }>(() =>
  ({ driver: null, read: false, newest: null, checking: false }));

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
  void core("amd_software_open").catch((error) => toast(errorText(error), "warn"));
}

export function amdRows(): DeviceRow[] {
  const { driver, newest, checking } = useAmdDriver.getState();
  if (!driver) return [];
  const words = newestWords(newest, checking);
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
