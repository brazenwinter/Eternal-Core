// Core 3.0.0: the stick shortcuts' dial over the game (boards ScStick, ScLeft), drawn in its own see-through window in the
// bottom right of the game's screen (index.html?overlay=core-ingame, src-tauri/src/eternal/ingame/dial.rs). It only draws
// what Core's main window sends (actions.ts works it out); it never takes input and never saves anything.
import { useEffect, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import type { DialCell, DialIcon, DialState, Dir } from "./dialModel";
import "./dial.css";

const ICONS: Record<DialIcon, ReactNode> = {
  save: <><path d="M5 4h11l3 3v13H5z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></>,
  load: <path d="M12 4v10M8 10.5l4 4 4-4M5 19h14" />,
  ff: <path d="M4 6.5v11l7.5-5.5zM12.5 6.5v11L20 12z" />,
  rewind: <path d="M20 6.5v11L12.5 12zM11.5 6.5v11L4 12z" />,
  clip: <><rect x="3" y="6" width="12" height="12" rx="2.5" /><path d="M15 10.5l6-3v9l-6-3" /></>,
  mute: <><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" /><path d="M16 9.5l5 5M21 9.5l-5 5" /></>,
  lossless: <><path d="M5 17l5-5-5-5M12 17l5-5-5-5" /><path d="M20 6v12" /></>,
  fps: <><path d="M4 17a8.5 8.5 0 1 1 16 0" /><path d="M12 15l4-5" /><circle cx="12" cy="15.5" r="1.2" /></>,
};

function Icon({ name, className }: { name: DialIcon; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>;
}

function Cell({ cell, lit, tone }: { cell: DialCell; lit: Dir | null; tone: DialState["tone"] }) {
  const on = lit === cell.dir;
  const blue = on && (tone === "lit" || tone === "done");
  const grey = on && tone === "dim";
  return <div className={`core-dial-cell is-${cell.dir}${on ? " is-on" : ""}${cell.dim && !on ? " is-dim" : ""}`}>
    <span className={`core-dial-disc is-blue${blue ? " is-shown" : ""}`} />
    <span className={`core-dial-disc is-grey${grey ? " is-shown" : ""}`} />
    <Icon name={cell.icon} className="core-dial-icon" />
  </div>;
}

/** The load ring: two halves that turn (transform only), filling in 0.6 s from `since`. */
function Ring({ since }: { since: number }) {
  const delay = `${-Math.max(0, Math.min(600, Date.now() - since))}ms`;
  return <div className="core-dial-ring" style={{ ["--ring-delay" as string]: delay }} aria-hidden="true">
    <span className="core-dial-ring-window is-right"><i /></span>
    <span className="core-dial-ring-window is-left"><i /></span>
  </div>;
}

export function IngameDial() {
  const [state, setState] = useState<DialState | null>(null);
  const [expired, setExpired] = useState(false);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    document.documentElement.classList.add("core-ingame-window");
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    let stop: (() => void) | undefined;
    void (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      stop = await listen<DialState>("core-ingame-dial", ({ payload }) => setState(payload), { target: "core-ingame" });
      // A state may have gone before this page listened.
      const { invoke } = await import("@tauri-apps/api/core");
      const last = await invoke<DialState | null>("plugin:eternal|ingame_dial_state").catch(() => null);
      if (last) setState((now) => now ?? last);
    })();
    return () => stop?.();
  }, []);

  // A result fades out by itself when its two seconds are up, whether or not the main window sends anything more.
  useEffect(() => {
    setExpired(false);
    if (!state?.expires) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, state.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [state]);

  const panel = !!state?.panel && !expired;
  // The panel comes in on the next frame, so it rises into place instead of appearing.
  useEffect(() => {
    if (!panel) { setEntered(false); return; }
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [panel]);

  if (!state) return null;
  const knob = { transform: `translate(calc(${state.knob[0]} * var(--u)), calc(${state.knob[1]} * var(--u)))` };
  return <div className={`core-dial-stage is-${state.stick}`}>
    <div className={`core-dial-panel is-${state.tone}${panel && entered ? " is-on" : ""}`} role="status" aria-live="polite">
      <div className="core-dial-face">
        {state.cells.map((cell) => <Cell key={cell.dir} cell={cell} lit={state.lit} tone={state.tone} />)}
        <span className="core-dial-knob" style={knob} />
        {state.ring !== null && <Ring key={state.ring} since={state.ring} />}
      </div>
      <div key={`${state.title}|${state.sub}`} className={`core-dial-text${state.check ? " has-check" : ""}`}>
        {state.check && <svg className="core-dial-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
        <span className="core-dial-title">{state.title}</span>
        <span className="core-dial-sub">{state.sub}</span>
      </div>
    </div>
    <div className={`core-dial-sign${state.sign && !panel ? " is-on" : ""}`} aria-hidden={!state.sign}>
      <Icon name="ff" className="core-dial-sign-icon" />
      <span>{t("Fast-forward")}</span>
    </div>
  </div>;
}
