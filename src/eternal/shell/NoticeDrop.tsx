// A new notice is Activities, opened for one row (Core 2.0.0, Vonn's call on the 1.4.0 tour, board T15Header): the top
// bar takes on its glass and the glass drops from under the clock just far enough for that one notice, sits about four
// seconds (the notice's own time, Settings › Notifications) and folds back up. Repeats while it shows count up (×3).
// With Activities open the notice joins the top of its list instead, marked new. This replaces Aster's banners in
// Core's main window; Aster mode, Settings › Notifications › "Notices from the clock" off, the Control Center and the
// small windows over games keep Aster's banners (components/Toasts.tsx asks coreTakesBanner).
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { NoticeIcon } from "../../components/NotificationHistory";
import { noticeCategoryText, noticeText, useNotifications, type Notice } from "../../notifications";
import { coreMarksOn } from "./marks";
import { eternalSettings } from "../settings";

/** Why the top bar shows its glass now (Activities open, a notice dropping); any reason shows it. */
const useGlass = create<{ reasons: string[] }>(() => ({ reasons: [] }));
export function useHeaderGlass(reason: string, on: boolean) {
  useEffect(() => {
    if (!on) return;
    useGlass.setState((state) => ({ reasons: [...state.reasons, reason] }));
    return () => useGlass.setState((state) => {
      const at = state.reasons.indexOf(reason);
      return { reasons: at < 0 ? state.reasons : [...state.reasons.slice(0, at), ...state.reasons.slice(at + 1)] };
    });
  }, [reason, on]);
}

/** Where the header ends and the clock sits, measured, so a bigger clock or top bar moves the glass with them. */
export function placeUnderClock() {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const header = document.querySelector<HTMLElement>(".topbar")?.getBoundingClientRect();
  const clock = document.querySelector<HTMLElement>(".topbar .topbar-clock, .topbar .shell-clock")?.getBoundingClientRect();
  const hints = [...document.querySelectorAll<HTMLElement>(".hintbar")].map((line) => line.getBoundingClientRect())
    .filter((rect) => rect.height > 0 && rect.top > window.innerHeight / 2).sort((a, b) => a.top - b.top)[0];
  const right = clock?.width ? Math.max(8, window.innerWidth - clock.right) : 4.5 * rem;
  const top = header?.height ? header.bottom : 7 * rem;
  const bottom = hints ? window.innerHeight - hints.top + 1 * rem : 6.25 * rem;
  const root = document.documentElement;
  root.style.setProperty("--core-drop-right", `${right}px`);
  root.style.setProperty("--core-drop-top", `${top}px`);
  root.style.setProperty("--core-drop-bottom", `${Math.max(8, bottom)}px`);
}

let mounted = 0;
/** A banner Core shows from the clock instead of Aster's corner: everything but the passing signs (volume, a controller). */
export function coreTakesBanner(banner: Notice) {
  return mounted > 0 && coreMarksOn() && eternalSettings().noticesFromClock && banner.id !== "volume" && !banner.media?.controller;
}

type Showing = { notice: Notice; count: number };

export function NoticeDrop({ suppressed }: { suppressed: boolean }) {
  const banners = useNotifications((state) => state.banners);
  const glass = useGlass((state) => state.reasons.length > 0);
  const reduced = useReducedMotion();
  const [showing, setShowing] = useState<Showing | null>(null);
  const seen = useRef(new Set<string>());

  useEffect(() => { mounted += 1; return () => { mounted -= 1; }; }, []);

  // The newest banner Core takes; a repeat of the one showing counts up instead.
  useEffect(() => {
    const fresh = banners.filter((banner) => !seen.current.has(banner.id) && coreTakesBanner(banner));
    fresh.forEach((banner) => seen.current.add(banner.id));
    const latest = fresh.at(-1);
    if (latest && !suppressed) {
      setShowing((current) => current && noticeText(current.notice) === noticeText(latest) && current.notice.category === latest.category
        ? { notice: latest, count: current.count + fresh.filter((banner) => noticeText(banner) === noticeText(latest)).length }
        : { notice: latest, count: 1 });
    }
    // Aster takes the banner away when its time is up: the drop folds back with it.
    setShowing((current) => current && !banners.some((banner) => banner.id === current.notice.id) ? null : current);
  }, [banners]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (suppressed) setShowing(null); }, [suppressed]);

  const shown = !!showing && !suppressed;
  useHeaderGlass("notice", shown);
  useLayoutEffect(() => { if (shown) placeUnderClock(); }, [shown]);

  const notice = showing?.notice;
  const detail = notice && (notice.media?.detail && notice.media.detail !== noticeText(notice) ? notice.media.detail : noticeCategoryText(notice));
  return <>
    <AnimatePresence>{glass && coreMarksOn() && <motion.div key="core-header-glass" className="core-header-glass" aria-hidden="true"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? .1 : .14 }} />}</AnimatePresence>
    <div className="core-notice-window" aria-live="polite">
      <AnimatePresence>{shown && notice && <motion.div key={notice.id} className="core-drop core-notice-drop" role="status"
        initial={reduced ? { opacity: 0 } : { y: "-100%" }} animate={reduced ? { opacity: 1 } : { y: 0 }} exit={reduced ? { opacity: 0 } : { y: "-100%" }}
        transition={{ duration: reduced ? .12 : .2, ease: [0.2, 0.8, 0.2, 1] }}>
        <span className="core-drop-fillet is-left" aria-hidden="true" /><span className="core-drop-fillet is-right" aria-hidden="true" />
        <span className="core-notice-new" aria-hidden="true" />
        <span className="core-notice-icon" aria-hidden="true"><NoticeIcon notice={notice} /></span>
        <span className="core-notice-text">
          <span className="core-notice-title">{noticeText(notice)}{showing!.count > 1 && <span className="core-notice-count">×{showing!.count}</span>}</span>
          <span className="core-notice-detail">{detail}</span>
        </span>
      </motion.div>}</AnimatePresence>
    </div>
  </>;
}
