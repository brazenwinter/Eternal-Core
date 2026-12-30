// The Player (Core 2.1.0, board T20Widgets row 1 and T20Pip; his 21 Dec notes: "the content should be the focus").
// 2.2.0 (T21Player): the card face is the blend of his two Gemini ideas (see PlayerFace); the extended view is unchanged.
// The card as it is today, changed only as he asked: no big Pause pill and no "A for its controls"; a playback bar runs
// between the two times with the show's or song's name under it; A while the card is focused pauses and plays. A video
// in picture in picture docks INTO the card's box, a game running or not (pipDock.ts); its corner and size show as plain
// values on the source line ("Top right", "Medium") and X and Y change them, never a drawing of a TV.
// Start opens the extended view: the seek bar, the transport, value buttons that show what's set and change on press,
// and Up next.
import { useEffect, useRef, useState } from "react";
import { isWideArt } from "./playerArt";
import { t } from "../../i18n";
import { dispatch, useInput } from "../../input";
import { useHints, type Hint } from "../../components/Hints";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { HoldRing, usePressHold } from "../hold";
import { CONFIRM_MS, WidgetOptionsSheet, useWidgetOptions, type SheetRow } from "./options";
import "./widgets23.css";
import { sendPipBalance, sendPipCommand, sendPipVolume, usePipState, PIP_COMMAND_EVENT, type PipState } from "../media/pip";
import { BALANCE_STEP, balanceLine, balanceZone, placeWords } from "../media/pipGames"; // Core 4.0.0 (tour 19, drawing 72)
import "./pipBalance.css";
import { setEternal, useEternal } from "../settings";
import { useStore } from "../../store";
import { usePipDockSlot } from "./pipDock";
import { shortDeviceName } from "./audioNames";
import { usePlayerModel } from "./playerModel";
import { dpadLabels } from "./playerDpad";
import { ICONS, ValueTile, XPanel, clockText, useFocusGrid, useKeepInView, type PanelHint } from "./xpanel";
import { pipMini } from "./cc22";
import { playsIn, upNextRows } from "./cc25";
import "./widgets25.css";
import "./widgets22.css";

/** What 2.1.0's picture-in-picture player may add to its state (build/2.1-media); every field is optional. */
type PipMore = PipState & {
  corner?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  size?: "small" | "medium" | "large";
  /** 2.1.0 (media): "Stremio · 1080p". `subtitle`: the episode's own name, where the player knows it. */
  detail?: string; subtitle?: string;
  subtitles?: string | null; audio?: string | null;
  hasNext?: boolean;
  upNext?: { id?: string; title: string; detail?: string; art?: string }[];
  /** 2.5.0: seconds left on a countdown a press of Next started (B cancels it first). */
  nextIn?: number;
};
const CORNER_NAMES = { "top-left": "Top left", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-right": "Bottom right" } as const;
const SIZE_NAMES = { small: "Small", medium: "Medium", large: "Large" } as const;
const REPEAT_NAMES: Record<string, string> = { off: "Off", all: "All", one: "One", context: "All", track: "One" };

// What plays next in picture in picture (build/2.1-media's streams/pipNext.ts, read without importing it, so this
// builds on a branch without it).
type PipNextInfo = { show: string; title: string; code: string; auto: boolean };
const nextModules = import.meta.glob("../streams/pipNext.ts", { eager: true }) as Record<string, { pipUpNext?: () => PipNextInfo | undefined }>;
const pipUpNext = () => nextModules["../streams/pipNext.ts"]?.pipUpNext?.();

/** Commands the card sends beyond 2.0.0's list (next episode, subtitles, audio track); a player without them ignores them.
 *  2.5.0: "next-to" (an Up next row, by its episode id) and "next-cancel" (B while the 5-second countdown runs). */
function sendMore(cmd: "next" | "subtitles" | "audio" | "next-to" | "next-cancel", id?: string) {
  window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd, id } }));
}

/** The attribute pipPlayer.ts looks for, on the slot the video should sit on now (pipDock.ts). */
function useDock(on: boolean) {
  const mine = usePipDockSlot(on);
  return mine ? { "data-core-pip-dock": "" } : {};
}

type Glyph = "pause" | "play" | "back" | "fwd" | "prev" | "next";
const GLYPH_ICONS: Record<Glyph, React.ReactNode> = {
  pause: ICONS.pause, play: ICONS.play, back: ICONS.back10, fwd: ICONS.fwd10, prev: ICONS.prev, next: ICONS.next,
};
const GLYPH_NAMES: Record<Glyph, string> = { pause: "Paused", play: "Playing", back: "10 seconds back", fwd: "10 seconds on", prev: "Previous", next: "Next" };

