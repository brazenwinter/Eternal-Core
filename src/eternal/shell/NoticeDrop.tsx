// A new notice drops straight down from under the time and date (Core 2.1.0, Vonn's 2.0.0 tour, board T20Activities):
// 1.4.0's notice card, unchanged (Aster's own banner in the chosen notice theme, components/NoticeToast.tsx), centred on
// the time and date block and just under it. It stays the notice's own time (Settings › Notifications) and folds back up.
// It drops from the same spot on every page Core draws: the top bar's clock, or the Control Center's own clock while the
// Control Center is out (also in its window over a game: it sits in Aster's banner surface, which Toasts moves there). With Activities open, or its page, the
// notice joins the top of that list instead (CoreActivities.tsx). Aster mode and Settings › Notifications › "Notices from
// the clock" off keep Aster's corner banners (components/Toasts.tsx asks coreTakesBanner).
// History: 2.0.0 made the whole top bar glass and hung a 35 rem card from it, right edges only; both are gone.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import { NoticeToast } from "../../components/NoticeToast";
import { useNotifications, type Notice, type NoticeTheme } from "../../notifications";
import { coreMarksOn, useCoreMarks } from "./marks";
import { eternalSettings } from "../settings";
import { useActivitiesPage } from "../activities/open";

/** Activities' drop-down says when it's open, so a notice joins its list instead of dropping over it. */
export const useDropState = create<{ activitiesOpen: boolean }>(() => ({ activitiesOpen: false }));

/** The time and date block notices and Activities hang from: the Control Center's own clock while it's out, otherwise the
 *  top bar's. Battery and weather sit in the same block, so the edges are the edges you see. */
export function clockBlock(doc: Document = document): DOMRect | null {
  for (const selector of [".cc-fullscreen .topbar-clock", ".topbar .topbar-clock", ".topbar .shell-clock"]) {
    for (const node of doc.querySelectorAll<HTMLElement>(selector)) {
      if (node.closest("[inert], [aria-hidden='true']")) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return rect;
    }
  }
  return null;
}

/** Measures the clock and writes where anything under it goes, on the given document's root: `--core-drop-left`,
 *  `--core-drop-width` (the clock's own edges; never narrower than 30 rem since 2.2.0, then it grows to the left from the
 *  clock's right edge), `--core-drop-top` (.75 rem under the clock, or under its download bar), `--core-drop-center`, `--core-drop-bottom` (above the hints)
 *  and `--core-clock-bottom`. */
export function placeUnderClock(doc: Document = document) {
  const view = doc.defaultView ?? window;
  const root = doc.documentElement;
  const rem = parseFloat(view.getComputedStyle(root).fontSize) || 16;
  const clock = clockBlock(doc);
  const hints = [...doc.querySelectorAll<HTMLElement>(".hintbar")].map((line) => line.getBoundingClientRect())
    .filter((rect) => rect.height > 0 && rect.top > view.innerHeight / 2).sort((a, b) => a.top - b.top)[0];
  const right = clock ? clock.right : view.innerWidth - 4.5 * rem;
  // 2.2.0 (T21Activities): at least 30 rem (480 px at 1080p), its right edge on the clock's.
  const width = Math.min(view.innerWidth - 16, Math.max(clock?.width ?? 0, 30 * rem));
  const left = Math.max(8, right - width);
  // 2.3.0 (T22Activities): one top, 20 px under the clock, whether or not a download's bar runs under it (the bar sits in
  // that gap; with Activities open it moves inside the drop), so nothing jumps.
  const top = clock ? clock.bottom + 1.25 * rem : 7 * rem;
  const center = clock ? clock.left + clock.width / 2 : left + width / 2;
  const bottom = hints ? view.innerHeight - hints.top + 1 * rem : 6.25 * rem;
  root.style.setProperty("--core-drop-left", `${left}px`);
  root.style.setProperty("--core-drop-width", `${width}px`);
  root.style.setProperty("--core-drop-right", `${Math.max(8, view.innerWidth - right)}px`);
  root.style.setProperty("--core-drop-top", `${top}px`);
  root.style.setProperty("--core-drop-center", `${center}px`);
  root.style.setProperty("--core-drop-bottom", `${Math.max(8, bottom)}px`);
  root.style.setProperty("--core-clock-bottom", `${clock ? clock.bottom : 4.5 * rem}px`);
}

