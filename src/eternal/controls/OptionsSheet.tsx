// Core 2.3.0 (the controls map: "X = options for what's focused, in one sheet from the right", board T22GameView's sheet):
// a short sheet that slides in from the right with the focused item's actions, one row each, the old X action first and
// Remove or Delete last in red. Up and down move, A runs a row, B or X closes it; Start does nothing on an open sheet.
// Used by Activities (Clear, Clear all, then Update, Start now or Cancel) and the Shortcuts page.
//
// Core 3.0.0 (M3, "one options sheet"): there were two sheets that looked and slid differently. This one is now a thin
// adapter over Core's one sheet (ui/OptionsSheet.tsx): the same look, the same slide, the same buttons. Its callers keep
// their rows as they were (`detail` becomes the sheet's second line, `subject` sits beside the title), danger rows still go
// last, and a row still closes the sheet before it runs, as it always did here.
import type { ReactNode } from "react";
import { t } from "../../i18n";
import { OptionsSheet as Sheet, type SheetRow as SharedRow } from "../ui/OptionsSheet";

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

/** The pure part: this sheet's rows in the shared sheet's shape, danger rows last, each closing the sheet before it runs. */
export function sharedRows(rows: readonly SheetRow[], close: () => void): SharedRow[] {
  const ordered = [...rows.filter((row) => !row.danger), ...rows.filter((row) => row.danger)];
  return ordered.map((row) => ({
    id: row.id, label: row.label, sub: row.detail, icon: row.icon ?? CHEVRON, danger: row.danger,
    // "stay": the shared sheet doesn't close it a second time; this sheet closed before the row ran.
    run: () => { close(); row.run(); return "stay" as const; },
  }));
}

export function OptionsSheet({ open, title, subject, rows, priority, onClose, fit }: {
  open: boolean;
  /** 3.5.0 (T34Activities): only as tall as its choices. */
  fit?: boolean;
  title?: string;
  /** What the options are for (the notice's or game's name), beside the title. */
  subject?: string;
  rows: readonly SheetRow[];
  priority: number;
  onClose: () => void;
}) {
  return <Sheet open={open && rows.length > 0} title={t(title ?? "Options")} context={subject}
    sections={[{ rows: sharedRows(rows, onClose) }]} priority={priority} onClose={onClose} fit={fit} />;
}

const CHEVRON = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;
