// Core 2.4.0: the DOM side of Music's focus by rows (./rows.ts has the rules and the tests). A screen draws each row as an
// element with data-cm-row="<id>" and data-cm-layout ("line", "cols:2", "lines:3"); its items inside carry data-cm="<key>"
// as before. On each press the rows are read from the page in order, the pure model picks the next item, and the page
// scrolls so the focused row sits a third of the way down (rails scroll sideways keeping a tile of lead).
//
// After the right stick has scrolled the page, the focused item may be off screen; the next D-pad press then starts from
// the row nearest the focus line instead of jumping back.
import { useRef } from "react";
import { navigationScrollBehavior } from "../../../input";
import { endOf, focusLine, linesOf, railOf, railScroll, step, type FocusDir, type FocusRow, type RowLayout, type RowMemory } from "./rows";

export type DomRow = FocusRow & { el: HTMLElement; items: HTMLElement[] };

export function layoutOf(text: string | undefined): RowLayout {
  const [kind, n] = (text ?? "line").split(":");
  if (kind === "cols") return { kind: "cols", n: Math.max(1, Number(n) || 1) };
  if (kind === "lines") return { kind: "lines", n: Math.max(1, Number(n) || 1) };
  return { kind: "line" };
}
export const layoutText = (layout: RowLayout) => layout.kind === "line" ? "line" : `${layout.kind}:${layout.n}`;

const usable = (node: HTMLElement) => !node.matches(":disabled") && node.getAttribute("aria-disabled") !== "true";

export { linesOf };

function measured(row: DomRow): DomRow[] {
  const lengths = linesOf(row.items.map((item) => { const box = item.getBoundingClientRect(); return { top: box.top, bottom: box.bottom }; }));
  const n = lengths[0] ?? 1;
  if (lengths.length === 1) return [{ ...row, layout: { kind: "line" } }];
  if (lengths.slice(0, -1).every((length) => length === n) && lengths[lengths.length - 1] <= n) return [{ ...row, layout: { kind: "cols", n } }];
  const out: DomRow[] = [];
  let at = 0;
  lengths.forEach((length, line) => {
    const items = row.items.slice(at, at + length);
    at += length;
    out.push({ ...row, id: `${row.id}#${line}`, items, count: items.length, layout: { kind: "line" } });
  });
  return out;
}

/** The rows inside `root`, in page order, each with its focusable items. An item outside any row is a row of its own, so
 *  nothing on a page can be left out of reach. */
export function readRows(root: HTMLElement | null): DomRow[] {
  if (!root) return [];
  const rows: DomRow[] = [];
  let last: HTMLElement | null = null;
  for (const node of Array.from(root.querySelectorAll<HTMLElement>("[data-cm]"))) {
    if (!usable(node) || node.hasAttribute("data-cm-bar")) continue;
    const el = node.closest<HTMLElement>("[data-cm-row]");
    if (el && el === last) { rows[rows.length - 1].items.push(node); continue; }
    last = el;
    rows.push({ id: el?.dataset.cmRow ?? `item:${node.dataset.cm}`, el: el ?? node, items: [node], count: 0, layout: { kind: "line" } });
  }
  return rows.flatMap((row) => {
    row.count = row.items.length;
    if (!row.el.hasAttribute("data-cm-row")) return [row];
    const text = row.el.dataset.cmLayout;
    if (text === "grid" || !text) return measured(row);
    row.layout = layoutOf(text);
    return [row];
  });
}

function findPos(rows: DomRow[], key: string) {
  for (let row = 0; row < rows.length; row++) {
    const index = rows[row].items.findIndex((node) => node.dataset.cm === key);
    if (index >= 0) return { row, index };
  }
  return null;
}

