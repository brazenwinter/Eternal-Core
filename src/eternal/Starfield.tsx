// Core's starfield: a slow field of stars on pure black, drawn behind Aster's background art where
// black shows (Vonn's override, docs/eternal/DESIGN.md). Based on Gemini's corrected component
// (19 Dec 2026), with one drawing loop only, Aster's real game and video state, and Core settings.
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { idleFor } from "../input";
import { useStore } from "../store";
import { useCinemaPlayerOpen } from "../cinemaState";
import { useEternal } from "./settings";
import { useAnimationsHeld, useReportVideo } from "./shell/hold";
import { CanonSky } from "./motion/canon";

export type StarfieldDensity = "sparse" | "medium" | "rich";

interface Star {
  x: number; y: number; radius: number; baseAlpha: number; color: string;
  layer: 0 | 1 | 2; twinkles: boolean; twinklePeriod: number; twinklePhase: number;
}

const DENSITY_COUNTS: Record<StarfieldDensity, number> = { sparse: 38, medium: 105, rich: 210 };
const LAYER_PARALLAX = [0.05, 0.12, 0.22] as const;
const DRIFT_ANGLE_RAD = (15 * Math.PI) / 180;
// 1.4.0 (signed-off board T13Stars, "Tuned"): each layer drifts at its own speed, far slow and near faster, so the
// field reads as depth instead of a still picture. px a second at 1920 wide, scaled with the window.
// (1.3.0 moved every star 1.5 px a second on a 4K TV, which looked like nothing at all.)
const LAYER_SPEED_1080 = [6, 14, 28] as const;
// Small, many and dim far away; a few bigger, brighter ones near (about 70 / 22 / 8 in a hundred).
const LAYER_SHARE = [0.7, 0.92] as const;
const LAYER_RADIUS = [1.0, 1.4, 1.9] as const;
const LAYER_ALPHA: readonly (readonly [number, number])[] = [[0.25, 0.45], [0.45, 0.7], [0.8, 1]];
// About 30 frames a second: at 28 px a second the near stars would visibly step at 10.
const FRAME_INTERVAL_MS = 33;
// 2.0.0 (the 1.4.0 tour, "the animation cost is noticeable"): about 8 frames a second when nothing has moved for 30 s and
// under the Control Center, where the drift is barely seen.
const SLOW_FRAME_INTERVAL_MS = 125;
const IDLE_SLOW_MS = 30_000;

const CRIMSON = ["138, 33, 47", "192, 44, 65"] as const;

function pickStarColor(): string {
  const r = Math.random();
  if (r < 0.6) return Math.random() < 0.5 ? "150, 158, 170" : "186, 196, 209";
  if (r < 0.95) return "226, 232, 240";
  // One star in twenty is crimson (kept from the tuned version, owner's call 19 Dec), drawn bright enough to see.
  return CRIMSON[Math.random() < 0.5 ? 0 : 1];
}

function generateStars(count: number, width: number, height: number): Star[] {
  const stars: Star[] = [];
  for (let i = 0; i < count; i++) {
    const roll = Math.random();
    const layer = (roll < LAYER_SHARE[0] ? 0 : roll < LAYER_SHARE[1] ? 1 : 2) as 0 | 1 | 2;
    const color = pickStarColor();
    const crimson = color === CRIMSON[0] || color === CRIMSON[1];
    const [low, high] = LAYER_ALPHA[layer];
    const alpha = low + Math.random() * (high - low);
    stars.push({
      x: Math.random() * Math.max(width, 1),
      y: Math.random() * Math.max(height, 1),
      radius: LAYER_RADIUS[layer] + (crimson ? 0.5 : 0),
      baseAlpha: crimson ? Math.min(1, Math.max(alpha, 0.6) + 0.3) : alpha,
      color,
      layer,
      twinkles: Math.random() < 0.25,
      twinklePeriod: 4500 + Math.random() * 4700,
      twinklePhase: Math.random() * Math.PI * 2,
    });
  }
  return stars;
}

