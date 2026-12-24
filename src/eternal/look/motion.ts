// Core 3.0.0, one motion system (review item M3): the same four speeds and three curves as motion.css, for
import { useLayoutEffect, useRef } from "react";
import type React from "react";
// code that animates from TypeScript (Web Animations, motion/react, timers that wait for a move to end).
// Built on Aster's tokens: src/design/tokens.css (curves) and src/motion.ts (springs stay Aster's).

/** The four speeds, in ms. Page entry keeps Aster's 360 ms (screenEntryDuration in src/motion.ts). */
export const DUR = {
  /** Press, colour, the focus ring fading in. */
  fast: 120,
  /** Fades, exits, a tab crossfade, a sheet closing. */
  base: 200,
  /** Anything that travels: sheets opening, the drop, focus glide, tab folds, tile to page. */
  move: 320,
  /** Notices settling, logo moments. */
  slow: 600,
} as const;
export type MotionSpeed = keyof typeof DUR;

/** Aster's three curves (tokens.css --ui-ease-out / -standard / -in), as cubic-bezier numbers, plus (3.1.0, M3) the two
 *  landings: pop (Aster's --ui-ease-pop, one small overshoot) and spring (a soft overshoot after travel). */
export const CURVE = {
  out: [0.16, 1, 0.3, 1],
  std: [0.2, 0.8, 0.2, 1],
  in: [0.4, 0, 1, 1],
  pop: [0.34, 1.5, 0.64, 1],
  spring: [0.3, 1.25, 0.5, 1],
} as const;
export type MotionCurve = keyof typeof CURVE;

/** The same curves as CSS strings, for element.animate() and inline styles. */
export const EASE: Record<MotionCurve, string> = {
  out: "cubic-bezier(.16, 1, .3, 1)",
  std: "cubic-bezier(.2, .8, .2, 1)",
  in: "cubic-bezier(.4, 0, 1, 1)",
  pop: "cubic-bezier(.34, 1.5, .64, 1)",
  spring: "cubic-bezier(.3, 1.25, .5, 1)",
};

/** CSS variable names, matching motion.css. */
export const DUR_VAR: Record<MotionSpeed, string> = {
  fast: "var(--core-dur-1, 120ms)",
  base: "var(--core-dur-2, 200ms)",
  move: "var(--core-dur-3, 320ms)",
  slow: "var(--core-dur-4, 600ms)",
};
export const EASE_VAR: Record<MotionCurve, string> = {
  out: "var(--core-ease-out, cubic-bezier(.16, 1, .3, 1))",
  std: "var(--core-ease-std, cubic-bezier(.2, .8, .2, 1))",
  in: "var(--core-ease-in, cubic-bezier(.4, 0, 1, 1))",
  pop: "var(--core-ease-pop, cubic-bezier(.34, 1.5, .64, 1))",
  spring: "var(--core-ease-spring, cubic-bezier(.3, 1.25, .5, 1))",
};

/** 3.1.0 (M3): things that arrive together come one after another, 30 ms apart, 240 ms at most in all. */
export const STAGGER = { step: 30, cap: 240 } as const;
/** The delay of the `index`th thing to arrive, in ms (0 for the first). */
export function staggerMs(index: number, step: number = STAGGER.step, cap: number = STAGGER.cap): number {
  return Math.min(cap, Math.max(0, index) * step);
}

/** 3.1.0 (M3): the focus pop as a motion/react spring, the same numbers as src/motion.ts spring.pop (a touch of bounce).
 *  Kept here as plain numbers so this file stays free of the app (node's tests read it). */
export const SPRING_POP = { type: "spring", stiffness: 520, damping: 30 } as const;

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** Windows' animation setting, as Aster reads it (shell/marks.ts uses the same query). */
export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia(MOTION_QUERY).matches;
}

/** A speed in ms. Under Reduce Motion the speeds stay (motion.css drops travel, not time): pass `reduced`
 *  where a move that only travels should instead be a short fade, and it plays at the fast speed. */
export function durMs(speed: MotionSpeed, travelOnly = false, reduced = reducedMotion()): number {
  return travelOnly && reduced ? DUR.fast : DUR[speed];
}

/** A CSS transition list on the tokens, transform and opacity only: coreTransition(["transform", "opacity"], "move"). */
export function coreTransition(props: readonly ("transform" | "opacity")[], speed: MotionSpeed, curve: MotionCurve = "out"): string {
  return props.map((p) => `${p} ${DUR_VAR[speed]} ${EASE_VAR[curve]}`).join(", ");
}

/** Web Animations timing on the tokens. */
export function coreTiming(speed: MotionSpeed, curve: MotionCurve = "out", extra: KeyframeAnimationOptions = {}): KeyframeAnimationOptions {
  return { duration: DUR[speed], easing: EASE[curve], ...extra };
}

/** A bar's fill as a CSS variable (0 to 1), drawn with transform in CSS instead of width (M3: bars use
 *  scaleX or translateX, never width, so a moving bar never re-lays out the page). */
export function fillStyle(fraction: number): React.CSSProperties {
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return { ["--core-fill" as string]: f } as React.CSSProperties;
}

/** The four speeds in seconds, for motion/react transitions. */
export const SEC = { fast: 0.12, base: 0.2, move: 0.32, slow: 0.6 } as const;

/** Which way a page's tabs just moved: "next" after R1 (or any step later in `order`), "prev" after L1, undefined until the
 *  first change. Put it on the page as data-core-tab-dir and mark the swapping box data-core-tab-swap (motion.css). */
export function useTabDirection<T>(value: T, order: readonly T[], page?: string): "next" | "prev" | undefined {
  const previous = useRef(value);
  const direction = useRef<"next" | "prev" | undefined>(undefined);
  if (previous.current !== value) {
    direction.current = tabDirection(order.indexOf(previous.current), order.indexOf(value), order.length);
    previous.current = value;
  }
  // M4: a [motion] kind=tab line for each change (not the first draw). Loaded on use, so this file stays free of the app.
  const drawn = useRef(false);
  useLayoutEffect(() => {
    if (!drawn.current) { drawn.current = true; return; }
    void import("./motionTrace").then(({ traceMove }) => traceMove("tab", { page, what: String(value) })).catch(() => {});
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return direction.current;
}

/** The pure part: an index step to a direction (a wrap from the last tab to the first still reads as "next"). */
export function tabDirection(from: number, to: number, count = 0): "next" | "prev" {
  if (count > 2 && from === count - 1 && to === 0) return "next";
  if (count > 2 && from === 0 && to === count - 1) return "prev";
  return to >= from ? "next" : "prev";
}