/** 2.2.0: the PiP icon in the card's header: a screen, and the video's small screen inside it, in its corner and at its
 *  size (T21Player). viewBox 40 × 30; the mini screen is 16:9. */
function PipIcon({ corner = "bottom-right", size = "medium", changing }: { corner?: PipMore["corner"]; size?: PipMore["size"]; changing: boolean }) {
  const { x, y, w, h } = pipMini(corner, size);
  return <span className={`core-p22-pip${changing ? " is-changing" : ""}`}
    role="img" aria-label={t("Picture in picture: {corner}, {size}", { corner: t(CORNER_NAMES[corner ?? "bottom-right"]).toLowerCase(), size: t(SIZE_NAMES[size ?? "medium"]).toLowerCase() })}>
    <svg viewBox="0 0 40 30" aria-hidden="true">
      <rect x="1.6" y="1.6" width="36.8" height="26.8" rx="6" fill="none" stroke="currentColor" strokeWidth="2.4" />
      <rect className="is-mini" x={x} y={y} width={w} height={h} rx="2" />
    </svg>
  </span>;
}

/** The card's face (page one of the Player card); Speed dial stays its page two (musicCard.tsx).
 *  2.2.0 (T21Player, the blend of his two Gemini ideas): at rest no buttons at all, the biggest picture the cell allows,
 *  the bar with both times, the name and its source. Focused, three bare icons fade in under the picture (10 s back,
 *  pause or play, 10 s on), the picture shrinking only enough for them; a press shows a glass mark over the picture that
 *  fades. The PiP icon in the header is the video's corner and size. With music the album art takes the picture's place.
 *  2.3.0 (his 2.2.0 tour and his 22 Dec answer "A to enter, then A to pause"; T22Controls): the card follows the one rule.
 *  On the card the D-pad and the left stick only move between widgets; A enters with the focus on Pause, the D-pad then
 *  moves over the three icons and A presses one; L2/R2 change the volume only inside; X opens the options (corner, size,
 *  subtitles, audio and Close the video for a video; volume, shuffle and repeat for music); hold B for a second, with a
 *  ring, closes the video. Y is search again, as everywhere. */
