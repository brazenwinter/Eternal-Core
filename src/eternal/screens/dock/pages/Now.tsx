// Core 4.0.0 (board M40Page, his yes of 29 Dec): "Now", the monitor's first page, text for the farthest seat. It replaces the
// page from drawing 32 (M34Dock) and the size of 53 (T34Dock): fewer things, each about twice the size.
// - Beside a game: the clock, the game and how long he's played, achievements, the music card and two friends. Down brings the
//   open windows (32). Left and Right on the music card skip songs (L1 and R1 move between pages now); A plays or pauses.
// - With no game: the day and date, the weather, tonight's game, the music, three games to start on the TV (53).
// - A film (Stremio on the TV), a song alone (its words line by line), the idle clock and a game starting keep their pages,
//   at the new sizes.
// Beside a game nothing here moves: the ring and the windows change in place.
import { useEffect, useRef, useState } from "react";
import { clockText, dockMove, musicPress, NO_EXTRA, nowStops, playingFor, type DockExtra, type DockFeed } from "../rules.ts";
import type { DockPageDef, DockPageProps, DockPress } from "./contract.ts";
import { useDockHost } from "./host.ts";
import "./Now.css";

const DATE = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

function NowPage({ data, hands, besideGame, onPress, ask }: DockPageProps<DockExtra>) {
  const { feed, now } = useDockHost();
  const extra = data ?? NO_EXTRA;
  const launch = feed && extra.launch && !feed.besideGame ? extra.launch : null;
  const page = !feed ? "" : launch ? "launch" : feed.page;
  const rows = nowStops(page, extra.windows, extra.start ?? []);
  const [at, setAt] = useState({ row: 0, col: 0 });
  // 3.5.0 (tour 3): a controller lands with the ring on the first stop, every time.
  useEffect(() => { if (hands) setAt({ row: 0, col: 0 }); }, [hands]);
  const focus = hands ? rows[at.row]?.[at.col] ?? rows[0]?.[0] ?? "" : "";
  const press = useRef<(press: DockPress) => boolean>(() => false);
  press.current = (key) => {
    if (page === "stremio") {
      // A film: its pause and its time line (10 s a press).
      if (key === "a") { ask("window:film"); return true; }
      if (key === "left") { ask("film:back"); return true; }
      if (key === "right") { ask("film:forward"); return true; }
      return false;
    }
    const music = musicPress(key, focus === "music");
    if (music) { ask(music); return true; }
    if (key === "up" || key === "down" || key === "left" || key === "right") {
      const next = dockMove(rows, rows[at.row]?.[at.col] ? at : { row: 0, col: 0 }, key);
      if (next) setAt(next);
      return true;
    }
    if (key === "a" && (focus.startsWith("window:") || focus.startsWith("start:"))) { ask(focus); return true; }
    return false;
  };
  useEffect(() => onPress((key) => press.current(key)), [onPress]);

  if (!feed) return null;
  const still = besideGame || feed.reduced;
  return <div className={`dock-now is-${page || "empty"}${still ? " is-still" : ""}`}>
    {page === "launch" && launch && <Launch name={launch.name} art={launch.art} />}
    {page === "game" && feed.game && <BesideGame feed={feed} now={now} extra={extra} focus={focus} down={at.row === 1 && hands} />}
    {page === "home" && <NoGame feed={feed} now={now} extra={extra} focus={focus} />}
    {page === "stremio" && feed.film && <Film feed={feed} now={now} focus={hands} />}
    {page === "music" && feed.song && <Song feed={feed} now={now} />}
    {page === "idle" && feed.idle !== "black" && <div className="dock-now-idle"><Clock feed={feed} now={now} /></div>}
  </div>;
}

type Part = { feed: DockFeed; now: Date };

function Clock({ feed, now, small }: Part & { small?: boolean }) {
  return <div className={`dock-now-clock${small ? " is-small" : ""}`}>
    <b>{clockText(now, feed.hour12, false)}</b>{feed.hour12 && <i>{now.getHours() < 12 ? "AM" : "PM"}</i>}
  </div>;
}

/** "Ember Reach, for 1 h 12 min". */
function forLine(name: string, minutes: number | null): string {
  if (minutes == null) return name;
  return `${name}, for ${playingFor(minutes).replace(/^Playing · /, "")}`;
}

function MusicCard({ feed, extra, focus, big }: { feed: DockFeed; extra: DockExtra; focus: string; big: boolean }) {
  const song = feed.song;
  const ring = focus === "music";
  if (!big) return <div className={`dock-now-song${ring ? " is-focus" : ""}`}>
    {song?.art ? <img src={song.art} alt="" /> : <span className="dock-now-cover" aria-hidden="true" />}
    <strong>{song ? song.title : "Nothing playing"}</strong>
    {song && <span>{song.artist}</span>}
    {ring && <i className="dock-line" aria-hidden="true" />}
  </div>;
  return <section className={`dock-now-music${song ? "" : " is-empty"}${ring ? " is-focus" : ""}`}>
    {song?.art ? <img src={song.art} alt="" /> : <span className="dock-now-cover" aria-hidden="true" />}
    <strong>{song ? song.title : "Music"}</strong>
    <span>{song ? song.artist : "Nothing playing"}</span>
    {song && <div className="dock-now-bar"><i style={{ transform: `scaleX(${extra.songAt ?? 0})` }} /></div>}
    {ring && <i className="dock-line" aria-hidden="true" />}
  </section>;
}

