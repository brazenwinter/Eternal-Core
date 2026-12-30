// Core 4.0.0 (room slice, board M40Follow, motion 83 "The monitor follows you"): what's highlighted on the TV, the rest of
// it down here. Library: how long is left, achievements, the save, mods. Store: the best price, whether he owns it, a friend
// who plays it. Stremio: when the film would end and where he stopped. A line without data isn't drawn. Shown by Now when the
// TV rests on such an item and no game runs (not a mark, order 100+). Imports nothing that calls Tauri.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DockPageDef, DockPageProps } from "./contract";
import { rowsThatFit, type FollowData, type FollowIcon } from "../../room/followRules.ts";
import "./Follow.css";

const ICONS: Record<FollowIcon, ReactNode> = {
  trophy: <path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.4 5M17 6h3c0 3-1 5-3.4 5M12 14v4M8.5 20h7" />,
  cloud: <path d="M7 18a4 4 0 0 1-.4-8A5.5 5.5 0 0 1 17.2 9 4.5 4.5 0 0 1 17 18z" />,
  mods: <path d="M5 9h4a2 2 0 1 1 4 0h5v4a2 2 0 1 0 0 4v3H5z" />,
  tag: <><path d="M4 12V5h7l9 9-7 7z" /><circle cx="8" cy="9" r="1" /></>,
  library: <><rect x="4" y="4" width="4" height="16" rx="1" /><rect x="10" y="4" width="4" height="16" rx="1" /><path d="M16 5l3.4-.8 2.6 15.6-3.4.6z" /></>,
  friends: <><circle cx="9" cy="9" r="3.2" /><path d="M3.5 19c.6-3.6 2.8-5 5.5-5s4.9 1.4 5.5 5" /><circle cx="16.5" cy="10" r="2.4" /><path d="M17 14.5c2 .2 3.3 1.5 3.6 4" /></>,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
};

/** The scale the host set on the dock's root (--dock-scale), for how many rows fit above the strip. */
function useDockScale(root: React.RefObject<HTMLElement | null>, key: string | null) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const value = root.current ? parseFloat(getComputedStyle(root.current).getPropertyValue("--dock-scale")) : NaN;
    setScale(Number.isFinite(value) && value > 0 ? value : 1);
  }, [root, key]);
  return scale;
}

function Item({ data, rows, leaving }: { data: FollowData; rows: number; leaving?: boolean }) {
  return <div className={`core-follow-item${leaving ? " is-leaving" : ""}`} aria-hidden={leaving || undefined}>
    {data.tint && <div className="core-follow-glow" style={{ ["--follow-tint" as string]: data.tint }} />}
    <h1 className="core-follow-title">{data.title}</h1>
    {data.line && <p className="core-follow-line">{data.line}</p>}
    <div className="core-follow-rows">
      {data.rows.slice(0, rows).map((row) => <div key={row.icon} className="core-follow-row">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[row.icon]}</svg>
        <div><strong>{row.main}</strong>{row.second && <span>{row.second}</span>}</div>
      </div>)}
    </div>
  </div>;
}

export function FollowPage({ data }: DockPageProps<FollowData>) {
  const root = useRef<HTMLDivElement>(null);
  const scale = useDockScale(root, data?.key ?? null);
  const rows = rowsThatFit(scale, 3);
  const [previous, setPrevious] = useState<FollowData | null>(null);
  const shown = useRef<FollowData | null>(null);
  // Motion 83: once he stops, the old game fades (220 ms) while the new one rises in (400 ms). Nothing moves before that:
  // the main window only sends once he has rested on something.
  useEffect(() => {
    const before = shown.current;
    shown.current = data;
    if (!before || !data || before.key === data.key) return;
    setPrevious(before);
    const timer = window.setTimeout(() => setPrevious(null), 240);
    return () => window.clearTimeout(timer);
  }, [data]);
  return <div ref={root} className="core-follow">
    {previous && <Item key={`was:${previous.key}`} data={previous} rows={rows} leaving />}
    {data && <Item key={data.key} data={data} rows={rows} />}
  </div>;
}

export const FOLLOW_PAGE: DockPageDef<FollowData> = {
  id: "follow", mark: "", channel: "core-dock-follow", order: 100,
  shows: (context) => !context.besideGame && context.hasData,
  Page: FollowPage,
};
