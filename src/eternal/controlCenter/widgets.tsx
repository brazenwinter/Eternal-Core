// Core's widgets on Aster's Control Center: the card each draws on the page of widgets and the page each
// opens to. ControlCenterWidgets.tsx hands any Core id here with one hook in each of its two switches.
import { useIsPresent } from "motion/react";
import type { ReactNode } from "react";
import { t } from "../../i18n";
import { useInput } from "../../input";
import { useHints } from "../../components/Hints";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { AchievementsWidget } from "../achievements/AchievementsWidget";
import { ClubWidget } from "../club/ClubWidget";
import { openClubTab } from "../club/open";
import { openAchievementsPage } from "../achievements/open";
import { SoundPage, SoundPreview } from "./audio";
import { CORE_WIDGET_TITLES, type CoreWidgetId } from "./ids";
import { JarvisPage, JarvisPreview } from "./jarvis";
import { PerformancePage, PerformancePreview } from "./performance";
import { ToolsPage, ToolsPreview } from "./tools";
import { EntitiesPage, EntitiesPreview } from "./entities"; // Core 2.0.0: Home Assistant entities
import { MediaPreview, openMedia } from "./media";
import { ControlWidgetPreview } from "../control/ControlWidget"; // Core 2.0.0
import { ControlExtended } from "../control/Extended"; // Core 2.3.0
import { AchievementsExtended } from "../achievements/AchievementsExtended"; // Core 2.3.0
import { openControlPage } from "../control/open";
import { useEffect } from "react";
import { useCoreMarks } from "../shell/marks";
import { SlotCard } from "./slot"; // Core 2.1.0
import { ScreensPage, ScreensPreview } from "../screens/ScreensWidget"; // Core 3.3.0 (R3, Tour32Screens)
import { PlayerExtended } from "./player"; // Core 2.1.0
import "./core-control-center.css";

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;

export function CoreWidgetPreview({ id, active, priority, expand, leave, device }: {
  id: CoreWidgetId; active: boolean; priority: number; expand: () => void; leave: Leave; device: QuickDevice;
}) {
  switch (id) {
    case "performance": return <PerformancePreview active={active} priority={priority} expand={expand} />;
    case "sound": return <SoundPreview device={device} active={active} priority={priority} expand={expand} />;
    case "jarvis": return <JarvisPreview leave={leave} active={active} priority={priority} />;
    case "tools": return <ToolsPreview leave={leave} />;
    case "club": return <ClubWidget card active={active} expand={() => leave(() => openClubTab(), false, true)} />;
    case "achievements": return <AchievementsWidget active={active} expand={() => leave(openAchievementsPage, false, true)} />;
    case "media": return <MediaPreview active={active} leave={leave} priority={priority} />;
    case "control": return <ControlWidgetPreview active={active} priority={priority} leave={leave} />;
    case "entities": return <EntitiesPreview active={active} priority={priority} expand={expand} />;
    case "screens": return <ScreensPreview active={active} expand={expand} />;
  }
}

/** Club and Achievements open to their own widget, full size; A there goes on to the Club tab or the Achievements page. */
function WidgetSheet({ id, back, priority, children }: { id: CoreWidgetId; back: () => void; priority: number; children: ReactNode }) {
  const present = useIsPresent();
  useInput((action) => action === "b" ? back() : action === "home" ? false : "silent", priority, present);
  useHints([["b", "Back"], ["home", "Close"]], priority, present);
  return <section className="cc-widget-page core-widget-sheet" aria-label={t(CORE_WIDGET_TITLES[id])}>
    <div className="cc-widget-heading"><h2>{t(CORE_WIDGET_TITLES[id])}</h2></div>
    {children}
  </section>;
}

export function CoreWidgetPage({ id, back, leave, device, priority, extended }: {
  id: CoreWidgetId; back: () => void; leave: Leave; device: QuickDevice; priority: number;
  /** Core 2.0.0, Start's extended view: Media and Core Control grow their card instead of leaving for their page. */
  extended?: boolean;
}) {
  // 2.3.0 (T22CoreControl): Core Control's extended view is its own view, not the card made bigger.
  if (extended && id === "control") return <ControlExtended back={back} priority={priority} leave={leave} />;
  if (extended && id === "media") return <div className="core-cc-extended-preview">
    <div className="cc-widget-heading"><h2>{t(CORE_WIDGET_TITLES[id])}</h2></div>
    <MediaPreview active opens leave={leave} priority={priority} />
  </div>;
  switch (id) {
    case "performance": return <PerformancePage back={back} priority={priority} />;
    case "sound": return <SoundPage device={device} back={back} priority={priority} />;
    case "jarvis": return <JarvisPage back={back} leave={leave} priority={priority} />;
    case "tools": return <ToolsPage back={back} leave={leave} priority={priority} />;
    case "club": return <WidgetSheet id={id} back={back} priority={priority}><ClubWidget active expand={() => leave(() => openClubTab(), false, true)} /></WidgetSheet>;
    case "achievements": return extended ? <AchievementsExtended back={back} leave={leave} priority={priority} /> // 2.3.0: a real extended view
      : <WidgetSheet id={id} back={back} priority={priority}><AchievementsWidget active expand={() => leave(openAchievementsPage, false, true)} /></WidgetSheet>;
    case "media": return <MediaOpener back={back} leave={leave} />;
    case "control": return <ControlOpener back={back} leave={leave} />;
    case "entities": return <EntitiesPage back={back} priority={priority} />;
    case "screens": return <ScreensPage back={back} leave={leave} priority={priority} />;
  }
}

/** The Media card's page is the Media page itself (hold Start). */
function MediaOpener({ back, leave }: { back: () => void; leave: Leave }) {
  useEffect(() => { openMedia(leave); back(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Core 2.0.0: the Core Control card's page is full Core Control (hold Start, or A on the card with one widget). */
function ControlOpener({ back, leave }: { back: () => void; leave: Leave }) {
  useEffect(() => { leave(() => openControlPage(), false, true); back(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** Core 2.1.0: the game slot's card, Quick Resume or Now Playing (slot.tsx); Aster's widget in Aster mode. */
export function CoreSlotPreview({ active, priority, leave, onPaged, children }: {
  active: boolean; priority: number; leave: Leave; onPaged: (paged: boolean) => void; children: ReactNode;
}) {
  const core = useCoreMarks();
  return core ? <SlotCard active={active} priority={priority} leave={leave} onPaged={onPaged} /> : <>{children}</>;
}

/** Core 2.1.0: Start on the Player opens its extended view (player.tsx); its page stays Aster's library (hold Start: Music). */
export function CorePlayerPage({ extended, back, leave, device, priority, children }: {
  extended?: boolean; back: () => void; leave: Leave; device: QuickDevice; priority: number; children: ReactNode;
}) {
  const core = useCoreMarks();
  return core && extended ? <PlayerExtended back={back} leave={leave} device={device} priority={priority} /> : <>{children}</>;
}
