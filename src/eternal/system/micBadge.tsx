// Core 2.5.0: the mic-off badge over games (index.html?overlay=core-mic, Rust's `core-mic-badge` window in mic.rs) and the
// icon Core's "Mic muted" pill shares. Rust shows the window while muted and hides it after; nothing runs in it. Kept
// apart from MicLayer.tsx so the overlay window loads no settings or stores.
import { useEffect } from "react";
import { t } from "../../i18n";
import "./mic.css";

/** A microphone with a line through it (24 × 24, drawn with the stroke). */
export function MicOffIcon({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3l18 18" />
    <path d="M9 5a3 3 0 0 1 6 0v5a3 3 0 0 1 -.13 .874m-2 2a3 3 0 0 1 -3.87 -2.872v-1" />
    <path d="M5 10a7 7 0 0 0 10.846 5.85m2 -2a6.967 6.967 0 0 0 1.152 -3.85" />
    <path d="M8 21l8 0" /><path d="M12 17l0 4" />
  </svg>;
}

/** The badge itself: since 2.5.0 the board's "Mic muted" sign (VoiceInGame): a red pill with the icon and the words, filling its
 *  small window (160 × 46 at 1080p; Rust places it). Sized from the window, so it reads the same on any screen. */
export function MicBadge() {
  useEffect(() => { document.documentElement.classList.add("core-mic-badge-window"); }, []);
  return <div className="core-mic-badge" role="img" aria-label={t("Mic muted")}><MicOffIcon /><span>{t("Mic muted")}</span></div>;
}
