// Core 4.0.0 (room slice, board M40Setup, motion 84 "Picking the size"): setting up the monitor in under a minute, all with
// the controller, on the TV. 1. Where is the monitor? (each screen shows its number). 2. How big should the words be? (Left
// and Right; the monitor changes as he presses). 3. Core tries the rest (brightness over the cable, 60 and 120 Hz, the
// evening). It shows once, the first time Core sees a new monitor; later from Settings › Video › Screens. No monitor: none
// of this exists.
import { useEffect } from "react";
import { create } from "zustand";
import { isTauri } from "../../../api";
import { t } from "../../../i18n";
import { Layer, useInput, type Action } from "../../../input";
import { coreLog } from "../../downloads/log";
import { core } from "../../coreApi";
import { eternalSettings, setEternal } from "../../settings";
import { useRoom } from "../room/state.ts";
import { refreshMonitor, secondPresent, useSecond } from "../second";
import { DOCK_SCALES, SIDES, nextScale, restRows, safeScale, scaleFill, type MonitorSide, type RestAnswers, type SetupStep } from "./setupRules.ts";
import "./setup.css";

type SetupState = { open: boolean; step: SetupStep; side: MonitorSide; scale: number; answers: RestAnswers; trying: boolean };
export const useMonitorSetup = create<SetupState>(() => ({ open: false, step: "where", side: "below", scale: 1, answers: { brightness: null, hz: null, evening: true }, trying: false }));

/** Opens the set-up (by itself for a new monitor, or from Settings). Nothing happens without a monitor. */
export function openMonitorSetup() {
  if (!secondPresent()) return;
  const settings = eternalSettings();
  useMonitorSetup.setState({ open: true, step: "where", side: settings.monitorSide, scale: safeScale(settings.dockScale),
    answers: { brightness: null, hz: null, evening: settings.monitorEvening }, trying: false });
}

function close(done: boolean) {
  const { answers } = useMonitorSetup.getState();
  useMonitorSetup.setState({ open: false });
  useRoom.setState({ setup: null });
  const id = useSecond.getState().layout?.lower?.id;
  if (!id) return;
  // "Later in Settings": closing early also counts as seen, so it never shows by itself again for this monitor.
  const seen = eternalSettings().monitorSetupDone;
  void setEternal({ monitorSetupDone: seen.includes(id) ? seen : [...seen, id], ...(done && answers.hz ? { monitorHz: Math.min(120, answers.hz) } : {}) });
  coreLog("info", `[core:room] monitor set-up ${done ? "done" : "closed early"}`);
}

async function tryTheRest() {
  useMonitorSetup.setState({ trying: true });
  await refreshMonitor();
  const brightness = useSecond.getState().monitor?.answers ?? false;
  useMonitorSetup.setState((state) => ({ answers: { ...state.answers, brightness } }));
  const tried = isTauri ? await core<{ hz: number | null }>("core_monitor_try_hz").catch(() => ({ hz: null })) : { hz: null };
  useMonitorSetup.setState((state) => ({ trying: false, answers: { ...state.answers, hz: tried.hz ?? 60 } }));
}

