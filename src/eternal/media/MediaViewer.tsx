// A capture full screen, from the Media page: screenshots fill the screen; clips play, A pauses, the d-pad goes
// ten seconds back or on, L1 and R1 step to the capture before or after, X opens its Options (Share; Core 2.3.0: was Share at
// once), B goes back. A playing clip
// can shrink into picture in picture with View + Menu like any of Core's videos (pipPlayer.ts finds it).
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { thumbSrc } from "../../artLoader";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { clipTime } from "./capture";
import type { Capture } from "./captures";
import { localVideo } from "./CaptureToast";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { SEC } from "../look/motion";
import { openSendToPhone } from "../phone/state"; // Core 3.2.0 (M32Phone): the viewer's X › Send to your phone
import { phoneItem, PHONE_ICON } from "../phone/items";

const PRIORITY = Layer.overlay + 2;

export function MediaViewer({ list, index, onIndex, onShare, onClose, active }: {
  list: Capture[]; index: number; onIndex: (index: number) => void; onShare: (item: Capture) => void; onClose: () => void; active: boolean;
}) {
  const item = list[index];
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState({ at: 0, length: 0, playing: false });
  useEffect(() => { setTime({ at: 0, length: 0, playing: false }); }, [item?.path]);
  const [sheet, setSheet] = useState(false);
  useInput((action) => {
    const player = video.current;
    switch (action) {
      case "b": return onClose();
      case "lb": return index > 0 ? onIndex(index - 1) : "edge";
      case "rb": return index < list.length - 1 ? onIndex(index + 1) : "edge";
      case "left": case "right":
        if (player) { player.currentTime = Math.max(0, Math.min(player.duration || 0, player.currentTime + (action === "left" ? -10 : 10))); return; }
        return action === "left" ? (index > 0 ? onIndex(index - 1) : "edge") : (index < list.length - 1 ? onIndex(index + 1) : "edge");
      case "a": if (player) { if (player.paused) void player.play().catch(() => {}); else player.pause(); } return;
      case "x": return setSheet(true); // meaning: options
      case "home": case "view": case "menu": return false;
      default: return "silent";
    }
  }, PRIORITY, active && !!item && !sheet);
  const hints: Hint[] = item?.kind === "clip"
    ? [["a", time.playing ? "Pause" : "Play"], ["dpadx", "10 seconds"], [["lb", "rb"], "Previous / next"], ["x", "Options"], ["b", "Back"]]
    : [["dpadx", "Previous / next"], ["x", "Options"], ["b", "Back"]];
  useHints(hints, PRIORITY, active && !!item && !sheet);
  if (!item) return null;
  return <motion.div className="core-media-viewer" role="dialog" aria-label={item.game ?? t("Capture")}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    {item.kind === "screenshot"
      ? <img key={item.path} src={thumbSrc(item.path, 3840)} alt="" />
      : <video key={item.path} ref={video} src={localVideo(item.path).replace(/#t=.*$/, "")} autoPlay playsInline
          data-core-pip-title={item.game ?? t("Clip")}
          onTimeUpdate={(event) => setTime({ at: event.currentTarget.currentTime, length: event.currentTarget.duration || 0, playing: !event.currentTarget.paused })}
          onPlay={(event) => setTime((now) => ({ ...now, playing: true, length: event.currentTarget.duration || 0 }))}
          onPause={() => setTime((now) => ({ ...now, playing: false }))} />}
    <div className="core-media-viewer-bar">
      <strong>{item.game ?? t("Capture")}</strong>
      {item.kind === "clip" && <span className="core-media-viewer-time">{clipTime(time.at)} / {clipTime(time.length)}</span>}
      <span className="core-media-viewer-count">{t("{n} of {total}", { n: index + 1, total: list.length })}</span>
    </div>
    <OptionsSheet open={sheet && active} context={item.game ?? t("Capture")} onClose={() => setSheet(false)}
      sections={[{ rows: [{ id: "share", label: t("Share"), sub: t("Copies the file, ready to paste"), icon: SHEET_ICONS.share, run: () => onShare(item) },
        { id: "phone", label: t("Send to your phone"), sub: t("Scan a code, and it's on your phone"), icon: PHONE_ICON,
          run: () => openSendToPhone([phoneItem(item, item.kind === "clip" ? time.length || null : null)], { from: "viewer", pool: list.map((entry) => phoneItem(entry)) }) }] }]} />
  </motion.div>;
}
