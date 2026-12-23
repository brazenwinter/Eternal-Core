// Core 1.4.0: the new boot (T13Boot, signed off 20 Dec). The stars warp in from beyond the edges and settle, the
// keyhole comes up and its beam lands, then the keyhole turns into the orb (the 1.3.0 morph round the fixed heart)
// and flies to its place in the top bar, where the real orb takes over as the startup screen fades.
//
// Used for Core's start (AsterIntro's stand-in, while the welcome screen waits for Home) and for waking from sleep
// (shell/CoreBrand.tsx). At start the flight waits for the welcome screen to leave, so a slow start holds the orb
// in the middle instead of flying to an empty bar; any press leaves early, as Aster's welcome does. Reduce Motion:
// the keyhole as a still, then the usual fade.
//
// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Boot): at start the animation waits (black) until Windows HDR has been
// switched on and the TV has come back (game/hdr.ts's gate, at most BOOT_HDR_CAP_MS), so the TV's blank no longer eats
// the beam; App's welcome waits as long (coreBootExtra). An optional sound plays with the keyhole's beam (Settings ›
// System › Boot sound, off by default; it also needs interface sounds on).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { CoreOrb } from "../shell/CoreOrb";
import { useReducedMotionSetting } from "../shell/marks";
import { topBarOrbRect } from "./common";
import { WarpField } from "./WarpField";
import { whenBootHdrReady } from "../game/hdr";
import { eternalSettings } from "../settings";
import { cue } from "../../sound";
import { api } from "../../api";
import "./motion.css";

/** How long the start waits before the welcome may leave (App adds Aster's 500 ms): the beam has landed and the
 *  keyhole has become the orb by then. */
export const CORE_BOOT_MS = 3300;
const KEY_AT = 600;
const ORB_AT = 2750;
const READY_AT = 3350;
export const BOOT_FLY_MS = 820;

type Stage = "hold" | "stars" | "key" | "orb" | "fly";

/** The longest the start's boot waits for the HDR switch. */
export const BOOT_HDR_CAP_MS = 4500;
let bootMountedAt = 0;
let bootStartedAt = 0;
/** How much later than its mount the start's boot began (or, still waiting, the most it may yet wait): App's welcome adds it. */
export function coreBootExtra(): number {
  if (!bootMountedAt) return 0;
  if (bootStartedAt) return bootStartedAt - bootMountedAt;
  return Math.max(0, BOOT_HDR_CAP_MS - (performance.now() - bootMountedAt));
}

// The beam's own timing (shell/core-orb.css, mood "boot": 0.45 s delay, a 2 s run): it charges at 20 %, fires at 21 %
// and lands at 42 % of the run, counted from the keyhole's arrival.
const BEAM_CHARGE_MS = 450;
const BEAM_FIRE_MS = 450 + 420;
const BEAM_LAND_MS = 450 + 840;

/** The boot's sound: a low swell while the beam charges, a falling shimmer as it fires and a two-note chime as it lands.
 *  Drawn with Web Audio like Aster's interface sounds (sound.ts), at their volume. */
function bootSound(reduced: boolean): () => void {
  if (!eternalSettings().bootSound) return () => {};
  const play = (fn: (c: AudioContext, out: GainNode) => void) => cue(fn)();
  const note = (c: AudioContext, out: GainNode, freq: number, dur: number, gain: number, to?: number, attack = .01) => {
    const t = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + dur + .05);
    osc.onended = () => { osc.disconnect(); g.disconnect(); };
  };
  api.log("info", "[core:boot] boot sound");
  const timers: number[] = [];
  if (!reduced) {
    timers.push(window.setTimeout(() => play((c, out) => note(c, out, 98, .55, .05, 196, .35)), BEAM_CHARGE_MS));
    timers.push(window.setTimeout(() => play((c, out) => { note(c, out, 1760, .42, .018, 660); note(c, out, 2637, .3, .008, 990); }), BEAM_FIRE_MS));
  }
  timers.push(window.setTimeout(() => play((c, out) => {
    note(c, out, 659.25, 1.4, .05); note(c, out, 987.77, 1.6, .035); note(c, out, 1318.5, 1.1, .012);
  }), reduced ? 120 : BEAM_LAND_MS));
  return () => timers.forEach(window.clearTimeout);
}

