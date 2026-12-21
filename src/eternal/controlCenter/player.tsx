// The Player (Core 2.1.0, board T20Widgets row 1 and T20Pip; his 21 Dec notes: "the content should be the focus").
// The card as it is today, changed only as he asked: no big Pause pill and no "A for its controls"; a playback bar runs
// between the two times with the show's or song's name under it; A while the card is focused pauses and plays. A video
// in picture in picture docks INTO the card's box, a game running or not (pipDock.ts); its corner and size show as plain
// values on the source line ("Top right", "Medium") and X and Y change them, never a drawing of a TV.
// Start opens the extended view: the seek bar, the transport, value buttons that show what's set and change on press,
// and Up next.
import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { dispatch, useInput } from "../../input";
import { useHints } from "../../components/Hints";
import { Glyph } from "../../components/Glyph";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { HoldRing, usePressHold } from "../hold";
import { sendPipCommand, sendPipVolume, usePipState, PIP_COMMAND_EVENT, type PipState } from "../media/pip";
import { setEternal, useEternal } from "../settings";
import { useStore } from "../../store";
import { usePipDockSlot } from "./pipDock";
import { shortDeviceName } from "./audioNames";
import { usePlayerModel } from "./playerModel";
import { ICONS, ValueTile, XPanel, clockText, useFocusGrid, useKeepInView, type PanelHint } from "./xpanel";

