// Core 2.3.0 (the 2.2.0 tour's control rules, 22 Dec: "X is options everywhere"): one Options sheet for Core's pages,
// sliding in from the right as the game page's does (boards T22Apps, T22Stremio). X on a page opens it for what's focused:
// the item's own actions, the old X action first, Remove/Delete last and in red. A picks a row, B (or X again) closes it,
// Start does nothing on an open sheet. A row with a stronger form (Close app → force it closed) takes hold A for 1 s
// with a filling ring. A value row ("stay") changes on press and keeps the sheet open, as Core's widget buttons do.
// Used by Apps, Forge, Streaming, Customization, Media, Club, Music, Live TV, Discord, Health and the Core Control page.
// Core 2.4.0 (code clean-up H4, step one: "X is options everywhere" needs one sheet): the Control Center's widgets use this
// sheet too (controlCenter/options.tsx adapts their rows). For them it draws in the Control Center's own window (`host`)
// and over it, a row can be one of a list of choices (`chosen`: a radio, "Showing" beside the one in use), L2/R2 jump to
// the list's ends, and `onClosed` says when the slide out has finished.
// Core 3.0.0 (M3, "one options sheet"): this is the only sheet. controls/OptionsSheet.tsx (Activities, Shortcuts) is a thin
// adapter over it, and every sheet slides the same way (sheetSlide). X closes it as well as B.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useHints, type Hint } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { ease } from "../../motion";
import { HoldRing } from "../hold";
import { CONFIRM_MS } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import "./options-sheet.css";
import { CURVE, SEC } from "../look/motion";
import { traceMove } from "../look/motionTrace";

/** The shell's own buttons pass through an open sheet (Orbit, Activities, search and Jarvis, View's shortcuts, Home). */
export const SHELL_PASS: ReadonlySet<Action> = new Set<Action>(["l3", "r3", "y", "search", "view", "home"]);

/** 3.0.0 (M3, "one options sheet"): the one slide every sheet uses, the game page's included (game/options.tsx
 *  coreSheetMotion has the same numbers). In from the right on the travel speed and ease-out, out on the base speed and
 *  ease-in; Reduce Motion keeps a short fade and no travel. A press while it moves reverses it from where it is. */
export function sheetSlide(reduced: boolean) {
  return reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: SEC.fast, ease: CURVE.out } },
      exit: { opacity: 0, transition: { duration: SEC.fast, ease: CURVE.in } } }
    : { initial: { x: "100%", opacity: 0 }, animate: { x: 0, opacity: 1, transition: { duration: SEC.move, ease: CURVE.out } },
      exit: { x: "100%", opacity: 0, transition: { duration: SEC.base, ease: CURVE.in } } };
}

export type SheetRow = {
  id: string;
  label: string;
  sub?: string;
  icon?: ReactNode;
  /** The current value, shown at the right; the row changes it on press. */
  value?: string;
  chevron?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Return "stay" to keep the sheet open (a value row). */
  run: () => void | "stay" | Promise<unknown>;
  /** Hold A (1 s, ring): the row's stronger form, done for good. */
  forGood?: () => void;
  /** What the hold does, for the hint ("force it closed"). */
  forGoodLabel?: string;
  /** 2.4.0: a choice in a list of choices: a radio in the icon's place, "Showing" beside the one in use. */
  chosen?: boolean;
};

export type SheetSection = { title?: string; rows: SheetRow[] };

const CHEVRON = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;

/** A small line icon in the sheet's own style. */
export const sheetIcon = (d: ReactNode) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{typeof d === "string" ? <path d={d} /> : d}</svg>;

