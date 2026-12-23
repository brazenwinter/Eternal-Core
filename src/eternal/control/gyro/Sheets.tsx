// Core 3.0.0: the sheets Core Control's page opens over itself for the new parts.
// - Calibrate the gyro (M3GyroFeel): set it down, Core waits until it lies still, three seconds, done or "it moved".
// - Match your game (M3GyroFeel): Core turns you once round with the game's one full turn; Left and Right change it.
// - Building a radial menu (M3Radial): up to eight picks, each a picture (its name until you change it) and what it presses.
// - A button set (M3Sets): its name, picture, the button that switches to it and how, and what it changes from Gameplay.
// Each takes the controller while it shows (A, B, the D-pad; X stays Options where it means something) and says what it does.
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { useHints } from "../../../components/Hints";
import { t } from "../../../i18n";
import { reportProblem } from "../../notices/problem";
import { useInput } from "../../../input";
import { useMeanings } from "../../controls/useMeanings";
import { bindingLabel } from "../bindings";
import { BindingPicker } from "../BindingPicker";
import type { Recent } from "../pickerModel";
import { flickTest, gyroCalibrate, gyroState, type ButtonSet, type Calibration, type PadTune, type RadialPick } from "./api";
import { LineIcon, PICK_ICONS, pickIcon, SET_ICONS, setIcon } from "./icons";
import { counts, PAD_DEFAULT, setChanges, stepTurn, SWITCH_ORDER } from "./model";

const sheetMotion = { initial: { opacity: 0, x: 24 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: 24 },
  transition: { duration: .2, ease: [.2, 0, 0, 1] as const } };

// ——— Calibrate ———

export function CalibrateSheet({ padKey, priority, onClose }: { padKey: string; priority: number; onClose: () => void }) {
  const [state, setState] = useState<Calibration | null>(null);
  const start = () => { void gyroCalibrate(padKey).then(() => setState({ phase: "waiting" })).catch(() => setState({ phase: "noGyro" })); };
  useEffect(() => { start(); }, [padKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = setInterval(() => { void gyroState(padKey).then((page) => { if (page.calibration) setState(page.calibration); }).catch(() => {}); }, 150);
    return () => clearInterval(timer);
  }, [padKey]);
  const phase = state?.phase ?? "waiting";
  useInput((action) => {
    if (action === "home") return false; // Orbit and Activities (L3, R3) come first everywhere (shellButtons.ts)
    if (action === "a" && (phase === "moved" || phase === "noGyro")) { start(); return; }
    if (action === "a" && phase === "done") { onClose(); return; }
    if (action === "b") { onClose(); return; }
    return "silent";
  }, priority);
  useHints(phase === "moved" ? [["a", "Try again"], ["b", "Back"]] : phase === "done" ? [["a", "Done"], ["b", "Back"]] : [["b", "Back"]], priority);
  const progress = state?.phase === "holding" ? state.progress : phase === "done" ? 1 : 0;
  const [title, line] = phase === "waiting" ? [t("Set it down"), t("On a table or the arm of the couch. Core waits until it lies still, so there's nothing to time.")]
    : phase === "holding" ? [t("Keep it still"), t("Three seconds. No buttons, it starts by itself.")]
    : phase === "done" ? [t("Steady"), t("Saved for this controller, for every game. Pick it up and carry on.")]
    : phase === "moved" ? [t("It moved"), t("Nothing changed. Your old setting stays. A to try again.")]
    : [t("No gyro here"), t("Core can't read a gyro on this controller. A to try again.")];
  return <motion.div className="core-ctl-sheet core-m3-sheet" {...sheetMotion} role="dialog" aria-label={t("Calibrate the gyro")}>
    <div className="core-m3-card">
      <div className="core-ctl-sec">{t("Calibrate the gyro")}</div>
      <div className={`core-m3-ring is-${phase}`} aria-hidden="true">
        <svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" /><circle cx="60" cy="60" r="52" className="is-fill" style={{ strokeDashoffset: `${(1 - progress) * 326.7}` }} /></svg>
      </div>
      <h2>{title}</h2>
      <p className="core-ctl-q">{line}</p>
      <p className="core-m3-foot">{t("Only needed if your aim drifts by itself.")}</p>
    </div>
  </motion.div>;
}

// ——— Match your game ———

