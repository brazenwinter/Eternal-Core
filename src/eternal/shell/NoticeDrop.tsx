// A new notice drops straight down from under the time and date (Core 2.1.0, Vonn's 2.0.0 tour, board T20Activities):
// 1.4.0's notice card, unchanged (Aster's own banner in the chosen notice theme, components/NoticeToast.tsx), centred on
// the time and date block and just under it. It stays the notice's own time (Settings › Notifications) and folds back up.
// It drops from the same spot on every page Core draws: the top bar's clock, or the Control Center's own clock while the
// Control Center is out (also in its window over a game: it sits in Aster's banner surface, which Toasts moves there). With Activities open, or its page, the
// notice joins the top of that list instead (CoreActivities.tsx). Aster mode and Settings › Notifications › "Notices from
// the clock" off keep Aster's corner banners (components/Toasts.tsx asks coreTakesBanner).
// History: 2.0.0 made the whole top bar glass and hung a 35 rem card from it, right edges only; both are gone.
// 2.4.0 (2.3.0 tour, "Notifications reverted back to poor position", T23Activities): notices are centred on the time and
// date again (2.3.0's right edge undone), 14 px under them; the volume is Core's own slim pill there too, never Aster's
// top-right toast over the time (over a game Aster's overlay keeps it in the corner). With Activities open, the clock
// itself becomes the drop's header (CoreActivities.tsx), and the drop is centred on where it was, kept inside the bar.
// 2.5.0 (2.4.0 tour, "Notifications remain unchanged … should always be directly under time and date not off to the side",
// board T24Activities): Core draws its own narrow card (cover or icon, title, one line), the Activities box's width, its
// right edge on the box's (the clock's right edge plus 22 px), 12 px under the time; Aster's themed banners only in Aster
// mode. Where each one dropped against the clock is logged ("[core:notices] drop at …"). The volume pill hangs from the
// same right edge, in either mode (volume_watch.rs), and is a line in Activities' header while it's open.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api } from "../../api";
import { t } from "../../i18n";
import { noticeText, useNotifications, type Notice, type NoticeTheme } from "../../notifications";
import { coreMarksOn, useCoreMarks } from "./marks";
import { eternalSettings } from "../settings";
import { MousePill } from "../mouse/MousePill";
import { useActivitiesPage } from "../activities/open";
import { NoticeRow } from "../activities/model";
import { dropBox, dropLine, pillLine, type ClockRect } from "./dropRules";
import { coreMoment } from "./moon";
import { VolumeMeter } from "./VolumeMeter";
import { CURVE, SEC } from "../look/motion";

/** Activities' drop-down says when it's open, so a notice joins its list instead of dropping over it. */
export const useDropState = create<{ activitiesOpen: boolean }>(() => ({ activitiesOpen: false }));

/** The time and date block notices and Activities hang from: the Control Center's own clock while it's out, otherwise the
 *  top bar's. Battery and weather sit in the same block, so the edges are the edges you see. */
export function clockBlock(doc: Document = document): DOMRect | null {
  return clockElement(doc)?.getBoundingClientRect() ?? null;
}

/** The element itself (2.5.0: the Activities box draws a copy of it as its header). */
export function clockElement(doc: Document = document): HTMLElement | null {
  for (const selector of [".cc-fullscreen .topbar-clock", ".topbar .topbar-clock", ".topbar .shell-clock"]) {
    for (const node of doc.querySelectorAll<HTMLElement>(selector)) {
      if (node.closest("[inert], [aria-hidden='true'], .core-drophead")) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return node;
    }
  }
  return null;
}

const asClock = (rect: DOMRect | null): ClockRect | null =>
  rect && { left: rect.left, right: rect.right, width: rect.width, top: rect.top, bottom: rect.bottom };

/** Measures the clock and writes where anything under it goes, on the given document's root (2.5.0, dropRules.ts):
 *  `--core-drop-left` / `--core-drop-width` / `--core-drop-right` (the Activities box and every notice: notice-narrow, its
 *  right edge the clock's plus 22 px at 1080p), `--core-drop-head-top` (the box's top, 18 px above the clock: the clock is
 *  its header), `--core-drop-top` (12 px under the clock: notices and the volume pill), `--core-drop-center`,
 *  `--core-clock-left`, `--core-clock-width`, `--core-clock-top`, `--core-clock-height`, `--core-drop-bottom` (above the
 *  hints) and `--core-clock-bottom`. */
