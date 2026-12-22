// Core 2.3.0 (the controls map: "X = options for what's focused, in one sheet from the right", board T22GameView's sheet):
// a short sheet that slides in from the right with the focused item's actions, one row each, the old X action first and
// Remove or Delete last in red. Up and down move, A runs a row, B or X closes it; Start does nothing on an open sheet.
// Used by Activities (Clear, Clear all, then Update, Start now or Cancel); any screen can use it.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { useInput } from "../../input";
import { sound } from "../../sound";
import { hint } from "./map";
import "./options-sheet.css";

export type SheetRow = {
  id: string;
  label: string;
  /** A second line: what the row does to what. */
  detail?: string;
  icon?: ReactNode;
  /** Remove, Delete, Cancel: drawn in red, and kept last. */
  danger?: boolean;
  run: () => void;
};

export function OptionsSheet({ open, title, subject, rows, priority, onClose }: {
  open: boolean;
  title?: string;
  /** What the options are for (the notice's or game's name), beside the title. */
  subject?: string;
  rows: readonly SheetRow[];
  priority: number;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const [at, setAt] = useState(0);
  const list = [...rows.filter((row) => !row.danger), ...rows.filter((row) => row.danger)];
  useEffect(() => { if (open) setAt(0); }, [open]);
  const index = Math.min(at, list.length - 1);
  useInput((action, repeat) => {
    if (action === "up" || action === "down") {
      const next = index + (action === "up" ? -1 : 1);
      if (next < 0 || next >= list.length) return "edge";
      setAt(next);
      return;
    }
    if (repeat) return "silent";
    if (action === "a") { const row = list[index]; if (row) { onClose(); row.run(); } return "silent"; }
    if (action === "b" || action === "x") { sound.back(); onClose(); return "silent"; }
    // Everything else (Start, the shoulders, Y) does nothing on an open sheet; L3, R3, Home and View are the shell's.
    if (action === "l3" || action === "r3" || action === "home" || action === "view") return false;
    return "silent";
  }, priority, open);
  useHints([hint("select"), hint("back", "Close")], priority, open);
  const host = typeof document !== "undefined" ? document.querySelector(".app") ?? document.body : null;
  if (!host) return null;
  return createPortal(<AnimatePresence>{open && list.length > 0 && <motion.section key="sheet" className="core-options-sheet" role="dialog"
    aria-label={t(title ?? "Options")}
    initial={reduced ? { opacity: 0 } : { x: "105%" }} animate={reduced ? { opacity: 1 } : { x: 0 }}
    exit={reduced ? { opacity: 0 } : { x: "105%" }} transition={{ duration: reduced ? .12 : .32, ease: [0.16, 1, 0.3, 1] }}>
    <header className="core-options-sheet-head"><h2>{t(title ?? "Options")}</h2>{subject && <span>{subject}</span>}</header>
    <div className="core-options-sheet-rows" role="menu">
      {list.map((row, n) => <button key={row.id} type="button" role="menuitem"
        className={`core-options-sheet-row${n === index ? " is-focused" : ""}${row.danger ? " is-danger" : ""}`}
        onMouseEnter={() => setAt(n)} onClick={() => { onClose(); row.run(); }}>
        <span className="core-options-sheet-icon" aria-hidden="true">{row.icon ?? <Dot />}</span>
        <span className="core-options-sheet-words"><span className="core-options-sheet-label">{row.label}</span>
          {row.detail && <span className="core-options-sheet-detail">{row.detail}</span>}</span>
      </button>)}
    </div>
  </motion.section>}</AnimatePresence>, host);
}

const Dot = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="m9 6 6 6-6 6" /></svg>;
