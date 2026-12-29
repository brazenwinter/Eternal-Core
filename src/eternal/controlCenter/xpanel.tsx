// Core 2.1.0 (board T20Widgets, his 2.0.0 tour "We need it to be uniform"): Core's panel, the one page style for every
// Control Center page and every widget's extended view. A title with a quiet line beside it, "Hold Start · full page"
// at the right while it's the extended view, the body, and the screen's buttons along the foot.
//
// Value buttons (his rule for every widget): each shows what's set, big, under what it is, small; pressing it moves to
// the next choice. Rows are the panel's actions. useFocusGrid walks a grid of ids with the D-pad.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useIsPresent } from "motion/react";
import { t } from "../../i18n";
import { useInput, type Action, type Result } from "../../input";
import { Glyph, type Button } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import "./widgets21.css";

export type PanelHint = [Button, string];

export function XPanel({ title, meta, extended = true, hints, priority, className = "", children }: {
  title: string; meta?: ReactNode; extended?: boolean; hints: PanelHint[];
  /** The input layer the panel's buttons answer at: its hints go to the app's footer there too. */
  priority?: number; className?: string; children: ReactNode;
}) {
  const present = useIsPresent();
  useHints([...hints, ...(extended ? [["menu", "Hold for full page"] as Hint] : [])], priority ?? 0, priority != null && present);
  return <section className={`core-xp${extended ? " is-extended" : " is-page"} ${className}`} aria-label={title}>
    <header className="core-xp-head">
      <h2>{title}</h2>
      {meta && <span className="core-xp-meta">{meta}</span>}
      {extended && <span className="core-xp-chip">{t("Hold Start · full page")}</span>}
    </header>
    <div className="core-xp-body">{children}</div>
    <footer className="core-xp-foot">
      {hints.map(([button, label]) => <span key={button + label} className="core-xp-hint"><Glyph b={button} />{t(label)}</span>)}
    </footer>
  </section>;
}

/** A value button: what it is (small), what's set (big). */
export function ValueTile({ id, label, value, icon, focused, disabled, onPress, title, badge, span, roll, trace }: {
  id: string; label: string; value: string; icon?: ReactNode; focused: boolean; disabled?: boolean; onPress: () => void; title?: string;
  /** Core 3.4.0 (board M34Motion4): a new value rolls in from below (never on mount). */
  roll?: boolean;
  /** Core 3.4.0 (board M34Motion3): a step line under the value, drawn left to right as each new point arrives. */
  trace?: number[];
  /** 2.3.0: a small mark in the tile's corner (the X that opens a tile's options). */
  badge?: ReactNode;
  /** 3.0.0: the columns it spans on a six-part grid (Now Playing's extended view, cc22.ts tileSpans). */
  span?: number;
}) {
  return <button type="button" tabIndex={-1} data-core-focus={id} disabled={disabled} title={title} style={span ? { gridColumn: `span ${span}` } : undefined}
    className={`core-vt${focused ? " is-focused" : ""}${disabled ? " is-disabled" : ""}`} onClick={onPress}>
    <span className="core-vt-label">{icon}{t(label)}</span>
    <RollingValue value={value} roll={!!roll} />
    {trace && trace.length > 1 && <StepLine points={trace} />}
    {badge}
  </button>;
}

/** Core 3.4.0 (board M34Motion3, "The line steps down until the card has room, then stays level"): the frame limit's last
 *  values as a step line. Each new point brings the line in from the left (transform and opacity only). */
function StepLine({ points }: { points: number[] }) {
  const high = Math.max(...points), low = Math.min(...points);
  const span = Math.max(1, high - low);
  const step = 100 / (points.length - 1);
  const y = (value: number) => 2 + (1 - (value - low) / span) * 16;
  const path = points.map((value, index) => index === 0 ? `M0 ${y(value)}` : `H${(index * step).toFixed(2)} V${y(value)}`).join(" ");
  return <span className="core-vt-trace" aria-hidden="true">
    <svg key={points.length} viewBox="0 0 100 20" preserveAspectRatio="none"><path d={path} /></svg>
  </span>;
}

/** Core 3.4.0 (board M34Motion4, "Each press rolls to the next kind"): the value re-mounts with a roll when it changes, and
 *  only then, so a tile never animates as the panel opens. Transform and opacity only; Reduce Motion leaves the fade. */
