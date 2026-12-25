// Core 3.3.0: where the focus goes on the Steam and Xbox pages of Friends, the way Discord's page moves (columns, each
// remembering the row it was left on; B goes back a column, then out). A page marks its columns [data-fr-col] in the order
// they stand, and its stops [data-fr-item] with a key ([data-fr-key]), the A hint ([data-fr-hint]) and, where X has
// something to offer, [data-fr-options]. It works in the page's own document, so the Control Center's window too.
// A stop marked [data-fr-log] is a box that scrolls: up and down read through it first, then move on.
import { useCallback, useLayoutEffect, useRef, useState, type FocusEvent, type RefObject } from "react";
import { navigationScrollBehavior, useInput } from "../../input";
import { nextCinemaFocus } from "../../views/cinemaFocus";

export type ColumnFocus = { col?: string; key?: string; hint?: string; options: boolean; index: number };
const NOWHERE: ColumnFocus = { options: false, index: 0 };
const ROOM = 28;

function reveal(item: HTMLElement) {
  const box = item.closest<HTMLElement>(".setup-scroll-viewport");
  if (!box) return;
  const row = item.getBoundingClientRect(), view = box.getBoundingClientRect();
  if (row.top < view.top + ROOM) box.scrollTop -= view.top + ROOM - row.top;
  else if (row.bottom > view.bottom - ROOM) box.scrollTop += row.bottom - view.bottom + ROOM;
}

export function useColumns(root: RefObject<HTMLElement | null>, { place, priority, active, reduced, onExit }: {
  /** The page's tab: each keeps its own memory of rows. */
  place: string; priority: number; active: boolean; reduced: boolean;
  /** B with nowhere further back. Without it the shell's own B follows. */
  onExit?: () => void;
}) {
  const [focus, setFocus] = useState<ColumnFocus>(NOWHERE);
  const memory = useRef<Record<string, string>>({});
  const plan = useRef<{ col?: string; key?: string } | null>(null);
  const [, again] = useState(0);

  const items = () => Array.from(root.current?.querySelectorAll<HTMLElement>("[data-fr-item]") ?? [])
    .filter((item) => item.checkVisibility({ visibilityProperty: true }) && !item.closest("[inert],[hidden]"));
  const colOf = (item: Element | null | undefined) => item?.closest<HTMLElement>("[data-fr-col]")?.dataset.frCol;
  const columns = () => [...new Set(items().map((item) => colOf(item)).filter((col): col is string => !!col))];
  const land = (item: HTMLElement | undefined) => {
    if (!item) return false;
    item.focus({ preventScroll: true });
    reveal(item);
    return true;
  };
  const enter = (col: string, key?: string) => {
    const mine = items().filter((item) => colOf(item) === col);
    const kept = key ?? memory.current[place + ":" + col];
    return land(mine.find((item) => item.dataset.frKey === kept) ?? mine.find((item) => item.getAttribute("aria-current") === "true")
      ?? mine.find((item) => item.hasAttribute("data-fr-entry")) ?? mine[0]);
  };

  const was = useRef({ place, active: false });
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { place, active };
    if (!active || !root.current) return;
    if (before.place !== place) plan.current ??= {}; // another tab: its first column
    else if (!before.active) plan.current ??= { col: focus.col };
    const cols = columns();
    if (!cols.length) return;
    const at = root.current.ownerDocument.activeElement;
    // Never lost: a row that went away gives the focus to its column.
    if (!plan.current && (!at || at === root.current.ownerDocument.body || !at.isConnected)) plan.current = { col: focus.col };
    if (plan.current) {
      const { col, key } = plan.current;
      // A column asked for by name is waited for while it isn't there yet (a chat still being read).
      if (key && col && !cols.includes(col)) {
        if (!at || !root.current.contains(at)) enter(cols[0]);
        return;
      }
      plan.current = null;
      enter(col && cols.includes(col) ? col : cols[0], key);
    }
    const now = root.current.ownerDocument.activeElement;
    if (now && root.current.contains(now)) note(now.closest<HTMLElement>("[data-fr-item]"));
  });

  function note(item: HTMLElement | null) {
    const col = colOf(item);
    if (!item || !col) return;
    if (item.dataset.frKey) memory.current[place + ":" + col] = item.dataset.frKey;
    const next: ColumnFocus = { col, key: item.dataset.frKey, hint: item.dataset.frHint, options: item.hasAttribute("data-fr-options"), index: columns().indexOf(col) };
    setFocus((old) => old.col === next.col && old.key === next.key && old.hint === next.hint && old.options === next.options && old.index === next.index ? old : next);
  }

  useInput((action, repeat) => {
    if (action !== "up" && action !== "down" && action !== "left" && action !== "right" && action !== "a" && action !== "b") return false;
    const page = root.current;
    const at = page?.ownerDocument.activeElement;
    const current = page && at && page.contains(at) ? at.closest<HTMLElement>("[data-fr-item]") : null;
    if (!current) {
      if (action === "b") { if (onExit) { onExit(); return; } return false; }
      plan.current = { col: focus.col };
      again((n) => n + 1);
      return "silent";
    }
    if (action === "a") {
      if (repeat) return "silent";
      current.click();
      return;
    }
    const cols = columns();
    const col = colOf(current) ?? cols[0];
    if (action === "b") {
      plan.current = null;
      const back = cols[cols.indexOf(col) - 1];
      if (back && enter(back)) return;
      if (onExit) { onExit(); return; }
      return false;
    }
    plan.current = null;
    if ((action === "up" || action === "down") && current.hasAttribute("data-fr-log")) {
      const most = current.scrollHeight - current.clientHeight;
      const left = action === "up" ? current.scrollTop : most - current.scrollTop;
      if (left > 2) {
        current.scrollBy({ top: current.clientHeight * (action === "up" ? -.6 : .6), behavior: repeat ? "instant" : navigationScrollBehavior(reduced) });
        return;
      }
    }
    const mine = items().filter((item) => colOf(item) === col);
    const next = nextCinemaFocus(mine, current, action);
    if (next) { land(next); return; }
    if (action === "up" || action === "down") return "edge";
    const side = cols[cols.indexOf(col) + (action === "left" ? -1 : 1)];
    return side && enter(side) ? undefined : "edge";
  }, priority, active);

  const focusLater = useCallback((col: string, key?: string) => { plan.current = { col, key }; again((n) => n + 1); }, []);
  const onFocus = (event: FocusEvent) => note((event.target as HTMLElement).closest<HTMLElement>("[data-fr-item]"));
  return { focus, onFocus, focusLater };
}
