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
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { t } from "../../i18n";
import { playbackLanguageName } from "../../cinemaPlayback";
import type { PipSource } from "./pipPlayer";
import { CROPDETECT_KEYS, mpvChapterList, mpvFilterMetadata, mpvTrackList, type MpvGet } from "./mpvRead"; // 3.1.0 (F3)
import { firstSubtitleIn, matchTrack, nextAudio, nextSubtitle, subScaleFor, trackState, type PipTrack } from "./pipTracks";
import { agreed, BBOX_KEYS, cropFromBbox, cropFromDetect, cropFromVideo, mpvCrop, NO_CROP, sameCrop, shapeOf, showKeyOf, type Crop } from "./pipShape";
import { creditsStart, nextCardFill, nextCardLine } from "../streams/nextUpRules"; // 2.4.0; 2.5.0 the Next card's words
import { bigHintLine, XBOX_BIG_LABELS, type BigPadLabels } from "./pipBigRow"; // 3.0.0: the hint line from the pad in his hands
import "./media.css";
import { fillStyle } from "../look/motion";

type Mpv = typeof import("tauri-plugin-libmpv-api");

const describe = (crop: Crop) => `top ${(crop.top * 100).toFixed(1)}%, bottom ${(crop.bottom * 100).toFixed(1)}%, `
  + `left ${(crop.left * 100).toFixed(1)}%, right ${(crop.right * 100).toFixed(1)}%`;

/** 3.0.0 (B7): a line in Core's log from this window, under [core:pip]. */
/** 3.1.0 (F3): the plugin's synchronous read, for the one-property-at-a-time readers (mpvRead.ts). */
const getter = (api: typeof import("tauri-plugin-libmpv-api")): MpvGet => (name, format) => api.getProperty<unknown>(name, format);
const pipLog = (line: string) => void import("../../api").then(({ api: app }) => app.log("info", `[core:pip] ${line}`)).catch(() => {});

/** 3.3.0 (W1): the window waits hidden at its place until its first frame; this tells Core once per window. */
let firstFrameSaid = false;
async function tellFirstFrame(how: string) {
  if (firstFrameSaid) return;
  firstFrameSaid = true;
  const { emitTo } = await import("@tauri-apps/api/event");
  await emitTo("main", "core-pip-first-frame", { how });
}

/** 3.4.0: a series' black bars, kept by the show's name so its next episode opens in shape (this page's storage). */
const SHAPES_KEY = "core.pipShapes";
function keptShape(show: string): Crop | null {
  try { const all = JSON.parse(localStorage.getItem(SHAPES_KEY) ?? "{}") as Record<string, Crop>; return all[show] ?? null; } catch { return null; }
}
function rememberShape(show: string, crop: Crop) {
  try {
    const all = JSON.parse(localStorage.getItem(SHAPES_KEY) ?? "{}") as Record<string, Crop>;
    const next = { ...all, [show]: crop };
    const keys = Object.keys(next);
    if (keys.length > 200) delete next[keys[0]];
    localStorage.setItem(SHAPES_KEY, JSON.stringify(next));
  } catch { /* storage unavailable: the looks still run */ }
}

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

/** 2.5.0: `total` is the countdown's length (5 s after a press of Next, 10 s at an episode's end); `pressed` a press began it. */
type NextCard = { show: boolean; title: string; code: string; left: number; starting: boolean; failed?: boolean; total?: number; pressed?: boolean };
type Command = { cmd: string; by?: number; level?: number; on?: boolean; accent?: string; button?: string; corner?: string; source?: PipSource;
  ms?: number; enabled?: string[]; pad?: BigPadLabels;
  /** 3.5.0 (tour 20): "clock" (Core's YouTube page's time) and "seek-preview" (where the big view's line is moving to). */
  position?: number; duration?: number; playing?: boolean; at?: number | null;
  /** 4.0.0 (tour 19): "balance", the film's share of his level. */
  film?: number } & Partial<NextCard>;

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
  // 3.0.0 (2.5.0 tour P1): each button's name sits under its icon (the row was icons only).
  return <span className={cls} aria-label={label} aria-disabled={off || undefined} aria-current={focus.button === id || undefined}>{children}
    <span className="core-pip-big-name" aria-hidden="true">{label}</span></span>;
}

