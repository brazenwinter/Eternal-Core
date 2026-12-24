// Core 3.2.0 (board M32Speak, signed off 24 Dec, "Lock in and build"): Speak instead of type. One new key on Core's
// keyboard, by Space, in Jarvis's cyan because he does the listening. A key, not a button: Y is Space and X is Delete there.
// - At rest: the mic and "Speak". A starts dictation into the field at the cursor.
// - While he talks: the key fills cyan with his level; the words appear as he says them (Windows' service as he speaks, Core's
//   own ears at each pause) and the page's results follow, since it's ordinary text. "Listening on the DualSense" under the
//   keyboard; it stops when he stops talking, and A stops it sooner. X still deletes, Y still adds a space.
// - Muted: the key says so, and how to unmute.
// - Never on a password, a code or a sign-in (speakRules.ts): Space takes its place.
// What he says isn't kept or logged: it goes into the field and nowhere else. Log: `[core:voice] Speak key: …` (events only).
import { useEffect, useRef, useState, type RefObject } from "react";
import { api, isTauri } from "../../api";
import { t } from "../../i18n";
import { fillStyle } from "../look/motion";
import { useVoice } from "../search/voice";
import { shortcutTable } from "../controls/shortcuts";
import { useMic } from "../system/mic";
import { cancelNow, listenOnce, stopNow } from "./listen";
import { levelBars, mutedHint, shortMicName } from "./panelRules";
import { insertAt, speakAllowed, withSpeakKey, withWords, type ActionKey, type FieldFacts, type Insert } from "./speakRules";
import "./speak-key.css";

export { withSpeakKey };
export type { ActionKey };

type TextField = HTMLInputElement | HTMLTextAreaElement;
const log = (line: string) => { try { api.log("info", `[core:voice] Speak key: ${line}`); } catch { /* outside the app */ } };

/** What the rules need to know about a field (its own attributes and the dialog around it). */
export function factsOf(field: TextField | null): FieldFacts | null {
  if (!field) return null;
  const dialog = field.closest("[role=\"dialog\"], .keyflow-card, .prompt");
  const heading = dialog?.querySelector("h1, h2, .keyflow-title, .prompt-title")?.textContent ?? "";
  const hint = dialog?.querySelector(".keyflow-intro, .prompt-hint, p")?.textContent ?? "";
  return {
    type: field.getAttribute("type"), autocomplete: field.getAttribute("autocomplete"), inputMode: field.getAttribute("inputmode"),
    name: field.getAttribute("name"), id: field.id, placeholder: field.getAttribute("placeholder"), label: field.getAttribute("aria-label"),
    around: `${dialog?.getAttribute("aria-label") ?? ""} ${heading} ${hint}`.slice(0, 600), secret: field.hasAttribute("data-core-secret"),
  };
}

/** Only one keyboard dictates at a time. */
let owner: symbol | null = null;

/**
 * The Speak key for one keyboard. `external`: the keyboard types into something else (no key there). Returns whether it shows,
 * whether it's listening, and what A on it (or A while it listens) does.
 */
export function useSpeakKey({ field, value, onChange, maxLength, external }: {
  field: RefObject<TextField | null>; value: string; onChange: (value: string) => void; maxLength?: number; external: boolean;
}) {
  const me = useRef(Symbol("speak-key"));
  const listening = useVoice((state) => state.listening);
  const muted = useMic((state) => state.muted);
  const [live, setLive] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  // The field is there only after the first paint: one more look then.
  const [, look] = useState(0);
  useEffect(() => { look(1); }, []);
  const facts = factsOf(field.current);
  const shown = isTauri && !external && (facts ? speakAllowed(facts) : false);
  // A keyboard that closes while it listens throws the words away.
  useEffect(() => () => { if (owner === me.current) { owner = null; cancelNow(); } }, []);
  useEffect(() => { if (!note) return; const timer = window.setTimeout(() => setNote(null), 6000); return () => window.clearTimeout(timer); }, [note]);
  // Moving to a password field mid-dictation stops it at once.
  useEffect(() => { if (live && !shown) { owner = null; cancelNow(); setLive(false); log("stopped: the field is a password or a sign-in"); } }, [live, shown]);

  const start = () => {
    if (!shown || live || listening) return;
    if (muted) { setNote(t("You're muted. {hint}.", { hint: t(mutedHint(shortcutTable())) })); log("muted: said so, the mic stayed shut"); return; }
    const input = field.current;
    const insert: Insert = insertAt(valueRef.current, input?.selectionStart ?? null);
    owner = me.current;
    setLive(true);
    setNote(null);
    log("listening");
    const put = (words: string) => {
      if (owner !== me.current) return;
      const next = withWords(insert, words, maxLength);
      changeRef.current(next.value);
      window.requestAnimationFrame(() => { try { field.current?.setSelectionRange(next.caret, next.caret); } catch { /* not a text field now */ } });
    };
    void listenOnce({ source: "key", auto: "dictate", onWords: put }).then((heard) => {
      if (owner !== me.current) return;
      owner = null;
      setLive(false);
      if (heard.text) { put(heard.text); log("words in the field"); return; }
      log(`ended without words (${heard.reason ?? "silence"})`);
      if (heard.reason === "muted") setNote(t("You're muted. {hint}.", { hint: t(mutedHint(shortcutTable())) }));
      else if (heard.reason && heard.reason !== "cancelled" && heard.reason !== "silence") setNote(t("I couldn't hear you just now."));
    });
  };
  /** A while it listens: stop now and keep the words. */
  const stop = () => { if (live) { log("stopped with A"); stopNow(); } };
  return { shown, live, muted, note, start, stop };
}

/** The key's face: the mic and "Speak" at rest, "Muted" while muted, his level while it listens. */
export function SpeakKeyFace({ live, muted }: { live: boolean; muted: boolean }) {
  if (live) return <SpeakBars />;
  return <span className="core-speak-face">
    {muted ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 10V6a3 3 0 0 0-5.8-1.1M6 11a6 6 0 0 0 9.9 4.5M18 11a6 6 0 0 1-.4 2.1M12 17v4M4 4l16 16" /></svg>
      : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4" /></svg>}
    <span>{muted ? t("Muted") : t("Speak")}</span>
  </span>;
}

/** Thirteen bars that move only with his voice. */
function SpeakBars() {
  const level = useVoice((state) => state.level);
  const history = useRef<number[]>([]);
  const [, redraw] = useState(0);
  useEffect(() => { history.current = [...history.current, level].slice(-13); redraw((n) => n + 1); }, [level]);
  const bars = levelBars(history.current).slice(-13);
  while (bars.length < 13) bars.unshift(0);
  return <span className="core-speak-bars" aria-label={t("Listening")}>{bars.map((value, index) => <i key={index} style={fillStyle(0.14 + 0.86 * value)} />)}</span>;
}

/** Under the keyboard while it listens ("Listening on the DualSense"), or why it can't. */
export function SpeakLine({ live, note }: { live: boolean; note: string | null }) {
  const mic = useVoice((state) => state.mic);
  const device = useMic((state) => state.device);
  if (!live && !note) return null;
  return <div className="core-speak-line" role="status" aria-live="polite">
    {live ? <>
      <span className="core-speak-line-main">{t("Listening on the {mic}", { mic: shortMicName(mic ?? device).replace(/ mic$/i, "") })}</span>
      <span className="core-speak-line-sub">{t("Stop talking and it stops. A stops it sooner.")}</span>
    </> : <span className="core-speak-line-sub">{note}</span>}
  </div>;
}
