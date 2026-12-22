// Core 2.3.0 (the 22 Dec control rules): X's Options for Aster's list editors (Settings › Tabs, Stremio's sections), kept
// here so their words stay with Core's own screens. Hold A on a row picks it up too (holdToMove.ts).
import { t } from "../../i18n";
import { Layer } from "../../input";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "./OptionsSheet";

/** A row of a list editor: move it, show or hide it, and the editor's own extra rows (Change icon, Edit). */
export function EditorSheet({ name, canMove, onMove, onToggle, shown, extra = [], onClose }: {
  name: string; canMove: boolean; onMove: () => void; onToggle?: () => void; shown?: boolean;
  extra?: { id: string; label: string; icon: keyof typeof SHEET_ICONS; chevron?: boolean; run: () => void }[];
  onClose: () => void;
}) {
  const rows: SheetRow[] = [
    ...(canMove ? [{ id: "move", label: t("Move"), sub: t("Or hold A on it"), icon: SHEET_ICONS.move, run: onMove }] : []),
    ...(onToggle ? [{ id: "show", label: t("Show or hide"), icon: SHEET_ICONS.eye, value: shown === undefined ? undefined : shown ? t("Shown") : t("Hidden"),
      run: () => { onToggle(); return "stay" as const; } }] : []),
    ...extra.map((row) => ({ id: row.id, label: t(row.label), icon: SHEET_ICONS[row.icon], chevron: row.chevron, run: row.run })),
  ];
  return <OptionsSheet open context={name} priority={Layer.modal + 6} onClose={onClose} sections={[{ rows }]} />;
}