/** What 2.1.0's picture-in-picture player may add to its state (build/2.1-media); every field is optional. */
type PipMore = PipState & {
  corner?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  size?: "small" | "medium" | "large";
  /** 2.1.0 (media): "Stremio · 1080p". `subtitle`: the episode's own name, where the player knows it. */
  detail?: string; subtitle?: string;
  subtitles?: string | null; audio?: string | null;
  hasNext?: boolean;
  upNext?: { title: string; detail?: string; art?: string }[];
};
const CORNER_NAMES = { "top-left": "Top left", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-right": "Bottom right" } as const;
const SIZE_NAMES = { small: "Small", medium: "Medium", large: "Large" } as const;
const REPEAT_NAMES: Record<string, string> = { off: "Off", all: "All", one: "One", context: "All", track: "One" };

// What plays next in picture in picture (build/2.1-media's streams/pipNext.ts, read without importing it, so this
// builds on a branch without it).
type PipNextInfo = { show: string; title: string; code: string; auto: boolean };
const nextModules = import.meta.glob("../streams/pipNext.ts", { eager: true }) as Record<string, { pipUpNext?: () => PipNextInfo | undefined }>;
const pipUpNext = () => nextModules["../streams/pipNext.ts"]?.pipUpNext?.();

/** Commands the card sends beyond 2.0.0's list (next episode, subtitles, audio track); a player without them ignores them. */
function sendMore(cmd: "next" | "subtitles" | "audio") {
  window.dispatchEvent(new CustomEvent(PIP_COMMAND_EVENT, { detail: { cmd } }));
}

/** The attribute pipPlayer.ts looks for, on the slot the video should sit on now (pipDock.ts). */
function useDock(on: boolean) {
  const mine = usePipDockSlot(on);
  return mine ? { "data-core-pip-dock": "" } : {};
}

/** The card's face (page one of the Player card); Speed dial stays its page two (musicCard.tsx). */
export function PlayerFace({ active, priority }: { active: boolean; priority: number }) {
  const pip = usePipState() as PipMore;
  const player = usePlayerModel(true);
  const video = pip.active;
  const [changing, setChanging] = useState<"corner" | "size" | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = (what: "corner" | "size") => {
    setChanging(what);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setChanging(null), 1500);
  };
  const passing = useRef(false);
  const hold = usePressHold({ action: "b", ms: 900,
    onTap: () => { passing.current = true; try { dispatch("b"); } finally { passing.current = false; } },
    onDone: () => sendPipCommand("close") });
  const hasMusic = !!player.title;
  useInput((action, repeat, phase, origin, key) => {
    if (passing.current) return false;
    if (video && action === "b") return hold.handle(repeat, phase, origin, key);
    if (repeat) return action === "a" || action === "x" || action === "y" ? "silent" : false;
    if (action === "a") {
      if (video) { sendPipCommand("play-pause"); return; }
      if (hasMusic) { player.toggle(); return; }
      return false; // nothing playing: the Control Center opens the Player's page
    }
    if (video && action === "x") { sendPipCommand("corner"); flash("corner"); return; }
    if (video && action === "y") { sendPipCommand("size"); flash("size"); return; }
    return false;
  }, priority + 2, active, video ? hold.holdRepeat : undefined);
  useHints(video ? [["a", pip.playing ? "Pause" : "Play"], ["x", "Corner"], ["y", "Size"], ["menu", "More"], ["b", "Hold to close the video"]]
    : hasMusic ? [["a", player.playing ? "Pause" : "Play"], [["lt", "rt"], "Volume", true], ["menu", "More"]] : [["a", "Choose something"]], priority + 2, active);
  const dock = useDock(video);

  if (video) {
    const progress = pip.duration ? Math.max(0, Math.min(100, 100 * (pip.position ?? 0) / pip.duration)) : 0;
    const corner = pip.corner ? CORNER_NAMES[pip.corner] : null;
    const size = pip.size ? SIZE_NAMES[pip.size] : null;
    return <div className="core-player" style={{ "--core-pip-aspect": String(pip.aspect ?? 16 / 9) } as React.CSSProperties}>
      <div className="core-player-src">{ICONS.pip}<span>{t("Picture in picture")}</span>
        {(corner || size) && <span className="core-player-vals">
          {corner && <span className={changing === "corner" ? "is-changing" : ""}><Glyph b="x" />{t(corner)}</span>}
          {size && <span className={changing === "size" ? "is-changing" : ""}><Glyph b="y" />{t(size)}</span>}
        </span>}
      </div>
      {/* The video glides onto this box while the Control Center is open (pipPlayer.ts); it shows through, so the box is empty. */}
      <div className="core-player-stage"><div className="core-player-media is-video" {...dock} aria-hidden="true" /></div>
      <div className="core-player-time"><span>{clockText(pip.position)}</span>
        <span className={`core-bar${pip.playing ? "" : " is-paused"}`}><i style={{ width: `${progress}%` }} /></span>
        <span>{pip.duration ? clockText(pip.duration) : ""}</span></div>
      <div className="core-player-name"><strong>{pip.title || t("A video")}</strong>
        <span>{[pip.playing ? null : t("Paused"), pip.detail].filter(Boolean).join(" · ")}</span></div>
      {hold.holding && <span className="core-player-closing"><HoldRing state={hold} />{t("Keep holding to close")}</span>}
    </div>;
  }

  if (!hasMusic) return <div className="core-player">
    <div className="core-player-src">{ICONS.note}<span>{t("Nothing playing")}</span></div>
    <div className="core-player-empty">{player.signedOut ? t("Sign in to YouTube Music") : t("Quiet in here.")}
      <small>{t("Music, podcasts, or a video in picture in picture")}</small></div>
  </div>;

  const duration = player.duration ?? 0;
  const progress = duration ? Math.max(0, Math.min(100, 100 * (player.elapsed ?? 0) / duration)) : 0;
  const sourceName = player.source === "youtubeMusic" ? "YouTube Music" : player.source === "podcast" ? t("Podcast") : t("On this PC");
  return <div className="core-player">
    <div className="core-player-src">{ICONS.note}<span>{sourceName}</span>
      {player.volume != null && <span className="core-player-vals"><span>{ICONS.speaker}{player.volume}%</span></span>}
    </div>
    <div className="core-player-stage"><div className="core-player-media is-art">
      {player.cover ? <img src={player.cover} alt="" draggable={false} /> : <span className="core-player-placeholder">{ICONS.note}</span>}
      {!player.playing && <span className="core-player-paused"><span>{ICONS.pause}</span></span>}
    </div></div>
    <div className="core-player-time"><span>{duration ? clockText(player.elapsed) : ""}</span>
      <span className={`core-bar${player.playing ? "" : " is-paused"}`}><i style={{ width: `${progress}%` }} /></span>
      <span>{duration ? clockText(duration) : ""}</span></div>
    <div className="core-player-name"><strong>{player.title}</strong>
      <span>{[player.playing ? null : t("Paused"), player.artist].filter(Boolean).join(" · ")}</span></div>
  </div>;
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
  const upNext = pip.upNext ?? (following ? [{ title: `${following.code} · ${following.title}`, detail: following.show }] : []);
  const tiles = ["corner", "size", "subtitles", "audio", "volume", "autoplay"];
  const grid = [["seek"], ["back10", "play", "fwd10", "next"], tiles.slice(0, 3), tiles.slice(3)];
  const press = (id: string) => {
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
    if (action === "b") { if (!repeat) back(); return; }
    if (action === "home") return false;
    if (action === "lt" || action === "rt") { sendPipVolume(Math.max(0, Math.min(100, volume + (action === "lt" ? -STEP : STEP)))); return "silent"; }
    if (at === "seek" && (action === "left" || action === "right")) { sendPipCommand(action === "left" ? "back-10" : "forward-10"); return "silent"; }
    if (at === "volume" && (action === "left" || action === "right") && repeat) { sendPipVolume(Math.max(0, Math.min(100, volume + (action === "left" ? -STEP : STEP)))); return "silent"; }
    return "grid";
  } });
  const dock = useDock(true);
  const progress = pip.duration ? Math.max(0, Math.min(100, 100 * (pip.position ?? 0) / pip.duration)) : 0;
  const hints: PanelHint[] = [["a", "Press"], ["dpadx", focus === "seek" ? "10 s" : "Move"], ["lt", "Volume"], ["b", "Back"]];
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
        <div className="core-xp-scroll">
          {upNext.length ? upNext.slice(0, 6).map((item, index) => <div key={item.title + index} className={`core-xlist-row${index === 0 ? " is-current" : ""}`}>
            <span className="core-xlist-art">{item.art && <img src={item.art} alt="" />}</span>
            <span className="core-xlist-copy"><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</span><span />
          </div>) : <p className="core-xp-note">{canNext ? t("The next episode is ready.") : t("Nothing lined up after this one.")}</p>}
        </div>
        {autoplay && <span className="core-xp-note">{t("Autoplay picks your best source")}</span>}
      </div>
    </div>
  </XPanel>;
}

function MusicExtended({ back, leave, device, priority, extended }: { back: () => void; leave: Leave; device: QuickDevice; priority: number; extended: boolean }) {
  const player = usePlayerModel(true);
  const outputs = device.audio?.outputs ?? [];
  const output = outputs.find((entry) => entry.id === device.audio?.currentOutput);
  const sources = player.sources;
  const tiles = ["shuffle", "repeat", "volume", "speaker", "source", "library"];
  const grid = [...(player.seek ? [["seek"]] : []), ["prev", "play", "next"], tiles.slice(0, 3), tiles.slice(3), ...player.queue.map((item) => [`queue:${item.id}`])];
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
          {player.queue.length ? player.queue.map((item) => <button key={item.id} type="button" tabIndex={-1} data-core-focus={`queue:${item.id}`}
            className={`core-xlist-row${focus === `queue:${item.id}` ? " is-focused" : ""}`} onClick={() => press(`queue:${item.id}`)}>
            <span className="core-xlist-art is-square">{item.cover && <img src={item.cover} alt="" />}</span>
            <span className="core-xlist-copy"><strong>{item.title}</strong>{item.subtitle && <small>{item.subtitle}</small>}</span><span />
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
