// The shell's rows in Settings › General: Show tab names (Orbit) and Aster mode.
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";

type ToggleRow = { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void };

/** After Aster's "Manage tabs". */
export function shellTabRows(): ToggleRow[] {
  return [{ kind: "toggle", id: "core-tab-names", label: t("Show tab names"),
    detail: t("In Orbit, the Library and Emulation, every tab shows its name. Off, only the tab you're on does; the rest are icons."),
    value: eternalSettings().showTabNames, set: (showTabNames) => void setEternal({ showTabNames }) },
  // Core 4.0.0 (drawing 44, version 1): Apps left Orbit when YouTube got its own page; this puts it back.
  { kind: "toggle", id: "core-apps-in-orbit", label: t("Apps in Orbit"),
    detail: t("Off, Apps opens from Search (Y, then \"apps\"), from Jarvis, or from an app you pinned on Home. Everything in it keeps its place."),
    value: eternalSettings().appsInOrbit === true, set: (appsInOrbit) => void setEternal({ appsInOrbit }) }];
}

/** Before Core's own display rows (OLED black, starfield). */
export function shellLookRows(): ToggleRow[] {
  return [{ kind: "toggle", id: "core-aster-mode", label: t("Aster mode"),
    detail: t("Aster's own logo, animations and look instead of Core's."),
    value: eternalSettings().asterMode, set: (asterMode) => void setEternal({ asterMode }) },
  // 2.0.0: notices are part of Activities, dropping out of the header from the clock; off, Aster's corner banners.
  { kind: "toggle", id: "core-notices-clock", label: t("Notices from the clock"),
    detail: t("A new notice drops out of the top bar under the clock, as part of Activities. Off: banners in the corner chosen for notifications."),
    value: eternalSettings().noticesFromClock, set: (noticesFromClock) => void setEternal({ noticesFromClock }) }];
}
