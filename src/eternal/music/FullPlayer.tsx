// Core 2.4.0: the full player on Start (board T23MusicPlayer; review 2.3.0, "Full player on Start: cover, controls, Up next
// you can play from or reorder, lyrics as a tab"). The cover and the song on the left with the progress line and the
// buttons; Up next beside it, with Lyrics as a second tab when the song has lyrics. Everything reads the one player
// (player.ts usePlayer), so a press shows at once.
//
// Rows (focus/rows.ts playerRows): the tabs, the buttons, Up next. A plays or pauses (on a button: that button); L1/R1
// previous and next; L2/R2 ten seconds back and on; Down from the buttons goes into Up next, where A plays that song, hold
// A picks it up (the D-pad moves it, A puts it down, B puts it back) and X has Play now, Move, Remove, Go to album.
// The right stick scrolls the lyrics. B goes back to where you were.
//
// 2.5.0 (2.4.0 tour, "full screen stuck on up next controls"): with no lyrics there is no lone "Up next" tab (a focus
// stop that did nothing), only a plain heading, so focus starts and stays on Play. Up next's changes are confirmed by
// Core's reads of YouTube Music's page (ytm_player.rs), so a song chosen there plays instead of sitting on "Getting it
// ready".
//
// 3.0.0 (L10, 2.5.0 tour: "full player needs work, up next/ lyrics should be toggable menu in the side", board
// Tour25MusicPlayer): closed, the song has the screen: the cover (460 px), title (48 px), progress line and buttons sit
// centred and larger, the transport in one line and Up next and Options under it. The Up next button, or R2, slides a
// side menu in from the right (36rem, 30% of the screen) with Up next and Lyrics as two tabs; the song glides to the middle
// of what's left. While it's open L1/R1 switch its tabs (previous and next stay on the buttons), focus starts on the next
// song, and B or R2 again closes it. Core remembers the tab you left on. Movement is transform and opacity only, none with
// Reduce Motion. While it's closed its songs can't take focus (disabled), so Down from the buttons stops there.
//
// 3.5.0 (his 3.4.0 tour 20, "no way to scrub further"; drawing 62, T34Seek): the time line is a stop of its own, Up from the
// buttons. Left or right moves it 10 seconds a tap, held 30 seconds a step then 60; the dot and the time over it move while
// the song or episode keeps playing, and it jumps once when he lets go (media/seekLine.ts). A episode (a podcast, or a
// YouTube Music episode) has 10 back and 30 on in place of Previous and Next.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { musicTimeLabel } from "../../musicPlayer";
import { useMeanings } from "../controls/useMeanings";
import { useStickScrollHandler } from "../controls/useStickScroll";
import { SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { playerRows } from "./focus/rows";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon, ShuffleIcon } from "./icons";
import { videoIdOf, type MusicItem } from "./item";
import { player, usePlayer } from "./player";
import { useScreenSheetRows } from "./screenOptions";
import { useLyrics, useSongExtras } from "./source";
import { Art, Row, useFocusProps, useMusicFocus } from "./ui";
import { fillStyle } from "../look/motion";
import { useSongLyrics } from "./lyricsSource"; // 3.1.0 (U3)
import { TimedLyrics } from "./TimedLyrics";
import { usePlainScroll } from "./plainScroll"; // 3.2.0 (M3)
import { closeLyricsView, useLyricsView } from "./lyricsView";
import { saveUpNext } from "./playerEngine"; // 4.0.0 (tour 14)
import { playlistName } from "./upNextPlaylist";
import "./core-music31.css";
import { LINE } from "./focus/rows";
import { useSeekLine } from "../media/useSeekLine"; // 3.5.0 (tour 20, drawing 62 T34Seek)
import { seekClock } from "../media/seekLine";
import "./seek.css";

