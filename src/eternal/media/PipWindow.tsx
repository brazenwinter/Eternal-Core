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
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../../i18n";
import type { PipSource } from "./pipPlayer";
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

type NextCard = { show: boolean; title: string; code: string; left: number; starting: boolean };
type Command = { cmd: string; by?: number; level?: number; on?: boolean; accent?: string; button?: string; corner?: string; source?: PipSource }
  & Partial<NextCard>;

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

  const read = async (): Promise<{ position: number; duration: number; playing: boolean; ended: boolean; volume: number }> => {
    const player = video.current;
    if (player) return { position: player.currentTime, duration: player.duration || 0, playing: !player.paused, ended: player.ended,
      volume: Math.round(player.volume * 100) };
    const api = mpv.current;
    if (!api) return { ...status, ended: ended.current };
    const text = async (name: string) => { try { return await api.getProperty<string | null>(name, "string"); } catch { return null; } };
    const [position, duration, pause, eof, volume] = await Promise.all([text("time-pos"), text("duration"), text("pause"), text("eof-reached"), text("volume")]);
    return { position: Number(position) || status.position, duration: Number(duration) || status.duration, playing: pause !== "yes", ended: eof === "yes",
      volume: volume == null ? status.volume : Math.round(Number(volume) || 0) };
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
        } else if (payload.cmd === "big") {
          setBig(!!payload.on);
          if (payload.accent) setAccent(payload.accent);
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
          setNext(payload.show ? { show: true, title: payload.title ?? "", code: payload.code ?? "", left: payload.left ?? 0, starting: !!payload.starting } : null);
        } else if (payload.cmd === "swap" && payload.source) {
          // 2.1.0: the next episode, in the same window.
          ended.current = false;
          looked.current = false;
          setCrop(NO_CROP);
          setNext(null);
          setSource(payload.source);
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
      onEnded={() => { ended.current = true; }} />}
    {big && <div className="core-pip-big" role="group" aria-label={t("Video controls")}>
      <div className="core-pip-big-hint">{t("View + Menu or B: back to its corner")}</div>
      <div className="core-pip-big-shade" aria-hidden="true" />
      <div className="core-pip-big-seek">
        <span>{clock(status.position)}</span>
        <div className="core-pip-big-bar"><b style={{ width: `${share * 100}%` }} /><i style={{ left: `${share * 100}%` }} /></div>
        <span className="is-muted">{clock(status.duration)}</span>
      </div>
      <div className="core-pip-big-row">
        <span className="core-pip-big-title">{source.title}</span>
        <span className="core-pip-big-mid">
          <span className={`core-pip-big-btn${lit === "back" ? " is-lit" : ""}`} aria-label={t("Back 10 seconds")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" /><text x="12" y="15.2">10</text></svg>
          </span>
          <span className={`core-pip-big-play${lit === "play" ? " is-lit" : ""}`} aria-label={status.playing ? t("Pause") : t("Play")}>
            {status.playing
              ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" /></svg>}
          </span>
          <span className={`core-pip-big-btn${lit === "forward" ? " is-lit" : ""}`} aria-label={t("Forward 10 seconds")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4.5h-4.5" /><text x="12" y="15.2">10</text></svg>
          </span>
        </span>
        <span className="core-pip-big-end">
          <span className={`core-pip-big-btn is-small${lit === "volume" ? " is-lit" : ""}`} aria-label={t("Volume")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>
          </span>
          <span className="core-pip-big-volume"><b style={{ width: `${status.volume}%` }} /></span>
          <span className={`core-pip-big-btn is-small${lit === "corner" ? " is-lit" : ""}`} aria-label={t("Corner")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M14 8h3v3" /></svg>
            {cornerNote && <span className="core-pip-big-note">{t(cornerNote)}</span>}
          </span>
          <span className="core-pip-big-btn is-small" aria-label={t("Close")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </span>
        </span>
      </div>
    </div>}
    {next?.show && <div className="core-pip-next" role="status" aria-live="polite">
      <span className="core-pip-next-label">{t("Next episode")}</span>
      <strong className="core-pip-next-title">{next.code ? <span>{next.code}</span> : null}{next.title}</strong>
      <span className="core-pip-next-line">{next.starting ? t("Finding a way to watch it…") : t("Playing in {n} s", { n: next.left })}</span>
      <span className="core-pip-next-bar" aria-hidden="true"><span style={{ transform: `scaleX(${next.starting ? 1 : (10 - next.left) / 10})` }} /></span>
    </div>}
  </div>;
}