/** M40Page "Beside a game, with your controller on it": four things, each big. Down: the open windows (32). */
function BesideGame({ feed, now, extra, focus, down }: Part & { extra: DockExtra; focus: string; down: boolean }) {
  const game = feed.game!;
  const cheevos = extra.achievements;
  return <>
    <Clock feed={feed} now={now} />
    <p className="dock-now-game">{forLine(game.name, game.minutes)}</p>
    {cheevos && <div className="dock-now-cheevos">
      <b>{`${cheevos.unlocked} of ${cheevos.total}`}</b>
      <span>achievements</span>
      <div className="dock-now-bar is-cheevos"><i style={{ transform: `scaleX(${Math.min(1, cheevos.unlocked / Math.max(1, cheevos.total))})` }} /></div>
      {cheevos.last && <em>{`Last: ${cheevos.last}`}</em>}
    </div>}
    {!down ? <>
      <MusicCard feed={feed} extra={extra} focus={focus} big />
      <section className="dock-now-friends">
        {extra.friends.slice(0, 2).map((friend) => <div key={friend.key} className="dock-now-friend">
          <span className="dock-face">{friend.avatar ? <img src={friend.avatar} alt="" /> : friend.name.slice(0, 1)}<i aria-hidden="true" /></span>
          <strong>{friend.name}</strong><span>{friend.line}</span>
        </div>)}
        {!extra.friends.length && <p className="dock-quiet">No one online</p>}
      </section>
    </> : <section className="dock-now-tiles is-windows" aria-label="Open windows">
      {extra.windows.map((window) => <Tile key={window.id} art={window.art} name={window.name} line={window.line} focus={focus === `window:${window.id}`} />)}
    </section>}
  </>;
}

/** M40Page "With no game running": the day, tonight's game, the music, three games. */
function NoGame({ feed, now, extra, focus }: Part & { extra: DockExtra; focus: string }) {
  const start = extra.start ?? [];
  const sky = feed.weather ? `${feed.weather.temp}, ${feed.look === "jarvis" ? `${feed.weather.sky.toLowerCase()}, sir` : feed.weather.sky.toLowerCase()}` : null;
  return <>
    <Clock feed={feed} now={now} />
    <div className="dock-now-day">
      <b>{DATE.format(now)}</b>
      {sky && <span>{sky}</span>}
      {extra.tonight && <strong>{extra.tonight.line.startsWith("Tonight at ") ? `${extra.tonight.title.split(" at ")[0]} at ${extra.tonight.line.slice("Tonight at ".length)}` : extra.tonight.title}</strong>}
    </div>
    <MusicCard feed={feed} extra={extra} focus={focus} big={false} />
    {start.length > 0 && <section className="dock-now-tiles" aria-label="Start on the TV">
      {start.map((game) => <Tile key={game.id} art={game.art} name={game.name} line={game.line} focus={focus === `start:${game.id}`} />)}
    </section>}
  </>;
}

function Tile({ art, name, line, focus }: { art: string | null; name: string; line: string; focus: boolean }) {
  return <div className={`dock-now-tile${focus ? " is-focus" : ""}`}>
    {art ? <img src={art} alt="" /> : <span className="dock-now-cover" aria-hidden="true" />}
    <strong>{name}</strong><span>{line}</span>
    {focus && <i className="dock-line" aria-hidden="true" />}
  </div>;
}

/** Tour 10 (M34Dock, "While a game starts"): the game's picture and name, never the store's own window. */
function Launch({ name, art }: { name: string; art: string | null }) {
  return <div className="dock-now-launch">
    {art && <div className="dock-now-art" style={{ backgroundImage: `url("${art}")` }} aria-hidden="true" />}
    <h1>{name}</h1>
    <p>Starting on the TV</p>
  </div>;
}

function Film({ feed, now, focus }: Part & { focus: boolean }) {
  const film = feed.film!;
  return <div className={`dock-now-film${focus ? " has-focus" : ""}`}>
    <Clock feed={feed} now={now} small />
    <h1>{film.title}</h1>
    {film.detail && <p>{film.detail}</p>}
    <div className={`dock-now-times${focus ? " is-focus" : ""}`}>
      {film.left && <strong>{film.left}</strong>}
      {film.ends && <span>{film.ends}</span>}
      {focus && <i className="dock-line" aria-hidden="true" />}
    </div>
    {film.next && <p className="dock-now-next">{`Up next: ${film.next}`}{film.nextIn ? `, ${film.nextIn}` : ""}</p>}
  </div>;
}

function Song({ feed, now }: Part) {
  const song = feed.song!;
  return <div className="dock-now-lyrics">
    {song.art ? <img src={song.art} alt="" /> : <span className="dock-now-cover" aria-hidden="true" />}
    <div>
      <Clock feed={feed} now={now} small />
      <h1>{song.title}</h1>
      <p>{song.artist}</p>
      {song.line && <div className="dock-now-line" key={song.line}>
        <strong>{song.line}</strong>
        {song.nextLine && <span>{song.nextLine}</span>}
      </div>}
    </div>
  </div>;
}

export const nowPage: DockPageDef<DockExtra> = {
  id: "now", mark: "Now", channel: "core-dock-now", order: 0, shows: () => true, Page: NowPage,
};
