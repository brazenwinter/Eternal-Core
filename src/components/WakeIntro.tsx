import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, isTauri } from "../api";
import { introPupil, useHomeIntro } from "../homeIntro";
import { t } from "../i18n";
import { Layer, useInput } from "../input";
import { keepSoundAwake } from "../sound";
import { AsterIntro, INTRO_DURATION, STARTUP_INTRO_VARIANT } from "./AsterIntro";
import { diveIntoEye } from "./HomeIntro";
import "./startup-welcome.css";

/** Seconds with Aster in front after which the cover leaves by itself: a sleep Windows gave up, a wake never
 *  reported. Counted one by one: a single timer would run out during the sleep and show the page first. */
const COVER_SECONDS = 15;

/**
 * Aster's opening once more when the PC wakes with Aster in front (system.rs, «aster:wake-intro»). The same
 * surface and animation as at startup, over the page as it was: nothing is loaded or reset. Any press but Home ends it.
 */
export function WakeIntro({ theme, blocked }: { theme: string; blocked: boolean }) {
  const [phase, setPhase] = useState<"off" | "covered" | "playing" | "diving" | "leaving">("off");
  const surface = useRef<HTMLDivElement>(null);
  const held = useRef(blocked);
  held.current = blocked;
  const shown = useRef(phase);
  shown.current = phase;
  const seen = useRef(0);
  // A new surface each time: the dive leaves its colour and its circle on the one it played on.
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (!isTauri) return;
    const listening = import("@tauri-apps/api/event").then(({ listen }) => listen<string>("aster:wake-intro", ({ payload }) => {
      // Another window of Aster's is the one in front (the Control Center over a game), or the page is busy.
      const here = !held.current && document.hasFocus();
      const now = shown.current;
      if (payload === "cover" && (here || now === "covered")) {
        seen.current = 0;
        // Taken now, the speakers are ready for the first note.
        keepSoundAwake();
        // Also over an opening still playing: a second sleep in a row left it half played and woke up on the Home.
        if (now !== "covered") {
          api.log("info", `opening after the wake: covered, before=${now}`);
          setRun((n) => n + 1);
          setPhase("covered");
        }
      } else if (payload === "play" && (here || now === "covered") && now !== "playing" && now !== "diving") {
        if (now !== "covered") setRun((n) => n + 1);
        setPhase("playing");
      } else if (payload === "off") setPhase((before) => before === "off" ? before : "leaving");
    }));
    return () => { void listening.then((off) => off()); };
  }, []);
  useEffect(() => { if (blocked) setPhase("off"); }, [blocked]);
  // As at startup, no music and no screensaver under it.
  const holding = phase !== "off" && phase !== "leaving";
  useLayoutEffect(() => {
    useHomeIntro.setState({ waking: holding });
    return () => useHomeIntro.setState({ waking: false });
  }, [holding]);
  // When it was really drawn and when it left: a television may show its picture only later.
  const onScreen = phase === "playing" || phase === "diving";
  useEffect(() => {
    if (!onScreen) return;
    const started = performance.now();
    let frame = 0, frames = 0, last = 0, worst = 0;
    const tick = (now: number) => {
      if (frames++) worst = Math.max(worst, now - last);
      else api.log("info", `opening after the wake: started first_frame_ms=${Math.round(performance.now() - started)} hidden=${document.hidden} focus=${document.hasFocus()}`);
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      api.log("info", `opening after the wake: ended after_ms=${Math.round(performance.now() - started)} next=${shown.current} frames=${frames} worst_ms=${Math.round(worst)}`);
    };
  }, [onScreen]);
  useEffect(() => {
    if (phase === "off" || phase === "diving") return;
    if (phase === "covered") {
      const count = window.setInterval(() => {
        if (document.hasFocus() && ++seen.current >= COVER_SECONDS) setPhase("leaving");
      }, 1000);
      return () => window.clearInterval(count);
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [after, next] = phase === "playing" ? [reduced ? 650 : INTRO_DURATION + 500, reduced ? "leaving" : "diving"] as const
      : [reduced ? 0 : 720, "off"] as const;
    const timer = window.setTimeout(() => setPhase(next), after);
    return () => window.clearTimeout(timer);
  }, [phase]);
  useLayoutEffect(() => {
    if (phase !== "diving") return;
    const leave = () => setPhase("leaving");
    const element = surface.current;
    const pupil = introPupil(element?.querySelector(".aster-eye-pupil") ?? null);
    if (!element || !pupil) return leave();
    return diveIntoEye(element.querySelector(".startup-welcome-message"), element.querySelector(".home-intro-veil"), pupil, leave);
  }, [phase]);
  useInput((_, repeat) => {
    if (!repeat && phase === "playing") setPhase("leaving");
    return "silent";
  }, Layer.update + 5, holding);
  if (phase === "off") return null;
  return <div key={run} ref={surface} className={`startup-welcome is-${theme}`} data-leaving={phase === "leaving" || undefined}>
    {phase !== "covered" && <div className="startup-welcome-message" role="status">
      <AsterIntro variant={STARTUP_INTRO_VARIANT} label={t("Welcome to Aster")} diving={phase === "diving"} />
    </div>}
    <div className="home-intro-veil" aria-hidden="true" />
  </div>;
}
