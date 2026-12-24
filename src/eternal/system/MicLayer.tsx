// Core 2.5.0 (his "Add all three", 22 Dec): the mic, in Core's page. A red "Mic muted" pill under the clock while the
// default recording device is muted (the mic mute shortcut, or a mute made in Windows or the Control Center's
// Microphone menu); it steps down under the volume pill while that shows, and gives way to the Activities drop and page.
// Over games, Rust's badge window does the same job (mic.rs). Mounted once in CoreViews, it also tells Rust the
// Settings › Audio choice for the controller's mic.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { t } from "../../i18n";
import { useNotifications } from "../../notifications";
import { useEternal } from "../settings";
import { useActivitiesPage } from "../activities/open";
import { placeUnderClock, useDropState } from "../shell/NoticeDrop";
import { hungLeft } from "../shell/dropRules";
import { useReducedMotionSetting } from "../shell/marks";
import { tellMicAuto, useMic, watchMic } from "./mic";
import { tellMicOrder, watchMicSwitch } from "./mics"; // Core 3.2.0 (M32Mics)
import { MicOffIcon } from "./micBadge";
import "./mic.css";
import { CURVE, SEC } from "../look/motion";

export function MicLayer() {
  const muted = useMic((state) => state.muted);
  const auto = useEternal("controllerMic");
  const order = useEternal("micOrder");
  const pick = useEternal("micPick");
  useEffect(() => { watchMic(); watchMicSwitch(); }, []);
  // 3.2.0: his order and his pick reach Rust before the switch is turned on, so the first choice is already his.
  useEffect(() => { tellMicOrder(order, pick); }, [order, pick]);
  useEffect(() => { tellMicAuto(auto); }, [auto]);
  const dropOpen = useDropState((state) => state.activitiesOpen);
  const pageOpen = useActivitiesPage((state) => state.open);
  const volume = useNotifications((state) => state.banners.some((banner) => banner.id === "volume" || !!banner.media?.volume));
  const reduced = useReducedMotionSetting();
  const box = useRef<HTMLDivElement>(null);
  const shown = muted && !dropOpen && !pageOpen;

  // Under the time and date, like the notices and the volume pill; measured again as the clock moves.
  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      placeUnderClock(document);
      const node = box.current;
      if (!node) return;
      // 2.5.0: hung from the same right edge as the notices and the volume pill (dropRules), 12 px under the clock.
      const fromRight = parseFloat(document.documentElement.style.getPropertyValue("--core-drop-right")) || 8;
      node.style.left = `${hungLeft(window.innerWidth - fromRight, node.getBoundingClientRect().width || 160)}px`;
    };
    place();
    const timer = window.setInterval(place, 1000);
    window.addEventListener("resize", place);
    return () => { window.clearInterval(timer); window.removeEventListener("resize", place); };
  }, [shown]);

  return <div ref={box} className={`core-mic-window${volume ? " is-below-volume" : ""}`} aria-live="polite">
    <AnimatePresence>{shown && <motion.div key="mic" className="core-mic-pill" role="status"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: "-.5rem" }} animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: "-.5rem" }} transition={{ duration: reduced ? SEC.fast : SEC.base, ease: CURVE.std }}>
      <MicOffIcon />
      <span>{t("Mic muted")}</span>
    </motion.div>}</AnimatePresence>
  </div>;
}
