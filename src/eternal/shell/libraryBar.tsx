// Core 2.3.0 (2.2.0 tour: "Animation still not the same as Orbit", board T22Library): the Library's and Emulation's tab bar
// moves exactly as Orbit does (SectionNavigation.tsx, orbit.css, orbitGlide.ts):
// - only the tab you're on shows its name, at its true width; since 3.0.0 (M3) the name opens at once in layout and fades
//   in while the neighbours slide by that real width on the compositor (a translate FLIP in orbitGlide.ts, never a scale
//   squash of the names), and the name you leave fades out as it goes;
// - one borderless smoked-glass pill with the short crimson bar glides from tab to tab, and the row scrolls with it,
//   keeping the tab you're on centred;
// - no ring, halo or per-tab colour, and the counts leave the bar for the grid's heading ("Steam · 1,690 games");
// - L1/R1 still change the collection with no A, but the grid redraws a moment later (140 ms since 3.1.0, while the pill
//   still glides), so a quick run of presses draws it once (`useBarLead`), and the new grid slides in from the side of
//   the shoulder pressed (`useGridSlide`, 3.1.0 M3). The one deliberate difference from Orbit, as the board says.
// FilterRibbon.tsx calls `useCoreTabBar` when Library.tsx passes `coreBar`; Aster mode keeps Aster's ribbon. The Show tab
// names setting means the same on both bars: off, every tab is an icon, the one you're on too.
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { glidePill, glideScroll, pillOff } from "./orbitGlide";
import { DUR, EASE, staggerMs, tabDirection } from "../look/motion";
import { useReducedMotionSetting } from "./marks";
import { centredScroll, rowsOf } from "./libraryBarRules";
import "./libraryBar.css";

/** The pill and the row's scroll for a Core tab bar. `on`: Core's bar is drawn (the Library's or Emulation's, Core mode).
 *  3.1.0 (M1, M2): the first placement is orbitGlide.ts's to decide (3.0.0's always-true check made every L1/R1 a first
 *  placement, so the pill never glided); a resize that moves the tab re-places the pill at once, one that changes nothing
 *  leaves a running glide alone (no 450 ms ignore window). The line is its own element after the pill (M3). */
export function useCoreTabBar(track: RefObject<HTMLElement | null>, value: string, on: boolean): { on: boolean; pill: ReactNode } {
  const pill = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotionSetting();
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const row = track.current;
    const glide = pill.current;
    const tab = row?.querySelector<HTMLElement>(".filter.is-active");
    if (!on || !row || !glide || !tab) return;
    setReady(true);
    const centre = (instant: boolean) => {
      const left = centredScroll(tab.offsetLeft, tab.offsetWidth, row.clientWidth, row.scrollWidth);
      glideScroll(row, left, instant);
    };
    const place = () => {
      if (!pillOff(glide, tab)) return false;
      const { placed, first } = glidePill(glide, tab, reduced, "tab"); // 3.0.0 (M4): a [motion] kind=tab line
      if (placed) centre(reduced || first);
      return placed;
    };
    place();
    // The scroll keeps the tab centred as the row resizes; the pill follows only when the tab really moved.
    const resize = new ResizeObserver(() => {
      if (!place() && glide.dataset.placed !== undefined) centre(reduced);
    });
    for (const child of row.children) if (child !== glide) resize.observe(child);
    resize.observe(row);
    return () => resize.disconnect();
  }, [on, value, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  return { on, pill: on ? <>
    <span ref={pill} className="core-bar-glide" data-core-glide-pill="" data-ready={ready || undefined} aria-hidden="true" />
    <span className="core-bar-line" data-core-glide-line="" data-ready={ready || undefined} aria-hidden="true" />
  </> : null };
}

/** 3.1.0 (M3, board Tour30Motion): the grid that a collection change draws slides in 1.5rem from the side of the shoulder
 *  pressed (R1 from the right, L1 from the left), a row at a time, 30 ms apart, on the out curve. It takes the place of
 *  the viewport's fade for a change of collection (a new sort or view keeps that fade). Opacity and the individual
 *  translate only, so a tile's own focus scale is left alone. `on`: Core's bar, motion allowed. */
