// Core 3.1.0 (U3, "Lyrics should scroll and show each highlighted word"; board Tour30Music, Lyrics): line-timed lyrics
// that follow the song. The line being sung sits 40% of the way down and is lit; past lines dim, the next ones wait.
// Across the lit line each word lights in turn: an estimate spread over the line's length (lyricsTiming.ts), since no
// free source times each word. Only transform (the list sliding) and opacity (words and lines lighting) move. With
// Reduce Motion or Core's animations off: no sweep (the whole line lights at once) and the list jumps.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { lineAt, sweepAt, wordSpans, type TimedLine } from "./lyricsTiming";
import { useMotionStill } from "../motion/common";

export function TimedLyrics({ lines, position, playing, className = "", source }: {
  lines: TimedLine[];
  /** Seconds into the song, as the player last said. */
  position: number;
  playing: boolean;
  className?: string;
  source?: string | null;
}) {
  const still = useMotionStill();
  // The song's time between the player's updates: where it was, and when.
  // Taken afresh only when the player says something new (this component's own redraws keep the clock running).
  const clock = useRef({ ms: position * 1000, at: performance.now(), playing });
  if (clock.current.ms !== position * 1000 || clock.current.playing !== playing) clock.current = { ms: position * 1000, at: performance.now(), playing };
  const [at, setAt] = useState({ line: lineAt(lines, position * 1000), sweep: 0 });
  useEffect(() => {
    let frame = 0;
    const step = () => {
      const { ms, at: since, playing: on } = clock.current;
      const now = on ? ms + (performance.now() - since) : ms;
      const line = lineAt(lines, now);
      const sweep = still ? 1 : sweepAt(lines[line], now);
      // Redraw only when a word or the line changes (eight steps across a line is plenty for whole words).
      setAt((old) => (old.line === line && Math.abs(old.sweep - sweep) < 0.04 ? old : { line, sweep }));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [lines, still]);

  // The list slides so the lit line sits 40% of the way down.
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const target = list.current?.children[Math.max(0, at.line)] as HTMLElement | undefined;
    const height = box.current?.clientHeight ?? 0;
    if (!target || !height) return;
    setOffset(Math.round(height * 0.4 - target.offsetTop - target.offsetHeight / 2));
  }, [at.line, lines]);

  const spans = useMemo(() => lines.map((line) => wordSpans(line.text)), [lines]);
  return <div ref={box} className={`cm-lyrics ${className}${still ? " is-still" : ""}`} aria-live="off">
    <div ref={list} className="cm-lyrics-list" style={{ transform: `translate3d(0, ${offset}px, 0)` }}>
      {lines.map((line, index) => {
        const state = index < at.line ? "is-past" : index === at.line ? "is-now" : "is-next";
        if (index !== at.line || !line.text) return <p key={index} className={`cm-lyrics-line ${state}`}>{line.text || "\u00a0"}</p>;
        return <p key={index} className={`cm-lyrics-line ${state}`}>
          {spans[index].map((word, w) => <span key={w} className={`cm-lyrics-word${at.sweep >= word.from ? " is-lit" : ""}`}>{word.word}</span>)}
        </p>;
      })}
      {source && <small className="cm-lyrics-source">{source}</small>}
    </div>
  </div>;
}