export function placeUnderClock(doc: Document = document) {
  const view = doc.defaultView ?? window;
  const root = doc.documentElement;
  const rem = parseFloat(view.getComputedStyle(root).fontSize) || 16;
  const clock = clockBlock(doc);
  const hints = [...doc.querySelectorAll<HTMLElement>(".hintbar")].map((line) => line.getBoundingClientRect())
    .filter((rect) => rect.height > 0 && rect.top > view.innerHeight / 2).sort((a, b) => a.top - b.top)[0];
  const box = dropBox(view.innerWidth, rem, asClock(clock));
  const bottom = hints ? view.innerHeight - hints.top + 1 * rem : 6.25 * rem;
  root.style.setProperty("--core-drop-left", `${box.left}px`);
  root.style.setProperty("--core-drop-width", `${box.width}px`);
  root.style.setProperty("--core-drop-right", `${Math.max(0, view.innerWidth - box.right)}px`);
  root.style.setProperty("--core-drop-top", `${box.noticeTop}px`);
  root.style.setProperty("--core-drop-head-top", `${box.top}px`);
  root.style.setProperty("--core-drop-center", `${box.center}px`);
  root.style.setProperty("--core-clock-left", `${clock ? clock.left : box.left}px`);
  root.style.setProperty("--core-clock-width", `${clock ? clock.width : box.width}px`);
  root.style.setProperty("--core-clock-top", `${clock ? clock.top : box.top}px`);
  root.style.setProperty("--core-clock-height", `${clock ? clock.height : 2.5 * rem}px`);
  root.style.setProperty("--core-drop-bottom", `${Math.max(8, bottom)}px`);
  root.style.setProperty("--core-clock-bottom", `${clock ? clock.bottom : 4.5 * rem}px`);
}

let mounted = 0;
/** A banner Core shows from the clock instead of Aster's corner: everything but the passing signs (volume, a controller). */
export function coreTakesBanner(banner: Notice) {
  return mounted > 0 && coreMarksOn() && eternalSettings().noticesFromClock && !banner.media?.controller;
}
const isVolume = (banner: Notice) => banner.id === "volume" || !!banner.media?.volume;

/** 2.5.0: the volume while it changes (Aster keeps its banner up a moment after each change), for the pill under the
 *  clock and the line in Activities' header. */
export function useVolumeNow(): { level: number; muted: boolean } | null {
  const banners = useNotifications((state) => state.banners);
  const volume = banners.find((banner) => isVolume(banner) && coreTakesBanner(banner))?.media?.volume;
  return volume ? { level: volume.muted ? 0 : volume.level, muted: volume.muted } : null;
}

type Banner = Notice & { theme: NoticeTheme };

/** 2.5.0 (T24Activities): Core's own notice card: the cover or icon, the title, one line and "Now". The drawing is
 *  Activities' own notice row (activities/model.tsx), so a notice reads the same when it drops and in the list. */
export function CoreNoticeCard({ notice }: { notice: Notice }) {
  return <div className="core-notice-card activity-row core-activity-row" role="status">
    <NoticeRow notice={notice} count={1} fresh={false} twoLine now />
  </div>;
}

// 3.3.0 (P4): the pill's row is shared with the notice overlay over games (VolumeMeter.tsx).
export { VolumeMeter };

