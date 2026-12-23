// Core 3.0.0: the band's live column on Core Control's page for the new stops: the gyro read live (M3Gyro "GYRO, LIVE"), a
// trackpad with a small picture that follows your thumb (M3Trackpads "RIGHT TRACKPAD, LIVE"), and how long a button with kinds of
// press is held, against when its long press acts (M3Press "RB, LIVE"). So a change can be felt before going back to the game.
import { useEffect, useRef, useState } from "react";
import { isTauri } from "../../../api";
import { t } from "../../../i18n";
import { SDL_INDEX } from "../controls";
import { pressed } from "../live";
import { gyroState, type GyroLive, type LivePadM3, type ProfileM3 } from "./api";
import { heldWords, isStop, LONG_S, pressWaits, stopOf } from "./model";

function GyroLiveCol({ padKey }: { padKey: string }) {
  const [live, setLive] = useState<GyroLive | null>(null);
  useEffect(() => {
    if (!isTauri) return;
    let on = true;
    const read = () => gyroState(padKey).then((state) => { if (on) setLive(state.live); }).catch(() => {});
    read();
    const timer = setInterval(read, 200);
    return () => { on = false; clearInterval(timer); };
  }, [padKey]);
  return <div className="core-ctl-band-col core-m3-live">
    <div className="core-ctl-sec">{t("Gyro, live")}</div>
    {live ? <>
      <div className="core-ctl-row"><span className="core-ctl-m">{t("Turning")}</span><span>{t("{n}° a second", { n: Math.round(live.turning) })}</span></div>
      <div className="core-ctl-row"><span className="core-ctl-m">{t("Up and down")}</span><span>{t("{n}° a second", { n: Math.round(live.upDown) })}</span></div>
      <div className="core-ctl-row"><span className="core-ctl-m">{t("Sitting still")}</span><span className={live.still ? "core-m3-ok" : undefined}>{live.still ? t("Steady") : t("Moving")}</span></div>
    </> : <div className="core-ctl-q">{t("Pick the controller up and tilt it. Its gyro shows here once Core reads it.")}</div>}
  </div>;
}

/** A control's bit in a live pad: `rpad` (the right trackpad's click, model.rs) is SDL's MISC2, the page's `extra`. */
const sdlIndex = (control: string): number | undefined => control === "rpad" ? SDL_INDEX.extra : SDL_INDEX[control];

function PadLiveCol({ pad, stop }: { pad: LivePadM3; stop: string }) {
  const motion = pad.motion;
  const slot = motion && motion.pads >= 2 ? (stop === "trackpad_r" ? 1 : 0) : 0;
  let finger = motion?.touch[slot];
  // The DualSense's halves: the finger on that side.
  if (motion && motion.pads === 1 && (stop === "trackpad_l" || stop === "trackpad_r")) {
    finger = motion.touch.find((f) => f.down && (stop === "trackpad_l" ? f.x < .5 : f.x >= .5));
  }
  // The Steam Controller's right pad clicks as SDL's MISC2 (bit 21, Core Control's `rpad`); `misc2` is its "…" button (26).
  const press = motion && motion.pads >= 2 && stop === "trackpad_r" ? SDL_INDEX.extra : SDL_INDEX.touchpad;
  const down = !!finger?.down;
  const title = stop === "trackpad_l" ? t("Left trackpad, live") : stop === "trackpad_r" ? t("Right trackpad, live") : t("Touchpad, live");
  return <div className="core-ctl-band-col core-m3-live">
    <div className="core-ctl-sec">{title}</div>
    <div className="core-m3-padlive">
      <span className={`core-m3-pad${motion && motion.pads === 1 && stop === "touchpad" ? " is-wide" : ""}`} aria-hidden="true">
        {down && finger && <i style={{ transform: `translate(${(finger.x - .5) * 100}%, ${(finger.y - .5) * 100}%)` }} />}
      </span>
      <div className="core-m3-padlive-rows">
        <div className="core-ctl-row"><span className="core-ctl-m">{t("Your thumb")}</span><span>{down ? t("Touching") : t("Away")}</span></div>
        <div className="core-ctl-row"><span className="core-ctl-m">{t("Pressed")}</span><span>{pressed(pad, press) ? t("Yes") : t("No")}</span></div>
      </div>
    </div>
    {!motion?.pads && <div className="core-ctl-q">{t("Core doesn't read this pad yet. Touch it once.")}</div>}
  </div>;
}

function PressLiveCol({ pad, control, name }: { pad: LivePadM3; control: string; name: string }) {
  const since = useRef<number | null>(null);
  const [held, setHeld] = useState(0);
  const down = pressed(pad, sdlIndex(control) ?? -1);
  useEffect(() => {
    if (!down) { since.current = null; return; }
    since.current ??= performance.now();
    let frame = 0;
    const tick = () => { setHeld((performance.now() - (since.current ?? performance.now())) / 1000); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [down]);
  const shown = down ? held : 0;
  return <div className="core-ctl-band-col core-m3-live">
    <div className="core-ctl-sec">{t("{button}, live", { button: name })}</div>
    <div className="core-ctl-row"><span>{heldWords(shown)}</span><span className="core-ctl-m">{t("Long press at {n} s", { n: LONG_S })}</span></div>
    <span className="core-m3-holdbar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, shown / 0.8)})` }} /><b style={{ left: `${(LONG_S / 0.8) * 100}%` }} /></span>
  </div>;
}

/** The band's live column for what's focused, or nothing for the controls the page already covers. */
export function MotionBand({ control, pad, profile, name }: { control: string; pad: LivePadM3 | undefined; profile: ProfileM3 | null; name: string }) {
  if (!pad) return null;
  if (isStop(control)) {
    const stop = stopOf(control);
    if (stop === "gyro") return <GyroLiveCol padKey={pad.key} />;
    return <PadLiveCol pad={pad} stop={stop} />;
  }
  if (pressWaits(profile?.presses?.[control])) return <PressLiveCol pad={pad} control={control} name={name} />;
  return null;
}