/** Core 3.4.0 (board M34Motion4, "From console to console"): a console page's covers come in one after another, from 110 px
 *  at 1080p, 400 ms each, 45 ms apart, instead of row by row. */
export type GridSlideStep = { shiftRem: number; durationMs: number; perTileMs: number };
export const CONSOLE_PAGE_SLIDE: GridSlideStep = { shiftRem: 6.875, durationMs: 400, perTileMs: 45 };

export function useGridSlide(grid: RefObject<HTMLElement | null>, viewport: RefObject<HTMLElement | null>, index: number, count: number, on: boolean, step?: GridSlideStep) {
  const previous = useRef(index);
  useLayoutEffect(() => {
    const was = previous.current;
    previous.current = index;
    const node = grid.current;
    if (!on || was === index || !node) return;
    viewport.current?.removeAttribute("data-screen-entry"); // Aster's page fade gives way to the slide
    const side = tabDirection(was, index, count) === "next" ? 1 : -1;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    if (step) slideTiles(Array.from(node.children) as HTMLElement[], side * step.shiftRem * rem, step);
    else slideRows(Array.from(node.children) as HTMLElement[], side * 1.5 * rem);
  }, [index, on]); // eslint-disable-line react-hooks/exhaustive-deps
}

function slideTiles(tiles: HTMLElement[], shift: number, step: GridSlideStep) {
  tiles.forEach((tile, i) => {
    tile.animate([{ opacity: 0, translate: `${shift}px 0` }],
      { duration: step.durationMs, easing: EASE.out, delay: step.perTileMs * (Math.min(i, 16) + 1), fill: "backwards" });
  });
}

function slideRows(tiles: HTMLElement[], shift: number) {
  const rows = rowsOf(tiles.map((tile) => tile.offsetTop));
  tiles.forEach((tile, i) => {
    tile.animate([{ opacity: 0, translate: `${shift}px 0` }],
      { duration: DUR.base, easing: EASE.out, delay: staggerMs(rows[i]), fill: "backwards" });
  });
}

/** 3.1.0 (board Tour30Motion): the grid follows 140 ms after the last L1/R1, while the pill is still gliding (it lands
 *  at 320 ms), so the new grid's slide and the pill arrive together; a quicker run of presses still draws it once. */
export const BAR_LEAD_MS = 140;

/**
 * L1/R1 on the Library: the bar moves at once, the grid follows a moment later. `lead` is the collection the bar
 * shows ahead of the grid (null when they agree). `step(from, d)` moves it; after BAR_LEAD_MS with no other press,
 * `commit` runs with the collection landed on. `off` (Aster mode, reduced motion): commits at once.
 */
export function useBarLead(commit: (index: number) => void, count: number, off: boolean) {
  const [lead, setLead] = useState<number | null>(null);
  const timer = useRef(0);
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // A collection list that shrinks under a lead (a download ended) lets it go.
  useEffect(() => { if (lead != null && lead >= count) setLead(null); }, [lead, count]);
  const step = (from: number, d: number): "edge" | undefined => {
    const next = (lead ?? from) + d;
    if (next < 0 || next >= count) return "edge";
    window.clearTimeout(timer.current);
    if (off) { setLead(null); latest.current(next); return; }
    setLead(next);
    timer.current = window.setTimeout(() => {
      // 3.3.0 (tour Motion: Library tab 22 fps, a 200 to 330 ms frame in React's scheduler at this commit): the new
      // collection's grid renders as a transition, in slices that let the pill keep gliding, instead of one long frame
      // 140 ms into the glide. The lead is let go in the same transition, so the bar never steps back to the old tab.
      startTransition(() => {
        setLead(null);
        latest.current(next);
      });
    }, BAR_LEAD_MS);
  };
  /** A click or a guide step chose a collection outright: no lead. */
  const cancel = () => { window.clearTimeout(timer.current); setLead(null); };
  return { lead, step, cancel };
}

/** The grid's heading when counts are on: "Steam · 1,690 games" (the count left the bar). */
export function CoreLibraryCount({ name, line }: { name: string; line: string }) {
  return <div className="core-library-count"><b>{name}</b><span>{line}</span></div>;
}