export function PipWindow() {
  const [source, setSource] = useState<PipSource | null>(null);
  const [status, setStatus] = useState({ position: 0, duration: 0, playing: true, volume: 100 });
  const [seekAt, setSeekAt] = useState<number | null>(null); // 3.5.0 (drawing 62)
  const [crop, setCrop] = useState<Crop>(NO_CROP);
  const [big, setBig] = useState(false);
  const [accent, setAccent] = useState("#E0314A");
  const [lit, setLit] = useState<string | null>(null);
  const [cornerNote, setCornerNote] = useState<string | null>(null);
  const [next, setNext] = useState<NextCard | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const mpv = useRef<Mpv | null>(null);
  /** 3.0.0 (B7): the bars mpv's look found, and a way to cut them again (or keep them) when subtitles go on or off. */
  const barsFound = useRef<{ crop: Crop; how: string } | null>(null);
  const reapplyBars = useRef<(() => Promise<void>) | null>(null);
  const ended = useRef(false);
  const timers = useRef<{ lit?: number; corner?: number }>({});
  /** 2.2.0: the sleep's black over the picture (sleep.tsx), and its fade time. */
  const [dark, setDark] = useState<{ on: boolean; ms: number }>({ on: false, ms: 0 });
  /** 2.3.0: the row's focus and what can be pressed, the fade, the hold-B ring and a moment of the volume. */
  const [focus, setFocus] = useState<{ button: string; enabled: string[] }>({ button: "play", enabled: [] });
  /** 3.0.0 (2.5.0 tour P1): the buttons' names on the controller in his hands, from Core's main window (PipBigInput.tsx). */
  const [padLabels, setPadLabels] = useState<BigPadLabels>(XBOX_BIG_LABELS);
  const [idle, setIdle] = useState(false);
  // 2.4.0 (2.3.0 tour, PiP): a thin progress line along the bottom edge, shown with the controls: in the corner while
  // paused and for a few seconds after any press; it fades with them.
  const [nudged, setNudged] = useState(0);
  useEffect(() => {
    if (!nudged) return;
    const timer = window.setTimeout(() => setNudged(0), 4000);
    return () => window.clearTimeout(timer);
  }, [nudged]);
  const [ring, setRing] = useState<{ on: boolean; ms: number }>({ on: false, ms: 1000 });
  /** 3.3.0 (W1): the window just showed; its page plays a short entrance (Tour32Pip). */
  const [entering, setEntering] = useState(false);
  /** 3.3.0 (W2): Home + the left stick is moving the window; a thin outline shows meanwhile. */
  const [moving, setMoving] = useState(false);
  const [volumeShown, setVolumeShown] = useState(false);
  const volumeTimer = useRef(0);
  /** 3.4.0 (code check N0438, N1349): the source and status now, for the reads the command listener (made once) does; the
   *  last real place in the video (the source's own start until the player has one), so a close before the video has
   *  loaded never reports 0:00; and the level he chose (N0441), which the next episode's new player starts at. */
  const sourceRef = useRef<PipSource | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const lastPosition = useRef(0);
  // Join of 3.4.0 (code check 20, fixes slice): a 0 reported before the seek to the source's start has landed isn't a place.
  const lastReal = useRef(false);
  const volumeRef = useRef(100);
  /** Core 4.0.0 (tour 19, "Which is louder"): the film's share of the level he chose (1: as it is), toward the game. */
  const filmRef = useRef(1);
  const heard = (level: number) => Math.max(0, Math.min(100, Math.round(level * filmRef.current)));
  /** 3.4.0 (N0444): one read at a time; the chapters read once per file, the tracks every few seconds or after a change. */
  const reading = useRef(false);
  const chaptersFor = useRef<{ url?: string; credits?: number } | null>(null);
  const tracksAt = useRef<{ at: number; list: PipTrack[] } | null>(null);

  // 3.0.0 (B7): subtitles Streaming's web player made in its page come as text; here they become this window's own tracks.
  const vttUrls = useMemo(() => (source?.subtitles ?? []).map((sub) => sub.vtt ? URL.createObjectURL(new Blob([sub.vtt], { type: "text/vtt" })) : undefined), [source]);
  useEffect(() => () => vttUrls.forEach((url) => url && URL.revokeObjectURL(url)), [vttUrls]);

  // Ask Core for the video once listening.
  useEffect(() => {
    document.documentElement.classList.add("core-pip-window");
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
      // 3.4.0 (tour 7): the newest source wins (a window kept from an earlier video plays the new one instead of nothing);
      // the same one sent twice changes nothing.
      stop = await listen<PipSource>("core-pip-source", ({ payload }) => {
        if (!payload || JSON.stringify(payload) === JSON.stringify(sourceRef.current)) return;
        sourceRef.current = payload;
        lastPosition.current = payload.at || 0;
        lastReal.current = false;
        tracksAt.current = null;
        setSource(payload);
      });
      // 3.3.0 (W1): the window showed after waiting for its first frame; the entrance plays once.
      const unreveal = await listen("core-pip-revealed", () => {
        setEntering(true);
        window.setTimeout(() => setEntering(false), 700);
      });
      const unmoving = await listen<boolean>("core-pip-moving", ({ payload }) => setMoving(payload === true));
      const unsource = stop;
      stop = () => { unsource(); unreveal(); unmoving(); };
      await emitTo("main", "core-pip-ready", null);
    });
    return () => stop?.();
  }, []);

  // 2.5.0: the window grows into the big view and back; the subtitles' floor follows its height.
  useEffect(() => {
    const fit = () => void mpv.current?.setProperty("sub-scale", String(subScaleFor(window.innerHeight * (window.devicePixelRatio || 1), window.screen.height * (window.devicePixelRatio || 1)))).catch(() => {});
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // mpv for Streaming's films; once it plays, its shape, then cropdetect for baked-in bars.
  useEffect(() => {
    if (source?.kind !== "mpv") return;
    let alive = true;
    ended.current = false;
    barsFound.current = null;
    void (async () => {
      const api = await import("tauri-plugin-libmpv-api");
      await mpvGone;
      if (!alive) return;
      // 2.5.0 (his 2.4.0 tour): subtitles scale with the window, and never below a readable size (subScaleFor).
      await api.init({ initialOptions: { "keep-open": "yes", hwdec: "auto-safe", "force-window": "yes", osc: "no", "input-default-bindings": "no",
        "sub-scale-by-window": "yes", "sub-scale": String(subScaleFor(window.innerHeight * (window.devicePixelRatio || 1), window.screen.height * (window.devicePixelRatio || 1))),
        volume: String(heard(volumeRef.current)) }, observedProperties: [] }); // 3.4.0 (N0441): the level he chose, for every episode
      if (!alive) { mpvGone = mpvGone.then(() => api.destroy()).catch(() => {}); return; }
      mpv.current = api;
      await api.setProperty("start", source.at > 0 ? String(Math.floor(source.at)) : "none").catch(() => {});
      await api.command("loadfile", [source.url]);
      const text = async (name: string) => { try { return await api.getProperty<string | null>(name, "string"); } catch { return null; } };
      const number = async (name: string) => Number(await text(name)) || 0;
      const live = () => alive && mpv.current === api;
      // Its size, as soon as mpv knows it.
      let dw = 0, dh = 0;
      // 3.4.0 (N0443): a slow source (over 10 s) still gets its subtitles, tracks and shape: the look goes on while the
      // window plays it, once a second after the first 10 s.
      for (let tries = 0; alive && !(dw && dh); tries++) { await sleep(tries < 40 ? 250 : 1000); dw = await number("dwidth"); dh = await number("dheight"); }
      if (!alive || !dw || !dh) return;
      if (dw && dh) pipLog(`picture's size known ${dw}x${dh}`);
      await tellShape(shapeOf(dw, dh));
      void tellFirstFrame("mpv has the picture's size"); // 3.3.0 (W1)
      // 2.2.0: the add-on subtitles Streaming had, and the subtitle and audio track chosen there. 3.0.0 (B7): each add is
      // counted in the log, so a hand-over that loses them says where.
      let added = 0;
      const wanted = (source.subtitles ?? []).filter((sub) => !sub.vtt);
      for (const sub of wanted) {
        if (await api.command("sub-add", [sub.url, "auto", sub.title || sub.lang || "", sub.lang || ""]).then(() => true, () => false)) added++;
      }
      if (wanted.length) pipLog(`window added ${added} of ${wanted.length} subtitles`);
      if (source.wish && live()) {
        // 3.1.0 (F3): one property at a time (the plugin refuses a "node" read of track-list).
        const tracks: PipTrack[] = await mpvTrackList(getter(api)).catch(() => []);
        pipLog(`window reads ${tracks.length} tracks (${tracks.filter((track) => track.type === "sub").length} subtitles)`);
        const audio = matchTrack(tracks, "audio", source.wish.audio, sameLanguage);
        if (audio) await api.setProperty("aid", String(audio.id)).catch(() => {});
        if (source.wish.sub === null) await api.setProperty("sid", "no").catch(() => {});
        else {
          // 2.5.0: when Streaming's exact track isn't here, the first one in the same language (or his own) instead.
          const exact = matchTrack(tracks, "sub", source.wish.sub, sameLanguage);
          const sub = exact ?? (source.wish.sub !== undefined ? firstSubtitleIn(tracks, source.wish.sub?.lang || navigator.language.split("-")[0], sameLanguage) : undefined);
          if (sub) await api.setProperty("sid", String(sub.id)).catch(() => {});
          pipLog(sub ? `window shows subtitles${sub.lang ? ` (${sub.lang})` : ""}` : source.wish.sub ? "window found no subtitle track to match Streaming's choice" : "window: subtitles off");
          if (sub && !exact) void import("../../api").then(({ api: app }) => app.log("info", `Core pip: subtitles in ${sub.lang ?? "his language"} picked (Streaming's own track wasn't carried)`)).catch(() => {});
        }
      }

      // Bars baked into the film: cropdetect over a few seconds of picture, then the filter goes again. The filter reads
      // the decoded picture, which the graphics card keeps to itself unless it copies it back, so a look that finds
      // nothing is tried once more with the copy (only for those seconds).
      // 3.4.0: bbox first (the LGPL mpv Core ships has no cropdetect, so Stremio's bars were never found), cropdetect only
      // if a build has it and bbox isn't there.
      const look = async (seconds: number): Promise<Crop | null> => {
        const once = async () => {
          if (!live()) return null;
          const bbox = await api.command("vf", ["add", "@coredetect:lavfi=[bbox=min_val=24]"]).then(() => true, () => false);
          const added = bbox || await api.command("vf", ["add", "@coredetect:lavfi=[cropdetect=limit=24:round=2:reset=0]"]).then(() => true, () => false);
          if (!added) { pipLog("bars: neither bbox nor cropdetect is in this mpv"); return null; }
          await sleep(seconds * 1000);
          if (!live()) return null;
          const meta = await mpvFilterMetadata(getter(api), "coredetect", bbox ? BBOX_KEYS : CROPDETECT_KEYS).catch(() => null); // 3.1.0 (F3)
          await api.command("vf", ["remove", "@coredetect"]).catch(() => {});
          const [w, h] = await Promise.all([number("width"), number("height")]);
          return bbox ? cropFromBbox(meta, w, h) : cropFromDetect(meta, w, h);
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
      // 3.0.0 (B7, "PIP subtitles don't work"): mpv draws text subtitles in the black bars when it can, and cutting the bars
      // (video-crop, or panscan on older mpv, which scales past the window's edges) cut the lines off with them. While
      // subtitles show, the bars stay; turning subtitles off (the Player's Subtitles button) cuts them again.
      // 3.4.0 (his 26 Dec words, build-notes): the bars are always cut, and subtitles go over the picture instead (mpv keeps
      // them inside the video, not in the margins), so neither costs the other.
      await api.setProperty("sub-use-margins", "no").catch(() => {});
      await api.setProperty("sub-ass-force-margins", "no").catch(() => {});
      const show = showKeyOf(source.title);
      const apply = async (wanted: Crop, how: string) => {
        const [w, h] = await Promise.all([number("width"), number("height")]);
        if (!live() || !w || !h) return;
        barsFound.current = { crop: wanted, how };
        const found = wanted;
        if (show && how !== "this series' shape") rememberShape(show, found);
        if (sameCrop(found, NO_CROP, 0)) {
          await api.setProperty("video-crop", "").catch(() => api.setProperty("panscan", 0).catch(() => {}));
        } else {
          // video-crop (mpv 0.38 on) cuts exactly; older mpv fills the reshaped window instead, which cuts even bars.
          await api.setProperty("video-crop", mpvCrop(found, w, h)).catch(() => api.setProperty("panscan", 1).catch(() => {}));
        }
        await tellShape(shapeOf(dw, dh, found), `${how}: ${describe(found)}`);
      };
      reapplyBars.current = async () => { const was = barsFound.current; if (was && live()) await apply(was.crop, `${was.how}, subtitles changed`); };
      // 3.4.0: a series' shape from its last episode at once, then quicker looks at the start.
      const kept = show ? keptShape(show) : null;
      if (kept && live()) await apply(kept, "this series' shape");
      await sleep(600);
      const first = await look(1.5);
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
  const tracksNow = async (fresh = false): Promise<PipTrack[]> => {
    const player = video.current;
    if (player) return htmlTrackList(player);
    const api = mpv.current;
    if (!api) return [];
    // 3.4.0 (N0444): every track is eight reads; they're read again every 4 s, or at once after a change.
    const kept = tracksAt.current;
    if (!fresh && kept && performance.now() - kept.at < 4000) return kept.list;
    const list = await mpvTrackList(getter(api)).catch((): PipTrack[] => []); // 3.1.0 (F3)
    tracksAt.current = { at: performance.now(), list };
    return list;
  };
  const wishOf = (tracks: PipTrack[]) => {
    const sub = tracks.find((track) => track.type === "sub" && track.selected);
    const audio = tracks.find((track) => track.type === "audio" && track.selected);
    return { sub: sub ? { lang: sub.lang, title: sub.title } : tracks.some((track) => track.type === "sub") ? null : undefined,
      audio: audio ? { lang: audio.lang, title: audio.title } : undefined };
  };
  const read = async (fresh = false): Promise<{ position: number; duration: number; playing: boolean; ended: boolean; volume: number; url?: string; credits?: number;
    tracks?: { subtitles?: string | null; audio?: string }; wish?: ReturnType<typeof wishOf> }> => {
    // 3.4.0 (N0438, N1349): the source and status now (this also runs from the listener made at the first render).
    const current = sourceRef.current;
    const now = statusRef.current;
    const tracks = await tracksNow(fresh).catch((): PipTrack[] => []);
    const extra = { url: current && "url" in current ? current.url : undefined, tracks: trackState(tracks, nameOf), wish: wishOf(tracks),
      audioCount: tracks.filter((track) => track.type === "audio").length };
    const player = video.current;
    if (player) {
      // Until the seek to the source's start has landed, its place is still that start.
      if (player.readyState > 0 && (player.currentTime > 0 || !(current?.at))) lastPosition.current = player.currentTime;
      return { position: lastPosition.current, duration: player.duration || 0, playing: !player.paused, ended: player.ended,
        volume: Math.min(100, Math.round(player.volume * 100 / (filmRef.current || 1))), ...extra }; // 4.0.0: the level he chose
    }
    const api = mpv.current;
    // 3.5.0 (tour 20): Core's YouTube page has no video here; its clock comes from Core ("clock").
    if (!api) return { ...now, position: current?.kind === "youtube" ? now.position : lastPosition.current, ended: ended.current, ...extra };
    const text = async (name: string) => { try { return await api.getProperty<string | null>(name, "string"); } catch { return null; } };
    const [position, duration, pause, eof, volume] = await Promise.all([text("time-pos"), text("duration"), text("pause"), text("eof-reached"), text("volume")]);
    if (position != null && Number.isFinite(Number(position)) && (Number(position) > 0 || lastReal.current || !(current?.at))) {
      lastPosition.current = Number(position);
      lastReal.current = true;
    }
    // 2.4.0: the file's marked credits, so the next episode jumps early only there (streams/nextUpRules.ts). 3.4.0 (N0444):
    // read once per file, once it has a length.
    let credits = chaptersFor.current?.url === extra.url ? chaptersFor.current?.credits : undefined;
    if (chaptersFor.current?.url !== extra.url && Number(duration) > 0) {
      const chapters = await mpvChapterList(getter(api)).catch(() => null); // 3.1.0 (F3)
      credits = creditsStart(chapters, Number(duration) || now.duration);
      chaptersFor.current = { url: extra.url, credits };
    }
    return { position: lastPosition.current, duration: Number(duration) || now.duration, playing: pause !== "yes", ended: eof === "yes",
      volume: volume == null ? now.volume : Math.min(100, Math.round((Number(volume) || 0) / (filmRef.current || 1))), credits, ...extra };
  };

  // Every half second, where it got to (a quarter second in the big view, for its seek bar).
  useEffect(() => {
    if (!source) return;
    const timer = window.setInterval(() => {
      // 3.4.0 (N0444): a tick while the last read is still going is skipped, so reads never pile up or land out of order.
      if (reading.current) return;
      reading.current = true;
      void read().then(async (now) => {
        setStatus({ position: now.position, duration: now.duration, playing: now.playing, volume: now.volume });
        const { emitTo } = await import("@tauri-apps/api/event");
        await emitTo("main", "core-pip-report", now);
      }).catch(() => {}).finally(() => { reading.current = false; });
    }, big ? 250 : 500);
    return () => window.clearInterval(timer);
  }, [source, big]); // eslint-disable-line react-hooks/exhaustive-deps

  // Commands from Core.
  useEffect(() => {
    let stop: (() => void) | undefined;
    void import("@tauri-apps/api/event").then(async ({ listen, emitTo }) => {
      stop = await listen<Command>("core-pip-command", async ({ payload }) => {
        const player = video.current;
        const api = mpv.current;
        if (!["focus", "idle", "ring", "report", "stop", "sleep", "wake", "pad"].includes(payload.cmd)) setNudged(Date.now());
        if (payload.cmd === "play-pause") {
          if (player) { if (player.paused) void player.play().catch(() => {}); else player.pause(); }
          else if (api) await api.command("cycle", ["pause"]).catch(() => {});
          setStatus((now) => ({ ...now, playing: !now.playing }));
        } else if (payload.cmd === "seek" && payload.by) {
          const by = payload.by;
          if (player) player.currentTime = Math.max(0, Math.min(player.duration || 0, player.currentTime + by));
          else if (api) await api.command("seek", [by, "relative"]).catch(() => {});
          setStatus((now) => ({ ...now, position: Math.max(0, Math.min(now.duration || Infinity, now.position + by)) }));
        } else if (payload.cmd === "clock" && typeof payload.position === "number") {
          // 3.5.0 (tour 20): Core's YouTube page in this window: where its video is, read by Core.
          const position = payload.position;
          setStatus((now) => ({ ...now, position, duration: typeof payload.duration === "number" ? payload.duration : now.duration,
            playing: typeof payload.playing === "boolean" ? payload.playing : now.playing }));
        } else if (payload.cmd === "seek-preview") {
          // 3.5.0 (drawing 62): the big view's line while LB or RB moves it (null: it follows the video again).
          setSeekAt(typeof payload.at === "number" && Number.isFinite(payload.at) ? payload.at : null);
        } else if (payload.cmd === "volume" && typeof payload.level === "number") {
          // 2.0.0: the Sound mixer's Player row; 2.1.0: up and down in the big view.
          const level = Math.max(0, Math.min(100, Math.round(payload.level)));
          volumeRef.current = level; // 3.4.0 (N0441)
          if (player) { player.volume = heard(level) / 100; player.muted = false; }
          else if (api) await api.setProperty("volume", heard(level)).catch(() => {});
          setStatus((now) => ({ ...now, volume: level }));
          // 2.3.0: the big view shows the level for a moment.
          window.clearTimeout(volumeTimer.current);
          setVolumeShown(true);
          volumeTimer.current = window.setTimeout(() => setVolumeShown(false), 1400);
        } else if (payload.cmd === "balance" && typeof payload.film === "number") {
          // Core 4.0.0 (tour 19): "Which is louder" moved toward the game: the film plays at this share of his level.
          filmRef.current = Math.max(0.02, Math.min(1, payload.film));
          if (player) player.volume = heard(volumeRef.current) / 100;
          else if (api) await api.setProperty("volume", heard(volumeRef.current)).catch(() => {});
        } else if (payload.cmd === "big") {
          setBig(!!payload.on);
          if (payload.accent) setAccent(payload.accent);
          if (payload.pad) setPadLabels(payload.pad);
          setIdle(false);
          setRing({ on: false, ms: 1000 });
        } else if (payload.cmd === "pad" && payload.pad) {
          setPadLabels(payload.pad);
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
            failed: !!payload.failed, total: payload.total, pressed: !!payload.pressed } : null);
        } else if (payload.cmd === "swap" && payload.source) {
          // 2.1.0: the next episode, in the same window.
          ended.current = false;
          looked.current = false;
          setCrop(NO_CROP);
          setNext(null);
          // 2.2.0: no report of the last episode's place counts for the new one.
          setStatus((now) => ({ ...now, position: payload.source?.at ?? 0, duration: 0, playing: true }));
          sourceRef.current = payload.source;
          lastPosition.current = payload.source.at || 0;
          lastReal.current = false;
          tracksAt.current = null;
          chaptersFor.current = null;
          setSource(payload.source);
        } else if (payload.cmd === "sub-next" || payload.cmd === "audio-next") {
          // 2.2.0: the Player's Subtitles and Audio buttons.
          const tracks = await tracksNow(true).catch((): PipTrack[] => []);
          const to = payload.cmd === "sub-next" ? nextSubtitle(tracks) : nextAudio(tracks);
          if (to === undefined) return;
          if (api) {
            await api.setProperty(payload.cmd === "sub-next" ? "sid" : "aid", String(to)).catch(() => {});
            if (payload.cmd === "sub-next") await reapplyBars.current?.().catch(() => {});
          } else if (player && payload.cmd === "sub-next") {
            [...player.textTracks].forEach((track, index) => { track.mode = index === to ? "showing" : "disabled"; });
          } else if (player) {
            const list = (player as HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> }).audioTracks;
            if (list) Array.from(list).forEach((track, index) => { track.enabled = index === to; });
          }
          tracksAt.current = null;
          const now = await read(true).catch(() => null);
          if (now) await emitTo("main", "core-pip-report", now);
        } else if (payload.cmd === "sleep") {
          // 2.2.0 (T21Sleep): the picture fades to black and the sound away, then it pauses.
          const ms = Math.max(0, Math.min(4000, payload.ms ?? 0));
          setDark({ on: true, ms });
          const steps = ms ? 12 : 0;
          // 4.0.0 (code check N0451): a real 0 stays 0; 100 only when the read failed.
          const got = player ? player.volume : Number(await api?.getProperty<string | null>("volume", "string").catch(() => null) ?? Number.NaN);
          const from = Number.isFinite(got) ? got : 100;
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
          const final = await read().catch(() => ({ ...statusRef.current, position: lastPosition.current, ended: false }));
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
  return <div className={`core-pip${source.kind === "html" || source.kind === "waiting" ? " is-html" : ""}${status.playing || big ? "" : " is-paused"}${big ? " is-big" : ""}${entering ? " is-entering" : ""}${moving ? " is-moving" : ""}`}
    style={style} aria-label={t("Picture in picture")}>
    {source.kind === "html" && <video key={source.url} ref={video} src={source.url} autoPlay playsInline style={videoStyle}
      onLoadedMetadata={(event) => {
        const element = event.currentTarget;
        element.volume = heard(volumeRef.current) / 100; // 3.4.0 (N0441); 4.0.0: with "Which is louder"
        if (source.at > 0) element.currentTime = source.at;
        void tellShape(shapeOf(element.videoWidth, element.videoHeight));
      }}
      onPlaying={(event) => { lookForBars(event.currentTarget); void tellFirstFrame("the video is playing"); }}
      onEnded={() => { ended.current = true; }}>
      {(source.subtitles ?? []).map((sub, index) => <track key={sub.url} kind="subtitles" src={vttUrls[index] ?? sub.url} srcLang={sub.lang} label={sub.title || sub.lang}
        default={!!source.wish?.sub && index === (source.subtitles ?? []).findIndex((item) => item.lang === source.wish?.sub?.lang)} />)}
    </video>}
    {/* 3.4.0 (tour 6): Core's signed-in YouTube page plays over this, inside the same window (Rust pip_youtube.rs). */}
    {source.kind === "youtube" && <div className="core-pip-waiting" aria-hidden="true">{source.art && <img src={source.art} alt="" />}</div>}
    {source.kind === "waiting" && <div className="core-pip-waiting" role="status" aria-label={t("Getting the video ready")}>
      {source.art && <img src={source.art} alt="" />}
      <span className="core-pip-waiting-ring" aria-hidden="true" />
    </div>}
    {big && <div className={`core-pip-big${idle ? " is-idle" : ""}`} role="group" aria-label={t("Video controls")}>
      <div className="core-pip-big-hint">{bigHintLine(padLabels, (phrase, vars) => t(phrase, vars))}</div>
      <div className="core-pip-big-shade" aria-hidden="true" />
      <div className={`core-pip-big-seek${seekAt !== null ? " is-seeking" : ""}`}>
        <span>{clock(seekAt ?? status.position)}</span>
        <div className="core-pip-big-bar" style={fillStyle(seekAt !== null && status.duration > 0 ? Math.min(1, seekAt / status.duration) : share)}><b /><i />
          {/* 3.5.0 (drawing 62, T34Seek): the dot and the time over it while LB or RB moves the line. */}
          <span className="core-pip-seek-head" aria-hidden="true"><span className="core-pip-seek-dot" /><span className="core-pip-seek-time">{clock(seekAt ?? status.position)}</span></span>
        </div>
        <span className="is-muted">{clock(status.duration)}</span>
      </div>
      {volumeShown && <div className="core-pip-big-level" role="status">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>
        <span className="core-pip-big-volume"><b style={fillStyle(status.volume / 100)} /></span>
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
          {/* 3.4.0 (his 26 Dec words: "in PIP options second screen should be a choice"): only while the monitor is on. */}
          {focus.enabled.includes("screen") && <RowControl id="screen" label={t("Second screen")} focus={focus} lit={lit} small>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="10" rx="1.5" /><rect x="7" y="15" width="10" height="6" rx="1" /></svg>
          </RowControl>}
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
      {/* 2.5.0 (his 2.4.0 tour): "S22 · E6 · Playing in 5 s" while the sources load, then the episode starting; never
          the old "finding" line (nextUpRules.ts). */}
      <span className="core-pip-next-line">{nextCardLine(next, (key, vars) => t(key, vars))}</span>
      {!next.failed && <span className="core-pip-next-bar" aria-hidden="true"><span style={{ transform: `scaleX(${nextCardFill(next)})` }} /></span>}
    </div>}
    {!big && status.duration > 0 && <div className={`core-pip-line${!status.playing || nudged ? " is-shown" : ""}`} aria-hidden="true">
      <b style={{ width: `${share * 100}%` }} />
    </div>}
    <div className="core-pip-dark" aria-hidden="true" style={{ opacity: dark.on ? 1 : 0, transition: `opacity ${dark.on ? dark.ms : 0}ms ease` }} />
  </div>;
}
