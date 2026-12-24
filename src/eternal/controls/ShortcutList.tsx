// Core 3.1.0 (review A4, board Tour30Shortcuts): Home + L3 (Home + Start held on pads with no stick to click) opens one sheet
// with every shortcut, in the words of the controller in his hand; what it can't do is dimmed and says why (shortcutRows.ts).
// The same sheet in Core and over a game. Over a game it draws in the Control Center's own window, which Rust opens for it
// (guide.rs), as it does for the Control Center itself; closing it goes back to the game. B, or the same press again, closes it.
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { t } from "../../i18n";
import { Layer } from "../../input";
import { useStore } from "../../store";
import { controlCenterChild } from "../../controlCenterWindow";
import { OptionsSheet, type SheetSection } from "../ui/OptionsSheet";
import { closeControlCenter } from "./home";
import { shortcutTable, useHandPad } from "./shortcuts";
import { listContext, padNote, shortcutList } from "./shortcutRows";

type ListState = { open: boolean; pad: string | null; overGame: boolean; since: number };
export const useShortcutList = create<ListState>(() => ({ open: false, pad: null, overGame: false, since: 0 }));

const log = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:shortcuts] ${line}`)).catch(() => {}); };

/** Rust's "shortcutList" (shortcuts.ts): opens the list, or closes it when it's open (the same press again). */
export function toggleShortcutList(pad: string | null | undefined, where: "core" | "game") {
  const now = useShortcutList.getState();
  if (now.open) { closeShortcutList(); return; }
  useShortcutList.setState({ open: true, pad: pad ?? null, overGame: where === "game", since: performance.now() });
  log(`list opened ${where === "game" ? "over a game" : "in Core"} for ${pad ?? "an unknown pad"}`);
}

export function closeShortcutList() {
  const { open, overGame } = useShortcutList.getState();
  if (!open) return;
  useShortcutList.setState({ open: false });
  log("list closed");
  // Over a game the list came with the Control Center: both go, and the game is in front again.
  if (overGame && useStore.getState().overlay === "menu") closeControlCenter(false);
}

/** How long the list waits for the Control Center's window over a game before it gives up. */
const HOST_WAIT_MS = 2500;

export function ShortcutList() {
  const { open, pad, overGame, since } = useShortcutList();
  const handPad = useHandPad((state) => state.kind);
  const overlay = useStore((state) => state.overlay);
  const settings = useStore((state) => state.settings); // his table can change while it's open
  const host = overlay === "menu" ? controlCenterChild()?.document ?? null : null;
  const kind = pad ?? handPad;
  const sections = useMemo((): SheetSection[] => shortcutList(kind, shortcutTable()).map((section) => ({
    title: section.sub ? `${t(section.title)} · ${t(section.sub)}` : t(section.title),
    rows: section.rows.map((row) => ({
      id: row.id, label: t(row.does), value: row.press,
      sub: row.dim ? t(row.dim) : row.detail ? t(row.detail) : undefined,
      disabled: !!row.dim, run: () => "stay" as const,
    })),
  })), [kind, settings]); // eslint-disable-line react-hooks/exhaustive-deps

  // Over a game the sheet waits for the Control Center's window; if it never comes, nothing is left open.
  useEffect(() => {
    if (!open || !overGame || host) return;
    const timer = window.setTimeout(() => {
      if (!useShortcutList.getState().open || controlCenterChild()) return;
      log(`over a game: the Control Center's window didn't open in ${HOST_WAIT_MS} ms, so the list stays shut`);
      useShortcutList.setState({ open: false });
    }, HOST_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, overGame, host, since]);
  // The Control Center closed under it (Home, or the game came back): the list goes too.
  useEffect(() => {
    if (open && overGame && host === null && overlay !== "menu" && performance.now() - since > HOST_WAIT_MS) useShortcutList.setState({ open: false });
  }, [open, overGame, host, overlay, since]);

  const note = padNote(kind);
  return <OptionsSheet open={open && (!overGame || !!host)} title={t("Every shortcut")} context={t(listContext(kind))} sections={sections}
    host={host} priority={Layer.modal + 2} onClose={closeShortcutList}
    note={<>{note && <p>{t(note)}</p>}<p>{t("Change them in Settings › Controllers › Shortcuts.")}</p></>} />;
}