/** One soft dot per colour and size, drawn once and stamped with drawImage (cheaper than a gradient a star a frame). */
function starSprite(cache: Map<string, HTMLCanvasElement>, color: string, radius: number, dpr: number): HTMLCanvasElement {
  const key = `${color}|${radius}|${dpr}`;
  const found = cache.get(key);
  if (found) return found;
  const outer = radius * 1.8;
  const side = Math.ceil(outer * 2 * dpr) + 2;
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = side;
  const g = sprite.getContext("2d");
  if (g) {
    const c = side / 2;
    const grad = g.createRadialGradient(c, c, 0, c, c, outer * dpr);
    grad.addColorStop(0, `rgba(${color}, 1)`);
    grad.addColorStop(0.5, `rgba(${color}, 0.45)`);
    grad.addColorStop(1, `rgba(${color}, 0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, side, side);
  }
  cache.set(key, sprite);
  return sprite;
}

export interface StarfieldProps {
  enabled?: boolean;
  density?: StarfieldDensity;
  /** A game or video is on screen: the loop stops (a still frame stays). */
  paused?: boolean;
  parallaxX?: number;
  parallaxY?: number;
  /** The black the stars sit on (Core's OLED black, or Aster's near-black with OLED off). */
  backdrop?: string;
  className?: string;
  /** Draw at a lower frame rate (idle, or under the Control Center). */
  slow?: boolean;
}

export function Starfield({ enabled = true, density = "sparse", paused = false, parallaxX = 0, parallaxY = 0, backdrop = "#000000", className = "", slow = false }: StarfieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const starsRef = useRef<Star[]>([]);
  const sizeRef = useRef({ width: 0, height: 0 });
  const parallaxRef = useRef({ x: parallaxX, y: parallaxY });
  const pausedRef = useRef(paused);
  const slowRef = useRef(slow);
  slowRef.current = slow;
  const reducedMotionRef = useRef(false);
  const redrawRef = useRef<(() => void) | null>(null);
  /** Starts the one drawing loop when it may run and isn't running. */
  const startRef = useRef<(() => void) | null>(null);
  pausedRef.current = paused;

  // Canvas, stars, resize and the single ~10 fps loop. Rebuilt only when the field is switched or
  // its density changes; pausing and Windows' reduced motion only stop and restart this loop.
  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { alpha: false });
    if (!canvas || !ctx) return;
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotionRef.current = motionQuery.matches;
    sizeRef.current = { width: window.innerWidth, height: window.innerHeight };
    starsRef.current = generateStars(DENSITY_COUNTS[density], sizeRef.current.width, sizeRef.current.height);
    const sprites = new Map<string, HTMLCanvasElement>();

    const applyCanvasSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      const prev = sizeRef.current;
      if (prev.width > 0 && prev.height > 0) {
        for (const s of starsRef.current) {
          s.x = (s.x * (w / prev.width)) % Math.max(w, 1);
          s.y = (s.y * (h / prev.height)) % Math.max(h, 1);
        }
      }
      sizeRef.current = { width: w, height: h };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    let lastStepTime = performance.now();
    const draw = (now: number, advance: boolean) => {
      const { width: w, height: h } = sizeRef.current;
      if (w <= 0 || h <= 0) return;
      const moving = advance && !pausedRef.current && !reducedMotionRef.current;
      if (moving) {
        const dtSec = Math.min(Math.max((now - lastStepTime) / 1000, 0), 1);
        const scale = (w / 1920) * dtSec;
        const cos = Math.cos(DRIFT_ANGLE_RAD), sin = Math.sin(DRIFT_ANGLE_RAD);
        for (const s of starsRef.current) {
          const step = LAYER_SPEED_1080[s.layer] * scale;
          s.x = (s.x + cos * step + w) % w;
          s.y = (s.y + sin * step + h) % h;
        }
      }
      lastStepTime = now;
      ctx.globalAlpha = 1;
      ctx.fillStyle = backdrop;
      ctx.fillRect(0, 0, w, h);
      const { x: parX, y: parY } = parallaxRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      for (const s of starsRef.current) {
        const px = (((s.x - parX * LAYER_PARALLAX[s.layer]) % w) + w) % w;
        const py = (((s.y - parY * LAYER_PARALLAX[s.layer]) % h) + h) % h;
        let alpha = s.baseAlpha;
        if (s.twinkles && moving) {
          const wave = 0.5 + 0.5 * Math.sin((now / s.twinklePeriod) * Math.PI * 2 + s.twinklePhase);
          alpha = s.baseAlpha * (0.35 + 0.65 * wave);
        }
        const sprite = starSprite(sprites, s.color, s.radius, dpr);
        const size = sprite.width / dpr;
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprite, px - size / 2, py - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
    };

    let rafId = 0;
    let lastFrameDraw = 0;
    const tick = (now: number) => {
      if (pausedRef.current || reducedMotionRef.current) { rafId = 0; return; }
      if (now - lastFrameDraw >= (slowRef.current ? SLOW_FRAME_INTERVAL_MS : FRAME_INTERVAL_MS)) {
        lastFrameDraw = now;
        draw(now, true);
      }
      rafId = requestAnimationFrame(tick);
    };
    const start = () => {
      if (rafId || pausedRef.current || reducedMotionRef.current) return;
      lastStepTime = performance.now();
      lastFrameDraw = 0;
      rafId = requestAnimationFrame(tick);
    };
    const redraw = () => draw(performance.now(), false);
    startRef.current = start;
    redrawRef.current = redraw;

    applyCanvasSize();
    redraw();
    start();

    const onResize = () => { applyCanvasSize(); redraw(); };
    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotionRef.current = e.matches;
      redraw();
      start();
    };
    window.addEventListener("resize", onResize);
    motionQuery.addEventListener("change", onMotionChange);
    return () => {
      cancelAnimationFrame(rafId);
      rafId = 0;
      window.removeEventListener("resize", onResize);
      motionQuery.removeEventListener("change", onMotionChange);
      startRef.current = null;
      redrawRef.current = null;
    };
  }, [enabled, density, backdrop]);

  // Unpaused: the same loop starts again (it stops by itself while paused).
  useEffect(() => { if (!paused) startRef.current?.(); }, [paused]);

  // Parallax moved while the loop is stopped: one still frame.
  useEffect(() => {
    parallaxRef.current = { x: parallaxX, y: parallaxY };
    if (pausedRef.current || reducedMotionRef.current) redrawRef.current?.();
  }, [parallaxX, parallaxY]);

  if (!enabled) return null;
  return <canvas ref={canvasRef} aria-hidden="true" className={`core-starfield ${className}`.trim()} style={{ background: backdrop }} />;
}

/** The starfield as Core mounts it in Aster's background: settings, plus a pause while a game's window is in
 *  front of Core, a video plays, or the window is hidden (shell/hold.ts; 1.3.0: not merely because a tracked
 *  program runs somewhere). */
/** 2.0.0: every CoreStarfield on screen, in mounting order. A page's own field (Achievements, Media, Activities) covers the
 *  whole screen on an opaque page, so only the newest one draws; the ones hidden under it rest. */
const useStarStack = create<{ ids: number[] }>(() => ({ ids: [] }));
let nextStarId = 0;

/** Nothing pressed or moved for 30 s, checked every few seconds. */
function useIdleSlow() {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setIdle(idleFor() > IDLE_SLOW_MS), 3000);
    return () => window.clearInterval(timer);
  }, []);
  return idle;
}

export function CoreStarfield() {
  const enabled = useEternal("starfield");
  const density = useEternal("starfieldDensity");
  useReportVideo(useCinemaPlayerOpen());
  const held = useAnimationsHeld();
  const oled = useEternal("oled");
  const [id] = useState(() => ++nextStarId);
  useEffect(() => {
    useStarStack.setState((state) => ({ ids: [...state.ids, id] }));
    return () => useStarStack.setState((state) => ({ ids: state.ids.filter((entry) => entry !== id) }));
  }, [id]);
  const covered = useStarStack((state) => state.ids.length > 0 && state.ids[state.ids.length - 1] !== id);
  const underControlCenter = useStore((state) => state.overlay === "menu");
  const idle = useIdleSlow();
  return <>
    <Starfield enabled={enabled} density={density} paused={held || covered} slow={idle || underControlCenter} backdrop={oled ? "#000000" : "#0b0b0c"} />
    <CanonSky />{/* 1.4.0: Canon Events' snow over the stars (motion/canon.tsx) */}
  </>;
}
