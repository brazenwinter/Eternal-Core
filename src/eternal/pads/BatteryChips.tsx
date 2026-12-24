// Core 3.1.0 (review A3, board Tour30Battery): Core's battery chip, one per controller: the pad's own small outline, its
// player number, the percent and a slim bar, a bolt while it charges, amber under 20%; a wired pad says Wired with a plug.
// In the Control Center's top row (in place of Aster's tiny bar) and under the clock in the Activities drop. Aster mode keeps
// Aster's own (components/ControllerBatteries.tsx).
// Second wave (23 Dec, his small icons signed off: "Lock them in"): the outline is his drawing for that pad (PadIcon.tsx,
// pads/icons/), 28 px tall at 1080p, in place of 3.1.0's first quick outlines.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useControllerBatteries } from "../../controllerBatteryState";
import { ControllerBatteries } from "../../components/ControllerBatteries";
import { t } from "../../i18n";
import { useCoreMarks } from "../shell/marks";
import { padButtons } from "../controls/padButtons";
import { CURVE, SEC } from "../look/motion";
import { chipFor } from "./battery";
import { usePadKinds } from "./batteryWatch";
import { PadIcon } from "./PadIcon";
import "./battery-chips.css";

const Bolt = () => <svg className="core-bat-bolt" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true"><path d="M13 3L5 14h6l-1 7 8-11h-6z" /></svg>;
const Plug = () => <svg className="core-bat-plug" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
  aria-hidden="true"><path d="M9 3v5M15 3v5M7 8h10v4a5 5 0 0 1-10 0zM12 17v4" /></svg>;

/** Core's chips (or Aster's own bar in Aster mode). `where` only names the place for its CSS. */
export function BatteryChips({ where }: { where: "cc" | "drop" }) {
  const core = useCoreMarks();
  const pads = useControllerBatteries();
  const kinds = usePadKinds((state) => state.kinds);
  const reduced = useReducedMotion();
  if (!core) return where === "cc" ? <ControllerBatteries /> : null;
  const shown = pads.filter((pad) => pad.battery.kind !== "unknown" || !!kinds[pad.id]);
  const transition = { duration: reduced ? SEC.fast : SEC.base, ease: CURVE.out };
  return <span className={`core-bat-row is-${where}`}>
    <AnimatePresence initial={false}>
      {shown.map((pad) => {
        const chip = chipFor(pad.battery);
        const kind = kinds[pad.id];
        const name = padButtons(kind).label === "Controller" ? pad.name ?? t("Controller") : padButtons(kind).label;
        const said = t("Player {n}, {pad}: {state}", { n: pad.player, pad: name, state: chip.text ? t(chip.text) : t("charge not known") });
        return <motion.span key={pad.id} className={`core-bat${chip.low ? " is-low" : ""}${chip.wired ? " is-wired" : ""}`} role="img"
          aria-label={said} title={said} data-controller-id={pad.id}
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: .92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={transition}>
          <PadIcon kind={kind} className="core-bat-pad" />
          <span className="core-bat-player">P{pad.player}</span>
          {chip.wired ? <span className="core-bat-wired"><Plug />{t("Wired")}</span> : chip.text && <span className="core-bat-text">{t(chip.text)}</span>}
          {chip.fill !== null && <span className="core-bat-bar"><b style={{ transform: `scaleX(${chip.fill / 100})` }} /></span>}
          {chip.charging && <Bolt />}
        </motion.span>;
      })}
    </AnimatePresence>
  </span>;
}