export function MatchSheet({ turn, priority, onChange, onClose }: { turn: number; priority: number; onChange: (turn: number) => void; onClose: () => void }) {
  const [value, setValue] = useState(turn);
  const [queued, setQueued] = useState(false);
  const step = (d: -1 | 1) => { const next = stepTurn(value, d); setValue(next); onChange(next); };
  useInput((action) => {
    if (action === "home") return false; // Orbit and Activities (L3, R3) come first everywhere (shellButtons.ts)
    if (action === "left" || action === "right") { step(action === "left" ? -1 : 1); return; }
    if (action === "a") {
      const tryTurn = () => flickTest(value).then(() => setQueued(true));
      void tryTurn().catch((error) => reportProblem({ area: "gyro", what: t("Core couldn't line up the turn"),
        why: t("The game's window didn't take the test turn"), action: { label: t("Try again"), run: tryTurn }, error }));
      return;
    }
    if (action === "b") { onClose(); return; }
    return "silent";
  }, priority);
  useHints([["a", "Turn me again"], ["dpadx", "Change it"], ["b", "That's right"]], priority);
  return <motion.div className="core-ctl-sheet core-m3-sheet" {...sheetMotion} role="dialog" aria-label={t("Match your game")}>
    <div className="core-m3-card">
      <div className="core-ctl-sec">{t("Once per game")}</div>
      <h2>{t("Match your game")}</h2>
      <p className="core-ctl-q">{t("Core turns you once around. Are you facing the same way? Every game turns at its own speed, so flick stick needs this.")}</p>
      <div className="core-m3-turn"><span className="core-ctl-m">{t("One full turn")}</span><b>‹ {counts(value)} ›</b></div>
      <p className="core-m3-foot">{queued ? t("Back to the game: Core turns you once round as soon as it's in front.") : t("Left and Right change it.")}</p>
    </div>
  </motion.div>;
}

// ——— Radial menu ———

/** The picks of a radial menu: Up and Down move, Left and Right change a pick's picture (and its name until you rename it), A
 *  sets what it presses, the last row adds one (up to eight). X removes the pick you're on. */
