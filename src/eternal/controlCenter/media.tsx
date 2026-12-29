// Core's Media widget (1.4.0, T14Media, left part): the latest capture large, three more beside a count of
// the rest, today's new ones and the totals in the header. A opens its extended view (2.3.0, the one rule), A there or
// hold Start opens the Media page through openCoreRoute("media"); the captures come from listCaptures() (src/eternal/media/captures.ts).
// Both belong to the Media work; nothing captured shows a calm empty card.
import { useEffect, useState } from "react";
import { toSrc } from "../../api";
import { locale, t } from "../../i18n";
import { useInput } from "../../input";
import { toast } from "../../store";
import { AsterIcon } from "../../components/AsterIcon";
import { Img } from "../../components/Img";
import { listCaptures, type Capture } from "../media/captures";
import { openCoreRoute } from "../routes";
import { localVideo } from "../media/CaptureToast";
import "./widgets23.css";

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;

let cache: { at: number; list: Capture[] } | null = null;
const listeners = new Set<(list: Capture[]) => void>();
async function refresh() {
  try {
    const list = (await listCaptures()).slice().sort((a, b) => b.at - a.at);
    cache = { at: Date.now(), list };
    listeners.forEach((listener) => listener(list));
  } catch (error) { console.warn("[core] media widget", error); }
}

export function useCaptures(active: boolean) {
  const [list, setList] = useState<Capture[] | null>(cache?.list ?? null);
  useEffect(() => {
    listeners.add(setList);
    if (!cache || Date.now() - cache.at > 20_000) void refresh();
    // Core 3.4.0 (code check N1249): read while the widget is active, also over a game (Core's own page is hidden then).
    const timer = active ? window.setInterval(() => void refresh(), 30_000) : undefined;
    return () => { listeners.delete(setList); window.clearInterval(timer); };
  }, [active]);
  return list;
}

export function mediaCounts(list: Capture[]) {
  const today = new Date().toDateString();
  return {
    today: list.filter((item) => new Date(item.at).toDateString() === today).length,
    shots: list.filter((item) => item.kind === "screenshot").length,
    clips: list.filter((item) => item.kind === "clip").length,
  };
}

const SOURCE: Record<string, string> = { steam: "Steam", gamebar: "Game Bar", core: "Core", emulator: "Emulator" };
const length = (seconds?: number | null) => seconds ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}` : "";

export function openMedia(leave: Leave) {
  leave(() => { if (!openCoreRoute("media")) toast(t("The Media page isn't in this build"), "info"); }, false, true);
}

function when(at: number) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  const time = new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit" }).format(date);
  return today ? t("today, {time}", { time }) : new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric" }).format(date);
}

/** 2.3.0 (his 2.2.0 tour, "video preview is blank"): a clip shows its first frame, as the Media page draws it (a muted
 *  video that loads only its start); the video icon stays as the fallback when WebView2 can't decode it. */
function ClipFrame({ path }: { path: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <AsterIcon name="video" />;
  return <video src={localVideo(path)} muted preload="metadata" playsInline disablePictureInPicture tabIndex={-1} aria-hidden="true"
    onError={() => { setFailed(true); console.warn("[core:media] widget: a clip's first frame didn't load"); }} />;
}

function Thumb({ item, large = false }: { item: Capture; large?: boolean }) {
  const picture = item.thumb ?? (item.kind === "screenshot" ? item.path : null);
  return <span className={`core-media-thumb${large ? " is-large" : ""}${!picture && item.kind === "clip" ? " is-clip" : ""}`}>
    {picture ? <Img srcs={[toSrc(picture)]} /> : item.kind === "clip" ? <ClipFrame path={item.path} /> : <AsterIcon name="video" />}
    {large && <span className="core-media-source">{SOURCE[item.source] ?? item.source}</span>}
    {item.kind === "clip" && item.durationSeconds ? <span className="core-media-length">{length(item.durationSeconds)}</span> : null}
  </span>;
}

/** 3.2.0 (C5): the caption's name: the game (or, for Core's own, the Core page it shows), else where it came from. */
function captionTitle(item: Capture) {
  const game = item.game?.trim();
  if (game) return game;
  return item.source === "core" ? "Core" : item.source === "emulator" && item.emulator ? item.emulator : t(SOURCE[item.source] ?? "Capture");
}

export function MediaPreview({ active, leave, priority, opens = false }: { active: boolean; leave: Leave; priority: number; opens?: boolean }) {
  const list = useCaptures(active);
  // 2.3.0 (T22Controls): A on the card opens its extended view, as on every card with nothing to press (QuickMenu.tsx);
  // in the extended view (`opens`), A goes on to the Media page.
  useInput((action, repeat) => {
    if (action !== "a" || repeat) return false;
    openMedia(leave);
    return;
  }, priority, active && opens);
  if (list === null) return <div className="cc-widget-state"><p>{t("Looking for your captures…")}</p></div>;
  if (!list.length) return <div className="cc-widget-state core-media-empty">
    <p>{t("Nothing captured yet")}</p>
    <span>{t("Screenshots and clips from Steam, Game Bar, Core and your emulators land here.")}</span>
  </div>;
  const [latest, ...rest] = list;
  const more = rest.slice(0, 3);
  const left = list.length - 1 - more.length;
  return <div className="core-media">
    {/* 3.2.0 (C5, board Tour31Widgets): the caption is its own line under the 16:9 picture, never over it: the game, or the
        Core page the screenshot shows, then "Screenshot · date". */}
    <div className="core-media-latest">
      <Thumb item={latest} large />
    </div>
    <span className="core-media-caption">
      <strong>{captionTitle(latest)}</strong>
      <small>{t(latest.kind === "clip" ? "Clip" : "Screenshot")} · {when(latest.at)}</small>
    </span>
    {more.length > 0 && <div className="core-media-more">
      {more.map((item) => <Thumb key={item.id} item={item} />)}
      {left > 0 && <span className="core-media-rest">+{left}</span>}
    </div>}
    {/* Core 2.1.0 (§12.5): no Open Media button; A, Start and hold Start open it. */}
  </div>;
}

/** The counts beside the card's title. */
export function MediaHeading() {
  const list = useCaptures(false);
  if (!list?.length) return null;
  const counts = mediaCounts(list);
  return <>
    {counts.today > 0 ? <span className="core-media-new">{t("{n} new today", { n: counts.today })}</span> : <span className="core-count-spacer" />}
    <span className="core-card-heading-when">{[counts.shots && t("{n} shots", { n: counts.shots }), counts.clips && t("{n} clips", { n: counts.clips })].filter(Boolean).join(" · ")}</span>
  </>;
}
