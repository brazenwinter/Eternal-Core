// Shared pieces of the Music tab (Core 1.4.0): focus keys, tiles, rows and shelves.
// Every focusable thing carries data-cm="<key>"; CoreMusic.tsx moves between them with the D-pad and A clicks.
// Core 2.4.0: rows. Every part of a screen is a row (`Row`, `Shelf`, `Section` carry data-cm-row), and focus moves by rows
// (focus/rows.ts). Each item can carry the MusicItem it stands for, so a highlight readies it (prefetch) and X knows what
// it's on. Art loads as soon as its row is within a screen and a half of being seen, not when it's on screen (2.3.0 tour,
// "Listen again art only on hover": the shared observer can't see past a rail's own edge).
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { AsterIcon } from "../../components/AsterIcon";
import { Img } from "../../components/Img";
import { musicTimeLabel } from "../../musicPlayer";
import type { MusicItem } from "./item";
import type { MusicRef, MusicSource } from "./state";
import { layoutText } from "./focus/useRowFocus";
import type { RowLayout } from "./focus/rows";

/** `pins`: what X pins to Speed dial, by focus key; `items`: the MusicItem behind a key (both filled as items render). */
export type MusicFocus = { focused: string; focus: (key: string) => void; pins: Map<string, MusicRef>; items: Map<string, MusicItem> };
export const FocusContext = createContext<MusicFocus>({ focused: "", focus: () => {}, pins: new Map(), items: new Map() });
export const useMusicFocus = () => useContext(FocusContext);

/** The Music tab's scroll box, for the rows' art watch. */
export const ScrollRootContext = createContext<RefObject<HTMLElement | null> | null>(null);
/** Whether this row is near enough to the screen for its art to load (true outside a row). */
const NearContext = createContext(true);

/** Props for a focusable element: its key, and is-focused while it has focus. `item`: what it stands for. */
export function useFocusProps(key: string, className = "", item?: MusicItem | null) {
  const { focused, focus, items } = useMusicFocus();
  if (item) items.set(key, item);
  return {
    "data-cm": key,
    className: `${className}${focused === key ? " is-focused" : ""}`,
    onMouseEnter: (event: MouseEvent) => { if (event.movementX || event.movementY) focus(key); },
    tabIndex: -1,
  };
}

// Core 2.0.0 (tour 1.4.0): no PC / UP / YT badges; one library is one library. `source` stays on items for
// playback, never shown.

/** 2.0.0: a tile with no artwork (or art that won't load) is its title on a tinted card, never an empty grey square. */
const TINTS = ["#E0314A", "#3FD0E0", "#9a74e8", "#e78943", "#329d71", "#4c85f2", "#d773ab"];
function tintOf(text: string) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return TINTS[Math.abs(hash) % TINTS.length];
}

export function Art({ src, round = false, icon = "music", className = "", title }: { src?: string | null; round?: boolean; icon?: string; className?: string; title?: string }) {
  const named = !!title?.trim();
  const near = useContext(NearContext);
  return <span className={`cm-art${round ? " is-round" : ""}${named ? " has-title" : ""} ${className}`} aria-hidden="true"
    style={named ? { "--cm-tint": tintOf(title!) } as CSSProperties : undefined}>
    {named ? <span className="cm-art-title">{title}</span> : <AsterIcon name={icon} />}
    {src && near && <Img srcs={[src]} />}
  </span>;
}

/** A square tile: artwork, a small type or source tag, title and line under it. */
export function Tile({ id, title, subtitle, art, tag, round, onPress, width, pin, item }: {
  id: string; title: string; subtitle?: string; art?: string | null; tag?: string; source?: MusicSource; round?: boolean; onPress: () => void; width?: string; pin?: MusicRef;
  item?: MusicItem | null;
}) {
  const props = useFocusProps(id, round ? "cm-tile is-round" : "cm-tile", item);
  const { pins } = useMusicFocus();
  if (pin) pins.set(id, pin);
  return <button type="button" {...props} style={width ? { width } : undefined} onClick={onPress} aria-label={[title, subtitle].filter(Boolean).join(", ")}>
    <span className="cm-tile-frame">
      <Art src={art} round={round} icon={round ? "artist" : "music"} title={title} />
      {tag && <span className="cm-tile-tag">{tag}</span>}
      <span className="cm-focus-line" aria-hidden="true" />
    </span>
    <strong className="cm-ell">{title}</strong>
    {subtitle && <small className="cm-ell">{subtitle}</small>}
  </button>;
}

