import type { Catalog } from "../i18n";
import { activityPanelStrings } from "./activity-panel";
import { asterUpdateStrings } from "./aster-update";
import { batchStrings } from "./background-batches";
import { controlCenterStrings } from "./control-center";
import { controllerBatteryStrings } from "./controller-batteries";
import { coreStrings } from "./core"; // Core: Core's words in Aster's files, in every language file
import { creditsStrings } from "./credits";
import { de } from "./de";
import { desktopStrings } from "./desktop-controls";
import { deviceStrings } from "./devices";
import { discordStrings } from "./discord";
import { emulationSetupStrings } from "./emulation-setup";
import { emulatorStrings } from "./emulator";
import { es } from "./es";
import { fr } from "./fr";
import { gameCustomizationStrings } from "./game-customization";
import { it } from "./it";
import { libraryViewStrings } from "./library-view";
import { musicWelcomeStrings } from "./music-welcome";
import { nativeEmulatorStrings } from "./native-emulator";
import { nativeSettingHelpStrings } from "./native-setting-help";
import { navigationStrings } from "./navigation-menu";
import { networkStrings } from "./network";
import { ru } from "./ru";
import { serviceStrings } from "./services";
import { settingsHelpStrings } from "./settings-help";
import { setupExtrasStrings } from "./setup-extras";
import { steamDialogStrings } from "./steam-dialog";
import { steamDownloadsStrings } from "./steam-downloads";
import { stremioSettingsStrings } from "./stremio-settings";
import { tonightStrings } from "./tonight";
import { windowsUpdateStrings } from "./windows-update";

const nativeSettingHelp = Object.fromEntries(["it", "fr", "de", "es", "ru"].map((id, index) =>
  [id, Object.fromEntries(Object.entries(nativeSettingHelpStrings).map(([key, values]) => [key, values[index]]))]));

/** The first table that has a phrase wins: some phrases are in more than one, not always with the same words. */
const tables = [deviceStrings, tonightStrings, steamDialogStrings, steamDownloadsStrings, controllerBatteryStrings,
  activityPanelStrings, navigationStrings, windowsUpdateStrings, networkStrings, asterUpdateStrings, creditsStrings,
  libraryViewStrings, stremioSettingsStrings, settingsHelpStrings, batchStrings, desktopStrings, discordStrings,
  emulationSetupStrings, emulatorStrings, serviceStrings, setupExtrasStrings, controlCenterStrings,
  gameCustomizationStrings, musicWelcomeStrings, nativeEmulatorStrings, nativeSettingHelp, coreStrings,
  { de, es, fr, it, ru }] as Record<string, Catalog | undefined>[];

/** One of the five languages written in this folder, all its tables in one. Only the build and the tests read it
 *  (vite-languages.ts): importing it in the interface would bring the five languages back into every window. */
export function builtInCatalog(id: string): Catalog {
  const catalog: Catalog = {};
  for (const table of tables) {
    for (const [key, text] of Object.entries(table[id] ?? {})) if (text != null) catalog[key] ??= text;
  }
  return catalog;
}
