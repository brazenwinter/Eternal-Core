// Core 2.3.0, one rule for every Control Center widget (his 2.2.0 tour note "All widgets (inconsistencies in controls, we
// need to chose a default and stick to it)", signed off 22 Dec; boards T22Controls and T22QuickResume): X opens the
// focused widget's options, one sheet from the right, on the card and inside it alike.
//
// - The sheet is a list: the D-pad and the left stick only move the focus, A presses the row in focus (a value row steps
//   to its next value and stays open, an action row runs and closes the sheet), B closes it, L2/R2 jump to the list's ends.
//   Buttons go through the controls map (src/eternal/controls/map.ts). The controls' own OptionsSheet draws in the main
//   window with Remove last; this one draws in the Control Center's window, takes value rows and keeps Close fully first
//   (his answer), so the widgets use it.
// - A row with a stronger form (Close game → close fully) also answers hold A for one second with a filling ring (his
//   22 Dec answer: "hold A on any Close button closes fully").
// - While it's open the widget owns the pad (controls.tsx), so hold A doesn't pick the card up and Start doesn't expand it.
// It is drawn in the Control Center's own window, over everything there, and fades with Reduce Motion.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { useInput, useRightStick } from "../../input";
import { useHints, type Hint } from "../../components/Hints";
import { HoldRing, usePressHold } from "../hold";
import { useReducedMotionSetting } from "../shell/marks";
import { setWidgetOwnsPad } from "./controls";
import { meaningOf, sideOf } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import "./widgets23.css";

/** The hold to confirm (A held for a second with a ring: meaning forGood), from the controls map. */
export { CONFIRM_MS } from "../controls/map";
import { CONFIRM_MS } from "../controls/map";

export type SheetRow = {
  id: string;
  title: string;
  sub?: string;
  icon?: ReactNode;
  /** A value row: what's set, in a pill on the right; A steps it and the sheet stays open. */
  value?: string;
  /** A choice in a list of choices (the overlay's levels): a radio, "Showing" beside the one in use. */
  chosen?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Keep the sheet open after A (values and choices stay open by themselves). */
  stay?: boolean;
  press: () => void;
  /** The row's stronger form, on hold A (1 s, ring): Close → close fully. */
  forGood?: { run: () => void; label: string };
};

/** One options sheet per widget at a time. `open` is set while it shows. */
export function useWidgetOptions(id: string, active: boolean, priority: number) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!active) setOpen(false); }, [active]);
  useEffect(() => {
    if (!open) return;
    setWidgetOwnsPad(`${id}:options`, { inside: true, busy: true });
    return () => setWidgetOwnsPad(`${id}:options`, null);
  }, [id, open]);
  // X: options, on the card and inside it (the controls map's meaning).
  useMeanings("widgetCard", { options: () => { setOpen(true); return "silent"; } }, priority, active && !open);
  return { open, show: () => setOpen(true), close: () => setOpen(false) };
}

/** Hold A (1 s, the ring) for a row's stronger form while `active` (the row has the focus): a tap is the row's own press.
 *  The Control Center's Close game rows use it; build/2.3-shell's useHoldToCloseFully (src/eternal/resume/closeFully.tsx)
 *  is the same rule for every Close button in Core, and can take its place once both are merged. */
export function useHoldForGood({ active, priority, tap, forGood }: { active: boolean; priority: number; tap: () => void; forGood: () => void }) {
  const hold = usePressHold({ action: "a", ms: CONFIRM_MS, onTap: tap, onDone: forGood });
  useInput((action, repeat, phase, origin, key) => action === "a" ? hold.handle(repeat, phase, origin, key) : false,
    priority, active, hold.holdRepeat); // meaning: forGood
  return hold;
}