function RollingValue({ value, roll }: { value: string; roll: boolean }) {
  const last = useRef(value);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (last.current === value) return;
    last.current = value;
    if (roll) setTurn((n) => n + 1);
  }, [value, roll]);
  return <span key={turn} className={`core-vt-value${turn ? " is-rolled" : ""}`}>{value}</span>;
}

/** A row: its icon, what it does, a quiet line under it, and a value or note at the right. */
export function XRow({ id, icon, title, sub, right, focused, danger, disabled, onPress }: {
  id: string; icon: ReactNode; title: string; sub?: string; right?: ReactNode; focused: boolean; danger?: boolean; disabled?: boolean; onPress: () => void;
}) {
  return <button type="button" tabIndex={-1} data-core-focus={id} disabled={disabled}
    className={`core-xr${focused ? " is-focused" : ""}${danger ? " is-danger" : ""}${disabled ? " is-disabled" : ""}`} onClick={onPress}>
    <span className="core-xr-icon">{icon}</span>
    <span className="core-xr-copy"><strong>{title}</strong>{sub && <small>{sub}</small>}</span>
    {right != null && <span className="core-xr-right">{right}</span>}
  </button>;
}

/** A small value pill at a row's right ("Off"). */
export const ValuePill = ({ children }: { children: ReactNode }) => <span className="core-vpill">{children}</span>;

/**
 * The D-pad over a grid of ids (rows of columns; null leaves a gap). Up and down keep the column as near as they can;
 * left and right stop at the row's ends. `press` runs on A; `other` sees every button first.
 */
export function useFocusGrid({ grid, priority, active = true, press, other, start }: {
  grid: (string | null)[][]; priority: number; active?: boolean; press: (id: string) => void;
  /** Every button first: return "grid" to let the grid handle it, anything else is the result. */
  other?: (action: Action, repeat: boolean, focus: string | null) => Result | "grid"; start?: string;
}) {
  const present = useIsPresent();
  const [focus, setFocus] = useState<string | null>(start ?? null);
  const flat = grid.flat().filter((id): id is string => !!id);
  const current = focus && flat.includes(focus) ? focus : flat[0] ?? null;
  const latest = useRef({ grid, current });
  latest.current = { grid, current };
  useInput((action, repeat) => {
    const { grid, current } = latest.current;
    if (other) {
      const mine = other(action, repeat, current);
      if (mine !== "grid") return mine;
    }
    if (!current) return action === "a" ? "edge" : false;
    if (action === "a") { if (!repeat) press(current); return; }
    const row = grid.findIndex((line) => line.includes(current));
    const col = grid[row].indexOf(current);
    if (action === "left" || action === "right") {
      const step = action === "left" ? -1 : 1;
      for (let c = col + step; c >= 0 && c < grid[row].length; c += step) if (grid[row][c]) return setFocus(grid[row][c]);
      return "edge";
    }
    if (action === "up" || action === "down") {
      const step = action === "up" ? -1 : 1;
      for (let r = row + step; r >= 0 && r < grid.length; r += step) {
        const line = grid[r];
        if (!line.some(Boolean)) continue;
        // The same share of the way across, then the nearest filled cell.
        const at = Math.round(col / Math.max(1, grid[row].length - 1) * Math.max(0, line.length - 1));
        for (let d = 0; d < line.length; d++) {
          const pick = line[at - d] ?? line[at + d];
          if (pick) return setFocus(pick);
        }
      }
      return "edge";
    }
    return false;
  }, priority, active && present);
  return { focus: current, setFocus };
}