/** A song row: cover, title and artist, album, source, length. */
export function SongRow({ id, title, subtitle, album, art, duration, trailing, onPress, dim = false, pin, item }: {
  id: string; title: string; subtitle?: string; album?: string; art?: string | null; source?: MusicSource; duration?: number;
  trailing?: ReactNode; onPress: () => void; dim?: boolean; pin?: MusicRef; item?: MusicItem | null;
}) {
  const props = useFocusProps(id, album !== undefined ? "cm-row has-album" : "cm-row", item);
  const { pins } = useMusicFocus();
  if (pin) pins.set(id, pin);
  return <button type="button" {...props} onClick={onPress} data-dim={dim || undefined}>
    <Art src={art} className="cm-row-art" />
    <span className="cm-row-copy"><strong className="cm-ell">{title}</strong>{subtitle && <small className="cm-ell">{subtitle}</small>}</span>
    {album !== undefined && <span className="cm-row-album cm-ell">{album}</span>}
    {trailing ?? (duration ? <span className="cm-row-time">{musicTimeLabel(duration)}</span> : null)}
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

/** One row of a screen: Up and Down come to it and leave it, Left and Right move along it (focus/rows.ts). Its art loads
 *  once it is within a screen and a half of the scroll box's view. `layout`: "grid" (measured from the page: a rail, a
 *  list or a grid of tiles), or a layout of its own (Quick picks: columns three tall). */
export function Row({ id, layout = "grid", className = "", children, as = "div", label }: {
  id: string; layout?: RowLayout | "grid"; className?: string; children: ReactNode; as?: "div" | "section"; label?: string;
}) {
  const el = useRef<HTMLElement>(null);
  const near = useNear(el);
  const Tag = as;
  return <Tag ref={el as never} className={className} data-cm-row={id} data-cm-layout={layout === "grid" ? "grid" : layoutText(layout)} aria-label={label}>
    <NearContext.Provider value={near}>{children}</NearContext.Provider>
  </Tag>;
}

/** True once `el` comes within a screen and a half of the scroll box's view (and stays true). */
function useNear(el: RefObject<HTMLElement | null>) {
  const root = useContext(ScrollRootContext);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near || !el.current) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) { setNear(true); observer.disconnect(); } },
      { root: root?.current ?? null, rootMargin: "150% 0px 150% 0px" });
    observer.observe(el.current);
    return () => observer.disconnect();
  }, [near, root, el]);
  return near;
}

/** A titled row of tiles that steps sideways. `id` names the row (focus remembers its place). */
export function Shelf({ id, title, note, children, className = "" }: { id?: string; title: string; note?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`cm-section ${className}`} aria-label={title} data-cm-section="">
    <header className="cm-head"><h2>{title}</h2>{note && <span className="cm-note">{note}</span>}</header>
    <Row id={id ?? `shelf:${title}`} layout={{ kind: "line" }} className="cm-rail cinema-rail">{children}</Row>
  </section>;
}

/** A titled part of a screen that is one row (its items laid out by CSS: a list, a grid, a rail). */
export function Section({ id, title, note, children, className = "", layout = "grid" }: {
  id?: string; title: string; note?: ReactNode; children: ReactNode; className?: string; layout?: RowLayout | "grid";
}) {
  return <Row as="section" id={id ?? `section:${title}`} layout={layout} className={`cm-section ${className}`} label={title}>
    <header className="cm-head"><h2>{title}</h2>{note && <span className="cm-note">{note}</span>}</header>
    {children}
  </Row>;
}

/** A plain pill button (filters, chips, actions). */
export function Pill({ id, active = false, filter = false, children, onPress, className = "" }: {
  id: string; active?: boolean; filter?: boolean; children: ReactNode; onPress: () => void; className?: string;
}) {
  const props = useFocusProps(id, `core-pill cm-pill${filter ? " is-filter" : ""}${active ? " is-active" : ""} ${className}`);
  return <button type="button" {...props} aria-pressed={filter ? active : undefined} onClick={onPress}>{children}</button>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="cm-empty" role="status"><strong>{title}</strong>{children && <span>{children}</span>}</div>;
}

/** Core 2.1.0 (T20Music): a Speed dial tile, YouTube Music's way: square art with its name on it. */
export function DialTile({ id, title, subtitle, art, round, onPress, pin, item }: {
  id: string; title: string; subtitle?: string; art?: string | null; round?: boolean; onPress: () => void; pin?: MusicRef; item?: MusicItem | null;
}) {
  const props = useFocusProps(id, `cm-dial-tile${round ? " is-round" : ""}`, item);
  const { pins } = useMusicFocus();
  if (pin) pins.set(id, pin);
  return <button type="button" {...props} onClick={onPress} aria-label={[title, subtitle].filter(Boolean).join(", ")}>
    <Art src={art} round={round} icon={round ? "artist" : "music"} title={art ? undefined : title} />
    {art && <span className="cm-dial-name"><span className="cm-dial-title">{title}</span></span>}
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

/** A calm line where a part of the page couldn't be read (never the same words twice in a row). */
const CALM = [
  ["Couldn't reach YouTube Music", "Your own music and pins are still here. Core tries again in a minute."],
  ["YouTube Music isn't answering", "Probably a moment's hiccup on its side. Core will ask again shortly."],
  ["No word from YouTube Music", "Nothing's lost; the shelves come back on the next try."],
] as const;
let calmTurn = 0;
export function calmLine() { calmTurn = (calmTurn + 1) % CALM.length; return CALM[calmTurn]; }
