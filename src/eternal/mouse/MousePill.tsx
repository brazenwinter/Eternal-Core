// Core 3.3.0 (board T25MouseMode): the mouse and keyboard pill: a mouse (or the controller again), what's on, how to stop.
// Over a program it hangs under the time, which is drawn with it there (no Core clock on screen); on Core's own pages the
// clock is already above it, so NoticeDrop asks for the pill alone. pill.ts says when.
import { usePresence } from "motion/react";
import { useEffect } from "react";
import "./mouse.css";

const MOUSE = <><rect x="6.5" y="3" width="11" height="18" rx="5.5" /><path d="M12 7v3" /></>;
const PAD = <path d="M7.5 7h9a5 5 0 0 1 4.9 4.1l.7 4a2.6 2.6 0 0 1-4.6 2.1L15.8 15H8.2l-1.7 2.2a2.6 2.6 0 0 1-4.6-2.1l.7-4A5 5 0 0 1 7.5 7zM7 11h3M8.5 9.5v3M15.5 11h.01M17.5 11h.01" />;

export function MousePill({ text, mouse, at, line }: { text: string; mouse: boolean; at?: string; line?: string }) {
  // The banner stack keeps it until its fold is over (200 ms, mouse.css); outside one it is simply present.
  const [present, remove] = usePresence();
  useEffect(() => {
    if (present) return;
    const timer = window.setTimeout(remove, 200);
    return () => window.clearTimeout(timer);
  }, [present, remove]);
  // `aster-toast`: the notice stack measures that class to know the pill fits (useNoticeScale.ts); mouse.css undoes its look.
  return <div className={`core-mouse-pill${at ? " aster-toast" : ""}${present ? "" : " is-leaving"}`} role="status">
    {at && <span className="core-mouse-pill-time">{at}</span>}
    <span className="core-mouse-pill-body">
      <svg viewBox="0 0 24 24" aria-hidden="true" className={mouse ? "is-on" : undefined}>{mouse ? MOUSE : PAD}</svg>
      <span className="core-mouse-pill-text">{text}</span>
      {line && <span className="core-mouse-pill-line">{line}</span>}
    </span>
  </div>;
}