/** Keeps the focused item of a scrolling list in view. */
export function useKeepInView(focus: string | null) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>(`[data-core-focus="${CSS.escape(focus ?? "")}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focus]);
  return box;
}

// ---- Icons (the boards' line set, 24 × 24, stroke 1.8) ----
const line = (body: ReactNode, size = 1) => <svg className="core-xi" style={{ "--s": size } as React.CSSProperties} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>;
const solid = (body: ReactNode) => <svg className="core-xi" viewBox="0 0 24 24" aria-hidden="true">{body}</svg>;
export const ICONS = {
  moon: line(<path d="M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z" />),
  gauge: line(<><path d="M4 16a8 8 0 1 1 16 0" /><path d="M12 16l4.5-5" /></>),
  corner: line(<><rect x="3" y="4" width="18" height="16" rx="2" /><rect x="12.5" y="7" width="5.5" height="4" rx="1" /></>),
  scale: line(<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />),
  spark: line(<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />),
  layers: line(<><path d="M12 4 3 9l9 5 9-5z" /><path d="M3 14l9 5 9-5" /></>),
  sun: line(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5" /></>),
  cap: line(<><path d="M4 17a8 8 0 1 1 16 0" /><path d="M7 17h10M12 17l3-5" /></>),
  pad: line(<><path d="M7 8h10a5 5 0 0 1 4.6 6.8l-1 2.6a2.5 2.5 0 0 1-4.3.6L14.5 16h-5l-1.8 2a2.5 2.5 0 0 1-4.3-.6l-1-2.6A5 5 0 0 1 7 8z" /><path d="M8 11v3M6.5 12.5h3" /></>),
  book: line(<><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M9 7.5h7M9 11h5" /></>),
  close: line(<path d="M6 6l12 12M18 6 6 18" />),
  lock: line(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>),
  trophy: line(<><path d="M8 4h8v5a4 4 0 0 1-8 0z" /><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4" /></>),
  gear: line(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>),
  speaker: line(<><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></>),
  shuffle: line(<path d="M3 7h3c4 0 6 10 10 10h4M17 14l3 3-3 3M3 17h3c1.6 0 2.8-1.4 3.8-3M14 7h6M17 4l3 3-3 3" />),
  repeat: line(<path d="M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3" />),
  subtitles: line(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" /></>),
  autoplay: line(<><path d="M5 5v14l9-7z" /><path d="M17 5v14M20 5v14" /></>),
  tv: line(<><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M8 21h8M12 17v4" /></>),
  lyrics: line(<path d="M5 8h3v4H5zM5 12c0 2 1 3 3 3M13 8h3v4h-3zM13 12c0 2 1 3 3 3" />),
  library: line(<path d="M4 6h11M4 11h11M4 16h7M17 14v6M14 17h6" />),
  palette: line(<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" />),
  eye: line(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  back10: line(<><path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5" /><path d="M10 10v5M13 10h2v5h-2z" /></>),
  fwd10: line(<><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" /><path d="M9 10v5M12 10h2v5h-2z" /></>),
  play: solid(<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" />),
  pause: solid(<><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" /></>),
  prev: solid(<><path d="M18 5v14L8 12z" fill="currentColor" /><rect x="5" y="5" width="2.5" height="14" rx="1" fill="currentColor" /></>),
  next: solid(<><path d="M6 5v14l10-7z" fill="currentColor" /><rect x="16.5" y="5" width="2.5" height="14" rx="1" fill="currentColor" /></>),
  pip: line(<><rect x="3" y="5" width="18" height="14" rx="2" /><rect x="12" y="11" width="7" height="6" rx="1" /></>),
  note: line(<><path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" /></>),
  // 2.2.0: Skip launchers (an arrow round past a box), Bluetooth.
  skip: line(<><rect x="3" y="8" width="7" height="8" rx="1.5" /><path d="M6.5 8V6a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v12" /><path d="M15.5 15l3 3 3-3" /></>),
  bluetooth: line(<path d="M7 7.5 17 16.5 12 21V3l5 4.5L7 16.5" />),
};

/** "12 min ago", "2 h ago", "yesterday", or the date. */
export function agoText(at: number) {
  const ms = at < 1e12 ? at * 1000 : at;
  const minutes = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (minutes < 1) return t("just now");
  if (minutes < 60) return t("{n} min ago", { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("{n} h ago", { n: hours });
  if (hours < 48) return t("yesterday");
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(ms));
}

/** "6.2 GB". */
export function sizeText(bytes: number) {
  const gb = bytes / 1024 ** 3;
  return gb >= 10 ? `${Math.round(gb)} GB` : gb >= .1 ? `${Math.round(gb * 10) / 10} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** The achievement bar's colour by how far along (the game page's tiers, 1.4.0). */
export function tierFill(share: number) {
  if (share >= 1) return "linear-gradient(90deg, #E0314A, #F5C451, #4fd58b, #5AB8FF, #B44CFF)";
  if (share >= .9) return "linear-gradient(90deg, #E0314A, #F5C451)";
  if (share >= .75) return "#F5C451";
  if (share >= .5) return "#E0314A";
  return "rgb(244 244 241 / .55)";
}

/** "1:12", "1:02:03". */
export function clockText(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = total % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
