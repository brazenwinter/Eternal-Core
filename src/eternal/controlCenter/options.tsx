// Core 2.3.0, one rule for every Control Center widget (his 2.2.0 tour note "All widgets (inconsistencies in controls, we
// need to chose a default and stick to it)", signed off 22 Dec; boards T22Controls and T22QuickResume): X opens the
// focused widget's options, one sheet from the right, on the card and inside it alike.
//
// - The sheet is a list: the D-pad and the left stick only move the focus, A presses the row in focus (a value row steps
//   to its next value and stays open, an action row runs and closes the sheet), B closes it, L2/R2 jump to the list's ends.
//   Buttons go through the controls map (src/eternal/controls/map.ts).
// - Core 2.4.0: it is Core's one Options sheet now (ui/OptionsSheet.tsx, the pages' sheet), drawn in the Control Center's
//   window; WidgetOptionsSheet below only turns the widgets' rows into its rows (code clean-up H4, step one).
// - A row with a stronger form (Close game → close fully) also answers hold A for one second with a filling ring (his
//   22 Dec answer: "hold A on any Close button closes fully").
// - While it's open the widget owns the pad (controls.tsx), so hold A doesn't pick the card up and Start doesn't expand it.
// It is drawn in the Control Center's own window, over everything there, and fades with Reduce Motion.
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useRightStick } from "../../input";
import { setWidgetOwnsPad } from "./controls";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, type SheetRow as UiSheetRow, type SheetSection } from "../ui/OptionsSheet";
import "./widgets23.css";

/** The hold to confirm (A held for a second with a ring: meaning forGood), from the controls map. */
export { CONFIRM_MS } from "../controls/map";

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

// Core 2.4.0: useHoldForGood (Now Playing's Close game) is gone: every Close button uses ../resume/closeFully.tsx's
// useHoldToCloseFully, one helper on the one hold rule.

/** 2.4.0 (code clean-up H4, step one): the widgets' X sheet is Core's one Options sheet (ui/OptionsSheet.tsx), drawn in the
 *  Control Center's window. This keeps the widgets' rows as they were written: a value row (`value`) or a choice
 *  (`chosen`) steps and stays open, an action closes the sheet, `forGood` is the hold A (1 s, ring) form. Mount it while
 *  open; `onClose` comes once the sheet has slid out. */
export function WidgetOptionsSheet({ title, meta, note, rows, start, onClose, priority, anchor }: {
  title: string; meta?: string; note?: string; rows: SheetRow[]; start?: string; onClose: () => void; priority: number;
  /** Any element in the Control Center's window: the sheet is drawn in that window. */
  anchor: { current: Element | null };
}) {
  const [host, setHost] = useState<Document | null>(null);
  const [open, setOpen] = useState(true);
  useLayoutEffect(() => { setHost(anchor.current?.ownerDocument ?? document); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The right stick turns no widget page underneath while the sheet is up.
  useRightStick(() => {}, priority, open);
  const sections: SheetSection[] = [{ rows: rows.map(sheetRow) }];
  if (!host) return null;
  return <OptionsSheet open={open} title={title} context={meta} sections={sections} note={note} priority={priority} initialId={start}
    host={host} onClose={() => setOpen(false)} onClosed={onClose} />;
}

/** A widget's row as a row of the one sheet. */
export function sheetRow(row: SheetRow): UiSheetRow {
  const stays = row.stay || row.value !== undefined || row.chosen !== undefined;
  return {
    id: row.id, label: row.title, sub: row.sub, icon: row.icon, value: row.value, chosen: row.chosen, danger: row.danger, disabled: row.disabled,
    run: () => { row.press(); return stays ? "stay" : undefined; },
    forGood: row.forGood ? row.forGood.run : undefined, forGoodLabel: row.forGood?.label,
  };
}
