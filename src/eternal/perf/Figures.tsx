// The performance overlay's figures (Core 2.0.0, T15Perf; as Core Legacy's overlay): four levels (FPS only, FPS and
// graph, FPS/CPU/GPU, Full details) in three looks (Glass, OLED, Transparent), at one of six spots, in one of five
// colours. Drawn by the overlay window over games (Overlay.tsx) and, at the same proportions, by the Performance
// widget's live preview, so what the card shows is what the game gets. Sizes are in em: 1em is 16px at 1080p.
import type { CSSProperties } from "react";
import { COLOUR_INK, type OverlayColour, type OverlayLevel, type OverlayPosition, type OverlayStyle } from "./state";

export type OverlayFrame = {
  level: OverlayLevel; style: OverlayStyle; position?: OverlayPosition; colour?: OverlayColour;
  fps?: number | null; low?: number | null; frameMs?: number | null;
  cpu?: number | null; gpu?: number | null; ram?: number | null;
  ramUsed?: number | null; ramTotal?: number | null; vramUsed?: number | null; vramTotal?: number | null;
  /** Recent frame times in milliseconds, oldest first, for the graph. */
  history: number[]; lossless?: string | null; opti?: string | null; fpsNote?: string | null;
  /** Core 3.4.0: Lossless Scaling's frames beside the game's ("60 → 120"), and its added delay, a live estimate. */
  generated?: number | null; delayEstimateMs?: number | null;
  /** Core 3.5.0 (drawing 49): the card's temperature, °C (Aster 1.3's gpu_sensors.rs); absent without a sensor. */
  gpuTemp?: number | null;
};

const pct = (value?: number | null) => value == null ? "–" : `${Math.round(value)}%`;
const GB = 1024 ** 3;
const gb = (used?: number | null, total?: number | null) => used == null || total == null ? "–"
  : `${Math.round(used / GB * 10) / 10} / ${Math.round(total / GB)} GB`;
const ms = (value?: number | null) => value == null ? "–" : `${value.toFixed(1)} ms`;

/** Pure: each point with its neighbours, so one odd frame time reads as a dip, not a cliff. */
export function smooth(values: number[]): number[] {
  return values.map((value, index) => {
    const near = [values[index - 1], value, values[index + 1]].filter((one): one is number => Number.isFinite(one) && one > 0);
    return near.length ? near.reduce((sum, one) => sum + one, 0) / near.length : value;
  });
}

/** The GPU's line: its load, and its temperature where the card has a sensor. */
const gpuText = (gpu?: number | null, temp?: number | null) => temp == null ? pct(gpu) : `${pct(gpu)} · ${Math.round(temp)}°`;

/** Frame times round a dashed middle line: steady play is a flat line, a hitch a spike upward. */
function Graph({ values, wide }: { values: number[]; wide: boolean }) {
  // Core 3.5.0 (drawings 49, 52): a smoother line, so a dip slides past instead of jumping (three points averaged).
  const recent = smooth(values.slice(-48));
  const known = recent.filter((value) => Number.isFinite(value) && value > 0);
  const mean = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 0;
  const spread = known.length ? Math.max(mean * .35, ...known.map((value) => Math.abs(value - mean))) : 1;
  const step = 200 / Math.max(1, recent.length - 1);
  const points = known.length > 1 ? recent.map((value, index) => {
    const y = 20 - (Number.isFinite(value) && value > 0 ? (value - mean) / spread * 15 : 0);
    return `${(index * step).toFixed(1)},${Math.max(2, Math.min(38, y)).toFixed(1)}`;
  }).join(" ") : "";
  return <svg className={`core-ovl-graph${wide ? " is-wide" : ""}`} viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true">
    <line x1="0" y1="20" x2="200" y2="20" className="core-ovl-mid" />
    {points && <polyline points={points} fill="none" />}
  </svg>;
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="core-ovl-row"><span className="k">{label}</span><span>{value}</span></div>;
}

export function OverlayFigures({ frame }: { frame: OverlayFrame }) {
  const fps = frame.fps != null ? Math.round(frame.fps) : null;
  const position = frame.position ?? "top-right";
  const style = { "--core-ovl-ink": COLOUR_INK[frame.colour ?? "white"] } as CSSProperties;
  const head = <div className="core-ovl-head">
    {frame.level === "full" && frame.low != null && <span className="k core-ovl-low">1% LOW {Math.round(frame.low)}</span>}
    <b>{fps ?? "–"}</b>
    {/* Core 3.4.0 (build notes, "Lossless Scaling frames in Core's overlay"): what the game makes, then what the TV shows. */}
    {fps != null && frame.generated != null && <><span className="k core-ovl-arrow" aria-hidden="true">→</span><b className="core-ovl-made">{Math.round(frame.generated)}</b></>}
    <span className="k">FPS</span>
  </div>;
  const note = fps == null && frame.fpsNote ? <div className="core-ovl-note">{frame.fpsNote}</div> : null;
  return <div className={`core-ovl is-${frame.style} is-${frame.level} at-${position}`} style={style}>
    {head}
    {note}
    {frame.level === "graph" && <>
      <Graph values={frame.history} wide={false} />
      <div className="core-ovl-row is-small"><span className="k">FRAME TIME</span><span>{ms(frame.frameMs)}</span></div>
    </>}
    {frame.level === "compact" && <div className="core-ovl-rows is-large">
      <Row label="CPU" value={pct(frame.cpu)} />
      <Row label="GPU" value={gpuText(frame.gpu, frame.gpuTemp)} />
    </div>}
    {frame.level === "full" && <>
      <Graph values={frame.history} wide />
      <div className="core-ovl-rows">
        <Row label="FRAME TIME" value={ms(frame.frameMs)} />
        <Row label="CPU" value={pct(frame.cpu)} />
        <Row label="GPU" value={gpuText(frame.gpu, frame.gpuTemp)} />
        {frame.vramTotal != null && <Row label="VRAM" value={gb(frame.vramUsed, frame.vramTotal)} />}
        {frame.ramTotal != null ? <Row label="RAM" value={gb(frame.ramUsed, frame.ramTotal)} /> : <Row label="RAM" value={pct(frame.ram)} />}
        {frame.lossless && <Row label="LOSSLESS" value={frame.lossless} />}
        {frame.generated != null && frame.delayEstimateMs != null && <Row label="DELAY, ESTIMATE" value={`about +${Math.round(frame.delayEstimateMs)} ms`} />}
        {frame.opti && <Row label="OPTISCALER" value={frame.opti} />}
      </div>
    </>}
  </div>;
}
