// Core 4.0.0 (boards M40Strip, M40Motion "News in the strip" and "Three messages become one", M40Motion2 "One you can miss"):
// the strip along the monitor's foot and, with nothing open, the full card. The host keeps the order and the times
// (../strip.ts); this only draws. The strip slides up, waits and slides away, beside a game too (it and the gauges are the only
// things that move there); what he reads above it never moves. With Windows' animations off everything fades.
import { useEffect, useState } from "react";
import { STRIP_OUT_MS, type StripEntry } from "../strip.ts";
import "./Strip.css";

function Icon({ kind }: { kind: StripEntry["kind"] }) {
  const path = kind === "achievement" ? "M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.4 5M17 6h3c0 3-1 5-3.4 5M12 14v4M8.5 20h7"
    : kind === "missable" ? "M12 4 2.5 20h19L12 4zM12 10v4.5M12 17.2v.3"
    : kind === "jump" ? "M12 6c-2.5-1.8-5.5-2-8-1.5v13c2.5-.5 5.5-.3 8 1.5 2.5-1.8 5.5-2 8-1.5v-13C17.5 4 14.5 4.2 12 6zM12 6v13"
    : "M4 5h16v11H8l-4 4z";
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

function Face({ face, name }: { face: string | null | undefined; name: string }) {
  return <span className="dock-strip-face">{face ? <img src={face} alt="" /> : name.slice(0, 1)}</span>;
}

/** The strip: one line, 96 px of the monitor's foot (the pages keep that space free). */
export function Strip({ entry }: { entry: StripEntry | null }) {
  // The one that went stays a moment to slide away.
  const [last, setLast] = useState<StripEntry | null>(null);
  useEffect(() => {
    if (entry?.as === "strip") { setLast(entry); return; }
    if (!last) return;
    const timer = window.setTimeout(() => setLast(null), STRIP_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [entry]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = entry?.as === "strip" ? entry : last;
  if (!shown) return null;
  const leaving = shown !== entry;
  const faces = shown.faces?.length ? shown.faces : shown.face ? [shown.face] : [];
  return <div className={`dock-strip is-${shown.kind}${leaving ? " is-leaving" : ""}`} role="status" key={shown.key === "merged:" + shown.kind ? "merged" : shown.key}>
    {shown.kind === "message" ? <span className="dock-strip-faces">
      {(faces.length ? faces : [null]).slice(0, 2).map((face, index) => <span key={index} className={index ? "is-second" : ""}><Face face={face} name={shown.title} /></span>)}
    </span> : <span className="dock-strip-icon"><Icon kind={shown.kind} /></span>}
    <span className="dock-strip-words" key={shown.title}>
      <strong>{shown.title}</strong>{shown.detail && <span>{shown.detail}</span>}
    </span>
  </div>;
}

/** Nothing open, and his News says "As a full card": the card, 10 seconds, then the page comes back. */
export function FullCard({ entry, still }: { entry: StripEntry | null; still: boolean }) {
  if (entry?.as !== "card") return null;
  return <div className={`dock-card${still ? " is-still" : ""}`} role="status">
    <div className="dock-card-box">
      {entry.kind === "message" ? <Face face={entry.face} name={entry.title} /> : <span className="dock-card-icon"><Icon kind={entry.kind} /></span>}
      <div className="dock-card-words">
        <strong>{entry.title}</strong>
        {entry.detail && <span>{entry.detail}</span>}
      </div>
    </div>
  </div>;
}

/** A TV notice the TV can't show itself (trouble.ts), in the strip's place while no news shows. */
export function TroubleLine({ title, line }: { title: string; line: string }) {
  return <div className="dock-strip is-trouble is-steady" role="status">
    <span className="dock-strip-icon"><Icon kind="missable" /></span>
    <span className="dock-strip-words"><strong>{title}</strong><span>{line}</span></span>
  </div>;
}
