// Core 1.4.0: the sleep animation (T13Sleep, rebuilt for phones on 20 Dec): the boot run backwards. Home fades,
// the orb comes down from the top bar to the middle and becomes the keyhole, a light runs up the stem into the
// heart, the stars come to rest and dim, "To be continued", then true black, so an OLED never flashes on the way
// down. It plays when Core sleeps the PC (the power button, and anything else that calls playCoreSleep) and holds
// the sleep for at most about 6 s. Skipped while a game or video is in front, in Aster mode, or when switched off
// (Settings › System). Reduce Motion: the keyhole and the words as a still, briefly.
//
// 2.2.0 (board T21Sleep): with a video in picture in picture, it glides to the middle like Warp's, the keyhole comes
// down to sit above it as Warp's logo does and "To be continued" sits under it; the video fades and pauses as the
// screen goes black, and after waking it waits, paused, in its corner (media/pipPlayer.ts's pipSleep / pipWake). When
// the animation doesn't play, the video still pauses.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { t } from "../../i18n";
import { CoreOrb } from "../shell/CoreOrb";
import { BEAM, KEYHOLE_SHIFT } from "../shell/geometry";
import { eternalSettings } from "../settings";
import { animationsHeld, coreMarksOn, reducedMotion, topBarOrbRect, wait } from "./common";
import { WarpField } from "./WarpField";
import { pipActive, pipAspect, pipSleep, pipWake, sleepPipBox } from "../media/pipPlayer";
import "./motion.css";

const SLEEP_MS = 6000;
const STILL_MS = 1600;
const MORPH_AT = 2000;

const useSleep = create<{ run: number; reduced: boolean; pip: number | null }>(() => ({ run: 0, reduced: false, pip: null }));

/** Plays the sleep animation and resolves when the screen is black (or at once when it doesn't play). The black
 *  stays until `endCoreSleep` (after Windows has slept and woken, or if sleep failed). */
export async function playCoreSleep(kind: "sleep" | "shutdown" = "sleep"): Promise<void> {
  const prefs = eternalSettings();
  const plays = coreMarksOn() && prefs.sleepAnimation && !(kind === "shutdown" && !prefs.sleepAnimationShutdown)
    && !animationsHeld() && !document.hidden;
  const reduced = reducedMotion();
  // 2.2.0: a video in picture in picture goes to the middle and fades with the scene, or simply pauses.
  const pip = pipActive() && pipSleep(plays && !reduced);
  if (!plays) return;
  useSleep.setState((state) => ({ run: state.run + 1, reduced, pip: pip && !reduced ? pipAspect() : null }));
  await wait(reduced ? STILL_MS : SLEEP_MS);
  // A last safety: whatever happens next, the black never outstays a minute.
  const run = useSleep.getState().run;
  window.setTimeout(() => { if (useSleep.getState().run === run) endCoreSleep(); }, 60_000);
}

export function endCoreSleep() {
  if (useSleep.getState().run) useSleep.setState({ run: 0, pip: null });
  pipWake(); // 2.2.0: the video waits, paused, in its corner
}

export function CoreSleep() {
  const run = useSleep((state) => state.run);
  const reduced = useSleep((state) => state.reduced);
  const pip = useSleep((state) => state.pip);
  if (!run) return null;
  return createPortal(<SleepScene key={run} reduced={reduced} pip={pip} />, document.body);
}

function SleepScene({ reduced, pip }: { reduced: boolean; pip: number | null }) {
  const mark = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState<string | undefined>();
  const [keyhole, setKeyhole] = useState(reduced);
  // Where the orb starts: the top bar's orb, measured before the first paint.
  useLayoutEffect(() => {
    const node = mark.current;
    const start = topBarOrbRect();
    if (!node || !start || reduced) return;
    const box = node.getBoundingClientRect();
    const x = start.left + start.width / 2 - (box.left + box.width / 2);
    const y = start.top + start.height / 2 - (box.top + box.height / 2);
    setFrom(`translate(${x}px, ${y}px) scale(${start.width / box.width})`);
  }, [reduced]);
  useEffect(() => {
    if (reduced) return;
    const timer = window.setTimeout(() => setKeyhole(true), MORPH_AT);
    return () => window.clearTimeout(timer);
  }, [reduced]);
  const stem = { top: BEAM.top + KEYHOLE_SHIFT, tip: BEAM.tip + KEYHOLE_SHIFT };
  // 2.2.0: the video's box in the middle; the keyhole sits above it and the words under it (motion.css).
  const box = pip ? sleepPipBox(pip) : null;
  const around = box ? { "--core-pip-top": `${box.top}px`, "--core-pip-bottom": `${box.top + box.height}px` } as CSSProperties : undefined;
  return <div className="core-sleep" data-reduced={reduced || undefined} data-pip={box ? "" : undefined} style={around} role="img" aria-label={t("To be continued")}>
    <WarpField mode={reduced ? "rest" : "settle"} duration={4800} crimson={10} originY={.5} className="core-sleep-stars" />
    <div ref={mark} className="core-sleep-mark" style={{ "--core-sleep-from": from ?? "none" } as CSSProperties} data-measured={from ? "" : undefined}>
      <CoreOrb mood="rest" form={keyhole ? "keyhole" : "orb"} box="full" className="core-sleep-orb" still={reduced} />
      {!reduced && <svg className="core-sleep-light" viewBox="0 0 256 256" aria-hidden="true">
        <defs>
          <linearGradient id="core-sleep-trail" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#E0314A" stopOpacity="0" /><stop offset=".3" stopColor="#E0314A" stopOpacity=".45" />
            <stop offset=".7" stopColor="#FF5C77" /><stop offset="1" stopColor="#FFE3E8" />
          </linearGradient>
          <radialGradient id="core-sleep-bead"><stop offset="0" stopColor="#fff" /><stop offset=".35" stopColor="#FFD4DC" />
            <stop offset=".65" stopColor="#FF5C77" stopOpacity=".7" /><stop offset="1" stopColor="#E0314A" stopOpacity="0" /></radialGradient>
          <radialGradient id="core-sleep-glow"><stop offset="0" stopColor="#fff" stopOpacity=".95" /><stop offset=".35" stopColor="#FF5C77" stopOpacity=".8" />
            <stop offset=".65" stopColor="#E0314A" stopOpacity=".3" /><stop offset="1" stopColor="#E0314A" stopOpacity="0" /></radialGradient>
        </defs>
        <rect className="core-sleep-trail" x="124" y={stem.top} width="8" height={stem.tip - stem.top} rx="4" fill="url(#core-sleep-trail)"
          style={{ transformOrigin: `128px ${stem.tip}px` }} />
        <ellipse className="core-sleep-bead" cx="128" cy={stem.tip} rx="9" ry="12" fill="url(#core-sleep-bead)"
          style={{ "--core-sleep-run": `${stem.top - stem.tip}px` } as CSSProperties} />
        <circle className="core-sleep-glow" cx="128" cy={stem.top} r="38" fill="url(#core-sleep-glow)" style={{ transformOrigin: `128px ${stem.top}px` }} />
      </svg>}
    </div>
    <div className="core-sleep-words">
      <div className="core-sleep-tbc">{t("To be continued")}</div>
      <div className="core-sleep-line" />
    </div>
  </div>;
}
