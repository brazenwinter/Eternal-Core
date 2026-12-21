// The tester (board M2ControlTester): reads the same SDL state Core Control uses, so every button, both sticks and
// both triggers show as they are, Steam not needed. Only what this pad has appears. Hold B to leave, so B itself can
// be tested; every other press stays here. (Trackpads and gyro join in 2.1.0.)
import { useEffect, useRef, useState } from "react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { activeControls, nameOf, padFor } from "./controls";
import { pressed, useLivePads } from "./live";

const HOLD_MS = 1000;

function Stick({ label, x, y, inner }: { label: string; x: number; y: number; inner: number }) {
  const px = 110 + (x / 32767) * 98, py = 110 + (y / 32767) * 98;
  return <div className="core-ctl-test-card core-ctl-test-stick">
    <div className="core-ctl-sec">{label}</div>
    <div className="core-ctl-test-well">
      <div className="core-ctl-test-dead" style={{ inset: `${110 - inner * 1.1}px` }} />
      <div className="core-ctl-test-dot" style={{ left: px - 12, top: py - 12 }} />
    </div>
    <div className="core-ctl-q">{Math.hypot(x, y) > 1500 ? t("Touched · inner deadzone shaded") : t("At rest · inner deadzone shaded")}</div>
  </div>;
}

export function ControlTester({ padKey, onLeave }: { padKey?: string | null; onLeave: () => void }) {
  const pads = useLivePads(true);
  const pad = pads.find((item) => item.key === padKey) ?? pads.find((item) => item.player === 1) ?? pads[0];
  const def = padFor(pad?.kind);
  const lit = pad ? activeControls(pad.buttons, pad.axes, 0.08, 0.02) : new Set<string>();
  const [held, setHeld] = useState(0);
  const since = useRef<number | null>(null);
  // Every press stays in the tester; leaving is only a held B (read from the pad itself) or Esc on a keyboard.
  useInput((action, _repeat, _phase, origin) => {
    if (action === "home") return false;
    if (action === "b" && origin === "interface") { onLeave(); return; }
    return "silent";
  }, Layer.modal + 2);
  useHints([["b", "Hold to leave"]], Layer.modal + 2);
  const bDown = pressed(pad, 1);
  useEffect(() => {
    if (!bDown) { since.current = null; setHeld(0); return; }
    since.current ??= performance.now();
    const timer = setInterval(() => {
      const elapsed = performance.now() - (since.current ?? performance.now());
      setHeld(Math.min(1, elapsed / HOLD_MS));
      if (elapsed >= HOLD_MS) { clearInterval(timer); onLeave(); }
    }, 30);
    return () => clearInterval(timer);
  }, [bDown, onLeave]);
  const digitalTriggers = def.analog ? [] : def.names.filter(([id]) => id === "lt" || id === "rt");
  const buttons = [...def.names.filter(([id]) => !["ls", "rs", "lt", "rt"].includes(id)), ...digitalTriggers];
  const axes = pad?.axes ?? [0, 0, 0, 0, 0, 0];
  const trigger = (value: number) => Math.round(Math.max(0, value) / 32767 * 100);
  return <section className="core-ctl-tester" aria-label={t("Test your controller")}>
    <div className="core-ctl-tester-top">
      <h2>{t("Test your controller")}</h2>
      {pad ? <span className="core-ctl-pill">{pad.player ? `P${pad.player} · ` : ""}{def.kind === "generic" ? pad.name || def.label : t(def.label)}</span>
        : <span className="core-ctl-pill">{t("No controller yet")}</span>}
      <span className="core-ctl-pill">{t("Read by Core, Steam not needed")}</span>
    </div>
    {!pad ? <div className="core-ctl-empty">{t("Switch a controller on and press anything. It shows up here.")}</div> : <>
      <div className="core-ctl-tester-row">
        {def.sticks.includes("ls") && <Stick label={nameOf(def, "ls")} x={axes[0]} y={axes[1]} inner={6} />}
        {def.analog && <div className="core-ctl-test-card core-ctl-test-triggers">
          <div className="core-ctl-sec">{t("Triggers")}</div>
          {(["lt", "rt"] as const).map((id, n) => <div key={id} className="core-ctl-test-trigger">
            <div className="core-ctl-row"><span>{nameOf(def, id)}</span><span className="core-ctl-m">{trigger(axes[4 + n])}%</span></div>
            <div className="core-ctl-trk"><i style={{ width: `${trigger(axes[4 + n])}%` }} /></div>
          </div>)}
          <div className="core-ctl-m core-ctl-small">{t("Trackpads and gyro join the tester in 2.1.0.")}</div>
        </div>}
        {def.sticks.includes("rs") && <Stick label={nameOf(def, "rs")} x={axes[2]} y={axes[3]} inner={6} />}
      </div>
      <div className="core-ctl-test-card core-ctl-test-buttons">
        <div className="core-ctl-sec">{t("Buttons · {n} on this controller", { n: buttons.length })}</div>
        <div className="core-ctl-test-grid">
          {buttons.map(([id, label]) => <div key={id} className={`core-ctl-test-button${lit.has(id) ? " is-lit" : ""}`}>{label}</div>)}
        </div>
      </div>
      <div className="core-ctl-note">{t("The tester reads the same state Core Control uses. Only what this controller has appears. Hold B to leave, so B can be tested too.")}</div>
    </>}
    <div className="core-ctl-hold" aria-hidden={held === 0}><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="14" className="bg" />
      <circle cx="18" cy="18" r="14" className="fg" style={{ strokeDashoffset: 88 - 88 * held }} /></svg><span>{t("Hold B to leave")}</span></div>
  </section>;
}
