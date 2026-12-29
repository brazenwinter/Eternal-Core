// Core 3.3.0 (board T25Screen): the picture of his screens at the top of Settings › Video, and the question after a change.
// The picture matches how the screens sit in Windows; the one Core uses has the crimson edge.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { ease } from "../../motion";
import { hint } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import { SEC } from "../look/motion";
import { useCoreMarks } from "../shell/marks";
import { coreScreen, placeScreens, screenLine, screenNames, secondsLeft, stacked } from "./rules.ts";
import { useSecond } from "./second";
import { screenBack, screenKeep, useScreens } from "./state";
import "./screens.css";

const BOX = { width: 60, height: 14 };
const PRIORITY = Layer.modal + 2;
const TRIAL_SECONDS = 15;

/** `picture`: Video is the page that shows. The question shows wherever the choice was made (Settings' search too). */
export function CoreScreens({ picture }: { picture: boolean }) {
  const marks = useCoreMarks();
  const status = useScreens((state) => state.status);
  const trying = useScreens((state) => state.trying);
  if (!marks) return null;
  return <>
    {picture && status && status.screens.length > 1 && <Picture />}
    {createPortal(<AnimatePresence>{trying && <KeepScreen key={trying.until} until={trying.until} />}</AnimatePresence>, document.querySelector(".app") ?? document.body)}
  </>;
}

function Picture() {
  const status = useScreens((state) => state.status)!;
  const names = screenNames(status.screens);
  const mine = coreScreen(status)?.id;
  const lower = useSecond((state) => state.layout?.lower?.id); // S1: the monitor under the TV, a quieter edge
  const inside = stacked(status.screens);
  const share = (value: number, of: number) => `${(100 * value / of).toFixed(3)}%`;
  return <div className="core-screens" role="img"
    aria-label={status.screens.map((screen) => `${names.get(screen.id)}: ${screen.id === mine ? t("Core and your games") : t("Left as it is")}`).join(". ")}>
    <div className="core-screens-box" aria-hidden="true">
      {placeScreens(status.screens, BOX).map((place) => {
        const screen = status.screens.find(({ id }) => id === place.id)!;
        const words = screen.id === mine ? t("Core and your games") : screen.id === lower ? t("Lower screen") : t("Left as it is");
        return <div key={place.id} className={`core-screen${screen.id === mine ? " is-core" : screen.id === lower ? " is-lower" : ""}`}
          style={{ left: share(place.left, BOX.width), top: share(place.top, BOX.height), width: share(place.width, BOX.width), height: share(place.height, BOX.height) }}>
          <strong>{names.get(screen.id)}</strong>
          <small>{screenLine(screen)}</small>
          {inside ? <em>{words}</em> : <><i /><em className="is-under">{words}</em></>}
        </div>;
      })}
    </div>
  </div>;
}

/** 15 seconds to say yes. "Go back" has the focus, as Windows does it: on a screen that stays black, pressing buttons to
 *  get out of it must not be what keeps it. */
function KeepScreen({ until }: { until: number }) {
  const busy = useScreens((state) => state.busy);
  const reduced = useReducedMotion();
  const [keep, setKeep] = useState(false);
  const [seconds, setSeconds] = useState(() => secondsLeft(until, performance.now()));
  useEffect(() => {
    const timer = window.setInterval(() => {
      const left = secondsLeft(until, performance.now());
      setSeconds(left);
      // 3.4.0 (N1405): the clock keeps ticking while a keep saves, so a keep that fails still goes back after it.
      if (!left && !useScreens.getState().busy) { window.clearInterval(timer); void screenBack(); }
    }, 200);
    return () => window.clearInterval(timer);
  }, [until]);
  useInput((action) => {
    if (action === "home") return false;
    if (action === "left" || action === "up") { setKeep(true); return; }
    if (action === "right" || action === "down") { setKeep(false); return; }
    return "silent";
  }, PRIORITY);
  useMeanings("sheet", {
    select: () => { if (busy) return "silent"; void (keep ? screenKeep() : screenBack()); },
    back: () => { if (busy) return "silent"; void screenBack(); },
  }, PRIORITY);
  useHints([hint("select", "Select"), hint("back", "Go back")], PRIORITY);
  const left = Math.max(0, until - performance.now()) / (TRIAL_SECONDS * 1000);
  return <motion.div className="aster-display-confirm core-keep-screen" role="alertdialog" aria-modal="true" aria-labelledby="core-keep-title" aria-describedby="core-keep-why"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? SEC.fast : SEC.base, ease }}>
    <div className="core-keep-card">
      <h2 id="core-keep-title">{t("Keep Core on this screen?")}</h2>
      <p id="core-keep-why">{t("If you can’t see this, it goes back by itself.")}</p>
      <div className="core-keep-actions">
        <button type="button" className={`is-primary${keep ? " is-focused" : ""}`} disabled={busy} onFocus={() => setKeep(true)} onClick={() => void screenKeep()}>{t("Keep it")}</button>
        <button type="button" className={keep ? "" : "is-focused"} disabled={busy} onFocus={() => setKeep(false)} onClick={() => void screenBack()}>{t("Go back")}</button>
      </div>
      <p className="core-keep-count" role="timer">{t("Going back in {seconds}", { seconds })}</p>
      <div className="core-keep-bar" aria-hidden="true"><b style={{ transform: `scaleX(${left.toFixed(4)})` }} /></div>
    </div>
  </motion.div>;
}
