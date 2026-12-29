// Core 1.4.0: flick up to close, in the window switcher (T13Switcher, signed off 20 Dec). Two steps, so a game
// never closes by accident: the first flick up lifts the card a little and asks; flicking up again, or A, lifts it
// off the top and closes it; B, or moving to another card, cancels. Core's own card stays (it can't be closed from
// here). Windows draws the live previews above the page, so the lift moves the card's box itself (the switcher
// places the preview where its box is). Aster mode keeps Aster's switcher as it was.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Glyph } from "../../components/Glyph";
import type { Action, Result } from "../../input";
import { t } from "../../i18n";
import { useCoreMarks, useReducedMotionSetting } from "./common";
import "./motion.css";

type Stage = { key: string; step: "ask" | "leaving" } | null;
type Box = { x: number; y: number; w: number; h: number };

const ASK_LIFT = 2.25;  // rem
const LEAVE_MS = 320;

export function useCoreFlick(currentKey: string, home: boolean, title: string) {
  const on = useCoreMarks();
  const reduced = useReducedMotionSetting();
  const [stage, setStage] = useState<Stage>(null);
  const closeRef = useRef<(() => void) | null>(null);
  const [nudge, setNudge] = useState(0);

  // Core 3.4.0 (code check N0455, N1398): the close is the one for the card he confirmed, taken at the press; if the card
  // changes during the lift (that window went by itself), the timer is cancelled and nothing else is closed.
  const leaveTimer = useRef(0);
  // Another card, or the window gone: the question goes.
  useEffect(() => {
    setStage((now) => now && now.key !== currentKey ? null : now);
    window.clearTimeout(leaveTimer.current);
  }, [currentKey]);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  const confirm = () => {
    const close = closeRef.current;
    setStage({ key: currentKey, step: "leaving" });
    window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => {
      close?.();
      setStage(null);
    }, reduced ? 0 : LEAVE_MS);
  };

  /** Called first by the switcher's input; undefined leaves the press to the switcher (true: handled). */
  const input = (action: Action, repeat: boolean): Result | undefined => {
    if (!on || repeat) return undefined;
    const asking = stage?.key === currentKey && stage.step === "ask";
    if (stage?.step === "leaving") return "silent";
    if (action === "up") {
      if (home) { setNudge((count) => count + 1); return "edge"; }
      if (asking) confirm();
      else setStage({ key: currentKey, step: "ask" });
      return true;
    }
    if (!asking) return undefined;
    if (action === "a") { confirm(); return true; }
    if (action === "b") { setStage(null); return true; }
    if (action === "left" || action === "right") { setStage(null); return undefined; }
    return "silent";
  };

  const rem = typeof document !== "undefined" ? parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 : 16;
  const lift = !on || stage?.key !== currentKey ? 0 : stage.step === "ask" ? ASK_LIFT * rem : 0;
  const leaving = on && stage?.key === currentKey && stage.step === "leaving";

  /** The focused card's box, lifted while it asks or leaves. */
  const liftBoxes = (boxes: Box[], index: number): Box[] => {
    if ((!lift && !leaving) || !boxes[index]) return boxes;
    const out = boxes.slice();
    const box = boxes[index];
    out[index] = leaving ? { ...box, y: box.y - box.h * 1.4 - 40 } : { ...box, y: box.y - lift };
    return out;
  };

  const ask: ReactNode = on && stage?.key === currentKey && stage.step === "ask"
    ? <div className="core-flick-ask" role="alert" aria-live="polite">
        <div className="core-flick-ask-line">{t("Flick up again or press")} <Glyph b="a" size={.9} /> {t("to close {title}", { title })}</div>
        <div className="core-flick-ask-cancel"><Glyph b="b" size={.8} />{t("Cancel")}</div>
      </div>
    : null;
  const chip: ReactNode = !on ? null : home
    ? <span key={nudge} className="core-flick-chip is-stays" data-nudge={nudge || undefined}>{t("Stays open")}</span>
    : <span className="core-flick-chip">{t("↑ Close")}</span>;
  return { input, liftBoxes, ask, chip, closeRef, lift, leaving, active: !!stage };
}
