import { syncNativePadIdentity } from "../nativePadIdentity";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { motion, useReducedMotion } from "motion/react";
import { languageReady, loadLanguage, setLanguage } from "../i18n";
import { dispatch, Layer, setPadHaptics, useInput, type Action, type PadPhase } from "../input";
import { DEFAULT_SOUND_VOLUME, setSoundEnabled, setSoundVolume, warmUpSound, wakeSound } from "../sound";
import { ScopedHintBar, type Hint } from "./Hints";
import { keyboardHints, useKeyboard } from "./Keyboard";
import "./external-keyboard.css";

type Session = { token: number; language?: string; theme?: string; accent?: string; top?: boolean;
  sounds?: boolean; interfaceSoundsVolume?: number | null; padHaptics?: boolean;
  /** Core 3.4.0 (M34Motion3): over a game, with hold Home + Y. */ game?: boolean };
type KeyboardInput = Action | { action: Action; repeat?: boolean; phase?: PadPhase | "start" | "end" };

function KeyboardOverlay({ session, onClose }: { session: Session; onClose: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const reduced = useReducedMotion();
  const closing = useRef(false);
  const writes = useRef(Promise.resolve<unknown>(undefined));
  const send = (action: "text" | "backspace" | "left" | "right" | "paste", text?: string) => {
    if (closing.current) return;
    writes.current = writes.current.then(() => invoke("external_keyboard_key", { token: session.token, action, text })).catch(() => {});
  };
  // Core 3.4.0 (board M34Motion3): over a game the keyboard rises from below and, when done, leaves downwards before the
  // window goes (the words are already in the game, typed as he went).
  const [leaving, setLeaving] = useState(false);
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    const finish = () => void writes.current.then(() => invoke("external_keyboard_close", { token: session.token })).catch(() => {}).finally(onClose);
    if (session.game && !reduced) { setLeaving(true); window.setTimeout(finish, 300); } else finish();
  };
  const keyboard = useKeyboard({
    field, value: "", onChange: () => {}, onDone: close,
    external: {
      edit: (text, backspace) => send(backspace ? "backspace" : "text", backspace ? undefined : text),
      moveCaret: (forward) => send(forward ? "right" : "left"),
      paste: () => send("paste"),
    },
  });
  // This non-activating WebView receives SDL events directly. Route them through
  // Aster's normal feedback path without starting another gamepad reader.
  useInput((action, repeat, phase) => {
    if (closing.current) return "silent";
    if (phase !== "release" && !keyboard.choosingVariant && (action === "b" || action === "menu")) return close();
    return keyboard.handle(action, repeat, phase);
  }, Layer.modal);
  useEffect(() => {
    let live = true;
    const input = listen<KeyboardInput>("aster-external-keyboard-input", ({ payload }) => {
      if (!live || closing.current) return;
      const { action, repeat, phase } = typeof payload === "string" ? { action: payload } : payload;
      dispatch(action, repeat, "nativePad", phase === "start" ? "press" : phase === "end" ? "release" : phase);
    }, { target: "external-keyboard" });
    return () => { live = false; void input.then((off) => off(), () => {}); };
  }, []);
  const hints: Hint[] = keyboardHints(keyboard.canPaste).map((hint) => hint[0] === "menu" ? ["menu", "Done"] : hint);
  const game = session.game && !session.top;
  return <motion.div className="aster-external-keyboard-panel"
    initial={reduced ? false : game ? { opacity: 0, y: "22vh", scale: .96 } : { opacity: 0, y: session.top ? -14 : 14 }}
    animate={leaving ? { opacity: 0, y: "18.5vh", scale: 1 } : { opacity: 1, y: 0, scale: 1 }}
    transition={reduced ? { duration: 0 } : leaving ? { duration: .3, ease: [.4, 0, 1, 1] } : game ? { duration: .44, ease: [.16, 1, .3, 1] } : { duration: .2 }}>
    {keyboard.view(true)}
    <ScopedHintBar items={[...hints, ["b", "Back"]]} onAction={(action) => dispatch(action)} />
  </motion.div>;
}

export function ExternalKeyboard() {
  useEffect(() => syncNativePadIdentity("external-keyboard"), []);
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    let live = true;
    let latest: Session | null = null;
    const update = (next: Session | null) => {
      if (!live) return;
      latest = next;
      if (next) {
        setPadHaptics(next.padHaptics !== false);
        setSoundEnabled(next.sounds !== false);
        setSoundVolume(next.interfaceSoundsVolume ?? DEFAULT_SOUND_VOLUME);
        if (next.sounds !== false && next.interfaceSoundsVolume !== 0) { wakeSound(); warmUpSound(); }
      } else setSoundEnabled(false);
      // The strings come first, or the keyboard would open in English for a moment.
      const show = () => {
        if (!live || latest !== next) return;
        if (next) setLanguage(next.language ?? "");
        setSession(next);
      };
      if (!next || languageReady(next.language ?? "")) show(); else void loadLanguage(next.language).then(show);
    };
    const event = listen<Session | null>("aster-external-keyboard-session", ({ payload }) => update(payload), { target: "external-keyboard" });
    void event.then(() => invoke<Session | null>("external_keyboard_session")).then(update, () => {});
    return () => { live = false; void event.then((off) => off(), () => {}); };
  }, []);
  const accent = session?.accent && /^#[0-9a-f]{6}$/i.test(session.accent) ? session.accent : undefined;
  return session && <div className={`app aster-external-keyboard aster-${session.theme === "light" ? "light" : "dark"}`}
    data-edge={session.top ? "top" : "bottom"}
    style={accent ? { "--accent": accent } as CSSProperties : undefined}>
    <KeyboardOverlay key={session.token} session={session} onClose={() => setSession((current) => current?.token === session.token ? null : current)} />
  </div>;
}
