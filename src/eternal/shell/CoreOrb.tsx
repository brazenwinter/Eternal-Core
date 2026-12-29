// The living Core mark (1.3.0): one drawing that is either the round 2.5D orb or the keyhole, and morphs
// between them with the heart held in place (signed off 19 Dec 2026, Morph.dc.html). The keyhole is drawn 30
// units lower than in its own file so its heart falls on the orb's; the stem grows out of the orb or draws back
// into it, the bezel opens out or closes, the ring swings 7° and the ball slides to its place.
//
//   form      used for
//   orb       the top bar (Rest, notices, downloads, the update ring), Music, Listening, Jarvis speaking,
//             focus, sleep, and Empty, Error and Loading when small
//   keyhole   Boot and wake, Searching, full-screen Loading, the update screen, Empty and Error when big
//
// Moods keep the six builds of storyboard v2 (breath, sweep, beam, pulse, flare, error); the beam is the
// rebuilt one (Beam.dc.html "after"), the focus lean is gone (the Moon took its place, moon.ts). SVG and CSS
// only (core-orb.css): only opacity, transforms, clip-path and stroke offsets move.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import {
  BEAM, CORE_LETTERS, CORE_LETTERS_BOX, CRIMSON, CRIMSON_DEEP, CRIMSON_HI, CRIMSON_SEGMENT, FRAME, FRAME_FACE,
  FRAME_INNER, FRAME_OUTER, FRAME_PLINTH, HEART_INNER, HEART_OUTER, KEYHOLE_SHIFT, ORB, ORB_RING_BACK, ORB_RING_FRONT,
  ORBIT_BACK, ORBIT_CENTER, ORBIT_FRONT, PLATINUM, SMALL_HEART_INNER, SMALL_HEART_OUTER, WORLD,
} from "./geometry";
import { useReducedMotionSetting } from "./marks";
import "./core-orb.css";

export type CoreMood = "rest" | "loading" | "searching" | "listening" | "speaking" | "error" | "empty"
  | "success" | "focus" | "confirm" | "music" | "boot" | "sleep" | "update";
export type CoreForm = "orb" | "keyhole";
/** A one-off touch on the orb: a new notice (crimson flare and ripple) or something finished (white). */
export type CoreFlash = { kind: "notice" | "done"; id: number };

/** From this height up (CSS px), Loading, Error and Empty fill the screen and take the keyhole. */
const FULL_PX = 120;
/** At and below this heart diameter (CSS px) the heart switches to its simplified 3 + 3 drawing. */
const SMALL_HEART_PX = 16;

/** The boxes the mark is drawn in: the orb's (square round the heart), the keyhole's (its own bounds, as
 *  1.2.0 drew it, so Aster's places keep their size) and the top bar's whole 256 grid. */
const BOXES = {
  orb: { view: "14 14 228 228", height: 228 },
  keyhole: { view: `24 ${34 + KEYHOLE_SHIFT} 218 204`, height: 204 },
  full: { view: "0 0 256 256", height: 256 },
};
type BoxKind = keyof typeof BOXES;
/** Kept for callers that sized things from the 1.2.0 keyhole box. */
export const ORB_VIEWBOX = BOXES.keyhole.view;

/** Which form a mood takes at a given height. */
export function coreFormFor(mood: CoreMood, heightPx: number): CoreForm {
  if (mood === "boot" || mood === "searching") return "keyhole";
  if ((mood === "loading" || mood === "error" || mood === "empty") && heightPx >= FULL_PX) return "keyhole";
  return "orb";
}

/** The mark's height in CSS px, read before the first paint and kept up to date. */
function useHeight(ref: RefObject<SVGSVGElement | null>) {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const value = node.getBoundingClientRect().height;
      if (value > 0) setHeight((current) => Math.abs(current - value) < .5 ? current : value);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}

/** True from the frame after the first measure: the form's changes animate only from then (no morph on mount). */
function useSettled(ready: boolean) {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!ready || settled) return;
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [ready, settled]);
  return settled;
}

const STAR = "M 0 -15.4 L 3.1 -3.1 L 15.4 0 L 3.1 3.1 L 0 15.4 L -3.1 3.1 L -15.4 0 L -3.1 -3.1 Z";
/** The five sparks that gather into the heart before the beam fires (Beam.dc.html, in the 256 grid). */
const SPARKS = [[-56, -31], [56, -36], [-46, 41], [51, 31], [0, -61]];

