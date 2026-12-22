// The FPS overlay's live preview in the Control Center (Core 2.2.0, board T21Overlay): the overlay itself, at its real size,
// in its own corner. Core 2.3.0 (his 2.2.0 tour, T22QuickResume): Now Playing's second page, which listed the levels and
// chose one as the focus passed it, is gone; the list lives in the FPS overlay tile's options sheet (perfTiles.tsx), where
// only A chooses, and this preview shows there while the sheet is open.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { OverlayFigures, type OverlayFrame } from "../perf/Figures";
import "../perf/overlay.css";
import { useFps, useOverlayChoice, useOverlayLook, type OverlayLevel } from "../perf/state";
import { useReducedMotionSetting } from "../shell/marks";
import { usePerformanceFeed } from "./performance";

function useFrameTimes(frameMs: number | null | undefined) {
  const [history, setHistory] = useState<number[]>([]);
  useEffect(() => { if (frameMs != null && Number.isFinite(frameMs)) setHistory((list) => [...list, frameMs].slice(-48)); }, [frameMs]);
  return history;
}

/** The overlay itself, live, where it will sit on the screen (drawn over the Control Center while the page is up). */
function LivePreview({ host, level }: { host: Document; level: OverlayLevel }) {
  const look = useOverlayLook();
  const feed = usePerformanceFeed(true);
  const { reading, status } = useFps(true);
  const history = useFrameTimes(reading?.frameMs);
  const reduced = useReducedMotionSetting();
  const frame: OverlayFrame = {
    level, style: look.style, position: look.position, colour: look.colour,
    fps: reading?.fps, low: reading?.low, frameMs: reading?.frameMs,
    cpu: feed.cpu, gpu: feed.gpu, ram: feed.ram ? 100 * feed.ram.used / feed.ram.total : null,
    ramUsed: feed.ram?.used, ramTotal: feed.ram?.total, vramUsed: feed.vram?.used, vramTotal: feed.vram?.total,
    history, fpsNote: status && !status.ready ? t("Frame rates need a one-time approval") : null,
  };
  return createPortal(<div className={`core-ovl-preview${reduced ? " is-still" : ""}`} aria-hidden="true">
    <OverlayFigures frame={frame} />
  </div>, host.body);
}

/** 2.3.0: while the FPS overlay's options sheet is open (X on its tile in Now Playing's extended view), the overlay shows
 *  itself live in its corner at the level in use, so moving the focus over the list never changes what's on screen. */
export function OverlayLivePreview({ anchor }: { anchor: { current: Element | null } }) {
  const choice = useOverlayChoice();
  const [host, setHost] = useState<Document | null>(null);
  useEffect(() => { setHost(anchor.current?.ownerDocument ?? null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!host || choice === "off") return null;
  return <LivePreview host={host} level={choice} />;
}