const RepeatIcon = ({ one }: { one: boolean }) => <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />{one && <path d="M11 10h1.5v5" />}</svg>;
const LikeIcon = ({ on }: { on: boolean }) => <svg viewBox="0 0 24 24" width="26" height="26" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M7 10v11H3V10zM7 10l4-8c1.7 0 3 1.3 3 3v3h5.5a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.1 21H7" /></svg>;
const QueueIcon = () => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M4 6h12M4 11h12M4 16h7M17 14v6l4-3z" /></svg>;
const MoreIcon = () => <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>;

/** Moves one entry of a list from `from` to `to` (what Up next shows while a song is carried). */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const out = [...list];
  const [entry] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, entry);
  return out;
}

/** 3.0.0 (L10): the side menu's tab he left on, for the next time it opens (for as long as Core runs). */
let lastTab: "upnext" | "lyrics" = "upnext";
/** R2 repeats while held; one press opens or closes the side menu once. */
const TOGGLE_GAP_MS = 450;

export function FullPlayer({ active, openSheet, back }: { active: boolean; openSheet: () => void; back: () => void }) {
  const view = usePlayer(active);
  const { current, queue, shuffle, repeat, episode } = view;
  const { focused, focus } = useMusicFocus();
  const videoId = videoIdOf(current);
  const extras = useSongExtras(videoId, active);
  const ytmLyrics = useLyrics(extras.lyrics, active && !!extras.lyrics);
  // 3.1.0 (U3): LRCLIB's line-timed lyrics first, YouTube Music's plain lyrics where LRCLIB has no times.
  const lyricsView = useLyricsView((state) => state.open);
  const lyrics = useSongLyrics(current && current.kind !== "episode" ? { id: videoId, title: current.title, artist: current.artist, album: current.album,
    duration: current.duration } : null, ytmLyrics, (active || lyricsView) && !!current);
  const hasLyrics = lyrics.state === "ready";
  const [tab, setTabNow] = useState<"upnext" | "lyrics">(lastTab);
  const setTab = (next: "upnext" | "lyrics") => { lastTab = next; setTabNow(next); };
  // Lyrics remembered, but this song has none: Up next shows (the remembered tab stays for the next song that has them).
  const shownTab = hasLyrics ? tab : "upnext";
  const [panel, setPanel] = useState(false);
  const toggledAt = useRef(0);

  // Opening: focus on Play.
  const opened = useRef(false);
  useEffect(() => { if (active && !opened.current) { opened.current = true; focus("fp:b:play"); } }, [active, focus]);

  // The progress line moves on its own between the player's events.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active || current?.state !== "playing") return;
    const timer = window.setInterval(() => tick((n) => n + 1), 500);
    return () => window.clearInterval(timer);
  }, [active, current?.state]);
  const position = current?.position ?? 0;
  const duration = current?.duration ?? 0;
  const pct = duration > 0 ? Math.min(100, (position / duration) * 100) : 0;
  // 3.5.0 (tour 20): the time line, a stop of its own.
  const onLine = focused === "fp:line";
  const line = useSeekLine(position, duration, (to) => player.seek(to));
  const shownAt = line.preview ?? position;
  const shownPct = duration > 0 ? Math.min(100, (shownAt / duration) * 100) : pct;
  useEffect(() => { if (!onLine) line.stop(); }, [onLine]); // eslint-disable-line react-hooks/exhaustive-deps

  // Carrying an Up next song (hold A): where it is now and where it started.
  // 3.4.0 (code check N0467/N1218): the carried song's key goes with it; when the queue changes meanwhile (the track moved
  // on), it is found again, or the carry ends if it is gone.
  const [carry, setCarry] = useState<{ from: number; at: number; key: string } | null>(null);
  useEffect(() => {
    if (!carry || queue[carry.from]?.key === carry.key) return;
    const from = queue.findIndex((song) => song.key === carry.key);
    setCarry(from < 0 ? null : { key: carry.key, from, at: Math.max(0, Math.min(queue.length - 1, carry.at - (carry.from - from))) });
  }, [queue, carry]);
  const latestQueue = useRef(queue);
  latestQueue.current = queue;
  /** Runs `act` on the song's place in the queue now, if it is still there (N0467). */
  const atKey = (key: string | undefined, act: (index: number) => void) => {
    const index = key === undefined ? -1 : latestQueue.current.findIndex((song) => song.key === key);
    if (index >= 0) act(index);
  };
  const shown = useMemo(() => carry && queue[carry.from]?.key === carry.key ? moved(queue, carry.from, carry.at) : queue, [queue, carry]);
  const onQueue = panel && focused.startsWith("fp:q:");
  const queueIndex = onQueue ? Number(focused.split(":")[2]) : -1;
  useInput((action, repeat, phase) => {
    if (action === "a") { if (!repeat && phase !== "release") player.toggle(); return "silent"; }
    return line.handle(action, repeat, phase);
  }, Layer.view + 3, active && onLine && !carry && !lyricsView && duration > 0, line.repeats);
  useInput((action) => {
    if (!carry) return false;
    if (action === "up" || action === "down") {
      const at = Math.max(0, Math.min(queue.length - 1, carry.at + (action === "up" ? -1 : 1)));
      if (at === carry.at) return "edge";
      setCarry({ ...carry, at });
      focus(`fp:q:${at}`);
      return;
    }
    if (action === "a") {
      if (carry.at !== carry.from && queue[carry.from]?.key === carry.key) player.moveInQueue(carry.from, carry.at);
      setCarry(null);
      return;
    }
    if (action === "b") { focus(`fp:q:${carry.from}`); setCarry(null); return; }
    return "silent";
  }, Layer.view + 4, active && !!carry);
  // On an Up next song: A plays it, hold A picks it up.
  useMeanings("item", {
    select: () => { if (queueIndex >= 0) player.jumpTo(queueIndex); },
    move: () => { if (queueIndex >= 0 && queue.length > 1 && queue[queueIndex]) setCarry({ from: queueIndex, at: queueIndex, key: queue[queueIndex].key }); },
  }, Layer.view + 3, active && onQueue && !carry && shownTab === "upnext");
  // Inside the player: L1/R1 previous and next, L2/R2 ten seconds back and on, X options, Y search stays the shell's.
  const lyricsBox = useRef<HTMLDivElement>(null);
  const stick = useStickScrollHandler(lyricsBox);
  // 3.0.0 (L10): the side menu. Opening puts focus on the next song (Up next) or keeps it on the button (Lyrics); closing
  // brings focus back to the Up next button.
  const openPanel = (open: boolean) => {
    if (open === panel) return;
    toggledAt.current = performance.now();
    setCarry(null);
    setPanel(open);
    if (open) { if (shownTab === "upnext" && queue.length) focus("fp:q:0"); }
    else if (focused.startsWith("fp:q:")) focus("fp:b:panel");
  };
  useMeanings("player", {
    // L1/R1: the side menu's tabs while it's open (when the song has lyrics); otherwise previous and next.
    playerStep: (side) => {
      if (panel && hasLyrics) {
        const next = side < 0 ? "upnext" : "lyrics";
        if (next === shownTab) return "edge";
        setTab(next);
        if (next === "lyrics" && focused.startsWith("fp:q:")) focus("fp:b:panel");
        if (next === "upnext" && queue.length) focus("fp:q:0");
        return;
      }
      if (episode) { player.seek(Math.max(0, position + (side < 0 ? -10 : 30))); return; } // 3.5.0 (tour 20)
      if (side < 0) player.previous(); else player.next();
    },
    // R2 opens and closes the side menu (board Tour25MusicPlayer); L2 has nothing here.
    playerSeek: (side) => {
      if (side < 0) return "silent";
      // Core 3.4.0: every R2 event (repeats of a held R2 too) moves the mark, so holding it toggles the menu once.
      const now = performance.now(), last = toggledAt.current;
      toggledAt.current = now;
      if (now - last < TOGGLE_GAP_MS) return "silent";
      openPanel(!panel);
    },
    options: () => { openSheet(); },
    back: () => { if (panel) openPanel(false); else back(); },
  }, Layer.view + 2, active && !carry && !lyricsView);
  // 3.1.0 (U3): the Lyrics view over the player: A plays or pauses, B goes back to the player, the right stick scrolls
  // plain lyrics; nothing else reaches the player under it.
  const fullBox = useRef<HTMLDivElement>(null);
  const fullStick = useStickScrollHandler(fullBox);
  useEffect(() => () => closeLyricsView(), []);
  useInput((action) => {
    if (action === "a") { player.toggle(); return; }
    if (action === "b") { closeLyricsView(); return; }
    // Core 3.4.0: L1/R1, the triggers and Y no longer fall through to Music's tabs or Search under the lyrics.
    return ["up", "down", "left", "right", "lb", "rb", "lt", "rt", "y"].includes(action) ? "silent" : false;
  }, Layer.view + 5, active && lyricsView);
  useMeanings("screen", { scroll: fullStick }, Layer.view + 5, active && lyricsView && !lyrics.synced);
  useMeanings("screen", { scroll: panel && shownTab === "lyrics" ? stick : () => "silent" }, Layer.view + 2, active);
  // 3.2.0 (M3): plain lyrics scroll slowly with the song on both lyrics screens (the right stick still wins for 8 s).
  const plainShown = lyrics.state === "ready" && !lyrics.synced;
  const songPlaying = current?.state === "playing";
  usePlainScroll(fullBox, lyricsView && plainShown, position, duration, songPlaying);
  usePlainScroll(lyricsBox, panel && shownTab === "lyrics" && plainShown, position, duration, songPlaying);

  // X: the song playing (or the Up next song focused), Aster's visualiser, then Up next's own rows.
  const focusedKey = onQueue ? queue[queueIndex]?.key : undefined;
  const extra: SheetRow[] = [
    ...(onQueue && queueIndex >= 0 ? [
      { id: "playnow", label: t("Play now"), icon: SHEET_ICONS.play, run: () => player.jumpTo(queueIndex) },
      ...(queueIndex > 0 ? [{ id: "up", label: t("Move up"), icon: SHEET_ICONS.move, run: () => atKey(focusedKey, (index) => { if (index > 0) { player.moveInQueue(index, index - 1); focus(`fp:q:${index - 1}`); } }) }] : []),
      ...(queueIndex < queue.length - 1 ? [{ id: "down", label: t("Move down"), icon: SHEET_ICONS.move, run: () => atKey(focusedKey, (index) => { if (index < latestQueue.current.length - 1) { player.moveInQueue(index, index + 1); focus(`fp:q:${index + 1}`); } }) }] : []),
      { id: "remove", label: t("Remove from Up next"), icon: SHEET_ICONS.trash, danger: true, run: () => atKey(focusedKey, (index) => player.removeFromQueue(index)) },
    ] : []),
    // 4.0.0 (tour 14, board T35Extras "Keep a good queue"): Up next, X, then A. Only on his press; YouTube Music's own
    // songs only (the backup player and files have no playlists to save to).
    ...(current?.source === "ytm" && queue.length > 0 && (panel || onQueue) ? [
      { id: "saveplaylist", label: t("Save as a playlist"), icon: SHEET_ICONS.list,
        sub: t("In your YouTube Music. Named “{name}”. You can rename it later.", { name: playlistName(new Date()) }),
        run: () => saveUpNext() },
    ] : []),
  ];
  // 3.1.0 (U2): the song's own 13 rows come from the Music tab (songSheet.tsx), for the song playing or the Up next song
  // focused; the full player adds only Up next's own rows.
  useScreenSheetRows("player", extra, active);

  // 3.0.0 (L10): the hints follow the side menu (board Tour25MusicPlayer).
  const focusedButton = focused.startsWith("fp:b:") ? focused.slice(5) : "";
  const playing = current?.state === "playing" && !current.elsewhere;
  const aHint = onQueue ? "Play this" : focusedButton === "panel" ? (panel ? "Close Up next" : "Up next and Lyrics")
    : focusedButton && focusedButton !== "play" ? "Select" : current?.elsewhere ? "Resume here" : playing ? "Pause" : "Play";
  const hints: Hint[] = panel
    ? [["a", aHint], ["x", onQueue ? "Move or remove" : "Options"], [["lb", "rb"], hasLyrics ? "Up next, Lyrics" : "Previous, next"], ["b", "Close"]]
    : [["a", aHint], [["lb", "rb"], "Previous, next"], ["rt", "Up next and Lyrics"], ["x", "Options"], ["b", "Back"]];
  useHints(hints, Layer.view + 2, active && !!current && !lyricsView);
  useHints([["dpadx", "10 seconds"], ["a", playing ? "Pause" : "Play"], ["dpaddown", "Buttons"]], Layer.view + 3, active && !!current && !lyricsView && onLine);
  useHints([["a", current?.state === "playing" ? "Pause" : "Play"], ["b", "Back to player"]], Layer.view + 5, active && lyricsView && !!current);

  if (!current) return <div className="cm-fp is-empty">
    <div className="cm-fp-empty"><strong>{t("Nothing's playing")}</strong><span>{t("Pick something from Home or your Library and it shows here. B takes you back.")}</span></div>
  </div>;

  const buttons: { id: string; label: string; icon: ReactNode; main?: boolean; on?: boolean; hidden?: boolean; run: () => void }[] = [
    { id: "shuffle", label: shuffle ? t("Shuffle on") : t("Shuffle off"), icon: <ShuffleIcon size={26} />, on: shuffle, hidden: !view.canShuffle, run: () => player.setShuffle() },
    { id: "prev", label: episode ? t("Back 10 seconds") : t("Previous"), icon: episode ? <span className="cm-jump">−10</span> : <PrevIcon size={28} />, run: () => episode ? player.seek(Math.max(0, position - 10)) : player.previous() },
    // 2.4.0: YouTube Music paused here for another device: Play takes it back ("Resume here").
    { id: "play", label: current.elsewhere ? t("Resume here") : current.state === "playing" ? t("Pause") : t("Play"), icon: current.state === "playing" && !current.elsewhere ? <PauseIcon size={34} /> : <PlayIcon size={34} />, main: true, run: () => player.toggle() },
    { id: "next", label: episode ? t("Ahead 30 seconds") : t("Next"), icon: episode ? <span className="cm-jump">+30</span> : <NextIcon size={28} />, run: () => episode ? player.seek(position + 30) : player.next() },
    { id: "repeat", label: repeat === "one" ? t("Repeat one") : repeat === "all" ? t("Repeat all") : t("Repeat off"), icon: <RepeatIcon one={repeat === "one"} />, on: repeat !== "off", hidden: !view.canRepeat, run: () => player.setRepeat() },
  ];
  // The second line (board Tour25MusicPlayer): the Up next button (white while the side menu is open), Like, Options.
  const extrasRow: typeof buttons = [
    { id: "panel", label: t("Up next"), icon: <QueueIcon />, on: panel, run: () => openPanel(!panel) },
    { id: "like", label: extras.liked ? t("Liked") : t("Like"), icon: <LikeIcon on={extras.liked} />, on: extras.liked, hidden: !videoId, run: () => { void extras.rate(extras.liked ? "none" : "like"); } },
    { id: "more", label: t("Options"), icon: <MoreIcon />, run: openSheet },
  ];
  const visible = buttons.filter((button) => !button.hidden);
  const visibleExtras = extrasRow.filter((button) => !button.hidden);
  const rows = playerRows({ transport: visible.length, extras: visibleExtras.length, queue: panel && shownTab === "upnext" ? shown.length : 0 });

  return <div className={`cm-fp${panel ? " is-open" : ""}${carry ? " is-carrying" : ""}`}>
    {lyricsView && <section className="cm-lyr" aria-label={t("Lyrics")}>
      <div className="cm-lyr-song">
        <Art src={current.art} className="cm-lyr-cover" title={current.art ? undefined : current.title} />
        <strong className="cm-ell">{current.title}</strong>
        {current.artist && <span className="cm-ell">{current.artist}</span>}
        <div className="cm-lyr-line" aria-hidden="true"><i style={fillStyle(pct / 100)} /></div>
        <div className="cm-lyr-times"><span>{musicTimeLabel(position)}</span><span>{duration ? musicTimeLabel(duration) : ""}</span></div>
      </div>
      <div className="cm-lyr-words">
        {lyrics.synced && <div className="cm-lyr-chips"><span>{t("Line-timed")}</span><span>{t(lyrics.lines.some((line) => line.words?.length) ? "Words timed" : "Word sweep estimated")}</span></div>}
        {!lyrics.synced && lyrics.state === "ready" && <div className="cm-lyr-chips"><span>{t("Not timed")}</span><span>{t("Scrolls with the song")}</span></div>}
        {lyrics.synced ? <TimedLyrics lines={lyrics.lines} position={position} playing={current.state === "playing"} source={lyrics.source} />
          : lyrics.state === "ready" ? <div className="cm-lyr-plain" ref={fullBox}>
            {lyrics.plain.map((line, index) => <p key={index}>{line || "\u00a0"}</p>)}
            {lyrics.source && <small className="cm-lyrics-source">{lyrics.source}</small>}
          </div>
          : <p className="cm-lyr-quiet">{lyrics.state === "loading" ? t("Looking for the words…") : t("No lyrics for this one. Just the music, then.")}</p>}
      </div>
    </section>}
    <div className="cm-fp-glow" aria-hidden="true">{current.art && <Img srcs={[current.art]} />}</div>

    <div className="cm-fp-stage">
      <section className="cm-fp-now" aria-label={t("Now playing")}>
        <Art src={current.art} className="cm-fp-cover" title={current.art ? undefined : current.title} />
        <h1 className="cm-ell">{current.title}</h1>
        <p className="cm-ell">{[current.artist, current.album].filter(Boolean).join(" · ")}{current.isUpload ? ` · ${t("Your upload")}` : ""}</p>
        {current.notice && <p className="cm-fp-notice" role="status">{current.notice}</p>}
        <Row id="line" layout={LINE} className="cm-fp-seekrow">
          <SeekStop id="fp:line" fraction={shownPct / 100} at={shownAt} moving={line.preview !== null} usable={duration > 0} />
        </Row>
        <div className="cm-fp-times"><span>{musicTimeLabel(shownAt)}</span><span>{current.state === "loading" && !current.notice ? t("Getting it ready…") : ""}</span><span>{duration ? musicTimeLabel(duration) : ""}</span></div>
        <Row id={rows[0].id} className="cm-fp-buttons">
          {visible.map((button) => <FpButton key={button.id} id={`fp:b:${button.id}`} label={button.label} main={button.main} on={button.on} onPress={button.run}>{button.icon}</FpButton>)}
        </Row>
        <Row id={rows[1].id} className="cm-fp-buttons is-second">
          {visibleExtras.map((button) => <FpButton key={button.id} id={`fp:b:${button.id}`} label={button.label} on={button.on} pill={button.id === "panel"}
            onPress={button.run}>{button.icon}{button.id === "panel" && <span>{button.label}</span>}</FpButton>)}
        </Row>
      </section>
    </div>

    <aside className="cm-fp-panel" aria-label={shownTab === "lyrics" ? t("Lyrics") : t("Up next")} aria-hidden={!panel} inert={!panel}>
      <div className="cm-fp-tabs">
        {hasLyrics ? <>
          <span className="cm-fp-key" aria-hidden="true">L1</span>
          <span className={`cm-fp-tab${shownTab === "upnext" ? " is-on" : ""}`}>{t("Up next")}</span>
          <span className={`cm-fp-tab${shownTab === "lyrics" ? " is-on" : ""}`}>{t("Lyrics")}</span>
          <span className="cm-fp-key" aria-hidden="true">R1</span>
        </> : <h2 className="cm-fp-heading">{t("Up next")}</h2>}
      </div>
      {shownTab === "upnext" ? <>
        <p className="cm-fp-sub">{shown.length ? t("{n} after this one", { n: String(shown.length) }) : ""}</p>
        <div className="cm-fp-row is-now" aria-hidden="true">
          <Art src={current.art} className="cm-fp-row-art" title={current.art ? undefined : current.title} />
          <span className="cm-row-copy"><strong className="cm-ell">{current.title}</strong><small className="cm-ell"><em>{t("Now playing")}</em>{current.artist ? ` · ${current.artist}` : ""}</small></span>
          <span className="cm-lib24-time">{duration ? musicTimeLabel(duration) : ""}</span>
        </div>
        {shown.length ? <Row id={rows[2].id} layout={{ kind: "cols", n: 1 }} className="cm-fp-queue">
          {shown.map((song, index) => <QueueRow key={`${song.key}:${index}`} id={`fp:q:${index}`} song={song} carried={!!carry && carry.at === index} disabled={!panel}
            radioStarts={!!song.radio && !shown[index - 1]?.radio} />)}
        </Row> : <p className="cm-muted cm-fp-quiet">{current.source === "ytm" ? t("Up next is on its way: YouTube Music's radio follows this song.")
          : t("Nothing after this one. Core will let it ring out.")}</p>}
      </> : lyrics.synced ? <TimedLyrics lines={lyrics.lines} position={position} playing={current.state === "playing"} source={lyrics.source} />
        : <div className="cm-fp-lyrics" ref={lyricsBox}>
        {lyrics.plain.map((line, index) => <p key={index}>{line || "\u00a0"}</p>)}
        {lyrics.source && <small>{lyrics.source}</small>}
      </div>}
    </aside>
  </div>;
}

