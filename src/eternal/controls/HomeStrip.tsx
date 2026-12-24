// Core 3.0.0 (his map, ScHome: "After 0.6 s, a reminder. It goes as soon as you press something or let go"): while Home is
// held on its own on Core's screens, a small strip says what the buttons do. Rust decides when (home_keys.rs HomeReader's
// StripShow / StripHide, sent as `core-home` { phase: "strip" }); this only draws it. The D-pad's lights and scenes wait for
// his lights, so the strip names nothing for them. Core 3.1.0: its last line names the shortcut list's press on this pad.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { t } from "../../i18n";
import { useHandPad, useHomeStrip } from "./shortcuts";
import { stripListLine } from "./shortcutRows";
import "./home-strip.css";

export function HomeStrip() {
  const shown = useHomeStrip((state) => state.shown);
  const pad = useHandPad((state) => state.kind);
  const reduced = useReducedMotion();
  return <AnimatePresence>{shown && <motion.div key="strip" className="core-home-strip" role="status"
    initial={reduced ? { opacity: 0 } : { opacity: 0, y: ".5rem" }} animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0 }} transition={{ duration: reduced ? .08 : .16, ease: [0.16, 1, 0.3, 1] }}>
    <span className="core-home-strip-part"><b>{t("Buttons")}</b>{t("Mic, songs, screenshot")}</span>
    <span className="core-home-strip-part"><b>{t("Sticks")}</b>{t("Right: emulators. Left: PC")}</span>
    <span className="core-home-strip-part">{t("Let go for your open windows")}</span>
    {/* Core 3.1.0 (A4, board Tour30Shortcuts): the list is one press away from the reminder. */}
    <span className="core-home-strip-part is-last"><b>{t(stripListLine(pad).split(":")[0])}</b>{t("Every shortcut")}</span>
  </motion.div>}</AnimatePresence>;
}