export function CoreBoot({ label, wake = false }: { label?: string; wake?: boolean }) {
  const reduced = useReducedMotionSetting();
  const root = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage>(wake ? (reduced ? "key" : "stars") : "hold");
  const [flight, setFlight] = useState<CSSProperties | undefined>();
  // 2.4.0: at start, hold on black until the HDR switch is done (or the cap passes).
  const [go, setGo] = useState(wake);
  useEffect(() => {
    if (wake) return;
    bootMountedAt = performance.now();
    bootStartedAt = 0;
    let done = false;
    const start = (why: string) => {
      if (done) return;
      done = true;
      bootStartedAt = performance.now();
      const waited = Math.round(bootStartedAt - bootMountedAt);
      if (waited > 50) api.log("info", `[core:boot] began after ${waited} ms (${why})`);
      setStage(reduced ? "key" : "stars");
      setGo(true);
    };
    const stop = whenBootHdrReady(() => start("HDR ready"));
    const cap = window.setTimeout(() => start("waited long enough for HDR"), BOOT_HDR_CAP_MS);
    return () => { stop(); window.clearTimeout(cap); };
  }, [wake]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!go) return;
    const sound = bootSound(reduced);
    if (reduced) return sound;
    const timers = [
      window.setTimeout(() => setStage((now) => now === "stars" ? "key" : now), KEY_AT),
      window.setTimeout(() => setStage((now) => now === "key" ? "orb" : now), ORB_AT),
    ];
    if (wake) timers.push(window.setTimeout(() => setStage("fly"), READY_AT));
    return () => { sound(); timers.forEach(window.clearTimeout); };
  }, [reduced, wake, go]);

  // At start: the welcome screen leaving (its data-leaving) is the cue to fly.
  useEffect(() => {
    if (wake || reduced || !go) return;
    const welcome = root.current?.closest(".startup-welcome");
    if (!welcome) return;
    const check = () => { if (welcome.hasAttribute("data-leaving")) setStage((now) => now === "hold" ? now : "fly"); };
    check();
    const observer = new MutationObserver(check);
    observer.observe(welcome, { attributes: true, attributeFilter: ["data-leaving"] });
    return () => observer.disconnect();
  }, [wake, reduced, go]);

  // The flight: from the middle to the top bar's orb (both are drawn in the same 256 box, so one transform lands it).
  useLayoutEffect(() => {
    if (stage !== "fly" || !mark.current) return;
    const from = mark.current.getBoundingClientRect();
    const to = topBarOrbRect();
    if (!to || !from.width) { setFlight({ opacity: 0, transition: "opacity .5s ease" }); return; }
    const scale = to.width / from.width;
    const x = to.left + to.width / 2 - (from.left + from.width / 2);
    const y = to.top + to.height / 2 - (from.top + from.height / 2);
    setFlight({ transform: `translate(${x}px, ${y}px) scale(${scale})` });
  }, [stage]);

  const keyhole = stage === "key" || stage === "stars" || stage === "hold";
  return <div ref={root} className="core-boot" data-stage={stage} data-wake={wake || undefined} role="img" aria-label={label ?? "Core"}>
    {stage !== "hold" && <WarpField mode={reduced ? "rest" : "in"} duration={1500} crimson={14} originY={.5} />}
    <div ref={mark} className="core-boot-mark" style={flight}>
      {stage !== "stars" && stage !== "hold" && <CoreOrb mood={keyhole ? "boot" : "rest"} form={keyhole ? "keyhole" : "orb"} box="full"
        className="core-boot-orb" still={reduced} />}
    </div>
  </div>;
}
