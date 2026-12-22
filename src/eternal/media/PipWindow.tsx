// The picture-in-picture window's page (1.4.0, board T13Pip): the video in a small frame above the game.
// It takes no input (the window never takes the focus); Core's main window sends it commands and it reports
// where the video is every half second. A web video plays in a <video>; Streaming's film plays in its own mpv
// drawn under this transparent page, the way Core's main player is.
//
// 2.0.0 (board T15Pip): just the picture, no frame, title or bar. The page finds the video's real shape (its own
// size, less any black bars baked in) and tells Core, which shapes the window to it (pipShape.ts).
//
// 2.1.0 (board T20Pip):
// - The big view (View + Menu again): the window grows to about 85% of the screen and this page draws its controls
//   over the picture, a seek bar with the times, the title, back 10, Play/Pause in the accent, forward 10, volume, the
//   corner it returns to, and close; the button pressed lights for a moment.
// - Black bars, more surely: mpv's cropdetect runs on the decoded picture, so with the graphics card decoding it is
//   tried again with a copy back to the processor for those few seconds; a second look some 40 s in can only cut less.
//   Every result goes to Core's log.
// - The next episode of a series: a small card in the corner counts down and the video swaps to the next one in place.
//
// 2.2.0 (the 2.1.0 tour):
// - Subtitles and audio tracks switch ("sub-next", "audio-next"); each report says what is set now, for the Player's
//   buttons. Add-on subtitles Streaming had added come along and are added here, and Streaming's choice is kept.
// - Sleep (T21Sleep): "sleep" fades the picture to black and the sound away, then pauses; "wake" lifts the black and
//   leaves it paused.
// - The Next card can say the next episode couldn't start.
//
// 2.3.0 (T22PiP, the 2.2.0 tour: "85% view controls aren't accessible on controller, overlay should fade and just show
// content after 10 seconds"): the big view's controls are one row Core's page moves the focus along (pipPlayer.ts sends
// "focus" with the buttons that can be pressed): 10 s back, Pause, 10 s on, Subtitles, Audio, Next, Corner, Full screen,
// Close, the focused one in the accent with the short white line. After 10 s without a press they fade and only the
// picture is left ("idle"); holding B fills a ring on Close ("ring").
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../../i18n";
import { playbackLanguageName } from "../../cinemaPlayback";
import type { PipSource } from "./pipPlayer";
import { matchTrack, nextAudio, nextSubtitle, trackState, type PipTrack } from "./pipTracks";
import { agreed, cropFromDetect, cropFromVideo, mpvCrop, NO_CROP, sameCrop, shapeOf, type Crop } from "./pipShape";
import "./media.css";

type Mpv = typeof import("tauri-plugin-libmpv-api");

const describe = (crop: Crop) => `top ${(crop.top * 100).toFixed(1)}%, bottom ${(crop.bottom * 100).toFixed(1)}%, `
  + `left ${(crop.left * 100).toFixed(1)}%, right ${(crop.right * 100).toFixed(1)}%`;