export function CoreOrb({ mood = "rest", form: forcedForm, box: forcedBox, size, label, className = "", still = false, small,
  style: extra, progress, flash, svgRef }: {
  mood?: CoreMood;
  /** Force a form; otherwise the mood and the measured height choose. */
  form?: CoreForm;
  /** Force the box: "full" is the whole 256 grid (the top bar's 53 px box with a 32 px disc). */
  box?: BoxKind;
  /** CSS height of the mark. */
  size?: string;
  label?: string;
  className?: string;
  /** Always the mood's still, as with reduced motion (Windows' animation setting gives the same). */
  still?: boolean;
  /** Force the small heart (otherwise measured). */
  small?: boolean;
  style?: CSSProperties;
  /** The update ring: how much of the ring is filled crimson (0 to 1), with mood "update". */
  progress?: number;
  flash?: CoreFlash;
  svgRef?: RefObject<SVGSVGElement | null>;
}) {
  const own = useRef<SVGSVGElement>(null);
  const ref = svgRef ?? own;
  const reduced = useReducedMotionSetting();
  const height = useHeight(ref);
  const settled = useSettled(height > 0);
  const id = "core-orb-" + useId().replace(/:/g, "");
  const form = forcedForm ?? coreFormFor(mood, height);
  // The box follows the form until the mark has settled, then stays, so a morph never changes the layout.
  const boxAtSettle = useRef<BoxKind | null>(null);
  if (settled && !boxAtSettle.current) boxAtSettle.current = form;
  const boxKind: BoxKind = forcedBox ?? boxAtSettle.current ?? form;
  const box = BOXES[boxKind];
  const heartUnits = form === "orb" ? 34 * ORB.heartScale : 34;
  const isSmall = small ?? (height > 0 && 2 * heartUnits / box.height * height <= SMALL_HEART_PX);
  // 3.4.0 ("Lighter and quicker"): the box's own shape, so the mark can be its own layout boundary (core-orb.css
  // `contain`): its breathing glow no longer makes Home redo its layout on every frame.
  const aspect = (() => { const [, , w, h] = box.view.split(" ").map(Number); return w > 0 && h > 0 ? `${w} / ${h}` : undefined; })();
  const style = { ...extra, ...(size ? { "--core-orb-size": size } : {}), ...(aspect ? { aspectRatio: aspect } : {}) } as CSSProperties;
  const flashKind = flash?.kind ?? (mood === "success" ? "done" : mood === "confirm" ? "notice" : undefined);
  const flashKey = flash ? `f${flash.id}` : mood;
  const filled = Math.max(0, Math.min(1, progress ?? 0)) * 100;
  const keySweep = <ellipse className="co-sweep" cx={ORBIT_CENTER.cx} cy={ORBIT_CENTER.cy} rx={ORBIT_CENTER.rx} ry={ORBIT_CENTER.ry}
    pathLength={100} transform={`rotate(${ORBIT_CENTER.rotate} ${ORBIT_CENTER.cx} ${ORBIT_CENTER.cy})`} />;
  const r = ORB.ring;
  const orbRing = (half: "back" | "front") => <g transform={`rotate(${r.rotate} ${r.cx} ${r.cy})`}>
    {/* The whole ellipse, unpainted: it makes the group's box symmetric round the ring's centre, so the swing
        turns about the right point. */}
    <ellipse cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} fill="none" />
    <path className="co-orbit" d={half === "back" ? ORB_RING_BACK : ORB_RING_FRONT} fill="none" stroke={`url(#${id}-outer)`}
      strokeWidth={r.width} strokeLinecap="round" opacity={half === "back" ? .88 : 1} />
    <g clipPath={`url(#${id}-orb-${half})`}>
      <ellipse className="co-sweep co-orb-sweep" cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} pathLength={100} />
      <ellipse className="co-progress" cx={r.cx} cy={r.cy} rx={r.rx} ry={r.ry} pathLength={100}
        strokeDasharray={`${filled} 100`} />
    </g>
  </g>;
  const keyRingBox = <ellipse cx={ORBIT_CENTER.cx} cy={ORBIT_CENTER.cy} rx={112.65} ry={45.86} fill="none"
    transform={`rotate(${ORBIT_CENTER.rotate} ${ORBIT_CENTER.cx} ${ORBIT_CENTER.cy})`} />;
  return <svg ref={ref} className={`core-orb ${className}`.trim()} viewBox={box.view} style={style}
    data-mood={mood} data-form={form} data-box={boxKind} data-small={isSmall || undefined} data-settled={settled || undefined}
    data-still={still || reduced || undefined} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    <defs>
      <linearGradient id={`${id}-outer`} gradientUnits="userSpaceOnUse" x1="36" y1="24" x2="216" y2="236">
        <stop offset="0" stopColor="#FFFFFF" /><stop offset=".28" stopColor="#F2F7FC" /><stop offset=".62" stopColor="#C4CFD9" />
        <stop offset=".85" stopColor="#808E9F" /><stop offset="1" stopColor="#535F6F" />
      </linearGradient>
      <linearGradient id={`${id}-face`} gradientUnits="userSpaceOnUse" x1="42" y1="30" x2="210" y2="228">
        <stop offset="0" stopColor="#ECF2F8" /><stop offset=".35" stopColor="#DCE4EE" /><stop offset=".68" stopColor="#C5D0DC" />
        <stop offset=".88" stopColor="#A5B1C0" /><stop offset="1" stopColor="#8B98A9" />
      </linearGradient>
      <radialGradient id={`${id}-tube`} cx="0" cy="0" r="115" gradientUnits="userSpaceOnUse"
        gradientTransform="translate(128.32 142.47) rotate(-26.76) scale(1 0.3754)">
        <stop offset=".80" stopColor="#5A6676" /><stop offset=".88" stopColor="#C5D0DC" /><stop offset=".93" stopColor="#FFFFFF" />
        <stop offset=".97" stopColor="#A8B5C4" /><stop offset="1" stopColor="#4E5A69" />
      </radialGradient>
      <radialGradient id={`${id}-world`} cx="50%" cy="50%" r="54%" fx="30%" fy="26%">
        <stop offset="0" stopColor="#FFFFFF" /><stop offset=".22" stopColor="#FF7A8E" /><stop offset=".65" stopColor={CRIMSON} />
        <stop offset="1" stopColor="#6E1021" />
      </radialGradient>
      <radialGradient id={`${id}-aura`} cx="50%" cy="50%" r="50%">
        <stop offset="0" stopColor={CRIMSON} stopOpacity=".55" /><stop offset=".55" stopColor={CRIMSON} stopOpacity=".22" />
        <stop offset="1" stopColor={CRIMSON_DEEP} stopOpacity="0" />
      </radialGradient>
      {/* The heart's glow at icon size (Main.dc.html): breathes at rest, flares for a notice. */}
      <radialGradient id={`${id}-breath`} cx="50%" cy="50%" r="50%">
        <stop offset="0" stopColor={CRIMSON_HI} stopOpacity=".9" /><stop offset=".45" stopColor={CRIMSON} stopOpacity=".35" />
        <stop offset=".7" stopColor={CRIMSON} stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-white`} cx="50%" cy="50%" r="50%">
        <stop offset="0" stopColor="#FFFFFF" /><stop offset=".45" stopColor="#FFFFFF" stopOpacity=".55" />
        <stop offset=".72" stopColor="#FFFFFF" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-wink`} cx="50%" cy="50%" r="50%">
        <stop offset=".35" stopColor="#000" /><stop offset=".55" stopColor="#000" stopOpacity=".6" />
        <stop offset=".72" stopColor="#000" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-segment`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#A81830" /><stop offset="1" stopColor="#4A0B18" />
      </linearGradient>
      <radialGradient id={`${id}-core`} cx="50%" cy="50%" r="54%" fx="38%" fy="34%">
        <stop offset="0" stopColor="#FFFFFF" /><stop offset=".65" stopColor="#FFD4DC" /><stop offset="1" stopColor={CRIMSON_HI} />
      </radialGradient>
      {/* The stem's resting glow: straight down from the heart, fading as it falls. */}
      <linearGradient id={`${id}-fall`} gradientUnits="userSpaceOnUse" x1="0" y1="118" x2="0" y2="217">
        <stop offset="0" stopColor={CRIMSON} stopOpacity=".42" /><stop offset=".4" stopColor={CRIMSON} stopOpacity=".13" />
        <stop offset="1" stopColor={CRIMSON} stopOpacity="0" />
      </linearGradient>
      {/* The beam rebuilt: charge, bloom, tail, head, shimmer (Beam.dc.html "after"). */}
      <radialGradient id={`${id}-charge`} cx="50%" cy="50%" r="50%">
        <stop offset="0" stopColor="#FFFFFF" stopOpacity=".95" /><stop offset=".18" stopColor="#FF7A8E" stopOpacity=".8" />
        <stop offset=".42" stopColor={CRIMSON} stopOpacity=".45" /><stop offset=".7" stopColor={CRIMSON} stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-bloom`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={CRIMSON} stopOpacity="0" /><stop offset=".45" stopColor={CRIMSON} stopOpacity=".5" />
        <stop offset="1" stopColor={CRIMSON_HI} stopOpacity=".55" />
      </linearGradient>
      <linearGradient id={`${id}-tail`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={CRIMSON_HI} stopOpacity="0" /><stop offset=".4" stopColor={CRIMSON_HI} stopOpacity=".85" />
        <stop offset=".85" stopColor="#FFD4DC" /><stop offset="1" stopColor="#FFFFFF" />
      </linearGradient>
      <radialGradient id={`${id}-head`} cx="50%" cy="60%" r="50%">
        <stop offset="0" stopColor="#FFFFFF" /><stop offset=".35" stopColor="#FFD4DC" /><stop offset=".6" stopColor={CRIMSON_HI} stopOpacity=".6" />
        <stop offset=".75" stopColor={CRIMSON} stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-shimmer`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#FFFFFF" stopOpacity="0" /><stop offset=".5" stopColor="#FFFFFF" stopOpacity=".95" />
        <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
      </linearGradient>
      <filter id={`${id}-soft`} x="-1" y="-.2" width="3" height="1.4"><feGaussianBlur stdDeviation="4" /></filter>
      {/* The keyhole's ring: its back half passes behind the keyhole, and both halves leave a gap round the world. */}
      <mask id={`${id}-key-back`} maskUnits="userSpaceOnUse" x="-40" y="-40" width="336" height="336">
        <rect x="-40" y="-40" width="336" height="336" fill="white" /><path d={FRAME_OUTER} fill="black" />
        <circle cx={WORLD.cx} cy={WORLD.cy} r={WORLD.gap} fill="black" />
      </mask>
      <mask id={`${id}-key-front`} maskUnits="userSpaceOnUse" x="-40" y="-40" width="336" height="336">
        <rect x="-40" y="-40" width="336" height="336" fill="white" /><circle cx={WORLD.cx} cy={WORLD.cy} r={WORLD.gap} fill="black" />
      </mask>
      <clipPath id={`${id}-tube-back`}><path d={ORBIT_BACK} /></clipPath>
      <clipPath id={`${id}-tube-front`}><path d={ORBIT_FRONT} /></clipPath>
      {/* The orb's ring: its back half hides behind the orb, and the bezel leaves a gap where the front crosses it. */}
      <mask id={`${id}-orb-back`} maskUnits="userSpaceOnUse" x="-40" y="-40" width="336" height="336">
        <rect x="-40" y="-40" width="336" height="336" fill="white" /><circle cx={ORB.cx} cy={ORB.cy} r={ORB.backMask} fill="black" />
      </mask>
      <mask id={`${id}-orb-bezel`} maskUnits="userSpaceOnUse" x="-40" y="-40" width="336" height="336">
        <rect x="-40" y="-40" width="336" height="336" fill="white" />
        <path d={ORB_RING_FRONT} fill="none" stroke="black" strokeWidth={r.gap} strokeLinecap="round" transform={`rotate(${r.rotate} ${r.cx} ${r.cy})`} />
      </mask>
      <clipPath id={`${id}-orb-back`}><rect x="0" y={r.cy - 60} width="256" height="60" /></clipPath>
      <clipPath id={`${id}-orb-front`}><rect x="0" y={r.cy} width="256" height="60" /></clipPath>
    </defs>

    {/* The keyhole's back: its ring, then the stem and frame (moved 30 down; they morph in from the orb). */}
    <g className="co-key co-key-swing">
      <g transform={`translate(0 ${KEYHOLE_SHIFT})`}>
        {keyRingBox}
        <g mask={`url(#${id}-key-back)`}>
          <path className="co-orbit" d={ORBIT_BACK} fill={`url(#${id}-tube)`} opacity=".88" />
          <path className="co-ring-glow" d={ORBIT_BACK} />
          <g clipPath={`url(#${id}-tube-back)`}>{keySweep}</g>
        </g>
      </g>
    </g>
    <g className="co-key co-key-body">
      <g transform={`translate(0 ${KEYHOLE_SHIFT})`}>
        <g className="co-stem"><path d={FRAME_INNER} className="co-beam-fall" fill={`url(#${id}-fall)`} /></g>
        <g className="co-frame">
          <path d={FRAME} fill={`url(#${id}-outer)`} fillRule="evenodd" />
          <path d={FRAME_FACE} fill={`url(#${id}-face)`} fillRule="evenodd" className="co-frame-face" />
          <path d={FRAME_PLINTH} fill="#3A4452" />
        </g>
      </g>
    </g>

    {/* The orb's back: ring and bezel. */}
    <g className="co-round co-round-swing">
      <g mask={`url(#${id}-orb-back)`}>{orbRing("back")}</g>
    </g>
    <g className="co-round co-bezel" mask={`url(#${id}-orb-bezel)`}>
      <circle cx={ORB.cx} cy={ORB.cy} r={ORB.bezel.r} fill="none" stroke={`url(#${id}-outer)`} strokeWidth={ORB.bezel.width} />
    </g>

    {/* The heart: the same in both forms, held in place (1.32 times bigger in the orb). */}
    <g transform={`translate(${ORB.cx} ${ORB.cy})`}>
      <g className="co-heart-scale">
        <g className="co-glow"><circle className="co-aura" r="44" fill={`url(#${id}-aura)`} /></g>
        <circle className="co-halo" r="36" />
        <g className="co-heart">
          <g className="co-heart-full">
            <circle r="26.61" fill={CRIMSON_DEEP} />
            {HEART_OUTER.map((d) => <path key={d} d={d} fill={`url(#${id}-segment)`} stroke={CRIMSON_HI} strokeWidth="1.78" />)}
            {HEART_INNER.map((d) => <path key={d} className="co-inner" d={d} fill={CRIMSON} />)}
            <circle r="9.53" fill="none" stroke={CRIMSON_HI} strokeWidth="2.93" />
            <circle className="co-core" r="8.07" fill={`url(#${id}-core)`} />
          </g>
          <g className="co-heart-small">
            <circle r="34" fill="#1A0408" />
            {SMALL_HEART_OUTER.map((d) => <path key={d} d={d} fill={CRIMSON_SEGMENT} stroke={CRIMSON} strokeWidth="2" />)}
            {SMALL_HEART_INNER.map((d) => <path key={d} className="co-inner" d={d} fill={CRIMSON} />)}
            <circle className="co-core" r="7.5" fill="#FFFFFF" />
          </g>
        </g>
        <circle className="co-breath" r="29" fill={`url(#${id}-breath)`} />
        <circle className="co-wink" r="29" fill={`url(#${id}-wink)`} />
        {flashKind && <circle key={flashKey} className="co-flash" data-kind={flashKind} r="29"
          fill={`url(#${id}-${flashKind === "done" ? "white" : "breath"})`} />}
      </g>
    </g>

    {/* The keyhole's front: the beam in the stem, then the ring passing in front of it. */}
    <g className="co-key co-key-body">
      <g transform={`translate(0 ${KEYHOLE_SHIFT})`}>
        <g className="co-beam" style={{ "--beam-length": `${BEAM.tip - BEAM.top}px` } as CSSProperties}>
          <circle className="co-beam-charge" cx="128" cy={BEAM.top} r="51" fill={`url(#${id}-charge)`} />
          {SPARKS.map(([x, y], index) => <circle key={index} className="co-beam-spark" cx="128" cy={BEAM.top} r="3"
            style={{ "--x": `${x}px`, "--y": `${y}px`, "--i": index } as CSSProperties} />)}
          <rect className="co-beam-bloom" x="110" y={BEAM.top} width="36" height={BEAM.tip - BEAM.top} rx="18"
            fill={`url(#${id}-bloom)`} filter={`url(#${id}-soft)`} />
          <rect className="co-beam-tail" x="123.9" y={BEAM.top} width="8.2" height={BEAM.tip - BEAM.top} rx="4.1" fill={`url(#${id}-tail)`} />
          <rect className="co-beam-shimmer" x="122.4" y={BEAM.top} width="11.3" height="18" rx="5.6" fill={`url(#${id}-shimmer)`} />
          <ellipse className="co-beam-head" cx="128" cy={BEAM.top + 1.3} rx="9" ry="14" fill={`url(#${id}-head)`} />
          <ellipse className="co-beam-ripple" cx="128" cy={BEAM.tip} rx="12.8" ry="4.1" />
          <path className="co-beam-star" d={STAR} transform={`translate(128 ${BEAM.tip})`} />
        </g>
      </g>
    </g>
    <g className="co-key co-key-swing">
      <g transform={`translate(0 ${KEYHOLE_SHIFT})`}>
        {keyRingBox}
        <g mask={`url(#${id}-key-front)`}>
          <path className="co-orbit" d={ORBIT_FRONT} fill={`url(#${id}-tube)`} />
          <path className="co-ring-glow" d={ORBIT_FRONT} />
          <g clipPath={`url(#${id}-tube-front)`}>{keySweep}</g>
        </g>
      </g>
    </g>

    {/* The orb's front ring, then the ripple a notice sends out, then the ball, always in front. */}
    <g className="co-round co-round-swing">{orbRing("front")}</g>
    {/* Music (1.4.0, T13Logo): thin crimson waves either side of the heart rise and fall with it. */}
    {mood === "music" && form === "orb" && <g className="co-waves" transform={`translate(${ORB.cx} ${ORB.cy})`}>
      {[46, 61, 77].map((radius, i) => <circle key={radius} className="co-wave" data-wave={i + 1} r={radius} pathLength={100} />)}
    </g>}
    {flashKind && <circle key={`r${flashKey}`} className="co-ripple" data-kind={flashKind} cx={ORB.cx} cy={ORB.cy} r="77" />}
    <g className="co-ball-home">
      <g className="co-ball-move">
        {/* 1.4.0 (T13Logo): a plain lit sphere that simply covers the ring where it sits. No dark disc cut
            round it, no halo and no trail of ghosts behind it. */}
        <g className="co-ball-body">
          <circle className="co-world" cx={ORB.ball.cx} cy={ORB.ball.cy} r={ORB.ball.r} fill={`url(#${id}-world)`} />
        </g>
      </g>
    </g>
  </svg>;
}

/** CORE beside the orb: the animated wordmark, where Aster drew «aster». */
export function CoreWordmark({ mood = "rest", size, label, className = "", lettersClassName = "" }: {
  mood?: CoreMood; size?: string; label?: string; className?: string; lettersClassName?: string;
}) {
  const style = size ? { "--core-orb-size": size } as CSSProperties : undefined;
  return <span className={`core-wordmark ${className}`.trim()} style={style} role={label ? "img" : undefined} aria-label={label}
    aria-hidden={label ? undefined : true}>
    <CoreOrb mood={mood} className="core-wordmark-orb" />
    <CoreLetters className={lettersClassName} />
  </span>;
}

export function CoreLetters({ className = "" }: { className?: string }) {
  return <svg className={`core-letters ${className}`.trim()} viewBox={`0 0 ${CORE_LETTERS_BOX.width} ${CORE_LETTERS_BOX.height}`}
    aria-hidden="true">
    {CORE_LETTERS.map((d) => <path key={d} d={d} fillRule="evenodd" />)}
  </svg>;
}

/**
 * The orb for 16 to 24 px (inline loaders, next to a line of text): the micro mark (bezel and heart, no
 * ring) with Loading's light running round the bezel. No hooks and no gradients, so one per cover is free.
 */
export function CoreMicro({ mood = "loading", className = "" }: { mood?: "loading" | "rest"; className?: string }) {
  return <svg className={`core-orb core-micro ${className}`.trim()} viewBox="28 28 200 200" data-mood={mood} aria-hidden="true">
    <circle cx="128" cy="128" r="83" fill="none" stroke={PLATINUM} strokeWidth="20" />
    {mood === "loading" && <circle className="co-micro-sweep" cx="128" cy="128" r="83" pathLength={100} />}
    <g transform="translate(128 128) scale(1.55)">
      {SMALL_HEART_OUTER.map((d) => <path key={d} d={d} fill={CRIMSON} />)}
      {SMALL_HEART_INNER.map((d) => <path key={d} d={d} fill={CRIMSON} />)}
      <circle r="7.5" fill="#FFFFFF" />
    </g>
  </svg>;
}