export function MonitorSetup() {
  const state = useMonitorSetup();
  const present = useSecond((s) => !!s.layout?.lower);
  useEffect(() => { if (state.open && !present) useMonitorSetup.setState({ open: false }); }, [state.open, present]);
  // The monitor's half: its number, the sample page at the size he picks, then a calm line.
  useEffect(() => {
    if (!state.open) return;
    useRoom.setState({ setup: state.step === "where" ? { mode: "where" } : state.step === "size" ? { mode: "size", scale: state.scale } : { mode: "rest" } });
  }, [state.open, state.step, state.scale]);
  useEffect(() => { if (state.open && state.step === "rest") void tryTheRest(); }, [state.open, state.step]);
  useInput((action: Action, repeat) => {
    const s = useMonitorSetup.getState();
    if (s.step === "where") {
      const at = SIDES.findIndex((side) => side.id === s.side);
      if (action === "left" || action === "right") {
        const next = SIDES[Math.max(0, Math.min(SIDES.length - 1, at + (action === "left" ? -1 : 1)))];
        useMonitorSetup.setState({ side: next.id });
        return next.id === s.side ? "edge" : true;
      }
      if (action === "a" && !repeat) { void setEternal({ monitorSide: s.side }); useMonitorSetup.setState({ step: "size" }); return true; }
      if (action === "b" && !repeat) { close(false); return true; }
      return "silent";
    }
    if (s.step === "size") {
      if (action === "left" || action === "right") {
        const scale = nextScale(s.scale, action === "left" ? -1 : 1);
        useMonitorSetup.setState({ scale });
        return scale === s.scale ? "edge" : true;
      }
      if (action === "a" && !repeat) { void setEternal({ dockScale: s.scale }); useMonitorSetup.setState({ step: "rest" }); return true; }
      if (action === "b" && !repeat) { useMonitorSetup.setState({ step: "where", scale: safeScale(eternalSettings().dockScale) }); return true; }
      return "silent";
    }
    if (action === "a" && !repeat && !s.trying) { close(true); return true; }
    if (action === "b" && !repeat && !s.trying) { useMonitorSetup.setState({ step: "size" }); return true; }
    return "silent";
  }, Layer.modal + 7, state.open);
  if (!state.open || !present) return null;
  const stepIndex = ["where", "size", "rest"].indexOf(state.step);
  return <div className="core-msetup" role="dialog" aria-label={t("Set up the monitor")}>
    <div className="core-msetup-dots" aria-hidden="true">{[0, 1, 2].map((n) => <i key={n} className={n <= stepIndex ? "is-on" : undefined} />)}</div>
    {state.step === "where" && <div className="core-msetup-where" key="where">
      <h1>{t("Where is the monitor?")}</h1>
      <p>{t("Each screen shows its number. You pick the side.")}</p>
      <b className="core-msetup-number">1</b>
      <div className="core-msetup-sides">{SIDES.map((side) => <span key={side.id} className={`core-msetup-chip is-${side.id}${side.id === state.side ? " is-focused" : ""}`}>{t(side.label)}</span>)}</div>
    </div>}
    {state.step === "size" && <div className="core-msetup-size" key="size">
      <h1>{t("Read the monitor from your farthest seat")}</h1>
      <p>{t("Left and Right change it. Then look at it from the side, too.")}</p>
      <div className="core-msetup-ends"><span>{t("Smaller")}</span><span>{t("Bigger")}</span></div>
      <div className="core-msetup-slider" aria-label={t("How big should the words be?")}>
        <i className="core-msetup-fill" style={{ transform: `scaleX(${scaleFill(state.scale)})` }} />
        {DOCK_SCALES.map((value, n) => <i key={value} className="core-msetup-tick" style={{ left: `${(n / (DOCK_SCALES.length - 1)) * 100}%` }} />)}
        <i className="core-msetup-knobrail" style={{ transform: `translateX(${scaleFill(state.scale) * 100}%)` }}><i className="core-msetup-knob" /></i>
      </div>
      <div className="core-msetup-buttons"><span className="core-msetup-button is-primary is-focused">{t("Looks right")}</span><span className="core-msetup-button">{t("Back")}</span></div>
    </div>}
    {state.step === "rest" && <div className="core-msetup-rest" key="rest">
      <h1>{t("The last part, by itself")}</h1>
      <p>{t("About 20 seconds. The monitor may blink.")}</p>
      <div className="core-msetup-rows">{restRows(state.answers).map((row) => <div key={row.id} className="core-msetup-row">
        <div><strong>{t(row.main)}</strong><span>{t(row.second)}</span></div>
        <output className={row.good ? "is-good" : undefined}>{t(row.value)}</output>
      </div>)}</div>
      <p className="core-msetup-note">{t("It never goes above 120 Hz, to keep your card cool.")}</p>
      <div className="core-msetup-buttons"><span className={`core-msetup-button is-primary${state.trying ? "" : " is-focused"}`}>{t(state.trying ? "Trying" : "Done")}</span></div>
    </div>}
  </div>;
}
