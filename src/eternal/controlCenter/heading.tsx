// Core's additions to a widget card's header (1.4.0, T14ControlCenter), mounted by one hook in QuickMenu.tsx:
// Quick settings gets Show all › (it was a button under the tiles), Notifications a crimson count pill
// beside its title. Aster mode keeps Aster's own cards.
import { t } from "../../i18n";
import { useNotifications } from "../../notifications";
import type { WidgetId } from "../../types";
import { useCoreMarks } from "../shell/marks";
import { MediaHeading } from "./media";
import { JarvisHeading } from "./jarvis";
import { useNowPlayingGame } from "./nowPlaying";
import { useStore } from "../../store";
import { LEVELS, useFps, useOverlayLook } from "../perf/state";
import { useControlHeading } from "../control/ControlWidget"; // Core 3.2.0

/** Core 3.2.0 (board Tour31Widgets): "Profile: Default" beside Core Control's title, from the widget. */
function ControlHeading() {
  const profile = useControlHeading((state) => state.profile);
  return profile ? <span className="core-card-heading-when">{t("Profile: {name}", { name: profile })}</span> : null;
}

const CHEVRON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;

function NoticeCount() {
  const today = new Date().toDateString();
  const count = useNotifications((state) => state.history.filter((notice) => new Date(notice.at).toDateString() === today).length);
  if (!count) return null;
  return <>
    <span className="core-count-pill" role="status" aria-label={t("{n} today", { n: count })}>{count > 99 ? "99+" : count}</span>
    <span className="core-card-heading-when">{t("Today")}</span>
  </>;
}

export function CoreCardHeading({ id, showAll }: { id: WidgetId; showAll: () => void }) {
  const core = useCoreMarks();
  if (!core) return null;
  if (id === "notifications") return <NoticeCount />;
  if (id === "media") return <MediaHeading />;
  if (id === "performance") return <PerformanceHeading />;
  if (id === "jarvis") return <JarvisHeading />; // 2.4.0: "Home is answering" beside the one title
  if (id === "control") return <ControlHeading />; // 3.2.0 (board Tour31Widgets): the profile in use
  if (id === "audio") return <span className="core-card-heading-extra">
    <button type="button" className="core-card-show-all" data-cc-widget-control="quick:all" onClick={showAll}>{t("Show all")}{CHEVRON}</button>
  </span>;
  return null;
}

/** "Persona 3 Reload · 118 fps" beside Performance while a game runs (2.0.0, T15Perf), and the card's pages:
 *  one dot for each overlay level, the right stick's. */
function PerformanceHeading() {
  const game = useNowPlayingGame();
  const { reading } = useFps(!!game);
  const look = useOverlayLook();
  const started = useStore((state) => game ? state.running.find((entry) => entry.id === game.id)?.startedAt : undefined);
  const minutes = started ? Math.max(0, Math.floor((Date.now() / 1000 - started) / 60)) : 0;
  const time = minutes >= 60 ? t("{h} h {m} min", { h: Math.floor(minutes / 60), m: minutes % 60 }) : t("{m} min", { m: minutes });
  const line = game ? `${game.name} · ${reading ? t("{n} fps", { n: Math.round(reading.fps) }) : time}` : "";
  return <>
    {line && <span className="core-card-heading-when core-perf-heading">{line}</span>}
    <span className="core-perf-dots" aria-hidden="true">{LEVELS.map((level) => <i key={level} className={level === look.level ? "is-on" : ""} />)}</span>
  </>;
}
