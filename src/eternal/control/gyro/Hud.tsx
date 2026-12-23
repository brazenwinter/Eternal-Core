// Core 3.0.0: the small windows over a game (index.html?overlay=core-hud&role=…, Rust's control/hud.rs). Each only draws what Rust
// sends it; nothing runs here (the settings-safety rule for overlay windows).
// - role=jarvis (board M3Jarvis): Jarvis's panel at the top left while Select is held: listening, his answer, home thinking, muted.
// - role=pad (M3Radial, M3Sets): the radial menu at the bottom right, or a set's or a pick's name under the clock.
// Sized from the window (Rust scales it to the screen), so it reads the same at 1080p and 4K.
import { useEffect, useState } from "react";
import { t } from "../../../i18n";
import { core } from "../../coreApi";
import { LineIcon, pickIcon } from "./icons";
import "./hud.css";

type JarvisView = { phase: string; words: string; answer: string; note: string | null; from: string | null };
type PadView = { radial: { picks: [string, string][]; under: number | null } | null; note: string | null };

function useHudState<T>(role: "jarvis" | "pad"): T | null {
  const [view, setView] = useState<T | null>(null);
  useEffect(() => {
    document.documentElement.classList.add("core-hud-window");
    let stop: (() => void) | undefined;
    let live = true;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const label = role === "jarvis" ? "core-hud-jarvis" : "core-hud-pad";
      const off = await listen<T | null>("core-hud", ({ payload }) => setView(payload), { target: label });
      if (!live) { off(); return; }
      stop = off;
      // An event may have gone before this page listened.
      const now = await core<T | null>("control_hud_state", { role }).catch(() => null);
      if (live && now) setView(now);
    });
    return () => { live = false; stop?.(); };
  }, [role]);
  return view;
}

/** Five bars that breathe while he listens (the board's teal wave). */
function Wave() {
  return <span className="core-hud-wave" aria-hidden="true">{[0, 1, 2, 3, 4, 5, 6].map((n) => <i key={n} style={{ animationDelay: `${n * 90}ms` }} />)}</span>;
}

function JarvisPanel() {
  const view = useHudState<JarvisView>("jarvis");
  if (!view || view.phase === "idle") return null;
  const listening = view.phase === "listening";
  const thinking = view.phase === "thinking";
  const muted = view.phase === "muted";
  const small = listening ? t("Listening")
    : muted ? t("Jarvis")
    : view.words ? t("You · “{words}”", { words: view.words })
    : t("Jarvis");
  const main = listening ? (view.words || t("Go ahead, sir.")) : view.answer || (thinking ? t("One moment, sir.") : "");
  return <div className={`core-hud-jarvis is-${view.phase}`} role="status" aria-live="polite">
    <span className={`core-hud-mark${thinking ? " is-thinking" : ""}`} aria-hidden="true"><i /></span>
    <div className="core-hud-lines">
      <span className="core-hud-small">{small}</span>
      <span className="core-hud-main">{main}</span>
      {view.note && <span className="core-hud-note">{view.note}</span>}
    </div>
    {listening && <Wave />}
  </div>;
}

/** The radial menu (M3Radial): up to eight picks round a middle that cancels; the one under the thumb lit. */
function Radial({ picks, under }: { picks: [string, string][]; under: number | null }) {
  const count = Math.max(1, picks.length);
  const step = 360 / count;
  const outer = 190, inner = 72.2, c = 204, gap = 1.2;
  const point = (r: number, deg: number) => [c + r * Math.sin((deg * Math.PI) / 180), c - r * Math.cos((deg * Math.PI) / 180)];
  const sector = (n: number) => {
    const a0 = n * step - step / 2 + gap, a1 = n * step + step / 2 - gap;
    const [x0, y0] = point(outer, a0), [x1, y1] = point(outer, a1), [x2, y2] = point(inner, a1), [x3, y3] = point(inner, a0);
    const large = a1 - a0 > 180 ? 1 : 0;
    return `M${x3} ${y3}L${x0} ${y0}A${outer} ${outer} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${inner} ${inner} 0 ${large} 0 ${x3} ${y3}Z`;
  };
  const name = under == null ? t("Cancel") : picks[under]?.[0] ?? "";
  return <div className="core-hud-radial">
    <div className="core-hud-disc">
      <svg viewBox="0 0 408 408" aria-hidden="true">
        <circle cx={c} cy={c} r={203} className="core-hud-disc-bg" />
        {picks.map((_, n) => <path key={n} d={sector(n)} className={n === under ? "is-on" : undefined} />)}
      </svg>
      {picks.map(([pickName, icon], n) => {
        const [x, y] = point((outer + inner) / 2, n * step);
        return <span key={n} className={`core-hud-pick${n === under ? " is-on" : ""}`} style={{ left: `${(x / 408) * 100}%`, top: `${(y / 408) * 100}%` }} title={pickName}>
          <LineIcon path={pickIcon(icon)[2]} />
        </span>;
      })}
      <span className="core-hud-radial-name">{name}</span>
    </div>
    <span className="core-hud-radial-hint">{under == null ? t("Nothing happens if you let go") : t("Let go to pick")}</span>
  </div>;
}

function PadHud() {
  const view = useHudState<PadView>("pad");
  if (!view) return null;
  if (view.radial) return <Radial picks={view.radial.picks} under={view.radial.under} />;
  if (view.note) return <div className="core-hud-note-pill" role="status">{view.note}</div>;
  return null;
}

export function CoreHud() {
  const role = new URLSearchParams(location.search).get("role");
  return role === "jarvis" ? <JarvisPanel /> : <PadHud />;
}
