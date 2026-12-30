import { idleFor, isFastNavigation } from "./input";

/*
 * The accent colour of the interface, from one to the next.
 *
 * Everything on the page takes its colour from `--accent`, so each new shade makes the engine work out the whole page
 * again: 35 ms with a full Spotify Home. A CSS transition did it at every frame for a third of a second, and with the
 * automatic colour, which follows the cover in focus, the page stuttered at every cover. Here the same fade takes eight
 * shades, and it never runs while a direction is held: it waits, and goes on from where it was.
 */
const FADE = 340;
/** cubic-bezier(.22, .61, .36, 1), the curve of the other accent fades, at each eighth of the way. */
const CURVE = [.333, .594, .766, .873, .938, .976, .995, 1];
let shown: string | undefined;
let timer = 0;

/** The player is going through something, or has only just stopped. */
export const playerMoving = () => isFastNavigation() || idleFor() < 320;

/** The colour the page has or is on its way to. */
export const finalAccent = () => shown;

/** `calm`: in the tabs whose colour follows the cover in focus the fade waits for the player to stop. Elsewhere the
 *  colour answers the press (Andrea, 22 Dec: 0.05 s in the Library) and only a held direction holds it. */
export function fadeAccent(next: string, calm: boolean) {
  const root = document.documentElement;
  window.clearTimeout(timer);
  const from = shown && getComputedStyle(root).getPropertyValue("--accent").trim();
  shown = next;
  if (!from || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    root.style.setProperty("--accent", next);
    return;
  }
  let step = 0;
  const paint = () => {
    if (document.hidden) { root.style.setProperty("--accent", next); return; }
    if (calm ? playerMoving() : isFastNavigation()) { timer = window.setTimeout(paint, 60); return; }
    const done = CURVE[step++];
    root.style.setProperty("--accent", done === 1 ? next : `color-mix(in srgb, ${from}, ${next} ${done * 100}%)`);
    if (done < 1) timer = window.setTimeout(paint, FADE / CURVE.length);
  };
  paint();
}
