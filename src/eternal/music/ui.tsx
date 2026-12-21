// Shared pieces of the Music tab (Core 1.4.0): focus keys, tiles, rows and shelves.
// Every focusable thing carries data-cm="<key>"; CoreMusic.tsx moves between them with the D-pad and A clicks.
import { createContext, useContext, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { AsterIcon } from "../../components/AsterIcon";
import { Img } from "../../components/Img";
import { musicTimeLabel } from "../../musicPlayer";
import type { MusicRef, MusicSource } from "./state";

/** `pins`: what X pins to Speed dial, by focus key (filled as tiles and rows render). */
export const FocusContext = createContext<{ focused: string; focus: (key: string) => void; pins: Map<string, MusicRef> }>({ focused: "", focus: () => {}, pins: new Map() });
export const useMusicFocus = () => useContext(FocusContext);

/** Props for a focusable element: its key, and is-focused while it has focus. */
export function useFocusProps(key: string, className = "") {
  const { focused, focus } = useMusicFocus();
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
  return <span className={`cm-art${round ? " is-round" : ""}${named ? " has-title" : ""} ${className}`} aria-hidden="true"
    style={named ? { "--cm-tint": tintOf(title!) } as CSSProperties : undefined}>
    {named ? <span className="cm-art-title">{title}</span> : <AsterIcon name={icon} />}
    {src && <Img srcs={[src]} lazy />}
  </span>;
}

/** A square tile: artwork, a small type or source tag, title and line under it. */
export function Tile({ id, title, subtitle, art, tag, round, onPress, width, pin }: {
  id: string; title: string; subtitle?: string; art?: string | null; tag?: string; source?: MusicSource; round?: boolean; onPress: () => void; width?: string; pin?: MusicRef;
}) {
  const props = useFocusProps(id, round ? "cm-tile is-round" : "cm-tile");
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
export function SongRow({ id, title, subtitle, album, art, duration, trailing, onPress, dim = false, pin }: {
  id: string; title: string; subtitle?: string; album?: string; art?: string | null; source?: MusicSource; duration?: number;
  trailing?: ReactNode; onPress: () => void; dim?: boolean; pin?: MusicRef;
}) {
  const props = useFocusProps(id, album !== undefined ? "cm-row has-album" : "cm-row");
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

/** A titled row of tiles that steps sideways (cinema-rail keeps left and right inside it). */
export function Shelf({ title, note, children, className = "" }: { title: string; note?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`cm-section ${className}`} aria-label={title}>
    <header className="cm-head"><h2>{title}</h2>{note && <span className="cm-note">{note}</span>}</header>
    <div className="cm-rail cinema-rail">{children}</div>
  </section>;
}

export function Section({ title, note, children, className = "" }: { title: string; note?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`cm-section ${className}`} aria-label={title}>
    <header className="cm-head"><h2>{title}</h2>{note && <span className="cm-note">{note}</span>}</header>
    {children}
  </section>;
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
export function DialTile({ id, title, subtitle, art, round, onPress, pin }: {
  id: string; title: string; subtitle?: string; art?: string | null; round?: boolean; onPress: () => void; pin?: MusicRef;
}) {
  const props = useFocusProps(id, `cm-dial-tile${round ? " is-round" : ""}`);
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