/** Mounted once, inside Aster's banner surface (components/Toasts.tsx), so it is in the window that surface is in. */
export function NoticeDrop() {
  const marks = useCoreMarks();
  const banners = useNotifications((state) => state.banners) as Banner[];
  const activitiesOpen = useDropState((state) => state.activitiesOpen);
  const pageOpen = useActivitiesPage((state) => state.open);
  const reduced = useReducedMotion();
  const [showing, setShowing] = useState<Banner | null>(null);
  // 3.3.0: the notice itself, not its id: the mouse and keyboard notice comes back under one id ("pad-control").
  const seen = useRef(new WeakSet<Notice>());
  const card = useRef<HTMLDivElement>(null);
  const suppressed = !marks || activitiesOpen || pageOpen;

  useEffect(() => { mounted += 1; return () => { mounted -= 1; }; }, []);

  // The newest banner Core takes; while Activities or its page is open it is in their list instead.
  useEffect(() => {
    const fresh = banners.filter((banner) => !isVolume(banner) && !seen.current.has(banner) && coreTakesBanner(banner));
    fresh.forEach((banner) => seen.current.add(banner));
    const latest = fresh.at(-1);
    if (latest && !suppressed) setShowing(latest);
    // Aster takes the banner away when its time is up: the card folds back up with it.
    setShowing((current) => current && !banners.some((banner) => banner.id === current.id) ? null : current);
  }, [banners]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (suppressed) setShowing(null); }, [suppressed]);

  const shown = !!showing && !suppressed;
  const volume = useVolumeNow();
  const pill = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<Document>(document);
  useLayoutEffect(() => { const owner = card.current?.ownerDocument; if (owner && owner !== doc) setDoc(owner); });
  // 2.5.0: hung from the shared right edge under the clock (CSS reads placeUnderClock's variables); measured again
  // whenever the window changes size. While Activities is open the level is a line in its header instead.
  const pillShown = !!volume && !activitiesOpen && !pageOpen;
  useLayoutEffect(() => {
    if (!shown && !pillShown) return;
    const view = doc.defaultView ?? window;
    const place = () => placeUnderClock(doc);
    place();
    view.addEventListener("resize", place);
    return () => view.removeEventListener("resize", place);
  }, [shown, pillShown, showing?.id, doc]);

  // Where it dropped, against the clock, once per notice; and the logo's moment, its sparks landing on the card.
  useEffect(() => {
    if (!shown || !showing) return;
    const timer = window.setTimeout(() => {
      const box = card.current?.querySelector(".core-notice-card")?.getBoundingClientRect();
      if (!box?.width) return;
      api.log("info", `[core:notices] ${dropLine(box, asClock(clockBlock(doc)))}`);
      if (doc === document) coreMoment("notice", card.current?.querySelector(".core-notice-card"));
    }, reduced ? 60 : 320);
    return () => window.clearTimeout(timer);
  }, [shown, showing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3.1.0 (A1): where the pill sat against the notices' box, once each time it comes up.
  useEffect(() => {
    if (!pillShown) return;
    const timer = window.setTimeout(() => {
      const shape = pill.current?.querySelector(".core-volume-pill")?.getBoundingClientRect();
      const box = pill.current?.getBoundingClientRect();
      if (!shape?.width || !box?.width) return;
      api.log("info", `[core:volume] ${pillLine(shape, box)}`);
    }, reduced ? 60 : 320);
    return () => window.clearTimeout(timer);
  }, [pillShown]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!marks) return null;
  const level = volume?.level ?? 0;
  return <>
  <div className="core-volume-window" ref={pill}>
    <AnimatePresence>{pillShown && <motion.div key="volume" className="core-volume-pill" role="img" aria-label={t("Volume {n}", { n: level })}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: "-.5rem" }} animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: "-.5rem" }} transition={{ duration: reduced ? SEC.fast : SEC.base, ease: CURVE.std }}>
      <VolumeMeter level={level} />
    </motion.div>}</AnimatePresence>
  </div>
  <div className="core-notice-window" ref={card}>
    <AnimatePresence>{shown && showing && <motion.div key={showing.id} className="core-notice-drop"
      initial={reduced ? { opacity: 0 } : { clipPath: "inset(0 -2rem 100% -2rem)", y: "-1rem" }}
      animate={reduced ? { opacity: 1 } : { clipPath: "inset(0 -2rem -2rem -2rem)", y: 0 }}
      exit={reduced ? { opacity: 0 } : { clipPath: "inset(0 -2rem 100% -2rem)", y: "-1rem" }}
      transition={{ duration: reduced ? SEC.fast : SEC.move, ease: CURVE.std }}>
      {showing.media?.padControl?.core // 3.3.0: the mouse and keyboard pill, under the clock like the volume's
        ? <MousePill text={noticeText(showing)} mouse={showing.media.padControl.mouse} line={showing.media.padControl.core.line} />
        : <CoreNoticeCard notice={showing} />}
    </motion.div>}</AnimatePresence>
  </div>
  </>;
}