export function WidgetOptionsSheet({ title, meta, note, rows, start, onClose, priority, anchor }: {
  title: string; meta?: string; note?: string; rows: SheetRow[]; start?: string; onClose: () => void; priority: number;
  /** Any element in the Control Center's window: the sheet is drawn in that window. */
  anchor: { current: Element | null };
}) {
  const reduced = useReducedMotionSetting();
  const [focus, setFocus] = useState(() => start && rows.some((row) => row.id === start && !row.disabled) ? start
    : rows.find((row) => !row.disabled)?.id ?? rows[0]?.id ?? "");
  const [host, setHost] = useState<Document | null>(null);
  const [closing, setClosing] = useState(false);
  const sheet = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { setHost(anchor.current?.ownerDocument ?? document); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const at = Math.max(0, rows.findIndex((row) => row.id === focus));
  const row = rows[at];
  const latest = useRef({ row });
  latest.current = { row };

  const close = () => setClosing(true);
  const run = (target: SheetRow | undefined) => {
    if (!target || target.disabled) return;
    target.press();
    if (!target.stay && target.value === undefined && target.chosen === undefined) close();
  };
  const hold = usePressHold({ action: "a", ms: CONFIRM_MS,
    onTap: () => run(latest.current.row),
    onDone: () => { const target = latest.current.row; if (target?.forGood && !target.disabled) { target.forGood.run(); close(); } } });

  const step = (direction: -1 | 1) => {
    for (let next = at + direction; next >= 0 && next < rows.length; next += direction) {
      if (!rows[next].disabled) { setFocus(rows[next].id); return true; }
    }
    return false;
  };
  const end = (last: boolean) => {
    const enabled = rows.filter((item) => !item.disabled);
    const target = last ? enabled[enabled.length - 1] : enabled[0];
    if (target) setFocus(target.id);
  };
  useInput((action, repeat, phase, origin, key) => {
    if (closing) return "silent";
    if (action === "home") return false;
    if (action === "a") {
      if (row?.forGood && !row.disabled) return hold.handle(repeat, phase, origin, key);
      if (repeat || phase === "release") return "silent";
      run(row);
      return "silent";
    }
    if (action === "b") { if (!repeat) close(); return "silent"; }
    if (action === "up" || action === "down") return step(action === "up" ? -1 : 1) ? undefined : "edge";
    // The rest by the controls map's meaning in a sheet: L2/R2 the list's ends; Y (search, hold Y Jarvis), L1/R1 and the
    // shell's buttons go on to the Control Center; anything else (Start, X) does nothing on an open sheet.
    const meaning = meaningOf(action, "tap", "sheet");
    if (meaning === "listEnds") { end(sideOf(meaning, action) > 0); return; }
    if (meaning === "search" || meaning === "tabs" || action === "l3" || action === "r3") return false;
    return "silent";
  }, priority, !!host, hold.holdRepeat);
  // The right stick scrolls nothing here and turns no widget page underneath.
  useRightStick(() => {}, priority, !!host);
  const hints: Hint[] = [["a", row?.value !== undefined || row?.chosen !== undefined ? "Next choice" : "Select"],
    ...(row?.forGood ? [["a", row.forGood.label] as Hint] : []), ["b", "Back"]];
  useHints(hints, priority, !!host && !closing);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-core-row="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  // In from the right, and back out; Reduce Motion only fades.
  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el?.animate || !host) return;
    el.animate(reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translateX(2.5rem)" }, { opacity: 1, transform: "none" }],
      { duration: reduced ? 120 : 220, easing: "cubic-bezier(.2,.8,.25,1)", fill: "backwards" });
  }, [host]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!closing) return;
    const el = sheet.current;
    if (!el?.animate) { onClose(); return; }
    const motion = el.animate(reduced ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(2.5rem)" }],
      { duration: reduced ? 100 : 160, easing: "cubic-bezier(.4,0,.9,.6)", fill: "forwards" });
    let done = false;
    const finish = () => { if (!done) { done = true; onClose(); } };
    motion.onfinish = finish; motion.oncancel = finish;
    const fallback = window.setTimeout(finish, 320);
    return () => window.clearTimeout(fallback);
  }, [closing]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!host) return null;
  return createPortal(<div className="core-wopt" role="presentation">
    <section ref={sheet} className="core-wopt-sheet" role="dialog" aria-modal="true" aria-label={t("{title} options", { title })}>
      <header className="core-wopt-head"><b>{title}</b>{meta && <span>{meta}</span>}</header>
      <div className="core-wopt-list" ref={list} role="menu">
        {rows.map((item) => {
          const focused = item.id === focus;
          return <button key={item.id} type="button" tabIndex={-1} role="menuitem" data-core-row={item.id} disabled={item.disabled}
            className={`core-wopt-row${focused ? " is-focused" : ""}${item.danger ? " is-danger" : ""}${item.disabled ? " is-disabled" : ""}`}
            onClick={() => { setFocus(item.id); run(item); }}>
            {item.chosen !== undefined ? <span className={`core-np-ovl-radio${item.chosen ? " is-on" : ""}`} />
              : <span className="core-wopt-icon">{item.icon}</span>}
            <span className="core-wopt-copy"><strong>{item.title}</strong>{item.sub && <small>{item.sub}</small>}</span>
            {item.value !== undefined ? <span className="core-vpill">{item.value}</span>
              : item.chosen ? <span className="core-wopt-state">{t("Showing")}</span> : <span />}
            {focused && item.forGood && hold.holding && <span className="core-wopt-ring"><HoldRing state={hold} /></span>}
          </button>;
        })}
      </div>
      {note && <p className="core-wopt-note">{note}</p>}
    </section>
  </div>, host.body);
}
