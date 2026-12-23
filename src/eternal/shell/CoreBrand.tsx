// The Core logo at the top left (Orbit's start), in the place of Aster's «a». Pressing it, or R3, opens the
// Activities panel (CoreActivities.tsx). Since 1.3.0 it is the round 2.5D Core orb (Main.dc.html, the bigger top
// bar: a 32 px disc in a 53 px box) and its moves stay inside it: the heart breathes at rest and something
// finished (a download or update) flashes it white (1.4.0: heart only; notices go to the clock instead). A download running: light runs round the ring; music: the heart keeps time; the
// update downloading: its ring fills crimson; the screen resting (ambient): the heart dims. The ball is the
// Moon (moon.ts). Waking the PC from sleep plays the boot once more (CoreWake). No count on it (Vonn, 19 Dec:
// Core's Notifications widget shows it). Reduced motion: stills.
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { create } from "zustand";
import { useActivityRows } from "../../activityRows";
import { t } from "../../i18n";
import { useNotifications, type Notice } from "../../notifications";
import { useStore } from "../../store";
import { useUserMusicAudible } from "../../userMusicPlayback";
import { CoreOrb, type CoreFlash, type CoreMood } from "./CoreOrb";
import { CoreBoot, BOOT_FLY_MS } from "../motion/boot"; // 1.4.0: the new boot plays on wake too
import { CanonOrbCap } from "../motion/canon";
import { animationsHeld } from "./hold";
import { useReducedMotionSetting } from "./marks";
import { moonTarget } from "./moon";
import { landOnSuspendedGame } from "../resume/wakeLanding"; // Core 2.4.0

/** Presses of the logo, handed to the panel (which decides whether it can open). */
export const useCoreActivitiesToggle = create(() => ({ presses: 0 }));
export const pressCoreLogo = () => useCoreActivitiesToggle.setState((state) => ({ presses: state.presses + 1 }));

const FRESH_MS = 15_000;
const finished = (notice: Notice) => (notice.category === "installs" || notice.category === "stremio") && notice.tone === "good";

/** The touches: a notice that's new now (banner or history), or a download or update done. */
function useLogoFlash(): CoreFlash | undefined {
  const [flash, setFlash] = useState<CoreFlash>();
  const fire = (kind: CoreFlash["kind"]) => setFlash((current) => ({ kind, id: (current?.id ?? 0) + 1 }));
  useEffect(() => {
    const seen = new Set<string>();
    const state = useNotifications.getState();
    state.history.forEach((notice) => seen.add(notice.id));
    state.banners.forEach((notice) => seen.add(notice.id));
    return useNotifications.subscribe((next) => {
      const fresh = [...next.banners, ...next.history].filter((notice) => !seen.has(notice.id));
      fresh.forEach((notice) => seen.add(notice.id));
      const recent = fresh.filter((notice) => Date.now() - notice.at < FRESH_MS && notice.id !== "volume" && !notice.media?.controller);
      // 1.4.0: notices no longer flare the logo (the clock turns crimson for them, CoreActivities.tsx); only
      // something finished still lights the heart, once.
      if (recent.some(finished)) fire("done");
    });
  }, []);
  // A transfer that leaves the list at its end (no notice for it, e.g. RomM): finished.
  const rows = useActivityRows();
  const last = useRef(rows);
  useEffect(() => {
    const now = new Set(rows.map((row) => row.id));
    const done = last.current.some((row) => !now.has(row.id) && row.state !== "stopping" && row.progress
      && row.progress.total > 0 && row.progress.done / row.progress.total >= .98);
    last.current = rows;
    if (done) fire("done");
  }, [rows]);
  return flash;
}

/** The app's resting screen (Aster's ambient mode) is on: Core is going to sleep. */
function useAmbient(ref: RefObject<HTMLElement | null>) {
  const [ambient, setAmbient] = useState(false);
  useEffect(() => {
    const app = ref.current?.closest(".app");
    if (!app) return;
    const read = () => setAmbient(app.classList.contains("is-ambient"));
    read();
    const observer = new MutationObserver(read);
    observer.observe(app, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [ref]);
  return ambient;
}

function useLogoMood(ambient: boolean): { mood: CoreMood; progress?: number } {
  const updating = useStore((state) => state.updating);
  const rows = useActivityRows();
  const music = useUserMusicAudible();
  if (updating) return { mood: "update", progress: updating.total ? updating.downloaded / updating.total : 0 };
  if (ambient) return { mood: "sleep" };
  if (rows.some((row) => row.state === "running" && row.progress?.unit === "bytes")) return { mood: "loading" };
  if (music) return { mood: "music" };
  return { mood: "rest" };
}

// ---- Wake from sleep: the boot plays again (1.3.0) ---------------------------------------------------------

/** A gap this long between two ticks of a 5 s timer means the PC slept. */
const SLEPT_MS = 90_000;
const WAKE_SHOW_MS = 3350 + BOOT_FLY_MS;

function useWake(): number {
  const [wakes, setWakes] = useState(0);
  useEffect(() => {
    let last = Date.now();
    let pending = false;
    const play = () => { pending = false; if (!animationsHeld()) setWakes((count) => count + 1); };
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now - last > SLEPT_MS) {
        if (document.hidden) pending = true;
        else play();
      }
      last = now;
    }, 5000);
    const visible = () => { if (pending && !document.hidden) play(); };
    document.addEventListener("visibilitychange", visible);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, []);
  return wakes;
}

function CoreWake({ wakes }: { wakes: number }) {
  const reduced = useReducedMotionSetting();
  const [shown, setShown] = useState(0);
  // Core 2.4.0: waking with a game in Quick Resume lands on that game (resume/wakeLanding.ts), Reduce Motion or not.
  useEffect(() => {
    if (!wakes) return;
    landOnSuspendedGame();
  }, [wakes]);
  useEffect(() => {
    if (!wakes || reduced) return;
    setShown(wakes);
    const timer = window.setTimeout(() => setShown(0), WAKE_SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [wakes, reduced]);
  return createPortal(<AnimatePresence>
    {shown > 0 && <motion.div key={shown} className="core-wake" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: .45 } }} transition={{ duration: .25 }}>
      <CoreBoot wake />
    </motion.div>}
  </AnimatePresence>, document.body);
}

export function CoreBrandButton({ buttonRef, disabled, expanded }: {
  buttonRef: RefObject<HTMLButtonElement | null>; disabled: boolean; expanded?: boolean;
}) {
  const flash = useLogoFlash();
  const ambient = useAmbient(buttonRef);
  const { mood, progress } = useLogoMood(ambient);
  const orb = useRef<SVGSVGElement>(null);
  const wakes = useWake();
  // The ball is the Moon while the logo is the orb and awake.
  useEffect(() => {
    moonTarget(orb.current, mood !== "sleep");
  }, [mood]);
  useEffect(() => () => moonTarget(null, false), []);
  return <>
    <button ref={buttonRef} className="aster-brand core-brand" type="button" onClick={pressCoreLogo} disabled={disabled}
      aria-label={t("Activities")} aria-expanded={expanded} data-guide-target="navigation-brand">
      <span className="accented-aster-logo aster-brand-icon" aria-hidden="true">
        <span className="accented-aster-logo-head">
          <CoreOrb svgRef={orb} mood={mood} progress={progress} flash={flash} form="orb" box="full" className="aster-eye core-brand-orb" />
          <CanonOrbCap />{/* 1.4.0: the season's touch (motion/canon.tsx) */}
        </span>
      </span>
    </button>
    <CoreWake wakes={wakes} />
  </>;
}
