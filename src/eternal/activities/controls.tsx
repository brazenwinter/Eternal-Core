// Core 2.3.0 (the controls map, his 22 Dec rules): what the Activities drop (shell/CoreActivities.tsx) and the Activities
// page (ActivitiesPage.tsx) share. X opens the focused row's options: Clear and Clear all first, then Update, Start now or
// Cancel where they apply. A sideways flick of the right stick on a notice, or a finger's swipe on it (a touch screen, or
// two fingers on a trackpad), clears it; the row slides out the way it went and the next one takes the focus.
import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import { t } from "../../i18n";
import { sound } from "../../sound";
import { isSwipe } from "../controls/map";
import type { SheetRow } from "../controls/OptionsSheet";
import { noticeRows } from "./noticeRows";
import { pressSteamRow, steamRowAction, updateNotice, type Entry, type useActivityModel } from "./model";
import { coreSteamCheckWhy } from "../devices/steamInstall";
import { steamPhase } from "../devices/steamPhase";

type Model = ReturnType<typeof useActivityModel>;
/** How long a cleared notice slides out before it goes. */
export const SLIDE_MS = 200;

/** X's sheet for the focused row. `clearAll` clears what this view shows (the page's filter). */
export function activitySheetRows(model: Model, selected: Entry | undefined, clearAll: () => void, clearCount: number): SheetRow[] {
  const rows: SheetRow[] = [];
  if (selected?.kind === "notice" && !updateNotice(selected.notice)) rows.push({ id: "clear", label: t("Clear"), detail: t("This notice"), run: () => model.clearEntry(selected) });
  if (selected?.kind === "notice") rows.push(...noticeRows(selected.notice)); // Core 2.4.0: a notice's own rows (noticeRows.ts)
  if (clearCount) rows.push({ id: "clear-all", label: t("Clear all"), detail: clearCount === 1 ? t("1 notice") : t("{n} notices", { n: clearCount }), run: clearAll });
  if (selected?.kind === "update" && selected.game.actionable) rows.push({ id: "update", label: t("Update"), detail: selected.game.title, run: () => model.updateEntry(selected) });
  if (selected?.kind === "activity" && steamRowAction(selected.row) === "start") {
    rows.push({ id: "start", label: t("Start now"), detail: selected.row.title, run: () => { sound.success(); pressSteamRow(selected.row); } });
  }
  // 2.5.0: a suspended game holds the install (or the start): his press closes it, and Steam goes on.
  if (selected?.kind === "activity" && steamRowAction(selected.row) === "clear" && selected.row.gameId) {
    const step = steamPhase(selected.row.gameId);
    const game = step?.detail || t("the game");
    const row = selected.row;
    rows.push({ id: "close-game", label: step?.phase === "held" ? t("Close {game} and finish installing", { game }) : t("Close {game} and start", { game }),
      detail: row.title, run: () => { sound.success(); pressSteamRow(row); } });
  }
  // 2.4.0 (plan item 1): every step from this PC to Steam for a Steam download.
  if (selected?.kind === "activity" && selected.row.kind === "install" && selected.row.gameId?.startsWith("steam:")) {
    const row = selected.row;
    rows.push({ id: "check", label: t("Check why"), detail: row.title, run: () => coreSteamCheckWhy({ id: row.gameId!, name: row.title }) });
  }
  if (selected && model.canCancel(selected)) {
    rows.push({ id: "cancel", label: t("Cancel"), detail: selected.kind === "activity" ? selected.row.title : undefined, danger: true, run: () => model.clearEntry(selected) });
  }
  return rows;
}

/** A notice cleared by a flick or a swipe: it slides out that way, then goes. `leaving` marks the row. */
export function useNoticeLeave(model: Model, reduced: boolean | null) {
  const [leaving, setLeaving] = useState<{ id: string; side: -1 | 1 } | null>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const clearNotice = (entry: Entry | undefined, side: -1 | 1) => {
    if (entry?.kind !== "notice" || updateNotice(entry.notice) || leaving) { sound.edge(); return; }
    if (reduced) { model.clearEntry(entry); return; }
    setLeaving({ id: entry.id, side });
    timer.current = window.setTimeout(() => { setLeaving(null); model.clearEntry(entry); }, SLIDE_MS);
  };
  const leaveClass = (entry: Entry) => leaving?.id === entry.id ? (leaving.side < 0 ? " is-leaving-left" : " is-leaving-right") : "";
  return { leaving, clearNotice, leaveClass };
}

/** A finger's sideways swipe on a row: pointer handlers for a touch screen, wheel for a trackpad's two fingers.
 *  `swiped()` says whether the click that follows a swipe should be ignored. */
export function useSwipe(onSwipe: (entry: Entry, side: -1 | 1) => void) {
  const touch = useRef<{ id: number; x: number; y: number } | null>(null);
  const wheel = useRef({ dx: 0, at: 0 });
  const after = useRef(false);
  const handlers = (entry: Entry) => entry.kind !== "notice" ? {} : {
    onPointerDown: (event: PointerEvent<HTMLElement>) => { if (event.pointerType !== "mouse") touch.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const start = touch.current;
      touch.current = null;
      if (!start || start.id !== event.pointerId) return;
      const side = isSwipe(event.clientX - start.x, event.clientY - start.y, event.currentTarget.getBoundingClientRect().width);
      if (side) { after.current = true; onSwipe(entry, side); }
    },
    onPointerCancel: () => { touch.current = null; },
    onWheel: (event: WheelEvent<HTMLElement>) => {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      const now = performance.now();
      if (now - wheel.current.at > 300) wheel.current.dx = 0;
      wheel.current = { dx: wheel.current.dx + event.deltaX, at: now };
      const side = isSwipe(-wheel.current.dx, 0, event.currentTarget.getBoundingClientRect().width);
      if (side) { wheel.current.dx = 0; onSwipe(entry, side); }
    },
  };
  const swiped = () => { const was = after.current; after.current = false; return was; };
  return { handlers, swiped };
}
