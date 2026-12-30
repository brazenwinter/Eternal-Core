// Core's own screens, mounted by one hook in src/App.tsx (marked `Core:`): the tabs Core adds to Orbit
// (src/eternal/tabs.ts) and the pages Core opens over any tab (Achievements, and Buy over a store game's page).
import { DiscPicker } from "./emulation/discs"; // Core 3.1.0 (board M31Disc)
import { PlayBlockedSheet } from "./emulation/readiness"; // Core 3.1.0 (board M31Ready)
import { lazy, memo, Suspense, type ComponentType, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { useAchievementsPage } from "./achievements/open";
import { useStore } from "../store";
import { CoreBuy } from "./storefront/BuySheet";
import { CoreMotionLayer } from "./motion";
import { CoreGamePages } from "./game/pages";
import { useMediaPage, openMediaPage } from "./media/open";
import { CaptureToast } from "./media/CaptureToast";
import { ForgeLayer } from "./forge/ForgeLayer"; // Core 2.0.0; 3.4.0: the page itself loads when opened
import { useControlPage } from "./control/open"; // Core 2.0.0
import { useActivitiesPage } from "./activities/open";
import { PipBigInput } from "./media/PipBigInput"; // Core 2.1.0: picture in picture's big view over Core
import { controlOwnsInput, forgeOwnsInput, type OverPageState } from "./shell/overPage"; // Core 2.2.0
import { useCoreOverPage } from "./shell/overPageHook"; // Core 2.2.0
import { PowerAsk } from "./resume/powerGuard"; // Core 2.2.0: a restart or power off with a game suspended
import { RestoreSheet } from "./system/RestoreSheet"; // Core 2.4.0: blank settings next to a good copy ask to restore
import { DownloadsCheckLayer } from "./downloads/layer"; // Core 2.4.0: the Downloads check
import { useQuickResumePage } from "./resume/open"; // Core 2.4.0
import { MicLayer } from "./system/MicLayer"; // Core 2.5.0: the "Mic muted" pill and the controller's mic
import { useFrozenGamePage } from "./control/overGame"; // Core 2.5.0: Core Control and Forge freeze the game page under them
import { useStoreRoute } from "./storefront/storeRoute"; // Core 2.5.0: the one Store, Core's own route
import { LegacyLeftovers } from "./forge/LegacyLeftovers"; // Core 3.0.0 (R3): pick the game for Forge Legacy's leftovers
import { UninstallAsk } from "./game/uninstallAsk"; // Core 3.1.0 (L2): hold A to uninstall a Steam game, no Steam pop-up
import { AdultVeil } from "./adult/Covered"; // Core 3.5.0
import { SavesSheet } from "./saves/SavesSheet"; // Core 3.1.0: save questions and the RomM pairing offer
import { SaveScreens } from "./saves/SaveScreens"; // Core 3.1.0: the signed-off save screens (M31Saves, M31Travel, M31TwoSaves, M31Handhelds, M31Pair)
import { ReplyPanel } from "./party/ReplyViews"; // Core 3.2.0 (M32Reply)
import { PartyBack } from "./party/PartyBack"; // Core 3.2.0 (M32Party)
import { SendToPhoneLayer } from "./phone/SendToPhone"; // Core 3.2.0 (M32Phone)
import { DirectLayer } from "./devices/DirectPages"; // Core 3.3.0 (T25SteamSignIn)
import { InstallSheet } from "./devices/InstallSheet"; // Core 3.3.0 (T25Install)
import { StoreSavesPage } from "./saves/StoreSaves"; // Core 3.3.0 (T25CloudSave)
import { MoveFromEmuDeck } from "./emulation/MoveFromEmuDeck"; // Core 3.2.0 (tour E5, board Tour31Cores)
import { DockFeed } from "./screens/dock/DockFeed"; // Core 3.3.0 (S3, Tour32Dock)
import { YouTubeSheet } from "./youtube/YouTubeSheet"; // Core 4.0.0 (M35Skip): X on Core's YouTube page

type Host = ComponentType<{ selected: boolean; keepAlive?: boolean; children: (selected: boolean, setWaiting: (waiting: boolean) => void) => ReactNode }>;
import { RoomLayer } from "./screens/room/RoomLayer"; // Core 4.0.0 (room slice)

const ClubTab = lazy(() => import("./club/ClubTab").then((module) => ({ default: memo(module.ClubTab) }) /* 3.3.0 (tour Motion): memo, kept alive */));
const MediaPage = lazy(() => import("./media/MediaPage").then((module) => ({ default: module.MediaPage })));
const ActivitiesPage = lazy(() => import("./activities/ActivitiesPage").then((module) => ({ default: module.ActivitiesPage }))); // 2.0.0: hold R3
const AchievementsPage = lazy(() => import("./achievements/AchievementsPage").then((module) => ({ default: module.AchievementsPage })));
const ControlPage = lazy(() => import("./control/ControlPage").then((module) => ({ default: module.ControlPage }))); // Core 2.0.0
const QuickResumePage = lazy(() => import("./resume/QuickResumePage").then((module) => ({ default: module.QuickResumePage }))); // Core 2.4.0
const StoreTab = lazy(() => import("./storefront/StoreTab").then((module) => ({ default: memo(module.StoreTab) }))); // Core 2.5.0
const YouTubePage = lazy(() => import("./youtube/YouTubePage").then((module) => ({ default: module.YouTubePage }))); // Core 4.0.0 (drawing 43)

/** `Host` is App's own view wrapper (OnDemandView), so Core's tabs fade in and out like Aster's. */
/** `covered`: something sits over every page (the Control Center, a game's menu, full-screen music, YouTube). Forge
 *  and Core Control own the controller whenever nothing covers them, over a game's page too (2.2.0). */
export function CoreViews({ view, active, covered = !active, Host }: { view: string; active: boolean; covered?: boolean; Host: Host }) {
  const achievements = useAchievementsPage((state) => state.open);
  const media = useMediaPage((state) => state.open); // Core 1.4.0
  const control = useControlPage((state) => state.open); // Core 2.0.0: Core Control
  const activities = useActivitiesPage((state) => state.open); // Core 2.0.0
  const quickResume = useQuickResumePage((state) => state.open); // Core 2.4.0
  const over = useCoreOverPage(); // Core 2.2.0
  useStoreRoute(); // Core 2.5.0: Steam Store, Xbox Store and Game Pass land on the Store
  const details = useStore((state) => !!state.detailsId);
  const owner: OverPageState = { details, forge: over.forge, control: over.control, covered, otherPage: achievements || media || activities };
  useFrozenGamePage(details && (control || over.forge), over.forge ? "Forge" : "Core Control"); // Core 2.5.0
  // Buy opens over a game's page too, so it doesn't wait for the tab to be in front; only menus and overlays pause it.
  const buyActive = useStore((state) => !state.overlay && !state.gameMenu);
  return <>
    <Host keepAlive selected={view === "club"}>{(selected) => <ClubTab active={active && selected && !achievements} />}</Host>
    <Host keepAlive selected={view === "store"}>{(selected) => <Suspense fallback={null}><StoreTab active={active && selected && !achievements} /></Suspense>}</Host>{/* 2.5.0: the one Store (storefront/) */}
    <Host keepAlive selected={view === "youtube"}>{(selected) => <Suspense fallback={null}><YouTubePage active={active && selected && !achievements} /></Suspense>}</Host>{/* 4.0.0: Core's own YouTube page (youtube/) */}
    <CoreGamePages />{/* 1.4.0: Game settings and DLC, from a game's Options (under Buy, which opens over them) */}
    <CoreBuy active={buyActive} />
    <CoreMotionLayer active={active} />{/* 1.4.0: sleep, Warp's close, the screensaver, Canon Events (motion/) */}
    <Suspense fallback={null}>
      <AnimatePresence>{achievements && <AchievementsPage key="core-achievements" active={active} />}</AnimatePresence>
      <AnimatePresence>{control && <ControlPage key="core-control" active={controlOwnsInput(owner)} />}</AnimatePresence>
      <AnimatePresence>{media && <MediaPage key="core-media" active={active && !achievements && !activities} />}</AnimatePresence>
      <AnimatePresence>{activities && <ActivitiesPage key="core-activities" active={active} />}</AnimatePresence>
      <AnimatePresence>{quickResume && <QuickResumePage key="core-quick-resume" active={active && !activities} />}</AnimatePresence>
    </Suspense>
    <CaptureToast interactive onOpen={(path) => openMediaPage(path)} />
    <ForgeLayer active={forgeOwnsInput(owner)} />{/* 2.0.0: a game's Forge page (forge/) */}
    <PipBigInput />{/* 2.1.0: the big view's buttons while Core is in front (media/) */}
    <PowerAsk />{/* 2.2.0: asks before a restart or power off while a game is suspended (resume/) */}
    <RestoreSheet />{/* 2.4.0: "Your settings were reset" instead of first-run Setup (system/) */}
    <DownloadsCheckLayer />{/* 2.4.0: Settings › Gaming Mode › Steam, or X › Check why on a Steam row (downloads/) */}
    <MicLayer />{/* 2.5.0: "Mic muted" under the clock; tells Rust the controller's mic setting (system/) */}
    {/* 3.2.0 (P1): the music player moved to the top bar (music/chip/PlayerChip.tsx, mounted in TopBar.tsx). */}
    <LegacyLeftovers />{/* 3.0.0: Forge Legacy's games Core couldn't match, one sheet to pick each (forge/) */}
    <UninstallAsk />{/* 3.1.0: Core's own confirm before Steam uninstalls a game in the background (game/) */}
    <AdultVeil />{/* 3.5.0 (drawing 61): a covered game's page stays veiled until he says to show it (adult/) */}
    <SavesSheet />{/* 3.1.0: which save to keep, the first sync of a game, forgetting RomM's password (saves/) */}
    <PlayBlockedSheet />{/* 3.1.0: why a file won't start, and Try anyway (emulation/readiness.tsx, board M31Ready) */}
    <DiscPicker />{/* 3.1.0: the discs of the game you're playing, from Activities or Now Playing (emulation/) */}
    <SaveScreens />{/* 3.1.0: Saves, Handhelds, Connect to RomM, the two-saves question, the save on its way (saves/SaveScreens.tsx) */}
    <ReplyPanel />{/* 3.2.0: a spoken Discord reply in Core, A sends (party/ReplyViews.tsx, board M32Reply) */}
    <PartyBack />{/* 3.2.0: "Friends can hear you" once the voice panel has gone (party/, board M32Party) */}
    <SendToPhoneLayer />{/* 3.2.0: Send to your phone, a QR code and the file over the home Wi-Fi (phone/, board M32Phone) */}
    <InstallSheet />{/* 3.3.0: where a game goes, its size and licence, who downloads it (devices/, board T25Install) */}
    <StoreSavesPage />{/* 3.3.0: a store game's save backups, from its Options (saves/, board T25CloudSave) */}
    <DirectLayer />{/* 3.3.0: direct downloads: Steam's QR sign-in, the word before Ubisoft's, the one game to try (devices/) */}
    <MoveFromEmuDeck />{/* 3.2.0: Move from EmuDeck to Core, each console on Core's own checked copy (emulation/, board Tour31Cores) */}
    <YouTubeSheet />{/* 4.0.0: X on Core's YouTube page, one sheet (youtube/, board M35Skip) */}
    <DockFeed />{/* 3.3.0: the dock on the monitor under the TV, only while the monitor is there (screens/dock/, board Tour32Dock) */}
    <RoomLayer />{/* 4.0.0 (room slice): follow, set-up, dark for films, evening brightness, night mode, sleep after downloads */}
  </>;
}
