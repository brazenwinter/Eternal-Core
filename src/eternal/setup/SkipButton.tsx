// Core 2.3.0 (the controls map): Setup's Skip is a button on the screen, not a hidden Y job. It sits at the bottom right of
// each step that can be skipped; a click or tap skips, and Y stays its shortcut (Setup has no search to give Y to).
import { motion, useReducedMotion } from "motion/react";
import { Glyph } from "../../components/Glyph";
import { t } from "../../i18n";
import "./skip-button.css";
import { SEC } from "../look/motion";

export function SkipButton({ onSkip }: { onSkip: () => void }) {
  const reduced = useReducedMotion();
  return <motion.button type="button" tabIndex={-1} className="core-setup-skip" onClick={onSkip}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : SEC.base }}>
    <Glyph b="y" size={0.85} /><span>{t("Skip this step")}</span>
  </motion.button>;
}
