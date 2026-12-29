// Core's Settings prompts and the data its rows show (Settings.tsx renders this once, beside Aster's
// own flows). Secrets go straight to Windows' Credential Manager through the plugin; Core never shows
// or reads them back, only whether they're set.
import { AdultWhichGames } from "./adult/WhichGames"; // Core 3.5.0
import { ADULT_WHICH_FLOW } from "./adult/settingsRows";
import { SERIES_FLOW, SeriesPage } from "./newgames/Series";
import { useEffect } from "react";
import { errorText, t } from "../i18n";
import { toast } from "../store";
import { TextPrompt } from "../components/TextPrompt";
import { refreshCoreSecrets, saveCoreSecret, type CoreSecret } from "./coreApi";
import { refreshRommPlatforms } from "./romm";
import { loadLiveTv } from "./livetv/liveTvData";
import { eternalSettings, setEternal } from "./settings";
import { refreshClub } from "./club/data";
import { pairDevice, refreshVibepollo } from "./streaming/vibepollo";

import { CoreDeviceFlow } from "./devices/controllers";
import { LibraryTabsManager } from "./libraryTabs";
import { CoreEmulatorFlow, applyEmulatorShortcuts, refreshFoundEmulators } from "./emulation/emulators";
import { refreshReadiness } from "./emulation/readiness"; // Core 3.1.0 (emulation item 4)
import { CoreSourceFlow, refreshSources } from "./emulation/sources";
import { SystemFlow } from "./system/SystemFlows"; // Core 1.4.0
import { refreshBackups } from "./system/backup";
import { checkHealth, useHealth } from "./system/health";
import { refreshHaStatus } from "./system/homeAssistant";
import { refreshMcpStatus } from "./mcp/rows"; // Core 1.4.0 (Eternal): Settings › MCP
import { CaptureFolderFlow } from "./media/settingsRows";
import { LiveTvFlow, isLiveTvFlow } from "./livetv/providers"; // Core 2.0.0
import { LgtvAddressFlow } from "./motion/lgtvFlow"; // Core 2.0.0
import { PreferredSourcesManager } from "./streams/PreferredSources"; // Core 2.0.0: Settings › Stremio › Preferred source
import { STEAMGRID_FLOW, SteamGridKeyFlow } from "./game/steamGridKey"; // Core 2.5.0
import { PAIR_FLOW, PairFlow } from "./saves/rows"; // Core 3.1.0: RomM pairing by code
import { refreshSaves } from "./saves/api"; // Core 3.1.0
import { EmulatorVersions, VERSIONS_FLOW } from "./emulation/emulatorVersions"; // Core 3.1.0 (board M31Updates)
import { MicsPage } from "./system/MicsPage"; // Core 3.2.0 (board M32Mics)
import { MICS_FLOW } from "./system/micRows";
import { AnimatePresence } from "motion/react";
import { LIGHTS_FLOW, LightsPage } from "./lights/LightsPage"; // Core 3.2.0: Settings › Home Assistant › Lights that follow the game
import { SIMKL_FLOW, SimklFlow } from "./streams/SimklSheet"; // Core 3.4.0
import { refreshSimkl } from "./streams/simkl"; // Core 3.4.0
import { FOUR_K_FLOW, FourKGamesPage } from "./perf/FourKGamesPage"; // Core 3.4.0 (board M34FourKGames)

export const CORE_FLOWS = ["core:itad-key", "core:ggdeals-key", "core:romm-url", "core:romm-username", "core:romm-password", "core:club-name",
  "core:livetv-playlist", "core:livetv-guide",
  "core:vibepollo-username", "core:vibepollo-password", "core:vibepollo-pin"] as const; // 1.4.0: Settings › Streaming
type CoreFlow = typeof CORE_FLOWS[number];

const SECRET_OF: Partial<Record<CoreFlow, CoreSecret>> = {
  "core:itad-key": "itad-key", "core:ggdeals-key": "ggdeals-key", "core:romm-username": "romm-username", "core:romm-password": "romm-password",
  "core:livetv-playlist": "livetv-playlist", "core:livetv-guide": "livetv-guide",
  "core:vibepollo-username": "vibepollo-username", "core:vibepollo-password": "vibepollo-password",
};