async function tellShape(aspect: number | null, crop?: string) {
  if (!aspect && !crop) return;
  const { emitTo } = await import("@tauri-apps/api/event");
  await emitTo("main", "core-pip-shape", { aspect: aspect ?? undefined, crop });
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
/** 2.1.0: mpv is one player per window; the next episode's player starts only once the last one has gone. */
let mpvGone: Promise<unknown> = Promise.resolve();

/** "1:05", "1:02:10". */
function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

const CORNER_WORDS: Record<string, string> = { "top-left": "Top left", "top-right": "Top right", "bottom-left": "Bottom left", "bottom-right": "Bottom right" };

type NextCard = { show: boolean; title: string; code: string; left: number; starting: boolean; failed?: boolean };
type Command = { cmd: string; by?: number; level?: number; on?: boolean; accent?: string; button?: string; corner?: string; source?: PipSource;
  ms?: number; enabled?: string[] } & Partial<NextCard>;

const nameOf = (lang: string) => { try { return playbackLanguageName(lang); } catch { return lang; } };
const sameLanguage = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || nameOf(a).toLowerCase() === nameOf(b).toLowerCase();

/** 2.2.0: a web video's own tracks, as pipTracks.ts reads them. */
function htmlTrackList(player: HTMLVideoElement): PipTrack[] {
  const subs: PipTrack[] = [...player.textTracks].map((track, index) => ({ id: index, type: "sub", lang: track.language || undefined,
    title: track.label || undefined, selected: track.mode === "showing" })).filter((_, index) => /^(subtitles|captions)$/.test(player.textTracks[index].kind));
  // Chromium lists audio tracks only behind a flag; when it doesn't, the button stays greyed out.
  const list = (player as HTMLVideoElement & { audioTracks?: ArrayLike<{ id: string; language: string; label: string; enabled: boolean }> }).audioTracks;
  const audio: PipTrack[] = list ? Array.from(list).map((track, index) => ({ id: index, type: "audio", lang: track.language || undefined,
    title: track.label || undefined, selected: track.enabled })) : [];
  return [...subs, ...audio];
}

/** 2.3.0: one button of the big view's row: the focus in the accent with the short white line; greyed out when it can't
 *  be pressed now (before the first "focus" every button counts). */
function RowControl({ id, label, focus, lit, big, small, children }: {
  id: string; label: string; focus: { button: string; enabled: string[] }; lit: string | null; big?: boolean; small?: boolean; children: ReactNode;
}) {
  const off = focus.enabled.length > 0 && !focus.enabled.includes(id);
  const cls = `core-pip-big-btn${big ? " is-play" : ""}${small ? " is-small" : ""}${focus.button === id ? " is-focus" : ""}${lit === id ? " is-lit" : ""}${off ? " is-off" : ""}`;
  return <span className={cls} aria-label={label} aria-disabled={off || undefined} aria-current={focus.button === id || undefined}>{children}</span>;
}

export function PipWindow() {
  const [source, setSource] = useState<PipSource | null>(null);
  const [status, setStatus] = useState({ position: 0, duration: 0, playing: true, volume: 100 });
  const [crop, setCrop] = useState<Crop>(NO_CROP);
  const [big, setBig] = useState(false);
  const [accent, setAccent] = useState("#E0314A");
  const [lit, setLit] = useState<string | null>(null);
  const [cornerNote, setCornerNote] = useState<string | null>(null);
  const [next, setNext] = useState<NextCard | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const mpv = useRef<Mpv | null>(null);
  const ended = useRef(false);
  const timers = useRef<{ lit?: number; corner?: number }>({});
  /** 2.2.0: the sleep's black over the picture (sleep.tsx), and its fade time. */
  const [dark, setDark] = useState<{ on: boolean; ms: number }>({ on: false, ms: 0 });
  /** 2.3.0: the row's focus and what can be pressed, the fade, the hold-B ring and a moment of the volume. */
  const [focus, setFocus] = useState<{ button: string; enabled: string[] }>({ button: "play", enabled: [] });
  const [idle, setIdle] = useState(false);
  const [ring, setRing] = useState<{ on: boolean; ms: number }>({ on: false, ms: 1000 });
  const [volumeShown, setVolumeShown] = useState(false);
  const volumeTimer = useRef(0);

  // Ask Core for the video once listening.
  useEffect(() => {
    document.documentElement.classList.add("core-pip-window");
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
      stop = await listen<PipSource>("core-pip-source", ({ payload }) => setSource((current) => current ?? payload));
      await emitTo("main", "core-pip-ready", null);
    });
    return () => stop?.();
  }, []);

  // mpv for Streaming's films; once it plays, its shape, then cropdetect for baked-in bars.
  useEffect(() => {
    if (source?.kind !== "mpv") return;
    let alive = true;
    ended.current = false;
    void (async () => {
      const api = await import("tauri-plugin-libmpv-api");
      await mpvGone;
      if (!alive) return;
      await api.init({ initialOptions: { "keep-open": "yes", hwdec: "auto-safe", "force-window": "yes", osc: "no", "input-default-bindings": "no" }, observedProperties: [] });
      if (!alive) { mpvGone = mpvGone.then(() => api.destroy()).catch(() => {}); return; }
      mpv.current = api;
      await api.setProperty("start", source.at > 0 ? String(Math.floor(source.at)) : "none").catch(() => {});
      await api.command("loadfile", [source.url]);
      const text = async (name: string) => { try { return await api.getProperty<string | null>(name, "string"); } catch { return null; } };
      const number = async (name: string) => Number(await text(name)) || 0;
      const live = () => alive && mpv.current === api;
      // Its size, as soon as mpv knows it.
      let dw = 0, dh = 0;
      for (let tries = 0; alive && tries < 40 && !(dw && dh); tries++) { await sleep(250); dw = await number("dwidth"); dh = await number("dheight"); }
      if (!alive || !dw || !dh) return;
      await tellShape(shapeOf(dw, dh));
      // 2.2.0: the add-on subtitles Streaming had, and the subtitle and audio track chosen there.
      for (const sub of source.subtitles ?? []) {
        await api.command("sub-add", [sub.url, "auto", sub.title || sub.lang || "", sub.lang || ""]).catch(() => {});
      }
      if (source.wish && live()) {
        const list = await api.getProperty<unknown>("track-list", "node").catch(() => null);
        const tracks = Array.isArray(list) ? list as PipTrack[] : [];
        const audio = matchTrack(tracks, "audio", source.wish.audio, sameLanguage);
        if (audio) await api.setProperty("aid", String(audio.id)).catch(() => {});
        if (source.wish.sub === null) await api.setProperty("sid", "no").catch(() => {});
        else {
          const sub = matchTrack(tracks, "sub", source.wish.sub, sameLanguage);
          if (sub) await api.setProperty("sid", String(sub.id)).catch(() => {});
        }
      }

      // Bars baked into the film: cropdetect over a few seconds of picture, then the filter goes again. The filter reads
      // the decoded picture, which the graphics card keeps to itself unless it copies it back, so a look that finds
      // nothing is tried once more with the copy (only for those seconds).
      const look = async (seconds: number): Promise<Crop | null> => {
        const once = async () => {
          if (!live()) return null;
          const added = await api.command("vf", ["add", "@coredetect:lavfi=[cropdetect=limit=24:round=2:reset=0]"]).then(() => true, () => false);
          if (!added) return null;
          await sleep(seconds * 1000);
          if (!live()) return null;
          const meta = await api.getProperty("vf-metadata/coredetect", "node").catch(() => null);
          await api.command("vf", ["remove", "@coredetect"]).catch(() => {});
          const [w, h] = await Promise.all([number("width"), number("height")]);
          return cropFromDetect(meta, w, h);
        };
        const first = await once();
        if (first) return first;
        const decoder = await text("hwdec-current");
        if (!live() || !decoder || decoder === "no" || decoder.endsWith("-copy")) return null;
        await api.setProperty("hwdec", "auto-copy-safe").catch(() => {});
        await sleep(700);
        const second = await once();
        if (live()) await api.setProperty("hwdec", "auto-safe").catch(() => {});
        return second;
      };
      const apply = async (found: Crop, how: string) => {
        const [w, h] = await Promise.all([number("width"), number("height")]);
        if (!live() || !w || !h) return;
        if (sameCrop(found, NO_CROP, 0)) {
          await api.setProperty("video-crop", "").catch(() => api.setProperty("panscan", 0).catch(() => {}));
        } else {
          // video-crop (mpv 0.38 on) cuts exactly; older mpv fills the reshaped window instead, which cuts even bars.
          await api.setProperty("video-crop", mpvCrop(found, w, h)).catch(() => api.setProperty("panscan", 1).catch(() => {}));
        }
        await tellShape(shapeOf(dw, dh, found), `${how}: ${describe(found)}`);
      };
      await sleep(2000);
      const first = await look(2.5);
      if (!live()) return;
      if (first) await apply(first, "bars, first look");
      else await tellShape(null, "no bars found in the first look, or the picture couldn't be read");
      // A second look later on can only cut less (a dark opening scene must not cut the picture).
      await sleep(38_000);
      if (!live()) return;
      const second = await look(2.5);
      if (!live() || !second) return;
      const settled = first ? agreed(first, second) : second;
      if (first && sameCrop(settled, first, .005)) return;
      await apply(settled, "bars, second look");
    })().catch((error) => console.warn("[core] pip mpv", error));
    return () => {
      alive = false;
      const api = mpv.current;
      mpv.current = null;
      if (api) mpvGone = mpvGone.then(() => api.destroy()).catch(() => {});
    };
  }, [source]);

  // A web video: its size once known, then looks a few seconds apart for black bars (where it may be read).
  const looked = useRef(false);
  const lookForBars = (element: HTMLVideoElement) => {
    if (looked.current) return;
    looked.current = true;
    void (async () => {
      await sleep(1500);
      const first = cropFromVideo(element);
      if (!first) { await tellShape(null, "the web video's picture can't be read for bars"); return; }
      await sleep(4500);
      const second = cropFromVideo(element);
      if (!second || !element.isConnected) return;
      let found = agreed(first, second);
      if (!sameCrop(found, NO_CROP, 0)) {
        setCrop(found);
        await tellShape(shapeOf(element.videoWidth, element.videoHeight, found), `web video bars: ${describe(found)}`);
      }
      // One more look later on, which can only cut less.
      await sleep(34_000);
      const third = element.isConnected ? cropFromVideo(element) : null;
      if (!third) return;
      const settled = agreed(found, third);
      if (sameCrop(settled, found, .005)) return;
      found = settled;
      setCrop(found);
      await tellShape(shapeOf(element.videoWidth, element.videoHeight, found), `web video bars, second look: ${describe(found)}`);
    })().catch(() => {});
  };

  /** 2.2.0: the tracks now (mpv's track-list, or the web video's own). */
  const tracksNow = async (): Promise<PipTrack[]> => {
    const player = video.current;
    if (player) return htmlTrackList(player);
    const api = mpv.current;
    if (!api) return [];
    const list = await api.getProperty<unknown>("track-list", "node").catch(() => null);
    return Array.isArray(list) ? list as PipTrack[] : [];
  };
  const wishOf = (tracks: PipTrack[]) => {
    const sub = tracks.find((track) => track.type === "sub" && track.selected);
    const audio = tracks.find((track) => track.type === "audio" && track.selected);
    return { sub: sub ? { lang: sub.lang, title: sub.title } : tracks.some((track) => track.type === "sub") ? null : undefined,
      audio: audio ? { lang: audio.lang, title: audio.title } : undefined };
  };
  const read = async (): Promise<{ position: number; duration: number; playing: boolean; ended: boolean; volume: number; url?: string;
    tracks?: { subtitles?: string | null; audio?: string }; wish?: ReturnType<typeof wishOf> }> => {
    const tracks = await tracksNow().catch((): PipTrack[] => []);
    const extra = { url: source?.url, tracks: trackState(tracks, nameOf), wish: wishOf(tracks),
      audioCount: tracks.filter((track) => track.type === "audio").length };
    const player = video.current;
    if (player) return { position: player.currentTime, duration: player.duration || 0, playing: !player.paused, ended: player.ended,
      volume: Math.round(player.volume * 100), ...extra };
    const api = mpv.current;
    if (!api) return { ...status, ended: ended.current, ...extra };
    const text = async (name: string) => { try { return await api.getProperty<string | null>(name, "string"); } catch { return null; } };
    const [position, duration, pause, eof, volume] = await Promise.all([text("time-pos"), text("duration"), text("pause"), text("eof-reached"), text("volume")]);
    return { position: Number(position) || status.position, duration: Number(duration) || status.duration, playing: pause !== "yes", ended: eof === "yes",
      volume: volume == null ? status.volume : Math.round(Number(volume) || 0), ...extra };
  };

  // Every half second, where it got to (a quarter second in the big view, for its seek bar).
  useEffect(() => {
    if (!source) return;
    const timer = window.setInterval(() => void read().then(async (now) => {
      setStatus({ position: now.position, duration: now.duration, playing: now.playing, volume: now.volume });
      const { emitTo } = await import("@tauri-apps/api/event");
      await emitTo("main", "core-pip-report", now);
    }).catch(() => {}), big ? 250 : 500);
    return () => window.clearInterval(timer);
  }, [source, big]); // eslint-disable-line react-hooks/exhaustive-deps

  // Commands from Core.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
      stop = await listen<Command>("core-pip-command", async ({ payload }) => {
        const player = video.current;
        const api = mpv.current;
        if (payload.cmd === "play-pause") {
          if (player) { if (player.paused) void player.play().catch(() => {}); else player.pause(); }
          else if (api) await api.command("cycle", ["pause"]).catch(() => {});
          setStatus((now) => ({ ...now, playing: !now.playing }));
        } else if (payload.cmd === "seek" && payload.by) {
          const by = payload.by;
          if (player) player.currentTime = Math.max(0, Math.min(player.duration || 0, player.currentTime + by));
          else if (api) await api.command("seek", [by, "relative"]).catch(() => {});
          setStatus((now) => ({ ...now, position: Math.max(0, Math.min(now.duration || Infinity, now.position + by)) }));
        } else if (payload.cmd === "volume" && typeof payload.level === "number") {
          // 2.0.0: the Sound mixer's Player row; 2.1.0: up and down in the big view.
          const level = Math.max(0, Math.min(100, Math.round(payload.level)));
          if (player) { player.volume = level / 100; player.muted = false; }
          else if (api) await api.setProperty("volume", level).catch(() => {});
          setStatus((now) => ({ ...now, volume: level }));
          // 2.3.0: the big view shows the level for a moment.
          window.clearTimeout(volumeTimer.current);
          setVolumeShown(true);
          volumeTimer.current = window.setTimeout(() => setVolumeShown(false), 1400);
        } else if (payload.cmd === "big") {
          setBig(!!payload.on);
          if (payload.accent) setAccent(payload.accent);
          setIdle(false);
          setRing({ on: false, ms: 1000 });
        } else if (payload.cmd === "focus" && payload.button) {
          setFocus({ button: payload.button, enabled: payload.enabled ?? [] });
        } else if (payload.cmd === "idle") {
          setIdle(!!payload.on);
        } else if (payload.cmd === "ring") {
          setRing({ on: !!payload.on, ms: Math.max(200, Math.min(3000, payload.ms ?? 1000)) });
        } else if (payload.cmd === "flash" && payload.button) {
          window.clearTimeout(timers.current.lit);
          setLit(payload.button);
          timers.current.lit = window.setTimeout(() => setLit(null), 260);
        } else if (payload.cmd === "corner" && payload.corner) {
          window.clearTimeout(timers.current.corner);
          setCornerNote(CORNER_WORDS[payload.corner] ?? null);
          setLit("corner");
          timers.current.corner = window.setTimeout(() => { setCornerNote(null); setLit(null); }, 1600);
        } else if (payload.cmd === "next") {
          if (payload.accent) setAccent(payload.accent);
          setNext(payload.show ? { show: true, title: payload.title ?? "", code: payload.code ?? "", left: payload.left ?? 0, starting: !!payload.starting,
            failed: !!payload.failed } : null);
        } else if (payload.cmd === "swap" && payload.source) {
          // 2.1.0: the next episode, in the same window.
          ended.current = false;
          looked.current = false;
          setCrop(NO_CROP);
          setNext(null);
          // 2.2.0: no report of the last episode's place counts for the new one.
          setStatus((now) => ({ ...now, position: payload.source?.at ?? 0, duration: 0, playing: true }));
          setSource(payload.source);
        } else if (payload.cmd === "sub-next" || payload.cmd === "audio-next") {
          // 2.2.0: the Player's Subtitles and Audio buttons.
          const tracks = await tracksNow().catch((): PipTrack[] => []);
          const to = payload.cmd === "sub-next" ? nextSubtitle(tracks) : nextAudio(tracks);
          if (to === undefined) return;
          if (api) await api.setProperty(payload.cmd === "sub-next" ? "sid" : "aid", String(to)).catch(() => {});
          else if (player && payload.cmd === "sub-next") {
            [...player.textTracks].forEach((track, index) => { track.mode = index === to ? "showing" : "disabled"; });
          } else if (player) {
            const list = (player as HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> }).audioTracks;
            if (list) Array.from(list).forEach((track, index) => { track.enabled = index === to; });
          }
          const now = await read().catch(() => null);
          if (now) await emitTo("main", "core-pip-report", now);
        } else if (payload.cmd === "sleep") {
          // 2.2.0 (T21Sleep): the picture fades to black and the sound away, then it pauses.
          const ms = Math.max(0, Math.min(4000, payload.ms ?? 0));
          setDark({ on: true, ms });
          const steps = ms ? 12 : 0;
          const from = player ? player.volume : Number(await api?.getProperty<string | null>("volume", "string").catch(() => null)) || 100;
          for (let step = 1; step <= steps; step++) {
            await sleep(ms / steps);
            const level = from * (1 - step / steps);
            if (player) player.volume = level;
            else if (api) await api.setProperty("volume", Math.round(level)).catch(() => {});
          }
          if (player) { player.pause(); player.volume = from; }
          if (api) { await api.setProperty("pause", true).catch(() => {}); await api.setProperty("volume", Math.round(from)).catch(() => {}); }
          setStatus((now) => ({ ...now, playing: false }));
          const now = await read().catch(() => null);
          if (now) await emitTo("main", "core-pip-report", now);
        } else if (payload.cmd === "wake") {
          setDark({ on: false, ms: 0 });
        } else if (payload.cmd === "stop") {
          const final = await read().catch(() => ({ ...status, ended: false }));
          if (player) player.pause();
          if (api) { mpv.current = null; mpvGone = mpvGone.then(() => api.destroy()).catch(() => {}); await mpvGone; }
          await emitTo("main", "core-pip-final", final);
        }
      });
    });
    return () => stop?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!source) return <div className="core-pip" />;
  const cut = crop.top + crop.bottom + crop.left + crop.right > 0;
  // object-view-box cuts exactly; cover alone already cuts even bars once the window has the picture's shape.
  const videoStyle = (cut ? { objectFit: "cover",
    objectViewBox: `inset(${(crop.top * 100).toFixed(2)}% ${(crop.right * 100).toFixed(2)}% ${(crop.bottom * 100).toFixed(2)}% ${(crop.left * 100).toFixed(2)}%)` }
    : undefined) as CSSProperties | undefined;
  const share = status.duration > 0 ? Math.min(1, status.position / status.duration) : 0;
  const style = { "--core-pip-accent": accent } as CSSProperties;
  return <div className={`core-pip${source.kind === "html" ? " is-html" : ""}${status.playing || big ? "" : " is-paused"}${big ? " is-big" : ""}`}
    style={style} aria-label={t("Picture in picture")}>
    {source.kind === "html" && <video key={source.url} ref={video} src={source.url} autoPlay playsInline style={videoStyle}
      onLoadedMetadata={(event) => {
        const element = event.currentTarget;
        if (source.at > 0) element.currentTime = source.at;
        void tellShape(shapeOf(element.videoWidth, element.videoHeight));
      }}
      onPlaying={(event) => lookForBars(event.currentTarget)}
      onEnded={() => { ended.current = true; }}>
      {(source.subtitles ?? []).map((sub, index) => <track key={sub.url} kind="subtitles" src={sub.url} srcLang={sub.lang} label={sub.title || sub.lang}
        default={!!source.wish?.sub && index === (source.subtitles ?? []).findIndex((item) => item.lang === source.wish?.sub?.lang)} />)}
    </video>}
    {big && <div className={`core-pip-big${idle ? " is-idle" : ""}`} role="group" aria-label={t("Video controls")}>
      <div className="core-pip-big-hint">{t("◀ ▶ choose · Ⓐ press · LB RB 10 s · ▲ ▼ volume · Ⓑ to its corner · hold Ⓑ close")}</div>
      <div className="core-pip-big-shade" aria-hidden="true" />
      <div className="core-pip-big-seek">
        <span>{clock(status.position)}</span>
        <div className="core-pip-big-bar"><b style={{ width: `${share * 100}%` }} /><i style={{ left: `${share * 100}%` }} /></div>
        <span className="is-muted">{clock(status.duration)}</span>
      </div>
      {volumeShown && <div className="core-pip-big-level" role="status">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>
        <span className="core-pip-big-volume"><b style={{ width: `${status.volume}%` }} /></span>
      </div>}
      <div className="core-pip-big-row">
        <span className="core-pip-big-title">{source.title}</span>
        <span className="core-pip-big-mid">
          <RowControl id="back" label={t("10 s back")} focus={focus} lit={lit}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.6 12a7.4 7.4 0 1 0 2.3-5.4" /><path d="M4.4 3.4v4.2h4.2" /><text x="12.4" y="15">10</text></svg>
          </RowControl>
          <RowControl id="play" label={status.playing ? t("Pause") : t("Play")} focus={focus} lit={lit} big>
            {status.playing
              ? <svg viewBox="0 0 24 24" aria-hidden="true" className="is-filled"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              : <svg viewBox="0 0 24 24" aria-hidden="true" className="is-filled"><path d="M8 5.5v13l10.5-6.5z" /></svg>}
          </RowControl>
          <RowControl id="forward" label={t("10 s on")} focus={focus} lit={lit}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.4 12a7.4 7.4 0 1 1-2.3-5.4" /><path d="M19.6 3.4v4.2h-4.2" /><text x="11.6" y="15">10</text></svg>
          </RowControl>
        </span>
        <span className="core-pip-big-end">
          <RowControl id="subtitles" label={t("Subtitles")} focus={focus} lit={lit} small>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" /></svg>
          </RowControl>
          <RowControl id="audio" label={t("Audio")} focus={focus} lit={lit} small>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" /></svg>
          </RowControl>
          <RowControl id="next" label={t("Next episode")} focus={focus} lit={lit} small>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5v14l11-7z" /><path d="M19 5v14" /></svg>
          </RowControl>
          <RowControl id="corner" label={t("Corner")} focus={focus} lit={lit} small>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><rect x="12.5" y="7" width="5.5" height="4" rx="1" /></svg>
            {cornerNote && <span className="core-pip-big-note">{t(cornerNote)}</span>}
          </RowControl>
          <RowControl id="full" label={t("Full screen")} focus={focus} lit={lit} small>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
          </RowControl>
          <RowControl id="close" label={t("Close")} focus={focus} lit={lit} small>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            {ring.on && <svg className="core-pip-big-ring" viewBox="0 0 40 40" aria-hidden="true" style={{ "--ring-ms": `${ring.ms}ms` } as CSSProperties}>
              <circle cx="20" cy="20" r="18" pathLength={100} />
            </svg>}
          </RowControl>
        </span>
      </div>
    </div>}
    {next?.show && <div className="core-pip-next" role="status" aria-live="polite">
      <span className="core-pip-next-label">{t("Next episode")}</span>
      <strong className="core-pip-next-title">{next.code ? <span>{next.code}</span> : null}{next.title}</strong>
      <span className="core-pip-next-line">{next.failed ? t("Couldn't start the next episode.") : next.starting ? t("Finding a way to watch it…") : t("Playing in {n} s", { n: next.left })}</span>
      {!next.failed && <span className="core-pip-next-bar" aria-hidden="true"><span style={{ transform: `scaleX(${next.starting ? 1 : (10 - next.left) / 10})` }} /></span>}
    </div>}
    <div className="core-pip-dark" aria-hidden="true" style={{ opacity: dark.on ? 1 : 0, transition: `opacity ${dark.on ? dark.ms : 0}ms ease` }} />
  </div>;
}
