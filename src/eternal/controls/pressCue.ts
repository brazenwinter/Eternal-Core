// Core 3.0.0 (the quality bar's input timing, G-motion.md: "Buttons with a hold start moving on press; reaching the hold
// upgrades or cancels the move", target 50 ms from press to first movement): a press shows movement at once. The button's
// footer hint and the shell mark it opens (Orbit's L3, Activities' R3, the top bar's mark for Home) answer as the button goes
// down, through html[data-core-press] (press-cue.css); a held button's ring then takes over. Transform and opacity only.

let timer = 0;
/** Marks `button` as just pressed for `ms` (another press replaces it). */
export function pressCue(button: string, ms = 420) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.corePress = button;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => { if (root.dataset.corePress === button) delete root.dataset.corePress; }, ms);
}
