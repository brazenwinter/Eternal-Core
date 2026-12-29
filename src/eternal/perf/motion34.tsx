// Core 3.4.0 (boards M34Motion, M34Motion3): two pieces of motion for the perf slice.
//   TickValue: "4K 120 sets itself up. Each step ticks as it's done": a value with a check that pops in, one step after the other.
//   growFromPress: "A page opens inside Core. It grows from what you pressed": a black page grows out of the pressed button
//   while Core's shop window opens on top of it.
// Timings and curves are the drawings' own; transform and opacity only; Reduce Motion fades.
import "./motion34.css";

/** The drawing's spacing between two ticks (420 ms), from the first at 0. */
export const TICK_STEP_MS = 420;

export function TickValue({ text, index, ticking }: { text: string; index: number; ticking: boolean }) {
  if (!ticking) return <>{text}</>;
  return <span className="core-tick" style={{ "--core-tick-delay": `${index * TICK_STEP_MS}ms` } as React.CSSProperties}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" /><path d="M7 12.5l3.2 3.2L17.2 8.6" /></svg>
    <span>{text}</span>
  </span>;
}

/** Grows a black page out of the focused button (or the screen's middle), then lets it go. */
export function growFromPress(hold = 1600) {
  if (typeof document === "undefined") return;
  const from = document.querySelector<HTMLElement>(".is-focused, :focus")?.getBoundingClientRect();
  const w = innerWidth, h = innerHeight;
  const rect = from && from.width > 0 ? from : { left: w * .4, top: h * .4, width: w * .2, height: h * .2 };
  const page = document.createElement("div");
  page.className = "core-grow-page";
  page.setAttribute("aria-hidden", "true");
  // From the button's box to the whole screen: a scale and a move, nothing else.
  page.style.setProperty("--core-grow-x", `${rect.left}px`);
  page.style.setProperty("--core-grow-y", `${rect.top}px`);
  page.style.setProperty("--core-grow-sx", `${Math.max(.02, rect.width / w)}`);
  page.style.setProperty("--core-grow-sy", `${Math.max(.02, rect.height / h)}`);
  document.body.appendChild(page);
  window.setTimeout(() => { page.classList.add("is-leaving"); window.setTimeout(() => page.remove(), 260); }, hold);
}
