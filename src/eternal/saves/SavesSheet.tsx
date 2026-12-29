// Core 3.1.0: the one sheet for save questions and the pairing offer (saves/api.ts), on the shared Options sheet: two rows,
// each saying what it keeps. B (or X) is "later": nothing changes on either side. Mounted once in CoreViews.
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { useSaves } from "./api";

const ICONS: Record<string, keyof typeof SHEET_ICONS> = {
  server: "download", local: "share", send: "share", later: "undo", "not-now": "undo", again: "refresh", without: "play", resume: "play", "close-and-load": "download", forget: "key", keep: "check", unpair: "key",
};

export function SavesSheet() {
  const sheet = useSaves((state) => state.sheet);
  return <OptionsSheet open={!!sheet} title={sheet?.title} context={sheet?.context} note={sheet?.note}
    onClose={() => sheet?.onBack()}
    sections={sheet ? [{ rows: sheet.rows.map((row) => ({ id: row.id, label: row.label, sub: row.sub, icon: SHEET_ICONS[ICONS[row.id] ?? "check"],
      run: () => { row.run(); return "stay" as const; } })) }] : []} />;
}