export const SHEET_ICONS = {
  play: sheetIcon(<path d="M7 4v16l13-8z" fill="currentColor" stroke="none" />),
  pip: sheetIcon(<><rect x="3" y="4" width="18" height="16" rx="2" /><rect x="11" y="11" width="8" height="7" rx="1" fill="currentColor" /></>),
  close: sheetIcon("M6 6l12 12M18 6 6 18"),
  pin: sheetIcon(<><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="10" r="2.6" /></>),
  image: sheetIcon(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.7" /><path d="m21 16-5-5-8.5 8.5" /></>),
  sliders: sheetIcon(<><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>),
  shield: sheetIcon(<><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" /><path d="m9 12 2 2 4-4" /></>),
  trash: sheetIcon("M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"),
  download: sheetIcon("M12 3.5v12M6.75 10.25 12 15.5l5.25-5.25M4.5 20.5h15"),
  list: sheetIcon("M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"),
  subtitles: sheetIcon(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M7 15h4M13 15h4M7 11h10" /></>),
  folder: sheetIcon("M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"),
  check: sheetIcon(<><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>),
  star: sheetIcon("m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"),
  undo: sheetIcon("M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3"),
  share: sheetIcon("M12 3v13M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"),
  refresh: sheetIcon("M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"),
  sort: sheetIcon("M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"),
  filter: sheetIcon("M3 5h18l-7 8v6l-4 2v-8z"),
  power: sheetIcon("M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0"),
  library: sheetIcon("M4 4h4v16H4zM10 4h4v16h-4zM16 5l3.5-1 2.5 15-3.5 1z"),
  note: sheetIcon("M9 18V6l11-3v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm11-3a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"),
  move: sheetIcon("M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"),
  key: sheetIcon(<><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9M17 6l3 3M14.5 8.5l2 2" /></>),
  eye: sheetIcon("M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"),
  mic: sheetIcon("M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11a7 7 0 0 0 14 0M12 18v3"),
  external: sheetIcon("M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"),
};

/** The rows of all sections in order, skipping disabled ones for focus. */
const flat = (sections: SheetSection[]) => sections.flatMap((section) => section.rows);

/**
 * The sheet. Mount it while open (`open`), or always with `open` false so it can slide out. `priority` defaults to the
 * modal layer, so it sits over the page that opened it.
 */
export function OptionsSheet({ open, title, context, sections, onClose, note, priority = Layer.modal, initialId, host, onClosed, lead, fit }: {
  open: boolean;
  /** 3.5.0 (board T34Activities, "X opens a menu only as tall as its choices"): the sheet ends under its last row. */
  fit?: boolean;
  title?: string;
  context?: string;
  /** 2.5.0: what the sheet is about, drawn between its heading and its rows (an episode's picture, title and summary). */
  lead?: ReactNode;
  sections: SheetSection[];
  onClose: () => void;
  note?: ReactNode;
  priority?: number;
  initialId?: string;
  /** 2.4.0: the document to draw in (the Control Center's own window over a game); drawn over everything there. */
  host?: Document | null;
  /** 2.4.0: called once the sheet has slid out after `open` turned false. */
  onClosed?: () => void;
}) {
  const reduced = !!useReducedMotion();
  const layer = useRef<HTMLDivElement>(null);
  // M4: one [motion] line per opening (frames during the slide, press to first movement), only on his PC.
  useLayoutEffect(() => { if (open) traceMove("sheet", { el: layer.current, view: host?.defaultView ?? undefined }); }, [open, host]);
  return createPortal(<AnimatePresence onExitComplete={onClosed}>{open && <motion.div key="sheet" ref={layer} className={`core-sheet-layer${host ? " is-hosted" : ""}`}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? SEC.fast : SEC.base, ease }}>
    <div className="core-sheet-scrim" onClick={onClose} aria-hidden="true" />
    <motion.section className={`core-sheet${fit ? " is-fit" : ""}`} role="dialog" aria-label={title ?? t("Options")} {...sheetSlide(reduced)}>
      <SheetBody title={title} context={context} sections={sections} onClose={onClose} note={note} priority={priority} initialId={initialId} lead={lead} />
    </motion.section>
  </motion.div>}</AnimatePresence>, (host ?? document).body);
}

function SheetBody({ title, context, sections, onClose, note, priority, initialId, lead }: {
  title?: string; context?: string; sections: SheetSection[]; onClose: () => void; note?: ReactNode; priority: number; initialId?: string; lead?: ReactNode;
}) {
  const rows = flat(sections);
  const startAt = Math.max(0, rows.findIndex((row) => row.id === initialId && !row.disabled));
  const [focus, setFocus] = useState(() => (rows[startAt]?.disabled ? rows.findIndex((row) => !row.disabled) : startAt));
  const at = Math.max(0, Math.min(focus, rows.length - 1));
  const current = rows[at];
  const list = useRef<HTMLDivElement>(null);
  // Core 3.4.0 (code check N0563): a sheet sliding out answers nothing, so a quick second A can't run a row twice
  // (a toggle would undo itself); the press stops at the sheet instead of reaching the page under it.
  const present = useIsPresent();

  const pick = (row: SheetRow | undefined) => {
    if (!row || row.disabled) return;
    const result = row.run();
    if (result !== "stay") onClose();
  };
  const step = (by: number) => {
    for (let next = at + by; next >= 0 && next < rows.length; next += by) {
      if (!rows[next].disabled) { setFocus(next); return; }
    }
    return "edge" as const;
  };
  // Up and down move; everything else stops here (Start on an open sheet does nothing, X and the tabs don't reach the
  // page under it), except the shell's own buttons. The meanings below sit on the same layer and, registered later, answer first.
  useInput((action) => {
    if (!present) return SHELL_PASS.has(action) ? false : "silent";
    if (action === "up") return step(-1);
    if (action === "down") return step(1);
    // X opened the sheet, so X closes it again (3.0.0: the Activities sheet did; now every sheet does).
    if (action === "x") { onClose(); return "silent"; }
    return SHELL_PASS.has(action) ? false : "silent";
  }, priority, true);
  // L2/R2: the first and the last row that can be picked (2.4.0, as the widgets' sheet did).
  const end = (last: boolean) => {
    const enabled = rows.map((row, index) => ({ row, index })).filter(({ row }) => !row.disabled);
    const target = last ? enabled[enabled.length - 1] : enabled[0];
    if (target) setFocus(target.index);
  };
  const { ring } = useMeanings("sheet", {
    select: () => pick(current),
    forGood: current?.forGood && !current.disabled ? () => { current.forGood?.(); onClose(); } : undefined,
    back: () => onClose(),
    listEnds: (side) => { end(side > 0); return "silent"; },
  }, priority, present);
  const hold = { holding: !!ring?.holding, ms: ring?.ms ?? CONFIRM_MS };

  const hints: Hint[] = [["a", current?.forGood ? `Select · hold: ${current.forGoodLabel ?? "close fully"}` : "Select"], ["b", "Close"]];
  useHints(hints, priority, present);

  useEffect(() => {
    const box = list.current;
    const el = box?.querySelector<HTMLElement>(".is-focused");
    if (!box || !el) return;
    const top = el.offsetTop - box.clientHeight * .25;
    if (el.offsetTop < box.scrollTop || el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTo({ top: Math.max(0, top) });
  }, [at]);

  let index = -1;
  return <>
    <header className="core-sheet-head">
      <h2>{title ?? t("Options")}</h2>
      {context && <span className="core-sheet-context">{context}</span>}
    </header>
    {lead}
    <div className="core-sheet-list" ref={list}>
      {sections.map((section, s) => <div className="core-sheet-section" key={section.title ?? `s${s}`}>
        {section.title && <div className="core-sheet-section-title">{section.title}</div>}
        {section.rows.map((row) => {
          index += 1;
          const mine = index;
          const focused = mine === at;
          return <div key={row.id} role="button" data-ui-click="" aria-disabled={row.disabled || undefined}
            className={`core-sheet-row${focused ? " is-focused" : ""}${row.danger ? " is-danger" : ""}${row.disabled ? " is-disabled" : ""}`}
            onClick={() => (focused ? pick(row) : !row.disabled && setFocus(mine))}>
            {row.chosen !== undefined ? <span className="core-sheet-icon is-radio"><span className={`core-sheet-radio${row.chosen ? " is-on" : ""}`} /></span>
              : <span className="core-sheet-icon">{row.icon}{focused && row.forGood && <HoldRing state={hold} />}</span>}
            <span className="core-sheet-text">
              <span className="core-sheet-label">{row.label}</span>
              {row.sub && <span className="core-sheet-sub">{row.sub}</span>}
            </span>
            <span className="core-sheet-end">
              {row.value !== undefined && <span className="core-sheet-value">{row.value}</span>}
              {row.chosen && <span className="core-sheet-showing">{t("Showing")}</span>}
              {row.chevron && CHEVRON}
            </span>
          </div>;
        })}
      </div>)}
    </div>
    {note && <div className="core-sheet-note">{note}</div>}
  </>;
}
