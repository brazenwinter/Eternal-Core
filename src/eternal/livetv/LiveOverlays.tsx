// Core 3.4.0 (boards M34Find, M34Steady): what shows while Core finds a channel that works, when none do, and the one-line
// signs while a channel plays (reconnecting, back to live, moved to another channel, the TV at 100 Hz). Drawn in Core's page
// over the player (the picture shows through where the page is clear).
import { createPortal } from "react-dom";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { playerPriority } from "../../views/CinemaPlayer";
import { meaningOf } from "../controls/map";
import type { Attempt, Steady } from "./liveSession";
import { noneWorkLines } from "./steadyRules";

const host = () => document.querySelector(".app") ?? document.body;

function StateIcon({ attempt }: { attempt: Attempt }) {
  const common = { width: 34, height: 34, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (attempt.state === "skipped") return attempt.reason === "card"
    ? <svg {...common}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M8 12h8" /></svg>
    : <svg {...common}><path d="M6 6l12 12M18 6L6 18" /></svg>;
  if (attempt.state === "checking" || attempt.state === "opening") return <svg {...common} className="core-live-find-signal">
    <circle cx="12" cy="12" r="2.5" /><path d="M7.5 7.5a6.5 6.5 0 0 0 0 9M16.5 7.5a6.5 6.5 0 0 1 0 9M4.5 4.5a10.5 10.5 0 0 0 0 15M19.5 4.5a10.5 10.5 0 0 1 0 15" /></svg>;
  return <span className="core-live-find-dot" />;
}

function line(attempt: Attempt) {
  switch (attempt.state) {
    case "skipped": return attempt.reason === "card" ? t("Only a still card") : t("No picture came");
    case "checking": return t("Sound is here, checking the picture");
    case "opening": return t("Opening it");
    case "next": return t("Next");
    default: return t("After that");
  }
}

/** Trying the game's channels one at a time (A skips this one, X shows them all, B stops). */
export function FindOverlay({ title, attempts, active, onSkip, onAll, onStop }: {
  title: string; attempts: Attempt[]; active: boolean; onSkip: () => void; onAll: () => void; onStop: () => void;
}) {
  useInput((action, repeat) => {
    const meaning = meaningOf(action, "tap", "item");
    if (repeat) return "silent";
    if (meaning === "select") { onSkip(); return; }
    if (meaning === "options") { onAll(); return; }
    if (meaning === "back") { onStop(); return; }
    return "silent";
  }, playerPriority + 2, active);
  useHints([["a", t("Skip this one")], ["x", t("All channels")], ["b", t("Stop")]], playerPriority + 2, active);
  // Only a few rows: what was skipped just before, the one being tried, and what comes next.
  const at = attempts.findIndex((entry) => entry.state === "checking" || entry.state === "opening");
  const from = Math.max(0, at - 2);
  const shown = attempts.slice(from, from + 5);
  return createPortal(<div className="core-live-find" role="status" aria-live="polite">
    <h2>{title}</h2>
    <p>{t("Finding a channel that works")}</p>
    <ol>
      {shown.map((entry) => <li key={entry.channel.key} data-state={entry.state}>
        <span className="core-live-find-icon"><StateIcon attempt={entry} /></span>
        <span className="core-live-find-words"><b>{entry.channel.name}</b><small>{line(entry)}</small></span>
        {entry.state === "skipped" && <em>{t("Skipped")}</em>}
        {entry.state === "checking" && <i className="core-live-find-progress" aria-hidden="true"><i /></i>}
      </li>)}
    </ol>
  </div>, host());
}

/** None of them work: it says so and stops there (A tries them again, X shows them all, B goes back to Sports). */
export function NoneWork({ reasons, active, onRetry, onAll, onBack }: {
  reasons: ("none" | "card")[]; active: boolean; onRetry: () => void; onAll: () => void; onBack: () => void;
}) {
  const lines = noneWorkLines(reasons);
  useInput((action, repeat) => {
    const meaning = meaningOf(action, "tap", "item");
    if (repeat) return "silent";
    if (meaning === "select") { onRetry(); return; }
    if (meaning === "options") { onAll(); return; }
    if (meaning === "back") { onBack(); return; }
    return "silent";
  }, Layer.view + 6, active);
  useHints([["a", t("Try them again")], ["x", t("See all {n} channels", { n: reasons.length })], ["b", t("Back to Sports")]], Layer.view + 6, active);
  return <div className="core-live-none" role="alert">
    <h2>{t(lines.title)}</h2>
    {lines.detail && <p>{t(lines.detail)}</p>}
    <div className="core-live-none-buttons">
      <button type="button" tabIndex={-1} className="is-focused" onClick={onRetry}>{t("Try them again")}</button>
      <button type="button" tabIndex={-1} onClick={onAll}>{t("See all {n} channels", { n: reasons.length })}</button>
      <button type="button" tabIndex={-1} onClick={onBack}>{t("Back to Sports")}</button>
    </div>
  </div>;
}

/** The one line Core shows by itself while a channel plays. */
export function SteadyPill({ steady }: { steady: Steady | null }) {
  if (!steady) return null;
  const [title, detail] = steady.kind === "reconnecting" ? [t("Reconnecting"), t("{name} stopped sending", { name: steady.channel })]
    : steady.kind === "back" ? [t("Back to live"), t(steady.missed)]
    : steady.kind === "moved" ? [t("Moved here"), t("{from} kept freezing · Now on {to}", { from: steady.from, to: steady.to })]
    : steady.kind === "hz" ? [t("TV at {hz} Hz", { hz: steady.hz }), t("This channel sends 50 frames a second")]
    : [t("{name} isn’t sending a picture", { name: steady.channel }), t("B goes back")];
  return createPortal(<>
    {steady.kind === "reconnecting" && <div className="core-live-dim" aria-hidden="true" />}
    <div className="core-live-pill" data-kind={steady.kind} role="status" aria-live="polite">
      {steady.kind === "reconnecting" && <span className="core-live-pill-spin" aria-hidden="true" />}
      <b>{title}</b><span>{detail}</span>
    </div>
  </>, host());
}
