// Core 4.0.0 (guide slice, boards M40Guide and M40Map's right side, loop "Reading a guide" of M40Motion): the monitor's
// Guide page. A guide read from the couch (52 px text, about 60 letters a line, headings large), the game's own manual, and
// "What there is for this game". Data arrives on "core-dock-guide" from the main window (guides/dockFeeder.ts); the page
// asks main for everything else with `ask`. Nothing here calls Tauri (the monitor's window only listens and sends to main).
//
// Presses (plan.md, the page contract: the host keeps L1/R1, B, X and Home twice):
// - Guide: Up/Down from stop to stop (each heading, each spoiler under it); A opens the spoiler in focus, and only that one;
//   the right stick scrolls; Y shows "What there is". It never scrolls by itself.
// - Manual: Left/Right turn the page, R2 makes it bigger, L2 smaller, the right stick moves around; Y shows the list.
// - The list: Up/Down, A opens the one in focus, Y or B goes back to what was open.
// Beside a game nothing moves (M40Motion's rule: beside a game only the strip and the gauges move); with no game the
// heading glides, the dot follows and a spoiler unfolds (520 ms, curves from the board). Reduce Motion keeps the fades.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DockPageDef, DockPageProps, DockPress } from "./contract.ts";
import { GUIDE_ACTIONS, GUIDE_CHANNEL, rightOf, spreadLine, spreadOf, turnSpread, type GuideFeed, type GuideOption } from "../../../guides/dockTypes.ts";
import type { GuideBlock, GuidePart } from "../../../guides/markdown.ts";
import { moveStop, toggleSpoiler, type Stop } from "../../../guides/reading.ts";
import "./Guide.css";

const SCROLL_STEP = 140;
const ZOOMS = [1, 1.6, 2.1];
const PAN_STEP = 160;

const ICONS: Record<GuideOption["kind"], string> = {
  ra: "M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.4 5M17 6h3c0 3-1 5-3.4 5M12 14v4M8.5 20h7",
  manual: "M12 6c-2.500-1.800-5.500-2-8-1.500v13c2.500-.500 5.500-.300 8 1.500 2.500-1.800 5.500-2 8-1.500v-13C17.500 4 14.500 4.200 12 6zM12 6v13",
  video: "M4 6h16v12H4zM10 9.5v5l4.500-2.500z",
  link: "M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1",
};
const Icon = ({ path, className }: { path: string; className?: string }) => <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
const SPOILER_ICON = "M3 12s3.500-6 9-6 9 6 9 6-3.500 6-9 6-9-6-9-6zM4 4l16 16";

/** Stops in reading order: every heading, and the spoilers of the parts that were sent. */
function allStops(headings: string[], from: number, parts: GuidePart[]): Stop[] {
  const stops: Stop[] = [];
  headings.forEach((_title, index) => {
    stops.push({ part: index, spoiler: null });
    const part = parts[index - from];
    if (part) for (const block of part.blocks) if (block.kind === "spoiler") stops.push({ part: index, spoiler: block.id });
  });
  return stops;
}

function Block({ block, open, focused }: { block: GuideBlock; open: string | null; focused: string | null }) {
  switch (block.kind) {
    case "p": return <p className={block.strong ? "guide-p is-strong" : "guide-p"}>{block.text}</p>;
    case "li": return <p className="guide-p guide-li">{block.text}</p>;
    case "row": return <p className="guide-p guide-row">{block.cells.map((cell, at) => <span key={at}>{cell}</span>)}</p>;
    case "img": return <img className="guide-img" src={block.src} alt={block.alt} loading="lazy" referrerPolicy="no-referrer" />;
    case "spoiler": {
      const isOpen = open === block.id;
      return <div className={`guide-spoiler${isOpen ? " is-open" : ""}${focused === block.id ? " is-focus" : ""}`} data-stop={block.id}>
        {isOpen
          ? <div className="guide-spoiler-body">{block.blocks.map((inner, at) => <Block key={at} block={inner} open={null} focused={null} />)}</div>
          : <div className="guide-spoiler-closed"><Icon className="guide-spoiler-icon" path={SPOILER_ICON} /><strong>{block.title}</strong><em>Spoiler</em></div>}
        <i className="guide-focus-line" aria-hidden="true" />
      </div>;
    }
  }
}