/** 3.5.0 (drawing 62, T34Seek): the time line as a stop: thicker when it has the focus, a dot where it is and the time over
 *  the dot while it moves. Not a stop while the length isn't known. */
function SeekStop({ id, fraction, at, moving, usable }: { id: string; fraction: number; at: number; moving: boolean; usable: boolean }) {
  const props = useFocusProps(id, `cm-fp-seek${moving ? " is-moving" : ""}`);
  const style = fillStyle(fraction);
  if (!usable) return <div className="cm-fp-seek" style={style}><div className="cm-fp-progress" aria-hidden="true"><i /></div></div>;
  return <div {...props} style={style} role="slider" aria-label={t("Time line")} aria-valuemin={0} aria-valuenow={Math.round(at)} aria-valuetext={seekClock(at)}>
    <div className="cm-fp-progress" aria-hidden="true"><i /></div>
    <span className="cm-fp-seek-head" aria-hidden="true"><span className="cm-fp-seek-dot" /><span className="cm-fp-seek-time">{seekClock(at)}</span></span>
  </div>;
}

function FpButton({ id, label, main = false, on = false, pill = false, children, onPress }: { id: string; label: string; main?: boolean; on?: boolean; pill?: boolean; children: ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, `cm-fp-button${main ? " is-main" : ""}${on ? " is-on" : ""}${pill ? " is-pill" : ""}`);
  return <button type="button" {...props} aria-label={label} title={label} onClick={onPress}>{children}<span className="cm-focus-line" aria-hidden="true" /></button>;
}

function QueueRow({ id, song, carried, disabled, radioStarts }: { id: string; song: MusicItem; carried: boolean; disabled: boolean; radioStarts: boolean }) {
  const props = useFocusProps(id, `cm-fp-row${carried ? " is-carried" : ""}`, song);
  // 3.1.0 (U4): where Core's list ends and YouTube Music's radio takes over.
  const mark = radioStarts ? <div className="cm-fp-radio" aria-hidden="true"><strong>{t("Radio continues")}</strong><i /><small>{t("From the last song")}</small></div> : null;
  return <>{mark}<button type="button" {...props} disabled={disabled}>
    <Art src={song.art} className="cm-fp-row-art" title={song.art ? undefined : song.title} />
    <span className="cm-row-copy"><strong className="cm-ell">{song.title}</strong>{song.artist && <small className="cm-ell">{song.artist}</small>}</span>
    <span className="cm-lib24-time">{carried ? t("Moving") : song.duration ? musicTimeLabel(song.duration) : ""}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button></>;
}
