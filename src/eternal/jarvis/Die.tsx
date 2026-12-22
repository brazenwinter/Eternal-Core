// Core 2.2.0, Surprise me's die (Vonn's 2.1.0 tour: "dice are still poorly designed"; board T21Jarvis, signed off):
// a real cube. Six faces in 3D (CSS preserve-3d), rounded charcoal glass with a lit rim on every edge, pips set into
// the faces in Core's accent, a soft accent shadow under it. At rest it tilts slowly now and then; rolling, it hops,
// tumbles on two axes and comes down with two small bounces in about 0.9 s, landing with `value` facing you. The same
// die in the slot, on the Roll button and in the corner of the game it picks. Still with reduced motion or while
// animations rest (a game or a video in front). Styles in jarvis.css.
// History: 1.3.0's flat icon and 1.4.0's platinum cube; 2.1.0's flat drawing of three faces that only swapped faces.
import type { CSSProperties } from "react";

/** Where each face's pips sit, in % of the face. */
const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]], 2: [[27, 27], [73, 73]], 3: [[25, 25], [50, 50], [75, 75]], 4: [[27, 27], [73, 27], [27, 73], [73, 73]],
  5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]], 6: [[27, 22], [73, 22], [27, 50], [73, 50], [27, 78], [73, 78]],
};

type Side = "front" | "back" | "right" | "left" | "top" | "bottom";

/** The six faces around `value` facing you, as a real die has them: opposite faces add up to seven. */
export function dieFaces(value: number): Record<Side, number> {
  const front = Math.min(6, Math.max(1, Math.round(value) || 1));
  const rest = [1, 2, 3, 4, 5, 6].filter((n) => n !== front && n !== 7 - front);
  const top = rest[0];
  const right = rest.find((n) => n !== top && n !== 7 - top)!;
  return { front, back: 7 - front, top, bottom: 7 - top, right, left: 7 - right };
}

const SIDES: [Side, string][] = [
  ["front", ""], ["back", "rotateY(180deg) "], ["right", "rotateY(90deg) "],
  ["left", "rotateY(-90deg) "], ["top", "rotateX(90deg) "], ["bottom", "rotateX(-90deg) "],
];

/** A roll's value: any face but the one showing. */
export function nextDieValue(showing: number, random = Math.random): number {
  const others = [1, 2, 3, 4, 5, 6].filter((n) => n !== showing);
  return others[Math.floor(random() * others.length)] ?? 1;
}

export function Die({ value = 5, size, rolling = false, still = false, className = "", style }: {
  /** The face toward you at rest and where a roll lands. */
  value?: number;
  size?: string;
  /** Tumbles once, from the moment it mounts this way (key the die by roll to roll again). */
  rolling?: boolean;
  /** No idle tilt (the small dice on a button and in a corner). */
  still?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const faces = dieFaces(value);
  const state = rolling ? " is-rolling" : still ? " is-still" : " is-resting";
  return <span className={`core-die${state} ${className}`} aria-hidden="true"
    style={{ ...(size ? { "--die": size } : {}), ...style } as CSSProperties}>
    <span className="core-die-shadow" />
    <span className="core-die-cube">
      {SIDES.map(([side, turn]) => <i key={`core-${side}`} className="core-die-core" style={{ transform: `${turn}translateZ(var(--die-core))` }} />)}
      {SIDES.map(([side, turn]) => {
        const n = faces[side];
        return <span key={side} className="core-die-face" style={{ transform: `${turn}translateZ(var(--die-half))` }}>
          {PIPS[n].map(([x, y], i) => <i key={i} className={`core-die-pip${n === 1 ? " is-one" : ""}`} style={{ left: `${x}%`, top: `${y}%` }} />)}
        </span>;
      })}
    </span>
  </span>;
}