export function RadialEditor({ title, tune, recent, priority, onSave, onClose }: {
  title: string; tune: PadTune; recent: readonly Recent[]; priority: number; onSave: (picks: RadialPick[]) => void; onClose: () => void;
}) {
  const [picks, setPicks] = useState<RadialPick[]>(tune.picks ?? PAD_DEFAULT.picks);
  const [row, setRow] = useState(0);
  const [binding, setBinding] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const canAdd = picks.length < 8;
  const rows = picks.length + (canAdd ? 1 : 0);
  const save = (next: RadialPick[]) => { setPicks(next); onSave(next); };
  useEffect(() => { root.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [row]);
  const cycleIcon = (at: number, d: -1 | 1) => {
    const pick = picks[at];
    if (!pick) return "edge" as const;
    const index = PICK_ICONS.findIndex(([id]) => id === pick.icon);
    const next = PICK_ICONS[(index + d + PICK_ICONS.length) % PICK_ICONS.length];
    // A name that was the old picture's own follows the picture; one you gave it stays.
    const named = PICK_ICONS.some(([, label]) => label === pick.name) || !pick.name;
    save(picks.map((p, n) => (n === at ? { ...p, icon: next[0], name: named ? next[1] : p.name } : p)));
  };
  useInput((action) => {
    if (action === "home") return false; // Orbit and Activities (L3, R3) come first everywhere (shellButtons.ts)
    if (action === "up" || action === "down") {
      const next = row + (action === "up" ? -1 : 1);
      if (next < 0 || next >= rows) return "edge";
      setRow(next); return;
    }
    if (action === "left" || action === "right") return cycleIcon(row, action === "left" ? -1 : 1);
    if (action === "a") {
      if (row === picks.length && canAdd) {
        const [icon, name] = PICK_ICONS[picks.length % (PICK_ICONS.length - 1)];
        save([...picks, { name, icon, binding: "none" }]);
        setBinding(picks.length);
        return;
      }
      setBinding(row); return;
    }
    if (action === "b") { onClose(); return; }
    return "silent";
  }, priority, binding === null);
  useMeanings("sheet", {
    options: () => {
      if (row >= picks.length) return "edge";
      save(picks.filter((_, n) => n !== row));
      setRow((n) => Math.max(0, Math.min(n, picks.length - 2)));
    },
  }, priority + 1, binding === null);
  useHints([["a", row === picks.length ? "Add" : "What it presses"], ["dpadx", "Picture"], ["x", "Remove from the menu"], ["b", "Back"]], priority, binding === null);
  return <motion.div className="core-ctl-sheet core-m3-sheet" {...sheetMotion} role="dialog" aria-label={title}>
    <div className="core-m3-card is-list" ref={root}>
      <div className="core-ctl-row is-head"><span className="core-ctl-sec">{title}</span><span className="core-ctl-m">{t("{n} of 8", { n: picks.length })}</span></div>
      {picks.map((pick, n) => <div key={n} className={`core-ctl-opt core-m3-pick${n === row ? " is-focused" : ""}`}>
        <span className="core-m3-pick-name"><LineIcon path={pickIcon(pick.icon)[2]} className="core-m3-icon" />{pick.name || pickIcon(pick.icon)[1]}</span>
        <small>{pick.binding === "none" ? t("Nothing yet") : bindingLabel(pick.binding)}</small>
      </div>)}
      {canAdd && <div className={`core-ctl-opt core-m3-pick is-add${row === picks.length ? " is-focused" : ""}`}><span>{t("+ Add another")}</span></div>}
      <p className="core-m3-foot">{t("Each pick presses anything Core can press: a key, a button, a mouse click or a Core action. In a game: rest your thumb, slide to a pick, let go.")}</p>
    </div>
    {binding !== null && picks[binding] && <div className="core-ctl-picker-layer">
      <BindingPicker control="none" name={picks[binding].name || t("This pick")} current={picks[binding].binding} recent={recent} priority={priority + 5}
        onPick={(value) => { save(picks.map((p, n) => (n === binding ? { ...p, binding: value } : p))); setBinding(null); }}
        onClose={() => setBinding(null)} />
    </div>}
  </motion.div>;
}

// ——— A button set ———

const SET_NAMES = ["Menus", "Driving", "Flying", "Combat", "Walking", "Building", "My set"];

export function SetSheet({ set, has, nameOf, taken, priority, onChange, onRemove, onClose }: {
  set: ButtonSet; has: (control: string) => boolean; nameOf: (control: string) => string; taken: readonly string[]; priority: number;
  onChange: (change: Partial<ButtonSet>) => void; onRemove: () => void; onClose: () => void;
}) {
  const [row, setRow] = useState(0);
  const switches = ["", ...SWITCH_ORDER.filter((control) => has(control) && (!taken.includes(control) || control === set.switch))];
  const changes = setChanges(set);
  const items: { id: string; label: string; value: string; step?: (d: -1 | 1) => void; press?: () => void }[] = [
    { id: "name", label: t("Name"), value: t(set.name), step: (d) => {
      const at = SET_NAMES.indexOf(set.name);
      onChange({ name: SET_NAMES[(Math.max(0, at) + d + SET_NAMES.length) % SET_NAMES.length] });
    } },
    { id: "icon", label: t("Picture"), value: t(setIcon(set.icon)[1]), step: (d) => {
      const at = SET_ICONS.findIndex(([id]) => id === set.icon);
      onChange({ icon: SET_ICONS[(Math.max(0, at) + d + SET_ICONS.length) % SET_ICONS.length][0] });
    } },
    { id: "switch", label: t("Switch to it with"), value: set.switch ? nameOf(set.switch) : t("Nothing yet"), step: (d) => {
      const at = switches.indexOf(set.switch);
      const next = switches[at + d];
      if (next !== undefined) onChange({ switch: next });
    } },
    { id: "hold", label: set.switch ? t("{button} works", { button: nameOf(set.switch) }) : t("It works"), value: set.hold ? t("While held") : t("Press, and press again"),
      step: () => onChange({ hold: !set.hold }) },
    { id: "remove", label: t("Remove this set"), value: t("Gameplay stays"), press: onRemove },
  ];
  useInput((action) => {
    if (action === "home") return false; // Orbit and Activities (L3, R3) come first everywhere (shellButtons.ts)
    if (action === "up" || action === "down") {
      const next = row + (action === "up" ? -1 : 1);
      if (next < 0 || next >= items.length) return "edge";
      setRow(next); return;
    }
    if (action === "left" || action === "right") { const item = items[row]; if (!item.step) return "edge"; item.step(action === "left" ? -1 : 1); return; }
    if (action === "a") { const item = items[row]; if (item.press) item.press(); else item.step?.(1); return; }
    if (action === "b") { onClose(); return; }
    return "silent";
  }, priority);
  useHints([["a", "Change"], ["b", "Back"]], priority);
  return <motion.div className="core-ctl-sheet core-m3-sheet" {...sheetMotion} role="dialog" aria-label={set.name}>
    <div className="core-m3-card is-list">
      <div className="core-ctl-row is-head"><span className="core-ctl-sec"><LineIcon path={setIcon(set.icon)[2]} className="core-m3-icon" />{t(set.name)}</span>
        <span className="core-ctl-m">{changes ? t(changes === 1 ? "1 control" : "{n} controls", { n: changes }) : t("A copy of Gameplay")}</span></div>
      {items.map((item, n) => <div key={item.id} className={`core-ctl-opt${n === row ? " is-focused" : ""}${item.id === "remove" ? " is-danger" : ""}`}>
        <span>{item.label}</span><small>{item.step ? `‹ ${item.value} ›` : item.value}</small>
      </div>)}
      <p className="core-m3-foot">{t("The controls you change on this set belong to it. Anything you leave alone stays the same as Gameplay. Home and Select never change.")}</p>
    </div>
  </motion.div>;
}