function GuideReader({ data, besideGame, onPress, ask }: { data: GuideFeed } & Pick<DockPageProps<GuideFeed>, "besideGame" | "onPress" | "ask">) {
  const guide = data.guide!;
  const stops = useMemo(() => allStops(guide.headings, guide.from, guide.parts), [guide.headings, guide.from, guide.parts]);
  const startAt = () => Math.max(0, stops.findIndex((stop) => stop.part === guide.part && stop.spoiler === (guide.spoiler ?? null)));
  const [at, setAt] = useState(startAt);
  const [offset, setOffset] = useState(guide.offset);
  const [open, setOpen] = useState<string | null>(null);
  const [shift, setShift] = useState(0);
  const column = useRef<HTMLDivElement>(null);
  const tell = useRef(0);
  const stop = stops[Math.min(at, stops.length - 1)] ?? { part: 0, spoiler: null };

  // The main window moved the place (Jarvis, "Jump to this part?", the missable page): follow it.
  useEffect(() => { setAt(startAt()); setOffset(guide.offset); setOpen(null); }, [data.moved, guide.page]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the column sits: the heading of the part in focus at the top, the spoiler in focus in view, then his own scroll.
  useLayoutEffect(() => {
    const root = column.current;
    if (!root) return;
    const part = root.querySelector<HTMLElement>(`[data-part="${stop.part}"]`);
    if (!part) return;
    let top = part.offsetTop;
    if (stop.spoiler) {
      const spoiler = root.querySelector<HTMLElement>(`[data-stop="${stop.spoiler}"]`);
      const view = root.parentElement?.clientHeight ?? 0;
      if (spoiler && spoiler.offsetTop + spoiler.offsetHeight - top > view * .8) top = spoiler.offsetTop - view * .35;
    }
    // His scroll is kept in 1080p pixels (the same place on any monitor size).
    setShift(Math.max(0, top + offset * (window.innerHeight / 1080)));
  }, [stop.part, stop.spoiler, offset, guide.parts, open]);

  // His place goes back to main (kept per game), a moment after he stops moving.
  useEffect(() => {
    window.clearTimeout(tell.current);
    tell.current = window.setTimeout(() => ask(GUIDE_ACTIONS.heading, { part: stop.part, spoiler: stop.spoiler, offset }), 400);
    return () => window.clearTimeout(tell.current);
  }, [stop.part, stop.spoiler, offset, ask]);

  useEffect(() => onPress((press: DockPress) => {
    switch (press) {
      case "up": case "down": {
        setAt((now) => moveStop(stops.length, now, press === "up" ? -1 : 1));
        setOffset(0);
        return true;
      }
      case "rs-down": setOffset((now) => now + SCROLL_STEP); return true;
      case "rs-up": setOffset((now) => Math.max(-SCROLL_STEP * 4, now - SCROLL_STEP)); return true;
      case "a": {
        if (!stop.spoiler) return false;
        const next = toggleSpoiler(open, stop.spoiler);
        setOpen(next);
        ask(GUIDE_ACTIONS.spoiler, { id: next });
        return true;
      }
      case "y": ask(GUIDE_ACTIONS.list); return true;
      default: return false;
    }
  }), [onPress, stops.length, stop.spoiler, open, ask]);

  const count = guide.headings.length;
  // At most nine dots, the part in focus among them.
  const first = Math.max(0, Math.min(stop.part - 4, count - 9));
  const dots = guide.headings.slice(first, first + 9).map((_title, index) => first + index);
  return <div className={`guide-reader${besideGame ? " is-still" : ""}`}>
    <div className="guide-viewport">
      <div className="guide-column" ref={column} style={{ transform: `translate3d(0, calc(${-shift}px), 0)` }}>
        {guide.parts.map((part, index) => {
          const number = guide.from + index;
          const current = number === stop.part;
          return <section key={part.id} data-part={number} className={`guide-part${current ? " is-current" : ""}${!stop.spoiler && current ? " is-focus" : ""}`}>
            <h2 className={part.level > 1 && !current ? "guide-h is-sub" : "guide-h"}>{part.title}</h2>
            {number === 0 && <p className="guide-credit">Guide by {guide.author}, {guide.link.replace(/^https:\/\//, "").replace(/\/wiki\/.*$/, "")}{guide.unsure ? ". This guide may be for another version" : ""}{guide.stale ? ". Saved copy" : ""}</p>}
            {part.blocks.map((block, at) => <Block key={at} block={block} open={open} focused={stop.spoiler} />)}
          </section>;
        })}
        {guide.from + guide.parts.length >= count && <p className="guide-credit guide-end">Guide by {guide.author}, from the RetroAchievements guides wiki (GPL-3.0)</p>}
      </div>
    </div>
    <div className="guide-dots" aria-hidden="true">
      {dots.map((index) => <i key={index} className={index === stop.part ? "is-on" : ""} />)}
      <b style={{ transform: `translate3d(0, calc(${dots.indexOf(stop.part) * 112} * var(--gu)), 0)` }} />
    </div>
  </div>;
}

function ManualReader({ data, besideGame, onPress, ask }: { data: GuideFeed } & Pick<DockPageProps<GuideFeed>, "besideGame" | "onPress" | "ask">) {
  const manual = data.manual!;
  const [page, setPage] = useState(manual.page);
  const [zoom, setZoom] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  useEffect(() => setPage(manual.page), [manual.page]);
  useEffect(() => onPress((press: DockPress) => {
    switch (press) {
      case "left": case "right": {
        const step = press === "left" ? -1 : 1;
        setPage((now) => turnSpread(now, manual.pages, step));
        setPan({ x: 0, y: 0 });
        ask(GUIDE_ACTIONS.page, { delta: step });
        return true;
      }
      case "r2": case "l2": {
        setZoom((now) => {
          const next = Math.max(0, Math.min(ZOOMS.length - 1, now + (press === "r2" ? 1 : -1)));
          if (next !== now) ask(GUIDE_ACTIONS.zoom, { level: ZOOMS[next] });
          return next;
        });
        if (press === "l2") setPan({ x: 0, y: 0 });
        return true;
      }
      case "rs-up": case "rs-down": case "rs-left": case "rs-right": {
        if (zoom === 0) return press === "rs-up" || press === "rs-down";
        const limit = 900 * (ZOOMS[zoom] - 1);
        setPan((now) => ({
          x: Math.max(-limit, Math.min(limit, now.x + (press === "rs-left" ? PAN_STEP : press === "rs-right" ? -PAN_STEP : 0))),
          y: Math.max(-limit, Math.min(limit, now.y + (press === "rs-up" ? PAN_STEP : press === "rs-down" ? -PAN_STEP : 0))),
        }));
        return true;
      }
      case "y": ask(GUIDE_ACTIONS.list); return true;
      default: return false;
    }
  }), [onPress, manual.pages, zoom, ask]);
  const left = spreadOf(page);
  const showing = left === spreadOf(manual.page);
  const right = rightOf(left, manual.pages);
  return <div className={`guide-manual${besideGame ? " is-still" : ""}${zoom ? " is-zoomed" : ""}`}>
    <p className="guide-manual-count">{spreadLine(page, manual.pages)}</p>
    <div className="guide-manual-stage" style={{ transform: `translate3d(calc(${pan.x} * var(--gu)), calc(${pan.y} * var(--gu)), 0) scale(${ZOOMS[zoom]})` }}>
      <div className="guide-manual-sheet">{showing && manual.left ? <img src={manual.left} alt={`Page ${left + 1}`} /> : <span className="guide-manual-wait" />}</div>
      {right !== null && <div className="guide-manual-sheet">{showing && manual.right ? <img src={manual.right} alt={`Page ${right + 1}`} /> : <span className="guide-manual-wait" />}</div>}
    </div>
  </div>;
}

function WhatThereIs({ data, besideGame, onPress, ask }: { data: GuideFeed } & Pick<DockPageProps<GuideFeed>, "besideGame" | "onPress" | "ask">) {
  const [at, setAt] = useState(0);
  const list = data.list;
  useEffect(() => setAt(0), [data.gameId]);
  useEffect(() => onPress((press: DockPress) => {
    switch (press) {
      case "up": case "down": setAt((now) => moveStop(list.length, now, press === "up" ? -1 : 1)); return true;
      case "a": {
        const option = list[at];
        if (!option) return false;
        ask(GUIDE_ACTIONS.pick, { kind: option.kind, site: option.site ?? null });
        return true;
      }
      case "y": ask(GUIDE_ACTIONS.list, { back: true }); return true;
      default: return false;
    }
  }), [onPress, list, at, ask]);
  return <div className={`guide-list${besideGame ? " is-still" : ""}`}>
    <h2 className="guide-h">{data.game}</h2>
    {list.length === 0 && <p className="guide-quiet">Nothing for this game yet. Sites that don’t let apps read them open on the TV.</p>}
    {list.map((option, index) => <div key={option.kind + (option.site ?? "")} className={`guide-option${index === at ? " is-focus" : ""}`}>
      <Icon className="guide-option-icon" path={ICONS[option.kind]} />
      <strong>{option.title}</strong>
      <span>{option.detail}</span>
      {option.value && <em>{option.value}</em>}
      <i className="guide-focus-line" aria-hidden="true" />
    </div>)}
  </div>;
}

function GuidePage({ data, besideGame, onPress, ask }: DockPageProps<GuideFeed>) {
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!data?.said) return;
    setSaid(data.said);
    const timer = window.setTimeout(() => setSaid(null), 6000);
    return () => window.clearTimeout(timer);
  }, [data?.said, data?.moved]);
  if (!data) return null;
  const props = { data, besideGame, onPress, ask };
  return <div className="guide-page">
    {data.view === "guide" && data.guide ? <GuideReader key={data.guide.page} {...props} />
      : data.view === "manual" && data.manual ? <ManualReader {...props} />
      : <WhatThereIs {...props} />}
    {said && <p className="guide-said">{said}</p>}
  </div>;
}

export const guidePage: DockPageDef<GuideFeed> = {
  id: "guide", mark: "Guide", channel: GUIDE_CHANNEL, order: 40,
  shows: (context) => context.hasData,
  Page: GuidePage,
};