export function PlayerFace({ active, priority }: { active: boolean; priority: number }) {
  const pip = usePipState() as PipMore;
  const player = usePlayerModel(true);
  const video = pip.active;
  const [changing, setChanging] = useState<"corner" | "size" | null>(null);
  const [glyph, setGlyph] = useState<{ name: Glyph; key: number } | null>(null);
  // 3.3.0 (3.2.0 tour P3): a wide cover (a video podcast's 16:9 picture from YouTube Music) fills a wide box instead of
  // being cut to a square in the middle of the cell; sized by the picture that was drawn.
  const [wideCover, setWideCover] = useState("");
  const [lit, setLit] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const glyphTimer = useRef<number | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const options = useWidgetOptions("music", active, priority + 2);
  useEffect(() => () => { window.clearTimeout(timer.current); window.clearTimeout(glyphTimer.current); }, []);
  useEffect(() => { if (!active) { setGlyph(null); setLit(null); } }, [active]);
  const flash = (what: "corner" | "size") => {
    setChanging(what);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setChanging(null), 900);
  };
  const mark = (name: Glyph, icon: number) => {
    setGlyph((before) => ({ name, key: (before?.key ?? 0) + 1 }));
    setLit(icon);
    window.clearTimeout(glyphTimer.current);
    glyphTimer.current = window.setTimeout(() => { setGlyph(null); setLit(null); }, 900);
  };
  // Hold B (1 s, the ring) closes the video; a tap goes on as B (out of the card, then the Control Center).
  const passing = useRef(false);
  const hold = usePressHold({ action: "b", ms: CONFIRM_MS,
    onTap: () => { passing.current = true; try { dispatch("b"); } finally { passing.current = false; } },
    onDone: () => sendPipCommand("close") });
  const hasMusic = !!player.title;
  const playing = video ? !!pip.playing : player.playing;
  // 3.3.0 (M2, his 3.2.0 tour "Next not working in the Player widget"): left and right skip songs; long items
  // (a video, an episode, anything over 20 minutes) keep 10 s back and on (playerDpad.ts).
  const seeksMusic = !!player.seek && player.dpad === "seek";
  const seekable = video || seeksMusic;
  const sides = dpadLabels(seekable ? "seek" : "skip");
  const press = (which: 0 | 1 | 2) => {
    if (which === 1) {
      if (video) sendPipCommand("play-pause"); else player.toggle();
      mark(playing ? "pause" : "play", 1);
      return;
    }
    const back = which === 0;
    if (video) { sendPipCommand(back ? "back-10" : "forward-10"); mark(back ? "back" : "fwd", which); return; }
    if (seeksMusic) { player.seek!((player.elapsed ?? 0) + (back ? -10 : 10)); mark(back ? "back" : "fwd", which); return; }
    if (!player.canSkip) return;
    if (back) player.previous(); else player.next();
    mark(back ? "prev" : "next", which);
  };
  // meaning: closeThis (hold B, ring) on the video. Everything else is the Control Center's rule (QuickMenu.tsx).
  // 3.0.0 (Q1, "put in player widget", board Tour25VideoPlayer): Core opened over a full-screen video put it on this card;
  // A (before entering the card) makes it full screen again. B is the Control Center's own: closing Core grows it back.
  const overVideo = video && !!pip.overVideo;
  const aTaken = useRef(false);
  useInput((action, repeat, phase, origin, key) => {
    if (passing.current || options.open) return false;
    if (action === "a" && phase === "release" && aTaken.current) { aTaken.current = false; return true; } // its letting go too
    if (overVideo && action === "a" && !inside()) { if (!repeat) { aTaken.current = true; sendPipCommand("full"); } return true; }
    if (video && action === "b") return hold.handle(repeat, phase, origin, key);
    return false;
  }, priority + 2, active && video, hold.holdRepeat);
  const inside = () => !!root.current?.closest(".cc-widget")?.classList.contains("is-entered");
  const [entered, setEntered] = useState(false);
  useEffect(() => { // the card's "entered" state is the Control Center's; read it as it changes
    const card = root.current?.closest(".cc-widget");
    if (!card) return;
    const read = () => setEntered(inside());
    read();
    const watch = new MutationObserver(read);
    watch.observe(card, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, [video, hasMusic]); // eslint-disable-line react-hooks/exhaustive-deps
  const skipHint = sides.hint;
  const closeHint: Hint[] = video ? [["b", "Hold: close the video"]] : [];
  useHints(!video && !hasMusic ? [["a", "Expand"], ["x", "Options"]]
    : overVideo && !entered ? [["a", "Full screen"], ["b", "Back to the video"], ["x", "Options"], ...closeHint]
    : entered ? [["a", "Select"], ["dpadx", skipHint], ...(video ? [] : [[["lt", "rt"], "Volume", true] as Hint]), ["x", "Options"], ["b", "Back"], ...closeHint]
    : [["a", "Enter"], ["r3", "Pages", true], ["x", "Options"], ["menu", "Expand"], ...closeHint], priority + 2, active && !options.open);
  const dock = useDock(video);
  const anchor = useRef<HTMLSpanElement>(null);
  const sheet = options.open && <WidgetOptionsSheet title={t("Player")} meta={video ? pip.title || t("A video") : player.title || t("Nothing playing")}
    anchor={anchor} priority={priority + 5} rows={video ? videoRows(pip, flash) : musicRows(player)} onClose={options.close} />;

  if (!video && !hasMusic) return <div className="core-player">
    <span ref={anchor} hidden />
    <div className="core-player-src">{ICONS.note}<span>{t("Nothing playing")}</span></div>
    <div className="core-player-empty">{player.signedOut ? t("Sign in to YouTube Music") : t("Quiet in here.")}
      <small>{t("Music, podcasts, or a video in picture in picture")}</small></div>
    {sheet}
  </div>;

  const position = video ? pip.position ?? 0 : player.elapsed ?? 0;
  const duration = video ? pip.duration ?? 0 : player.duration ?? 0;
  const progress = duration ? Math.max(0, Math.min(100, 100 * position / duration)) : 0;
  const sourceName = player.source === "youtubeMusic" ? "YouTube Music" : player.source === "podcast" ? t("Podcast") : t("On this PC");
  const name = video ? pip.title || t("A video") : [player.title, player.artist].filter(Boolean).join(" · ");
  const source = video ? pip.detail ?? pip.source ?? "" : sourceName;
  // Pause first in the page's order, so entering the card lands on it; CSS puts it in the middle (order).
  const icons: { at: 0 | 1 | 2; icon: React.ReactNode; label: string }[] = [
    { at: 1, icon: playing ? ICONS.pause : ICONS.play, label: playing ? "Pause" : "Play" },
    { at: 0, icon: seekable ? ICONS.back10 : ICONS.prev, label: sides.back },
    { at: 2, icon: seekable ? ICONS.fwd10 : ICONS.next, label: sides.on },
  ];
  return <div ref={root} className={`core-p22${active ? " is-focused" : ""}`} style={{ "--core-pip-aspect": String(pip.aspect ?? 16 / 9) } as React.CSSProperties}>
    <span ref={anchor} hidden />
    {video && <PipIcon corner={pip.corner} size={pip.size} changing={!!changing} />}
    <div className="core-p22-stage">
      {video
        // The video glides onto this box while the Control Center is open (pipPlayer.ts); it shows through, so the box is
        // empty. The glass mark drawn here sits under the video's own window while it's docked.
        ? <div className="core-p22-media is-video" {...dock} aria-hidden="true">
          {glyph && <span key={glyph.key} className="core-p22-glyph" aria-label={t(GLYPH_NAMES[glyph.name])}>{GLYPH_ICONS[glyph.name]}</span>}
        </div>
        : <div className={`core-p22-media is-art${player.cover && wideCover === player.cover ? " is-wide" : ""}`}>
          {player.cover ? <img src={player.cover} alt="" draggable={false} onLoad={(event) => {
            const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
            setWideCover(isWideArt(w, h) ? event.currentTarget.getAttribute("src") ?? "" : "");
          }} /> : <span className="core-player-placeholder">{ICONS.note}</span>}
          {!player.playing && <span className="core-p22-dim" />}
          {glyph && <span key={glyph.key} className="core-p22-glyph" aria-label={t(GLYPH_NAMES[glyph.name])}>{GLYPH_ICONS[glyph.name]}</span>}
        </div>}
    </div>
    <div className="core-p22-tri">
      {icons.map(({ at, icon, label }) => <button key={at} type="button" tabIndex={-1} data-cc-widget-control={`player:${at}`} style={{ order: at }}
        className={lit === at ? "is-lit" : ""} aria-label={t(label)} onClick={() => press(at)}>{icon}</button>)}
    </div>
    <div className="core-p22-time"><span>{duration ? clockText(position) : ""}</span>
      <span className={`core-bar${playing ? "" : " is-paused"}`}><i style={{ width: `${progress}%` }} /></span>
      <span>{duration ? clockText(duration) : ""}</span></div>
    <div className="core-p22-name"><strong>{name}</strong>{source && <span>{source}</span>}</div>
    {hold.holding && <span className="core-p22-closing"><HoldRing state={hold} />{t("Keep holding to close")}</span>}
    {sheet}
  </div>;
}

/** The video's options (X): where it sits and how big, its subtitles and audio, and Close the video. */
function videoRows(pip: PipMore, flash: (what: "corner" | "size") => void): SheetRow[] {
  return [
    { id: "corner", title: t("Corner"), icon: ICONS.pip, value: t(CORNER_NAMES[pip.corner ?? "bottom-right"]), press: () => { sendPipCommand("corner"); flash("corner"); } },
    { id: "size", title: t("Size"), icon: ICONS.scale, value: t(SIZE_NAMES[pip.size ?? "medium"]), press: () => { sendPipCommand("size"); flash("size"); } },
    // 3.4.0 (his 26 Dec words: "in PIP options second screen should be a choice"): only while the monitor is on.
    ...(pip.onMonitor ? [{ id: "screen", title: t("Move to the TV"), icon: ICONS.pip, sub: t("It's on the monitor now"), press: () => sendPipCommand("tv") }]
      : pip.monitor ? [{ id: "screen", title: t("Second screen"), icon: ICONS.pip, sub: t("Fills the monitor; the controller stays on the TV"), press: () => sendPipCommand("monitor") }] : []),
    { id: "subtitles", title: t("Subtitles"), icon: ICONS.subtitles, value: pip.subtitles ?? t("Off"), press: () => sendMore("subtitles") },
    { id: "audio", title: t("Audio"), icon: ICONS.speaker, value: pip.audio ?? t("Default"), press: () => sendMore("audio") },
    ...(pip.hasNext ? [{ id: "next", title: t("Next episode"), icon: ICONS.next, press: () => sendMore("next") }] : []),
    { id: "close", title: t("Close the video"), icon: ICONS.close, danger: true, sub: t("Or hold B on the card"), press: () => sendPipCommand("close") },
  ];
}

/** The music's options (X): the volume, shuffle and repeat, each showing what's set. */
function musicRows(player: ReturnType<typeof usePlayerModel>): SheetRow[] {
  return [
    ...(player.volume != null ? [{ id: "volume", title: t("Volume"), icon: ICONS.speaker, value: `${Math.round(player.volume)}%`,
      press: () => player.setVolume(nextLevel(player.volume ?? 0)) }] : []),
    ...(player.canShuffle ? [{ id: "shuffle", title: t("Shuffle"), icon: ICONS.shuffle, value: t(player.shuffle ? "On" : "Off"), press: player.toggleShuffle }] : []),
    ...(player.canRepeat ? [{ id: "repeat", title: t("Repeat"), icon: ICONS.repeat, value: t(REPEAT_NAMES[player.repeat] ?? "Off"), press: player.nextRepeat }] : []),
  ];
}

// ---- The extended view (Start) ----

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;

export function PlayerExtended({ back, leave, device, priority, extended = true }: {
  back: () => void; leave: Leave; device: QuickDevice; priority: number; extended?: boolean;
}) {
  const pip = usePipState() as PipMore;
  return pip.active ? <VideoExtended pip={pip} back={back} priority={priority} extended={extended} />
    : <MusicExtended back={back} leave={leave} device={device} priority={priority} extended={extended} />;
}

const STEP = 5;
const nextLevel = (level: number) => level >= 100 ? 25 : level >= 75 ? 100 : level >= 50 ? 75 : level >= 25 ? 50 : 25;

function VideoExtended({ pip, back, priority, extended }: { pip: PipMore; back: () => void; priority: number; extended: boolean }) {
  const autoplay = useEternal("autoPlayNext");
  const volume = pip.volume ?? 100;
  const following = pipUpNext();
  // Next episode: the player's own word, else Streaming's next episode while a series plays (build/2.1-media's pipNext.ts).
  const canNext = !!pip.hasNext || !!following;
  // 2.5.0 (his 2.4.0 tour, "should show more than just 1 up next"; board T24ControlCenter): the next five, the first saying
  // when it plays; A on a row jumps to that episode through the same 5-second countdown as Next.
  const known: NonNullable<PipMore["upNext"]> = pip.upNext ?? (following ? [{ title: `${following.code} · ${following.title}`, detail: following.show }] : []);
  const upNext = upNextRows(known
    .map((item, index) => ({ ...item, id: item.id ?? `row${index}`, episode: item.id })), pip.nextIn != null ? `${pip.nextIn} s` : playsIn(pip.position, pip.duration));
  const tiles = ["corner", "size", "subtitles", "audio", "volume", "autoplay"];
  // Core 4.0.0 (tour 19, drawing 72): over a game, "Which is louder" (Film … Game) under the buttons; Left and Right move it.
  const overGame = pip.game !== undefined;
  const balance = pip.balance ?? 50;
  const grid = [["seek"], ["back10", "play", "fwd10", "next"], ...(overGame ? [["balance"]] : []), tiles.slice(0, 3), tiles.slice(3), ...upNext.map((item) => [`up:${item.id}`])];
  const press = (id: string) => {
    if (id.startsWith("up:")) {
      const item = upNext.find((row) => `up:${row.id}` === id);
      return item?.episode ? sendMore("next-to", item.episode) : canNext ? sendMore("next") : undefined;
    }
    switch (id) {
      case "back10": return sendPipCommand("back-10");
      case "fwd10": return sendPipCommand("forward-10");
      case "play": return sendPipCommand("play-pause");
      case "next": return canNext ? sendMore("next") : undefined;
      case "corner": return sendPipCommand("corner");
      case "size": return sendPipCommand("size");
      case "subtitles": return sendMore("subtitles");
      case "audio": return sendMore("audio");
      case "volume": return sendPipVolume(nextLevel(volume));
      case "autoplay": return void setEternal({ autoPlayNext: !autoplay });
    }
  };
  const { focus } = useFocusGrid({ grid, priority, start: "play", press, other: (action, repeat, at) => {
    // 2.5.0: B cancels a countdown Next started, before it steps back.
    if (action === "b") { if (!repeat) { if (pip.nextIn != null) sendMore("next-cancel"); else back(); } return; }
    if (action === "home") return false;
    if (action === "lt" || action === "rt") { sendPipVolume(Math.max(0, Math.min(100, volume + (action === "lt" ? -STEP : STEP)))); return "silent"; }
    if (at === "seek" && (action === "left" || action === "right")) { sendPipCommand(action === "left" ? "back-10" : "forward-10"); return "silent"; }
    if (at === "balance" && (action === "left" || action === "right")) { sendPipBalance(balance + (action === "left" ? -BALANCE_STEP : BALANCE_STEP)); return "silent"; }
    if (at === "volume" && (action === "left" || action === "right") && repeat) { sendPipVolume(Math.max(0, Math.min(100, volume + (action === "left" ? -STEP : STEP)))); return "silent"; }
    return "grid";
  } });
  const dock = useDock(true);
  const sideList = useKeepInView(focus);
  const progress = pip.duration ? Math.max(0, Math.min(100, 100 * (pip.position ?? 0) / pip.duration)) : 0;
  const hints: PanelHint[] = pip.nextIn != null ? [["a", focus === "next" ? "Play it now" : "Press"], ["b", "Cancel the next episode"]]
    : [["a", "Press"], ["dpadx", focus === "seek" ? "10 s" : focus === "balance" ? "Film or game" : "Move"], ["lt", "Volume"], ["b", "Back"]];
  return <XPanel title={t("Player")} meta={pip.detail ? `${pip.detail} · ${t("picture in picture")}` : t("Picture in picture")} extended={extended} priority={priority} hints={hints}>
    <div className="core-px" style={{ "--core-pip-aspect": String(pip.aspect ?? 4 / 3) } as React.CSSProperties}>
      <div className="core-px-art">
        <div className="core-px-picture" {...dock} aria-hidden="true" />
        <div><div className="core-px-name">{pip.title || t("A video")}</div>{pip.subtitle && <div className="core-px-sub">{pip.subtitle}</div>}</div>
      </div>
      <div className="core-px-mid">
        <div className={`core-px-seek core-xr-plain${focus === "seek" ? " is-seek-focused" : ""}`} data-core-focus="seek">
          <span>{clockText(pip.position)}</span>
          <span className={`core-bar is-thick${pip.playing ? "" : " is-paused"}`} style={focus === "seek" ? { boxShadow: "var(--ui-focus)" } : undefined}>
            <i style={{ width: `${progress}%` }} />{focus === "seek" && <b style={{ left: `${progress}%` }} />}</span>
          <span>{pip.duration ? clockText(pip.duration) : ""}</span>
        </div>
        <div className="core-px-transport">
          <Tb id="back10" focus={focus} label={t("10 seconds back")} icon={ICONS.back10} onPress={press} />
          <Tb id="play" focus={focus} label={t(pip.playing ? "Pause" : "Play")} icon={pip.playing ? ICONS.pause : ICONS.play} main onPress={press} />
          <Tb id="fwd10" focus={focus} label={t("10 seconds on")} icon={ICONS.fwd10} onPress={press} />
          <Tb id="next" focus={focus} label={t("Next episode")} icon={ICONS.next} disabled={!canNext} onPress={press} />
        </div>
        {overGame && <BalanceRow value={balance} focused={focus === "balance"} />}
        {overGame && pip.corner && pip.size && <PlaceLine pip={pip} />}
        <div className="core-vt-grid">
          <ValueTile id="corner" label="Corner" value={pip.corner ? t(CORNER_NAMES[pip.corner]) : "–"} icon={ICONS.corner} focused={focus === "corner"} onPress={() => press("corner")} />
          <ValueTile id="size" label="Size" value={pip.size ? t(SIZE_NAMES[pip.size]) : "–"} icon={ICONS.scale} focused={focus === "size"} onPress={() => press("size")} />
          <ValueTile id="subtitles" label="Subtitles" value={pip.subtitles === undefined ? "–" : pip.subtitles ?? t("Off")} icon={ICONS.subtitles}
            focused={focus === "subtitles"} disabled={pip.subtitles === undefined} onPress={() => press("subtitles")} />
          <ValueTile id="audio" label="Audio" value={pip.audio ?? "–"} icon={ICONS.speaker} focused={focus === "audio"} disabled={pip.audio === undefined} onPress={() => press("audio")} />
          <ValueTile id="volume" label="Volume" value={`${volume}%`} icon={ICONS.speaker} focused={focus === "volume"} onPress={() => press("volume")} />
          <ValueTile id="autoplay" label="Autoplay next" value={t(autoplay ? "On" : "Off")} icon={ICONS.autoplay} focused={focus === "autoplay"} onPress={() => press("autoplay")} />
        </div>
      </div>
      <div className="core-px-side">
        <span className="core-xp-section">{t("Up next")}</span>
        <div className="core-xp-scroll" ref={sideList}>
          {upNext.length ? upNext.map((item) => <button key={item.id} type="button" tabIndex={-1} data-core-focus={`up:${item.id}`}
            className={`core-xlist-row core-up25${focus === `up:${item.id}` ? " is-focused" : ""}`} onClick={() => press(`up:${item.id}`)}>
            {/* 3.0.0 (2.5.0 tour P1): no grey "current" fill on the first row; it's the next episode, not what's playing, and
                its "NEXT · plays in …" lead already says so. */}
            <span className="core-xlist-art">{item.art && <img src={item.art} alt="" />}</span>
            <span className="core-xlist-copy">{item.lead && <em className="core-up25-lead">{t(item.lead)}</em>}<strong>{item.title}</strong>
              {item.detail && <small>{item.detail}</small>}</span><span />
          </button>) : <p className="core-xp-note">{canNext ? t("The next episode is ready.") : t("Nothing lined up after this one.")}</p>}
        </div>
        {autoplay && <span className="core-xp-note">{t("Autoplay picks your best source")}</span>}
      </div>
    </div>
  </XPanel>;
}

/** Core 4.0.0 (tour 19, drawing 72): "Which is louder". One line from Film to Game with a mark at its middle; the knob
 *  glides (transform only) and the words under it say where it is. */
function BalanceRow({ value, focused }: { value: number; focused: boolean }) {
  const zone = balanceZone(value);
  return <div className={`core-pb${focused ? " is-focused" : ""}`} data-core-focus="balance" data-zone={zone}>
    <span className="core-pb-title">{t("Which is louder")}</span>
    <div className="core-pb-ends"><span>{t("Film")}</span><span>{t("Game")}</span></div>
    <div className="core-pb-line" style={{ "--core-pb-at": String(value / 100) } as React.CSSProperties}>
      <i className="core-pb-middle" /><i className="core-pb-fill" /><b className="core-pb-knob" />
    </div>
    <span className="core-pb-words">{t(balanceLine(value))}</span>
  </div>;
}

/** Core 4.0.0 (tour 19): where it sits over this game: "Kept for Ember Reach", "Top left, small". */
function PlaceLine({ pip }: { pip: PipMore }) {
  const words = placeWords({ corner: pip.corner!, size: pip.size! }, !!pip.placeKept, pip.game ?? null);
  return <div className="core-pb-place"><span><strong>{t("Place")}</strong><small>{words.title}</small></span><em>{words.value}</em></div>;
}

function MusicExtended({ back, leave, device, priority, extended }: { back: () => void; leave: Leave; device: QuickDevice; priority: number; extended: boolean }) {
  const player = usePlayerModel(true);
  const outputs = device.audio?.outputs ?? [];
  const output = outputs.find((entry) => entry.id === device.audio?.currentOutput);
  const sources = player.sources;
  const tiles = ["shuffle", "repeat", "volume", "speaker", "source", "library"];
  // 2.5.0 (his 2.4.0 tour): the next five songs, the first saying when it plays.
  const queue = upNextRows(player.queue, playsIn(player.elapsed, player.duration));
  const grid = [...(player.seek ? [["seek"]] : []), ["prev", "play", "next"], tiles.slice(0, 3), tiles.slice(3), ...queue.map((item) => [`queue:${item.id}`])];
  const volume = player.volume ?? 0;
  const setVolume = (level: number) => { if (player.volume != null) player.setVolume(Math.max(0, Math.min(100, level))); };
  const openMusic = () => leave(() => { if (player.openFull) player.openFull(); else useStore.setState({ view: "music", detailsId: null, overlay: null }); }, false, true);
  const press = (id: string) => {
    if (id.startsWith("queue:")) return player.playQueued(id.slice(6));
    switch (id) {
      case "prev": return player.canSkip ? player.previous() : undefined;
      case "next": return player.canSkip ? player.next() : undefined;
      case "play": return player.title ? player.toggle() : undefined;
      case "shuffle": return player.canShuffle ? player.toggleShuffle() : undefined;
      case "repeat": return player.canRepeat ? player.nextRepeat() : undefined;
      case "volume": return setVolume(nextLevel(volume));
      case "speaker": {
        if (outputs.length < 2) return;
        const at = outputs.findIndex((entry) => entry.id === device.audio?.currentOutput);
        return device.selectAudio("output", outputs[(at + 1) % outputs.length].id);
      }
      case "source": {
        if (sources.length < 2 || !player.choose) return;
        const at = sources.findIndex((entry) => entry.id === player.source);
        return player.choose(sources[(at + 1) % sources.length].id);
      }
      case "library": return player.saved ? player.saved.toggle() : openMusic();
    }
  };
  const { focus } = useFocusGrid({ grid, priority, start: "play", press, other: (action, repeat, at) => {
    if (action === "b") { if (!repeat) back(); return; }
    if (action === "home") return false;
    if (action === "lt" || action === "rt") { setVolume(volume + (action === "lt" ? -STEP : STEP)); return "silent"; }
    if (at === "seek" && player.seek && (action === "left" || action === "right")) {
      player.seek((player.elapsed ?? 0) + (action === "left" ? -10 : 10));
      return "silent";
    }
    if (at === "volume" && (action === "left" || action === "right") && repeat) { setVolume(volume + (action === "left" ? -STEP : STEP)); return "silent"; }
    return "grid";
  } });
  const list = useKeepInView(focus);
  const duration = player.duration ?? 0;
  const progress = duration ? Math.max(0, Math.min(100, 100 * (player.elapsed ?? 0) / duration)) : 0;
  const sourceName = (id: string) => id === "youtubeMusic" ? "YouTube Music" : id === "podcast" ? t("Podcast") : id === "local" ? t("On this PC") : id === "spotify" ? "Spotify" : id;
  const hints: PanelHint[] = [["a", "Press"], ...(focus === "seek" ? [["dpadx", "10 s"] as PanelHint] : []), ["lt", "Volume"], ["b", "Back"]];
  return <XPanel title={t("Player")} meta={player.title ? `${sourceName(player.source)}${output ? ` · ${t("playing on {device}", { device: shortDeviceName(output.name) })}` : ""}` : t("Nothing playing")}
    extended={extended} priority={priority} hints={hints}>
    <div className="core-px">
      <div className="core-px-art is-music">
        <div className="core-px-picture">{player.cover ? <img src={player.cover} alt="" /> : <span className="core-player-placeholder" style={{ display: "grid", placeItems: "center", height: "100%" }}>{ICONS.note}</span>}</div>
        <div><div className="core-px-name">{player.title || t("Nothing playing")}</div>
          <div className="core-px-sub">{[player.artist, player.album].filter(Boolean).join(" · ") || (player.signedOut ? t("Sign in to YouTube Music in Music") : "")}</div></div>
      </div>
      <div className="core-px-mid">
        <div className="core-px-seek" data-core-focus="seek"><span>{duration ? clockText(player.elapsed) : ""}</span>
          <span className={`core-bar is-thick${player.playing ? "" : " is-paused"}`} style={focus === "seek" ? { boxShadow: "var(--ui-focus)" } : undefined}>
            <i style={{ width: `${progress}%` }} />{focus === "seek" && <b style={{ left: `${progress}%` }} />}</span>
          <span>{duration ? clockText(duration) : ""}</span></div>
        <div className="core-px-transport">
          <Tb id="prev" focus={focus} label={t("Previous")} icon={ICONS.prev} disabled={!player.canSkip} onPress={press} />
          <Tb id="play" focus={focus} label={t(player.playing ? "Pause" : "Play")} icon={player.playing ? ICONS.pause : ICONS.play} main disabled={!player.title} onPress={press} />
          <Tb id="next" focus={focus} label={t("Next")} icon={ICONS.next} disabled={!player.canSkip} onPress={press} />
        </div>
        <div className="core-vt-grid">
          <ValueTile id="shuffle" label="Shuffle" value={t(player.shuffle ? "On" : "Off")} icon={ICONS.shuffle} focused={focus === "shuffle"} disabled={!player.canShuffle} onPress={() => press("shuffle")} />
          <ValueTile id="repeat" label="Repeat" value={t(REPEAT_NAMES[player.repeat] ?? "Off")} icon={ICONS.repeat} focused={focus === "repeat"} disabled={!player.canRepeat} onPress={() => press("repeat")} />
          <ValueTile id="volume" label="Volume" value={player.volume == null ? "–" : `${volume}%`} icon={ICONS.speaker} focused={focus === "volume"} disabled={player.volume == null} onPress={() => press("volume")} />
          <ValueTile id="speaker" label="Speaker" value={output ? shortDeviceName(output.name) : "–"} icon={ICONS.tv} focused={focus === "speaker"} disabled={outputs.length < 2} onPress={() => press("speaker")} />
          <ValueTile id="source" label="Source" value={sourceName(player.source)} icon={ICONS.note} focused={focus === "source"} disabled={sources.length < 2 || !player.choose} onPress={() => press("source")} />
          <ValueTile id="library" label="Library" value={player.saved ? t(player.saved.on ? "Saved" : "Not saved") : t("Open Music")} icon={ICONS.library}
            focused={focus === "library"} onPress={() => press("library")} />
        </div>
      </div>
      <div className="core-px-side">
        <span className="core-xp-section">{t("Up next")}</span>
        <div className="core-xp-scroll" ref={list}>
          {queue.length ? queue.map((item) => <button key={item.id} type="button" tabIndex={-1} data-core-focus={`queue:${item.id}`}
            className={`core-xlist-row core-up25${focus === `queue:${item.id}` ? " is-focused" : ""}`} onClick={() => press(`queue:${item.id}`)}>
            <span className="core-xlist-art is-square">{item.cover && <img src={item.cover} alt="" />}</span>
            <span className="core-xlist-copy">{item.lead && <em className="core-up25-lead">{t(item.lead)}</em>}<strong>{item.title}</strong>
              {item.subtitle && <small>{item.subtitle}</small>}</span><span />
          </button>) : <p className="core-xp-note">{t("Nothing lined up after this one.")}</p>}
        </div>
      </div>
    </div>
  </XPanel>;
}

function Tb({ id, focus, label, icon, main = false, disabled = false, onPress }: {
  id: string; focus: string | null; label: string; icon: React.ReactNode; main?: boolean; disabled?: boolean; onPress: (id: string) => void;
}) {
  return <button type="button" tabIndex={-1} data-core-focus={id} aria-label={label} disabled={disabled}
    className={`core-tb${main ? " is-main" : ""}${focus === id ? " is-focused" : ""}`} onClick={() => onPress(id)}>{icon}</button>;
}
