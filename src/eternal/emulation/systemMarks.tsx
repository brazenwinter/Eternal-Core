// Core 3.3.0 (board T25Systems, signed off 24 Dec 2026): the marks Core drew for the four systems Aster 1.2 brought, Sega CD,
// FinalBurn Neo, MS-DOS and ScummVM. "All original drawings, so no maker's logo or character is copied." Used as the tab's
// badge (components/EmulationConsoleMark.tsx), on each tile with its short name, and large at the top of the system's page.
import type { ReactNode } from "react";
import { tileName } from "./consoleShort";
import "./system-marks.css";

const MARKS: Record<string, ReactNode> = {
  "sega-cd": <>
    <circle cx="50" cy="50" r="42" fill="#2F7BFF" />
    <circle cx="50" cy="50" r="34" fill="none" stroke="#cfe0ff" strokeWidth="2.5" strokeDasharray="58 48" />
    <circle cx="50" cy="50" r="26" fill="none" stroke="#cfe0ff" strokeWidth="2.5" strokeDasharray="36 46" strokeDashoffset="20" />
    <circle cx="50" cy="50" r="15" fill="#050507" stroke="#fff" strokeWidth="3" />
    <circle cx="50" cy="50" r="5" fill="#fff" />
  </>,
  fbneo: <>
    <rect x="14" y="62" width="72" height="26" rx="8" fill="#7a3a14" />
    <rect x="46" y="38" width="8" height="28" fill="#d8d8dc" />
    <path d="M50 8c4 9 16 13 16 25a16 16 0 0 1-32 0c0-7 4-10 6-15 2 4 4 5 6 5 0-6 1-11 4-15z" fill="#FF8A3C" />
    <circle cx="68" cy="75" r="5" fill="#fff" /><circle cx="80" cy="75" r="3.5" fill="#fff" opacity=".7" /><circle cx="30" cy="75" r="4" fill="#050507" opacity=".5" />
  </>,
  dos: <>
    <rect x="10" y="14" width="80" height="60" rx="9" fill="#c9b48f" />
    <rect x="19" y="23" width="62" height="42" rx="5" fill="#07090a" />
    <path d="M28 36l8 7-8 7" fill="none" stroke="#FF8A3C" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="42" y="48" width="16" height="5" rx="1" fill="#FF8A3C" /><rect x="30" y="80" width="40" height="8" rx="4" fill="#c9b48f" />
  </>,
  scummvm: <>
    <path d="M14 16h50a10 10 0 0 1 10 10v24a10 10 0 0 1-10 10H40L24 74V60H14a4 4 0 0 1-4-4V20a4 4 0 0 1 4-4z" fill="#FF8A3C" />
    <path d="M24 32h38M24 44h24" fill="none" stroke="#1a0d02" strokeWidth="5" strokeLinecap="round" />
    <path d="M58 50l32 17-14 4-6 15z" fill="#fff" stroke="#050507" strokeWidth="3" strokeLinejoin="round" />
  </>,
};

export const hasSystemMark = (consoleId: string | null | undefined): consoleId is string => !!consoleId && Object.hasOwn(MARKS, consoleId);

export function SystemMark({ consoleId, className, label }: { consoleId: string; className?: string; label?: string }) {
  return <svg viewBox="0 0 100 100" className={className} data-console-mark={consoleId} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    {MARKS[consoleId]}</svg>;
}

/** The badge at the bottom left of the system's tiles: its mark and short name ("CD"). */
export function SystemTileBadge({ console }: { console: string }) {
  return <span className="core-system-badge" aria-hidden="true"><SystemMark consoleId={console} /><span>{tileName(console)}</span></span>;
}

/** The drawing at the top right of the system's page, over its colour. */
export function SystemBanner({ console, fade }: { console: string; fade: boolean }) {
  return <span className={`core-system-banner${fade ? " is-fade" : ""}`} aria-hidden="true"><SystemMark consoleId={console} /></span>;
}
