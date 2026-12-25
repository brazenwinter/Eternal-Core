// Core's stand-ins for Aster's living «a»: every place that drew the eye (AsterEye), the loaders, the
// searching glass, the listening headphones and the startup piece draws the living Core orb instead.
// Aster's components call these through one-line hooks while Aster mode is off (marks.ts).
import { motion } from "motion/react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { EyeLook, EyeMood } from "../../components/AsterEye";
import { t } from "../../i18n";
import { CoreLetters, CoreMicro, CoreOrb, type CoreMood } from "./CoreOrb";
import { useCoreMarks, useReducedMotionSetting } from "./marks";

/** The eye's moods in the orb's words: waits, finds, says yes or no, rests. */
export function coreMoodOf(mood: EyeMood | undefined, look?: EyeLook): CoreMood {
  switch (mood) {
    case "loading": return "loading";
    case "thinking": return "searching";
    case "happy": case "smile": return "success";
    case "yes": case "surprised": return "confirm";
    case "no": return "error";
    case "sleepy": case "closed": return "empty";
    case "look": return look && Math.abs(look.x) > .45 && Math.abs(look.y) < .5 ? "focus" : "rest";
    default: return "rest";
  }
}

export function CoreEye({ mood, look, wordmark, size, label, className = "" }: {
  mood?: EyeMood; look?: EyeLook; wordmark?: boolean; size?: string; label?: string; className?: string;
  /** The eye's own options (pupil colour, blinks, sounds); the orb has none of them. */
  dot?: string; blinking?: boolean; sounds?: boolean; softLids?: boolean;
}) {
  const coreMood = coreMoodOf(mood, look);
  if (mood === "hidden") return <span className={`aster-eye ${className}`.trim()} aria-hidden="true"
    style={{ "--aster-eye-size": size, display: "inline-block", height: "var(--aster-eye-size, 1em)", aspectRatio: "218 / 204" } as CSSProperties} />;
  if (wordmark) return <span className={`aster-eye is-wordmark core-wordmark ${className}`.trim()} role={label ? "img" : undefined}
    aria-label={label} aria-hidden={label ? undefined : true} style={{ "--core-orb-size": size } as CSSProperties}>
    <CoreOrb mood={coreMood} />
    <CoreLetters />
  </span>;
  // A blink stays the orb: Setup's last screen blinks while the orb is the O of Core's name.
  return <CoreOrb mood={coreMood} form={mood === "closed" ? "orb" : undefined} label={label} className={`aster-eye ${className}`.trim()}
    style={size ? { "--aster-eye-size": size } as CSSProperties : undefined} />;
}

/** AsterLoader's stand-in: the orb in its Loading mood (the light running round the ring); a full page's
 *  loader is the keyhole (1.3.0). */
export function CoreLoader({ variant = "inline", caption, label, decorative = false, size, micro, delay, className = "" }: {
  variant?: "inline" | "block" | "page"; caption?: ReactNode; label?: string; decorative?: boolean; size?: string;
  micro?: boolean; delay?: number; className?: string;
}) {
  const small = micro ?? variant === "inline";
  const style = size || delay != null
    ? { ...(size ? { "--aster-loader-size": size } : {}), ...(delay != null ? { "--aster-loader-delay": `${delay}ms` } : {}) } as CSSProperties : undefined;
  const a11y = decorative ? { "aria-hidden": true as const }
    : { role: "status", "aria-label": caption ? label : label ?? t("Loading…") };
  return <span className={`aster-loader is-${variant}${small ? " is-micro" : ""} ${className}`.trim()} style={style} {...a11y}>
    {small ? <CoreMicro className="aster-loader-eye" />
      : <CoreOrb mood="loading" form={variant === "page" ? "keyhole" : undefined} className="aster-loader-eye" />}
    {caption && <span className="aster-loader-caption">{caption}</span>}
  </span>;
}

function useShownAfter(delay: number) {
  const [shown, setShown] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return;
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [delay]);
  return shown;
}

/** AsterSearching's stand-in: the keyhole's Searching beam. */
export function CoreSearching({ caption, size, delay = 200, className = "" }: {
  caption?: ReactNode; size?: string; delay?: number; className?: string;
}) {
  const shown = useShownAfter(delay);
  if (!shown) return null;
  const style = size ? { "--aster-search-size": size } as CSSProperties : undefined;
  return <motion.span className={`aster-searching core-searching ${className}`.trim()} role="status"
    aria-label={typeof caption === "string" ? caption : t("Searching…")} style={style}
    initial={{ opacity: 0, scale: .9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .96 }} transition={{ duration: .22 }}>
    <CoreOrb mood="searching" form="keyhole" />
    {caption && <span className="aster-searching-caption">{caption}</span>}
  </motion.span>;
}

/** AsterListening's stand-in: the orb keeps time (Music pulse), no headphones. */
export function CoreListening({ size = "6.5rem", delay = 200, label, className = "" }: {
  size?: string; delay?: number; label?: string; className?: string;
}) {
  const shown = useShownAfter(delay);
  if (!shown) return null;
  const style = { "--aster-listening-size": size } as CSSProperties;
  return <motion.div className={`aster-listening core-listening ${className}`.trim()} role="status" aria-label={label ?? t("Loading…")} style={style}
    initial={{ opacity: 0, scale: .94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .97 }} transition={{ duration: .24, ease: "easeOut" }}>
    <CoreOrb mood="music" size="var(--aster-listening-size)" />
  </motion.div>;
}

/**
 * AsterIntro's stand-in at startup: Boot and wake (the keyhole: frame, heart, the beam rebuilt, ring), then CORE
 * comes in beside it, in Aster's own timing (it ends before INTRO_DURATION). Diving into Home: the keyhole draws
 * its stem in and becomes the orb.
 */
export function CoreIntro({ label, diving = false }: { label?: string; diving?: boolean; variant?: string; silent?: boolean }) {
  const reduced = useReducedMotionSetting();
  const ease = [0.22, 0.61, 0.36, 1] as const;
  return <div className="aster-intro core-intro" role="img" aria-label={label ?? "Core"}>
    <CoreOrb mood={diving ? "focus" : "boot"} form={diving ? "orb" : "keyhole"} box="keyhole" className="core-intro-orb" />
    <motion.span className="core-intro-letters" initial={reduced ? false : { opacity: 0, x: "-10%" }} animate={{ opacity: 1, x: "0%" }}
      transition={{ duration: .7, ease, delay: 1.6 }}>
      <CoreLetters />
    </motion.span>
  </div>;
}

/** The update screen (1.3.0): the keyhole, its beam running down the stem while Core updates. Nothing in Aster mode. */
export function CoreUpdateMark() {
  return useCoreMarks() ? <CoreOrb mood="searching" form="keyhole" className="core-update-mark" /> : null;
}
