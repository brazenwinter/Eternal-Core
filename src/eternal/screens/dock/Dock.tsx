// Core 3.3.0 (S3, boards Tour32Dock, DockLooks): the dock's own window on the monitor under the TV. It only draws what the
// main window sends (DockFeed.tsx): no settings, no saving, no background jobs of its own (settings_guard.rs's rule for
// overlay windows). The clock ticks here; everything else waits for the feed. Beside a game nothing moves but the clock.
import { useEffect, useState } from "react";
import { clockText, frameLine, playingFor, type DockFeed } from "./rules.ts";
import "../../look/motion.css";
import "./dock.css";

const DATE = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

export function Dock() {
  const [feed, setFeed] = useState<DockFeed | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [marker, setMarker] = useState<{ text: string; detail?: string; at: number } | null>(null);
  // Home's first press, from a controller on the monitor, while the first tap waits for a second (F-screencontrols).
  const [glow, setGlow] = useState(0);
  useEffect(() => {
    document.documentElement.classList.add("core-dock-window");
    let off = () => {};
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => Promise.all([
      listen<DockFeed>("core-dock-feed", ({ payload }) => setFeed(payload), { target: "core-dock" }),
      // A controller moved here (Home twice): "Controller 1 is here" with a glow along the top, for 2 s.
      listen<{ text: string; detail?: string }>("core-dock-marker", ({ payload }) => setMarker({ text: payload.text, detail: payload.detail, at: Date.now() }), { target: "core-dock" }),
      listen("core-dock-glow", () => setGlow(Date.now()), { target: "core-dock" }),
    ])).then((stops) => { const stop = () => stops.forEach((each) => each()); if (live) off = stop; else stop(); }, () => {});
    return () => { live = false; off(); };
  }, []);
  // The clock: once a second, on the second.
  useEffect(() => {
    let timer = 0;
    const next = () => { setNow(new Date()); timer = window.setTimeout(next, 1000 - (Date.now() % 1000)); };
    timer = window.setTimeout(next, 1000 - (Date.now() % 1000));
    return () => window.clearTimeout(timer);
  }, []);
  if (!feed) return <div className="core-dock is-black" />;
  const classes = ["core-dock", `look-${feed.look}`, `page-${feed.page}`, `idle-${feed.idle}`,
    feed.besideGame || feed.reduced ? "is-still" : ""].filter(Boolean).join(" ");
  return <div className={classes} style={feed.tint ? { ["--dock-tint" as string]: feed.tint } : undefined}>
    {feed.look === "core" && <div className="core-dock-stars" aria-hidden="true" />}
    <div className="core-dock-page" key={feed.page}>
      {feed.page === "home" && <HomePage feed={feed} now={now} />}
      {feed.page === "game" && feed.game && <GamePage feed={feed} now={now} />}
      {feed.page === "stremio" && feed.film && <FilmPage feed={feed} now={now} />}
      {feed.page === "music" && feed.song && <MusicPage feed={feed} now={now} />}
      {feed.page === "idle" && <IdlePage feed={feed} now={now} />}
    </div>
    {marker && now.getTime() - marker.at < (marker.detail ? 3500 : 2000) && <div className="core-dock-marker" role="status" key={marker.at}>
      <span>{marker.text}{marker.detail && <small>{marker.detail}</small>}</span></div>}
    {glow > 0 && <div className="core-dock-glow" key={glow} aria-hidden="true" />}
    {feed.trouble && <div className="core-dock-notice" role="status"><strong>{feed.trouble.title}</strong><span>{feed.trouble.line}</span></div>}
  </div>;
}

type Page = { feed: DockFeed; now: Date };

function Clock({ feed, now, small }: Page & { small?: boolean }) {
  return <div className={`core-dock-clock${small ? " is-small" : ""}`}>
    <b>{clockText(now, feed.hour12, false)}</b>
    {feed.hour12 && <i>{now.getHours() < 12 ? "AM" : "PM"}</i>}
  </div>;
}

function HomePage({ feed, now }: Page) {
  const plain = feed.look === "plain";
  return <div className="core-dock-home">
    <Clock feed={feed} now={now} />
    <p className="core-dock-date">{DATE.format(now)}{feed.weather ? ` · ${feed.weather.temp}` : ""}</p>
    {feed.weather && <p className="core-dock-sky">{feed.look === "jarvis" ? `${feed.weather.sky}, sir.` : feed.weather.sky}</p>}
    {!plain && <div className="core-dock-row">
      {feed.resume.length > 0 && <section>
        <h3>Quick Resume</h3>
        {feed.resume.map((game) => <p key={game.name}><strong>{game.name}</strong><span>{game.ago}</span></p>)}
      </section>}
      {feed.song && <section>
        <h3>Now playing</h3>
        <p><strong>{feed.song.title}</strong><span>{feed.song.artist}</span></p>
      </section>}
    </div>}
  </div>;
}

function GamePage({ feed, now }: Page) {
  const game = feed.game!;
  const line = frameLine(game.fps, game.low, game.frameMs);
  return <div className="core-dock-game">
    {game.art && feed.look !== "plain" && <div className="core-dock-art" style={{ backgroundImage: `url("${game.art}")` }} aria-hidden="true" />}
    <header><Clock feed={feed} now={now} small /><span className="core-dock-tag">On the TV</span></header>
    <h1>{game.name}</h1>
    <p className="core-dock-sub">{playingFor(game.minutes)}</p>
    {game.fps != null ? <div className="core-dock-fps"><b>{game.fps}</b><span>FPS</span></div>
      : <p className="core-dock-quiet">Frame rates show once Core's frame-rate reader is on</p>}
    {line && <p className="core-dock-frameline">{line}</p>}
  </div>;
}

function FilmPage({ feed, now }: Page) {
  const film = feed.film!;
  return <div className="core-dock-film">
    <header><Clock feed={feed} now={now} small /><span className="core-dock-tag">On the TV</span></header>
    <h1>{film.title}</h1>
    {film.detail && <p className="core-dock-sub">{film.detail}</p>}
    <div className="core-dock-times">
      {film.left && <p><strong>{film.left}</strong></p>}
      {film.ends && <p>{film.ends}</p>}
    </div>
    {film.next && <section className="core-dock-next"><h3>Up next</h3><p><strong>{film.next}</strong>{film.nextIn && <span>{film.nextIn}</span>}</p></section>}
  </div>;
}

function MusicPage({ feed, now }: Page) {
  const song = feed.song!;
  return <div className="core-dock-music">
    {song.art && <img className="core-dock-cover" src={song.art} alt="" />}
    <div className="core-dock-words">
      <header><Clock feed={feed} now={now} small /></header>
      <h1>{song.title}</h1>
      <p className="core-dock-sub">{song.artist}</p>
      {song.line ? <div className="core-dock-lyrics" key={song.line}>
        <p className="is-now">{song.line}</p>
        {song.nextLine && <p className="is-next">{song.nextLine}</p>}
      </div> : null}
    </div>
  </div>;
}

function IdlePage({ feed, now }: Page) {
  if (feed.idle === "black") return null;
  return <div className="core-dock-idle"><Clock feed={feed} now={now} /></div>;
}
