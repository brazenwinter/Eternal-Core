// Core 2.3.0 (2.2.0 tour: "Animation still not the same as Orbit", board T22Library): the Library's and Emulation's tab bar
// moves exactly as Orbit does (SectionNavigation.tsx, orbit.css, orbitGlide.ts):
// - only the tab you're on shows its name, at its true width; since 3.0.0 (M3) the name opens at once in layout and fades
//   in while the neighbours slide by that real width on the compositor (a translate FLIP in orbitGlide.ts, never a scale
//   squash of the names), and the name you leave fades out as it goes;
// - one borderless smoked-glass pill with the short crimson bar glides from tab to tab, and the row scrolls with it,
//   keeping the tab you're on centred;
// - no ring, halo or per-tab colour, and the counts leave the bar for the grid's heading ("Steam · 1,690 games");
// - L1/R1 still change the collection with no A, but the grid redraws once the pill lands (300 ms), so a quick run of
//   presses draws it once (`useBarLead`). The one deliberate difference from Orbit, as the board says.
// FilterRibbon.tsx calls `useCoreTabBar` when Library.tsx passes `coreBar`; Aster mode keeps Aster's ribbon. The Show tab
// names setting means the same on both bars: off, every tab is an icon, the one you're on too.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { GLIDE_MS, glidePill, glideScroll } from "./orbitGlide";
import { useReducedMotionSetting } from "./marks";
import { centredScroll } from "./libraryBarRules";
import "./libraryBar.css";

/** The pill and the row's scroll for a Core tab bar. `on`: Core's bar is drawn (the Library's or Emulation's, Core mode). */
export function useCoreTabBar(track: RefObject<HTMLElement | null>, value: string, on: boolean): { on: boolean; pill: ReactNode } {
  const pill = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotionSetting();
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const row = track.current;
    const glide = pill.current;
    const tab = row?.querySelector<HTMLElement>(".filter.is-active");
    if (!on || !row || !glide || !tab) return;
    const first = !glide.dataset.placed;
    glide.dataset.placed = "";
    setReady(true);
    let stop = glidePill(glide, tab, reduced, first, "tab"); // 3.0.0 (M4): a [motion] kind=tab line
    const centre = (instant: boolean) => {
      const left = centredScroll(tab.offsetLeft, tab.offsetWidth, row.clientWidth, row.scrollWidth);
      glideScroll(row, left, instant);
    };
    centre(reduced || first);
    const started = performance.now();
    // The names fold over the glide, so the tab's place keeps changing: the scroll follows it, and once the glide is
    // over the pill sits on the tab again whenever the row resizes.
    const resize = new ResizeObserver(() => {
      centre(reduced);
      if (performance.now() - started < GLIDE_MS + 150) return;
      stop();
      stop = glidePill(glide, tab, true, true);
    });
    for (const child of row.children) if (child !== glide) resize.observe(child);
    resize.observe(row);
    return () => { stop(); resize.disconnect(); };
  }, [on, value, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  return { on, pill: on ? <span ref={pill} className="core-bar-glide" data-ready={ready || undefined} aria-hidden="true" /> : null };
}

/**
 * L1/R1 on the Library: the bar moves at once, the grid follows when the pill lands. `lead` is the collection the bar
 * shows ahead of the grid (null when they agree). `step(from, d)` moves it; after GLIDE_MS with no other press, `commit`
 * runs with the collection landed on. `off` (Aster mode, reduced motion): commits at once.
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
      setLead(null);
      latest.current(next);
    }, GLIDE_MS);
  };
  /** A click or a guide step chose a collection outright: no lead. */
  const cancel = () => { window.clearTimeout(timer.current); setLead(null); };
  return { lead, step, cancel };
}

/** The grid's heading when counts are on: "Steam · 1,690 games" (the count left the bar). */
export function CoreLibraryCount({ name, line }: { name: string; line: string }) {
  return <div className="core-library-count"><b>{name}</b><span>{line}</span></div>;
}
