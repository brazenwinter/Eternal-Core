// Core 2.0.0 (1.4.0 tour, board T15Library): the download ring. A thin white ring that fills with the download, drawn
// beside its percent on a tile that is downloading: the Library's tiles (game/installMark.tsx) and Home's
// Recently played rail (shared with the shell's Home work, so both draw the same ring). Aster mode keeps Aster's bar.
import type { CSSProperties } from "react";
import "./install.css";

const R = 9;
const C = 2 * Math.PI * R;

/** The ring alone: `percent` 0 to 100; `size` in rem (1.5rem = 24 px at 1080p). Unknown progress spins slowly. */
export function DownloadRing({ percent, size = 1.5, className = "" }: { percent: number | null; size?: number; className?: string }) {
  const known = percent != null && Number.isFinite(percent);
  const shown = known ? Math.max(0, Math.min(100, percent)) : 25;
  return (
    <svg className={`core-dl-ring${known ? "" : " is-unknown"} ${className}`} viewBox="0 0 24 24" aria-hidden="true"
      style={{ width: `${size}rem`, height: `${size}rem` } as CSSProperties}>
      <circle cx="12" cy="12" r={R} fill="none" className="core-dl-ring-track" strokeWidth="3" />
      <circle cx="12" cy="12" r={R} fill="none" className="core-dl-ring-fill" strokeWidth="3" strokeLinecap="round"
        strokeDasharray={C.toFixed(2)} strokeDashoffset={(C * (1 - shown / 100)).toFixed(2)} transform="rotate(-90 12 12)" />
    </svg>
  );
}

/** The ring with its percent, in the glass mark the tiles use ("38%"). 2.1.0 (board T20Library): `label` says the step
 * instead of the percent ("Starting", "Installing", "2nd in line"); `percent` 0 with a label is an empty, still ring. */
export function DownloadMark({ percent, label, className = "", ringSize }: { percent: number | null; label?: string; className?: string; ringSize?: number }) {
  const known = percent != null && Number.isFinite(percent) && (percent > 0 || !!label);
  const text = label ?? (known ? `${Math.round(percent!)}%` : undefined);
  return (
    <span className={`core-dl-mark ${className}`} role="img" aria-label={text}>
      <DownloadRing percent={known ? percent : null} size={ringSize} />
      {text && <span className="core-dl-mark-text">{text}</span>}
    </span>
  );
}
