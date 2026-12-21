// The picture-in-picture window's page (1.4.0, board T13Pip): the video in a small frame above the game.
// It takes no input (the window never takes the focus); Core's main window sends it commands and it reports
// where the video is every half second. A web video plays in a <video>; Streaming's film plays in its own mpv
// drawn under this transparent page, the way Core's main player is.
//
// 2.0.0 (board T15Pip): just the picture, no frame, title or bar. The page finds the video's real shape (its own
// size, less any black bars baked in) and tells Core, which shapes the window to it (pipShape.ts).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { t } from "../../i18n";
import type { PipSource } from "./pipPlayer";
import { agreed, cropFromDetect, cropFromVideo, mpvCrop, NO_CROP, sameCrop, shapeOf, type Crop } from "./pipShape";
import "./media.css";

type Mpv = typeof import("tauri-plugin-libmpv-api");

async function tellShape(aspect: number | null) {
  if (!aspect) return;
  const { emitTo } = await import("@tauri-apps/api/event");
  await emitTo("main", "core-pip-shape", { aspect });
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function PipWindow() {
  const [source, setSource] = useState<PipSource | null>(null);
  const [status, setStatus] = useState({ position: 0, duration: 0, playing: true, volume: 100 });
  const [crop, setCrop] = useState<Crop>(NO_CROP);
  const video = useRef<HTMLVideoElement>(null);
  const mpv = useRef<Mpv | null>(null);
  const ended = useRef(false);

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
    void (async () => {
      const api = await import("tauri-plugin-libmpv-api");
      if (!alive) return;
      await api.init({ initialOptions: { "keep-open": "yes", hwdec: "auto-safe", "force-window": "yes", osc: "no", "input-default-bindings": "no" }, observedProperties: [] });
      mpv.current = api;
      if (source.at > 0) await api.setProperty("start", String(Math.floor(source.at)));
      await api.command("loadfile", [source.url]);
      const number = async (name: string) => { try { return Number(await api.getProperty<string | null>(name, "string")) || 0; } catch { return 0; } };
      // Its size, as soon as mpv knows it.
      let dw = 0, dh = 0;
      for (let tries = 0; alive && tries < 40 && !(dw && dh); tries++) { await sleep(250); dw = await number("dwidth"); dh = await number("dheight"); }
      if (!alive || !dw || !dh) return;
      await tellShape(shapeOf(dw, dh));
      // Bars baked into the film: cropdetect over a few seconds of picture, then the filter goes again.
      await sleep(2000);
      if (!alive || mpv.current !== api) return;
      const added = await api.command("vf", ["add", "@coredetect:lavfi=[cropdetect=limit=24:round=2:reset=0]"]).then(() => true, () => false);
      if (!added) return;
      await sleep(2500);
      if (!alive || mpv.current !== api) return;
      const meta = await api.getProperty("vf-metadata/coredetect", "node").catch(() => null);
      await api.command("vf", ["remove", "@coredetect"]).catch(() => {});
      const [w, h] = await Promise.all([number("width"), number("height")]);
      const found = cropFromDetect(meta, w, h);
      if (!alive || !found || sameCrop(found, NO_CROP, 0)) return;
      // video-crop (mpv 0.38 on) cuts exactly; older mpv fills the reshaped window instead, which cuts even bars.
      await api.setProperty("video-crop", mpvCrop(found, w, h)).catch(() => api.setProperty("panscan", 1).catch(() => {}));
      await tellShape(shapeOf(dw, dh, found));
    })().catch((error) => console.warn("[core] pip mpv", error));
    return () => { alive = false; const api = mpv.current; mpv.current = null; void api?.destroy().catch(() => {}); };
  }, [source]);

  // A web video: its size once known, then two looks a few seconds apart for black bars (where it may be read).
  const looked = useRef(false);
  const lookForBars = (element: HTMLVideoElement) => {
    if (looked.current) return;
    looked.current = true;
    void (async () => {
      await sleep(1500);
      const first = cropFromVideo(element);
      if (!first) return;
      await sleep(4500);
      const second = cropFromVideo(element);
      if (!second || !element.isConnected) return;
      const found = agreed(first, second);
      if (sameCrop(found, NO_CROP, 0)) return;
      setCrop(found);
      await tellShape(shapeOf(element.videoWidth, element.videoHeight, found));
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

  // Every half second, where it got to.
  useEffect(() => {
    if (!source) return;
    const timer = window.setInterval(() => void read().then(async (now) => {
      setStatus({ position: now.position, duration: now.duration, playing: now.playing, volume: now.volume });
      const { emitTo } = await import("@tauri-apps/api/event");
      await emitTo("main", "core-pip-report", now);
    }).catch(() => {}), 500);
    return () => window.clearInterval(timer);
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps

  // Commands from Core.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
      stop = await listen<{ cmd: string; by?: number; level?: number }>("core-pip-command", async ({ payload }) => {
        const player = video.current;
        const api = mpv.current;
        if (payload.cmd === "play-pause") {
          if (player) { if (player.paused) void player.play().catch(() => {}); else player.pause(); }
          else if (api) await api.command("cycle", ["pause"]).catch(() => {});
        } else if (payload.cmd === "seek" && payload.by) {
          if (player) player.currentTime = Math.max(0, Math.min(player.duration || 0, player.currentTime + payload.by));
          else if (api) await api.command("seek", [payload.by, "relative"]).catch(() => {});
        } else if (payload.cmd === "volume" && typeof payload.level === "number") {
          // 2.0.0: the Sound mixer's Player row.
          const level = Math.max(0, Math.min(100, Math.round(payload.level)));
          if (player) { player.volume = level / 100; player.muted = false; }
          else if (api) await api.setProperty("volume", level).catch(() => {});
          setStatus((now) => ({ ...now, volume: level }));
        } else if (payload.cmd === "stop") {
          const final = await read().catch(() => ({ ...status, ended: false }));
          if (player) player.pause();
          if (api) { mpv.current = null; await api.destroy().catch(() => {}); }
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
  return <div className={`core-pip${source.kind === "html" ? " is-html" : ""}${status.playing ? "" : " is-paused"}`} aria-label={t("Picture in picture")}>
    {source.kind === "html" && <video ref={video} src={source.url} autoPlay playsInline style={videoStyle}
      onLoadedMetadata={(event) => {
        const element = event.currentTarget;
        if (source.at > 0) element.currentTime = source.at;
        void tellShape(shapeOf(element.videoWidth, element.videoHeight));
      }}
      onPlaying={(event) => lookForBars(event.currentTarget)}
      onEnded={() => { ended.current = true; }} />}
  </div>;
}