/** The scroll box's top edge, in content coordinates, of an element inside it. */
function topIn(box: HTMLElement, el: HTMLElement) {
  return el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Scrolls `box` so `node`'s row sits on the focus line, and its rail so it has a tile of lead. */
export function keepOnFocusLine(box: HTMLElement | null, node: HTMLElement | null, fraction = 1 / 3) {
  if (!box || !node) return;
  const row = node.closest<HTMLElement>("[data-cm-row]");
  const behavior = navigationScrollBehavior(reduced());
  // 2.5.0: the part of the row that really scrolls (a Section's rail sits inside it), not only the row's own box.
  const rail = railOf(node, row);
  if (rail) {
    const box = rail.getBoundingClientRect();
    const tile = node.getBoundingClientRect();
    const left = tile.left - box.left + rail.scrollLeft;
    const target = railScroll(left, tile.width, rail.clientWidth, rail.scrollLeft, rail.scrollWidth);
    if (Math.abs(target - rail.scrollLeft) > 1) rail.scrollTo({ left: target, behavior: navigationScrollBehavior(reduced(), "x") });
  }
  if (box.scrollHeight <= box.clientHeight + 2) return;
  // A rail or the first line of a grid: the row's section (heading included) goes on the line; deeper in a list, the item.
  const section = row?.closest<HTMLElement>("[data-cm-section]") ?? row ?? node;
  const firstLine = !row || row.dataset.cmLayout === "line" || node.getBoundingClientRect().top - row.getBoundingClientRect().top < 8;
  const anchor = firstLine ? section : node;
  const target = focusLine(topIn(box, anchor), box.clientHeight, box.scrollHeight, fraction);
  if (Math.abs(target - box.scrollTop) > 1) box.scrollTo({ top: target, behavior });
}

/** The row whose top is nearest the focus line (after the right stick moved the page). */
function nearestRow(box: HTMLElement, rows: DomRow[]) {
  const line = box.getBoundingClientRect().top + box.clientHeight / 3;
  let best = -1;
  let gap = Infinity;
  rows.forEach((row, index) => {
    if (!row.count) return;
    const distance = Math.abs(row.el.getBoundingClientRect().top - line);
    if (distance < gap) { gap = distance; best = index; }
  });
  return best;
}

/** The item of a row nearest the focus line (a third down the box). */
function nearestItem(box: HTMLElement, items: HTMLElement[]) {
  const line = box.getBoundingClientRect().top + box.clientHeight / 3;
  let best = 0;
  let gap = Infinity;
  items.forEach((item, index) => {
    const rect = item.getBoundingClientRect();
    const distance = Math.abs((rect.top + rect.bottom) / 2 - line);
    if (distance < gap) { gap = distance; best = index; }
  });
  return best;
}

function onScreen(box: HTMLElement, node: HTMLElement) {
  const outer = box.getBoundingClientRect();
  const inner = node.getBoundingClientRect();
  return inner.bottom > outer.top && inner.top < outer.bottom;
}

/** Focus by rows for one screen. `root()` is where its rows are, `box()` the scroll box, `focused`/`focus` the key. Each
 *  screen keeps its own memory (`scope` names it: a tab, a page); `reset(scope)` forgets one. */
export function useRowFocus(root: () => HTMLElement | null, box: () => HTMLElement | null, focused: string, focus: (key: string) => void) {
  const memories = useRef(new Map<string, RowMemory>());
  const memoryOf = (scope: string) => {
    let memory = memories.current.get(scope);
    if (!memory) memories.current.set(scope, memory = {});
    return memory;
  };
  return {
    /** One D-pad press; "edge" at the screen's edge. */
    move(scope: string, dir: FocusDir): "edge" | undefined {
      const rows = readRows(root());
      const memory = memoryOf(scope);
      const scroller = box();
      let pos = findPos(rows, focused);
      // The right stick moved the page away from the focus: start from what's on screen.
      if (pos && scroller && !onScreen(scroller, rows[pos.row].items[pos.index])) {
        const near = nearestRow(scroller, rows);
        if (near >= 0) {
          // Core 3.4.0 (code check N0463): a long list is one row, so the nearest row is often the focused one; the
          // remembered item counts only while it's on screen, otherwise the item nearest the focus line is taken.
          const row = rows[near];
          const kept = memory[row.id];
          const index = typeof kept === "number" && kept < row.count && onScreen(scroller, row.items[kept]) ? kept : nearestItem(scroller, row.items);
          focus(row.items[index].dataset.cm ?? "");
          return;
        }
      }
      const next = step(rows, pos ?? { row: -1, index: -1 }, dir, memory);
      if (!next) return "edge";
      focus(rows[next.row].items[next.index].dataset.cm ?? "");
    },
    /** L2/R2: the first or last item. */
    end(scope: string, side: -1 | 1): "edge" | undefined {
      const rows = readRows(root());
      const next = endOf(rows, side, memoryOf(scope));
      if (!next) return "edge";
      focus(rows[next.row].items[next.index].dataset.cm ?? "");
    },
    /** The key a screen should start on: where it was left in `row`, else that row's first, else the screen's first. */
    first(scope: string, preferRow?: string | ((id: string) => boolean)): string | undefined {
      const rows = readRows(root()).filter((row) => row.count);
      const memory = memoryOf(scope);
      const wanted = typeof preferRow === "function" ? preferRow : (id: string) => id === preferRow;
      const row = rows.find((candidate) => wanted(candidate.id)) ?? rows[0];
      if (!row) return undefined;
      const kept = memory[row.id];
      return row.items[typeof kept === "number" && kept < row.count ? kept : 0].dataset.cm;
    },
    reset(scope: string) { memories.current.delete(scope); },
  };
}