export function CoreSettings({ category, flow, active, onClose }: { category: string; flow: string | null; active: boolean; onClose: () => void }) {
  useEffect(() => { if (active) void refreshCoreSecrets(); }, [active]);
  useEffect(() => { if (active && category === "cinema") void refreshCoreSecrets(); }, [active, category]);
  useEffect(() => { if (active && category === "cinema") void refreshSimkl(); }, [active, category]); // Core 3.4.0: Simkl's row
  useEffect(() => { if (active && category === "emulation") void refreshCoreSecrets().then(refreshRommPlatforms); }, [active, category]);
  useEffect(() => { // Core 1.4.0: emulators found on this PC, the shortcuts' state, My sources
    if (active && category === "emulation") { void refreshFoundEmulators(); void applyEmulatorShortcuts(false); void refreshSources(); void refreshReadiness(); }
  }, [active, category]);
  useEffect(() => { if (active && category === "emulation") void refreshSaves(); }, [active, category]); // Core 3.1.0: saves, versions, PS2 card
  useEffect(() => { // Core 1.4.0: System's Health and Backup rows, the Home Assistant page
    if (active && category === "system") { void refreshBackups(); if (!useHealth.getState().checkedAt) void checkHealth(); }
    if (active && category === "homeAssistant") { void refreshCoreSecrets(); void refreshHaStatus(); }
  }, [active, category]);
  useEffect(() => { if (active && category === "mcp") void refreshMcpStatus(); }, [active, category]); // Core 1.4.0 (Eternal): Settings › MCP
  // Every hook above this line: the flows below return early.
  if (flow?.startsWith("core:devices:")) return <CoreDeviceFlow flow={flow} onClose={onClose} />;
  if (flow === "core:library-tabs") return <LibraryTabsManager onClose={onClose} />; // 1.4.0
  if (flow === ADULT_WHICH_FLOW) return <AdultWhichGames onClose={onClose} />; // Core 3.5.0 (drawing 61): Which games
  if (flow === SERIES_FLOW) return <SeriesPage onClose={onClose} />; // Core 3.4.0 (board M33Series)
  if (flow === STEAMGRID_FLOW) return <SteamGridKeyFlow onClose={onClose} />; // Core 2.5.0: Box art's SteamGridDB key
  if (flow === VERSIONS_FLOW) return <EmulatorVersions onClose={onClose} />; // Core 3.1.0: emulator versions you can take back
  if (flow === PAIR_FLOW) return <PairFlow onClose={onClose} />; // Core 3.1.0: the 8 digits from RomM's page
  if (flow === MICS_FLOW) return <MicsPage onClose={onClose} />; // Core 3.2.0: Settings › Audio › Microphones
  if (flow?.startsWith("core:emulation:")) return <><CoreSourceFlow flow={flow} onClose={onClose} /><CoreEmulatorFlow flow={flow} onClose={onClose} /></>;
  if (flow === LIGHTS_FLOW) return <AnimatePresence><LightsPage key="lights" onClose={onClose} /></AnimatePresence>; // Core 3.2.0 (board M32Lights)
  if (flow?.startsWith("core:sys:") || flow?.startsWith("core:ha-")) return <SystemFlow flow={flow} onClose={onClose} />;
  if (flow === "core:media:folder") return <CaptureFolderFlow onClose={onClose} />; // Core 1.4.0
  if (flow === FOUR_K_FLOW) return <FourKGamesPage onClose={onClose} />; // Core 3.4.0: 4K 120, the games you play most
  if (flow && isLiveTvFlow(flow)) return <LiveTvFlow flow={flow} onClose={onClose} />; // Core 2.0.0: Live TV's providers
  if (flow === "core:lgtv-address") return <LgtvAddressFlow onClose={onClose} />; // Core 2.0.0: Settings › Video › LG TV
  if (flow === "core:stremio-sources") return <PreferredSourcesManager onClose={onClose} />; // Core 2.0.0
  if (flow === SIMKL_FLOW) return <SimklFlow onClose={onClose} />; // Core 3.4.0: Settings › Stremio › Simkl
  if (!flow || !(CORE_FLOWS as readonly string[]).includes(flow)) return null;
  const current = flow as CoreFlow;
  const secret = SECRET_OF[current];
  const titles: Record<CoreFlow, [string, string]> = {
    "core:itad-key": [t("IsThereAnyDeal API key"), t("The key you already have. It's kept in Windows' Credential Manager. Leave it empty to remove it.")],
    "core:ggdeals-key": [t("gg.deals API key"), t("A free key from gg.deals, on its API page once you're signed in there. It's kept in Windows' Credential Manager. Leave it empty to remove it.")],
    "core:romm-url": [t("RomM address"), t("Your RomM server, for example http://serverv3:8080")],
    "core:romm-username": [t("RomM username"), t("Kept in Windows' Credential Manager.")],
    "core:romm-password": [t("RomM password"), t("Kept in Windows' Credential Manager. Leave it empty to remove it.")],
    "core:club-name": [t("Your club name"), t("Your name in the Retro Games Club, as its leaderboard shows it. Leave it empty to remove it.")],

    "core:livetv-playlist": [t("Channel list"), t("Your provider's M3U address. It's kept in Windows' Credential Manager and never shown again. Leave it empty to remove it.")],
    "core:livetv-guide": [t("TV guide"), t("Your provider's XMLTV address. It's kept in Windows' Credential Manager and never shown again. Leave it empty to remove it.")],
    "core:vibepollo-username": [t("Vibepollo username"), t("The one you sign in to Vibepollo's own page with. Kept in Windows' Credential Manager.")],
    "core:vibepollo-password": [t("Vibepollo password"), t("Kept in Windows' Credential Manager and only sent to Vibepollo's page on this PC. Leave it empty to remove it.")],
    "core:vibepollo-pin": [t("Pair a device"), t("The four digits Moonlight shows on the other screen.")],
  };
  const [title, hint] = titles[current];
  const done = async (value: string | null) => {
    if (value === null) return onClose();
    try {
      if (secret) await saveCoreSecret(secret, value);
      else if (current === "core:vibepollo-pin") { onClose(); void pairDevice(value); return; }
      else if (current === "core:club-name") { await setEternal({ clubName: value.trim().slice(0, 64) }); void refreshClub(); }
      else await setEternal({ rommUrl: value });
      if (current.startsWith("core:romm")) void refreshRommPlatforms();
      if (current.startsWith("core:livetv")) void loadLiveTv(true);
      if (current.startsWith("core:vibepollo")) void refreshVibepollo();
    } catch (error) {
      toast(errorText(error), "warn");
    }
    onClose();
  };
  return <TextPrompt title={title} hint={hint} initial={current === "core:romm-url" ? eternalSettings().rommUrl : current === "core:club-name" ? eternalSettings().clubName : ""}
    masked={current === "core:itad-key" || current === "core:ggdeals-key" || current === "core:romm-password" || current === "core:vibepollo-password"} onDone={(value) => void done(value)} />;
}