let mounted = 0;
/** A banner Core shows from the clock instead of Aster's corner: everything but the passing signs (volume, a controller). */
export function coreTakesBanner(banner: Notice) {
  return mounted > 0 && coreMarksOn() && eternalSettings().noticesFromClock && banner.id !== "volume" && !banner.media?.controller;
}

type Banner = Notice & { theme: NoticeTheme };

/** Mounted once, inside Aster's banner surface (components/Toasts.tsx), so it is in the window that surface is in. */
export function NoticeDrop() {
  const marks = useCoreMarks();
  const banners = useNotifications((state) => state.banners) as Banner[];
  const activitiesOpen = useDropState((state) => state.activitiesOpen);
  const pageOpen = useActivitiesPage((state) => state.open);
  const reduced = useReducedMotion();
  const [showing, setShowing] = useState<Banner | null>(null);
  const seen = useRef(new Set<string>());
  const card = useRef<HTMLDivElement>(null);
  const suppressed = !marks || activitiesOpen || pageOpen;

  useEffect(() => { mounted += 1; return () => { mounted -= 1; }; }, []);

  // The newest banner Core takes; while Activities or its page is open it is in their list instead.
  useEffect(() => {
    const fresh = banners.filter((banner) => !seen.current.has(banner.id) && coreTakesBanner(banner));
    fresh.forEach((banner) => seen.current.add(banner.id));
    const latest = fresh.at(-1);
    if (latest && !suppressed) setShowing(latest);
    // Aster takes the banner away when its time is up: the card folds back up with it.
    setShowing((current) => current && !banners.some((banner) => banner.id === current.id) ? null : current);
  }, [banners]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (suppressed) setShowing(null); }, [suppressed]);

  const shown = !!showing && !suppressed;
  const [doc, setDoc] = useState<Document>(document);
  useLayoutEffect(() => { const owner = card.current?.ownerDocument; if (owner && owner !== doc) setDoc(owner); });
  // 2.3.0 (T22Activities): its right edge on the clock's, like the drop (no longer centred); kept on screen; measured again
  // whenever the card or the window changes size.
  useLayoutEffect(() => {
    if (!shown) return;
    const view = doc.defaultView ?? window;
    const place = () => {
      placeUnderClock(doc);
      const node = card.current;
      if (!node) return;
      const right = view.innerWidth - (parseFloat(doc.documentElement.style.getPropertyValue("--core-drop-right")) || 72);
      const width = node.getBoundingClientRect().width;
      node.style.left = `${Math.max(8, Math.min(right - width, view.innerWidth - 8 - width))}px`;
    };
    place();
    const watch = new ResizeObserver(place);
    if (card.current) watch.observe(card.current);
    view.addEventListener("resize", place);
    return () => { watch.disconnect(); view.removeEventListener("resize", place); };
  }, [shown, showing?.id, doc]);

  if (!marks) return null;
  return <div className="core-notice-window" ref={card}>
    <AnimatePresence>{shown && showing && <motion.div key={showing.id} className="core-notice-drop"
      initial={reduced ? { opacity: 0 } : { clipPath: "inset(0 -2rem 100% -2rem)", y: "-1rem" }}
      animate={reduced ? { opacity: 1 } : { clipPath: "inset(0 -2rem -2rem -2rem)", y: 0 }}
      exit={reduced ? { opacity: 0 } : { clipPath: "inset(0 -2rem 100% -2rem)", y: "-1rem" }}
      transition={{ duration: reduced ? .12 : .28, ease: [0.2, 0.8, 0.2, 1] }}>
      <NoticeToast entry={showing} />
    </motion.div>}</AnimatePresence>
  </div>;
}
