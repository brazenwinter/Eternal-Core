// Core's own screens, mounted by one hook in src/App.tsx (marked `Core:`): the tabs Core adds to Orbit
// (src/eternal/tabs.ts) and the pages Core opens over any tab (Achievements, and Buy over a store game's page).
import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { useAchievementsPage } from "./achievements/open";
import { useStore } from "../store";
import { CoreBuy } from "./storefront/BuySheet";
import { CoreMotionLayer } from "./motion";
import { CoreGamePages } from "./game/pages";
import { useMediaPage, openMediaPage } from "./media/open";
import { CaptureToast } from "./media/CaptureToast";
import { ForgeLayer } from "./forge/ForgePage"; // Core 2.0.0
import { useControlPage } from "./control/open"; // Core 2.0.0
import { useActivitiesPage } from "./activities/open";
import { PipBigInput } from "./media/PipBigInput"; // Core 2.1.0: picture in picture's big view over Core

type Host = ComponentType<{ selected: boolean; keepAlive?: boolean; children: (selected: boolean, setWaiting: (waiting: boolean) => void) => ReactNode }>;

const ClubTab = lazy(() => import("./club/ClubTab").then((module) => ({ default: module.ClubTab })));
const MediaPage = lazy(() => import("./media/MediaPage").then((module) => ({ default: module.MediaPage })));
const ActivitiesPage = lazy(() => import("./activities/ActivitiesPage").then((module) => ({ default: module.ActivitiesPage }))); // 2.0.0: hold R3
const AchievementsPage = lazy(() => import("./achievements/AchievementsPage").then((module) => ({ default: module.AchievementsPage })));
const ControlPage = lazy(() => import("./control/ControlPage").then((module) => ({ default: module.ControlPage }))); // Core 2.0.0

/** `Host` is App's own view wrapper (OnDemandView), so Core's tabs fade in and out like Aster's. */
export function CoreViews({ view, active, Host }: { view: string; active: boolean; Host: Host }) {
  const achievements = useAchievementsPage((state) => state.open);
  const media = useMediaPage((state) => state.open); // Core 1.4.0
  const control = useControlPage((state) => state.open); // Core 2.0.0: Core Control
  const activities = useActivitiesPage((state) => state.open); // Core 2.0.0
  // Buy opens over a game's page too, so it doesn't wait for the tab to be in front; only menus and overlays pause it.
  const buyActive = useStore((state) => !state.overlay && !state.gameMenu);
  return <>
    <Host keepAlive selected={view === "club"}>{(selected) => <ClubTab active={active && selected && !achievements} />}</Host>
    <CoreGamePages />{/* 1.4.0: Game settings and DLC, from a game's Options (under Buy, which opens over them) */}
    <CoreBuy active={buyActive} />
    <CoreMotionLayer active={active} />{/* 1.4.0: sleep, Warp's close, the screensaver, Canon Events (motion/) */}
    <Suspense fallback={null}>
      <AnimatePresence>{achievements && <AchievementsPage key="core-achievements" active={active} />}</AnimatePresence>
      <AnimatePresence>{control && <ControlPage key="core-control" active={active && !achievements && !media && !activities} />}</AnimatePresence>
      <AnimatePresence>{media && <MediaPage key="core-media" active={active && !achievements && !activities} />}</AnimatePresence>
      <AnimatePresence>{activities && <ActivitiesPage key="core-activities" active={active} />}</AnimatePresence>
    </Suspense>
    <CaptureToast interactive onOpen={(path) => openMediaPage(path)} />
    <ForgeLayer active={active} />{/* 2.0.0: a game's Forge page (forge/) */}
    <PipBigInput />{/* 2.1.0: the big view's buttons while Core is in front (media/) */}
  </>;
}
