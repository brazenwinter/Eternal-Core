import { useSurfaceSuspended } from "../surface";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { language, t } from "../i18n";
import { keyboardRows, keyboardVariants } from "../controllerKeyboardLayout";
import { api } from "../api";
import { useStore } from "../store";
import { sound } from "../sound";
import { Layer, useInputDevice, type Action, type PadPhase, type Result } from "../input";
import type { Hint } from "./Hints";
import { FirstVisitGuide, useFirstVisit, type GuideStep } from "./FirstVisitGuide";
import "./keyboard.css";
import { SpeakKeyFace, SpeakLine, useSpeakKey, withSpeakKey } from "../eternal/voice/SpeakKey"; // Core 3.2.0: the Speak key (M32Speak)

// Tabler paths from our shortcut catalog, without loading the entire picker for typing.
const SHIFT_OFF = ["M9 20v-8h-3.586a1 1 0 0 1 -.707 -1.707l6.586 -6.586a1 1 0 0 1 1.414 0l6.586 6.586a1 1 0 0 1 -.707 1.707h-3.586v8a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1"];
const SHIFT_ON = ["M10.586 3l-6.586 6.586a2 2 0 0 0 -.434 2.18l.068 .145a2 2 0 0 0 1.78 1.089h2.586v7a2 2 0 0 0 2 2h4l.15 -.005a2 2 0 0 0 1.85 -1.995l-.001 -7h2.587a2 2 0 0 0 1.414 -3.414l-6.586 -6.586a2 2 0 0 0 -2.828 0z"];
const SHIFT_LOCK = ["M10.586 3l-6.586 6.586a2 2 0 0 0 -.434 2.18l.068 .145a2 2 0 0 0 1.78 1.089h2.586v5a1 1 0 0 0 1 1h6l.117 -.007a1 1 0 0 0 .883 -.993l-.001 -5h2.587a2 2 0 0 0 1.414 -3.414l-6.586 -6.586a2 2 0 0 0 -2.828 0z","M15 20a1 1 0 0 1 .117 1.993l-.117 .007h-6a1 1 0 0 1 -.117 -1.993l.117 -.007h6z"];

// Tabler: clipboard-text.
const PASTE = ["M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2","M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2z","M9 12h6","M9 16h6"];

const SYMBOLS = [
  ["\\", '"', "<", ">", "`", "€", "£", "§", "¥", "¨"],
  Array.from("/:_?&=%+#@"),
  Array.from("!~*()[]{}|"),
  Array.from("àèéìòù,$;^"),
];

export const KEYBOARD_HINTS: Hint[] = [
  ["a", "Type"], ["y", "Space"], ["x", "Delete"], [["lb", "rb"], "Move cursor"],
  ["lt", "Uppercase"], ["l3", "Caps Lock"], ["rt", "Symbols"], ["menu", "Enter"],
];
// Andrea, 14 Dec: the first time the keyboard opens, a guide says how to reach accented and special letters.
const KEYBOARD_GUIDE: readonly GuideStep[] = [{
  target: "keyboard-variants", above: true,
  title: "Accented and special letters",
  text: "To see a letter’s accented or special forms, hold it down on the keyboard.",
}];
const TYPING_HINTS: Hint[] = [
  ["y", "Space", undefined, undefined, ["Space"]], ["x", "Delete", undefined, undefined, ["Backspace"]],
  [["lb", "rb"], "Move cursor", undefined, undefined, ["←", "→"]], ["menu", "Enter"],
];

const PASTE_HINTS: Hint[] = [...KEYBOARD_HINTS.slice(0, -1), ["r3", "Paste"], KEYBOARD_HINTS[KEYBOARD_HINTS.length - 1]];
export const keyboardHints = (paste: boolean) => paste ? PASTE_HINTS : KEYBOARD_HINTS;

export function useKeyboardHints(multiline = false, paste = false) {
  const items = useInputDevice() === "keys" ? TYPING_HINTS : keyboardHints(paste);
  return multiline ? items.map((hint): Hint => hint[0] === "menu" ? ["menu", "Done"] : hint) : items;
}

const ACTION_KEYS = [
  { id: "shift", label: "Uppercase", width: 2 },
  { id: "symbols", label: "Symbols", width: 1 },
  { id: "space", label: "Space", width: 3 },
  { id: "back", label: "Delete", width: 2 },
  { id: "done", label: "Enter", width: 2 },
] as const;
const MULTILINE_KEYS = [
  ACTION_KEYS[0], ACTION_KEYS[1], { ...ACTION_KEYS[2], width: 2 }, ACTION_KEYS[3],
  { id: "newline", label: "New line", width: 1 }, { ...ACTION_KEYS[4], label: "Done" },
] as const;
// Andrea, 28 Dec: with some text copied, Uppercase gives half of its place to Paste. The other keys stay where they are.
const PASTE_KEY = { id: "paste", label: "Paste", width: 1 } as const;
const withPaste = <T extends { width: number }>([shift, symbols, ...rest]: readonly T[]) => [{ ...shift, width: 1 }, symbols, PASTE_KEY, ...rest];
type Special = (typeof MULTILINE_KEYS)[number]["id"] | "speak" | "paste"; // Core 3.2.0: speak
type ActionKey = { readonly id: Special; readonly label: string; readonly width: number };
type TextField = HTMLInputElement | HTMLTextAreaElement;
type VariantKey = { row: number; col: number; keys: string[] };
// LT is here for its release: held, it types capitals; let go, the keyboard is lowercase again.
export const repeatKeyboardButton = (action: Action) => action === "a" || action === "x" || action === "lb" || action === "rb" || action === "lt";
const actionColumns = (actions: readonly { width: number }[]) => actions.flatMap((key, index) => Array<number>(key.width).fill(index));
const BOTTOM_ROWS = [ACTION_KEYS, MULTILINE_KEYS].map((row) => {
  const plain: readonly ActionKey[] = row, paste: readonly ActionKey[] = withPaste<ActionKey>(row);
  return { plain: { actions: plain, columns: actionColumns(plain) }, paste: { actions: paste, columns: actionColumns(paste) } };
});

/** Whether some text is copied, while a keyboard is on screen. */
function useCopiedText(suspended: boolean) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (suspended) return;
    let live = true;
    const look = () => void api.clipboardHasText().then((has) => { if (live) setCopied(has); }, () => {});
    look();
    const timer = window.setInterval(look, 1000);
    return () => { live = false; window.clearInterval(timer); };
  }, [suspended]);
  return copied;
}
const previousCharacter = (value: string, position: number) => Array.from(value.slice(0, position)).at(-1)?.length ?? 0;
const nextCharacter = (value: string, position: number) => Array.from(value.slice(position))[0]?.length ?? 0;

export function focusKeyboardField<T extends TextField>(input: T | null) {
  if (!input || input.ownerDocument.activeElement === input) return input;
  const { selectionStart, selectionEnd, selectionDirection } = input;
  input.focus({ preventScroll: true });
  if (selectionStart !== null && selectionEnd !== null) {
    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? "none");
  }
  return input;
}

export function useKeyboard({
  field, value, onChange, onDone, onTyping, onExitUp, maxLength, multiline = false, external, page = document,
}: {
  field: RefObject<TextField | null>;
  value: string;
  onChange: (value: string) => void;
  onDone: () => void;
  onTyping?: () => void;
  onExitUp?: () => boolean;
  maxLength?: number;
  multiline?: boolean;
  external?: { edit: (text: string, backspace: boolean) => void; moveCaret: (forward: boolean) => Result; paste: () => void };
  page?: Document;
}) {
  const [row, setRow] = useState(1);
  const [col, setCol] = useState(0);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const upper = shiftHeld || capsLock;
  const [symbols, setSymbols] = useState(false);
  const [picker, setPicker] = useState<VariantKey | null>(null);
  const [variantIndex, setVariantIndex] = useState(0);
  const pending = useRef<VariantKey | null>(null);
  const suspended = useSurfaceSuspended();
  useLayoutEffect(() => {
    if (!suspended) return;
    // The release may belong to another screen. Preserve only sticky modifiers.
    pending.current = null;
    setShiftHeld(false);
    setPicker(null);
  }, [suspended]);
  const caret = useRef<number | null>(null);
  const locale = useStore((state) => state.settings?.language) || language();
  const layout = useStore((state) => state.settings?.aster?.keyboardLayout);
  const keys = symbols ? SYMBOLS : keyboardRows(locale, layout);
  const bottom = row === keys.length;
  const canPaste = useCopiedText(suspended);
  const bottomRow = BOTTOM_ROWS[multiline ? 1 : 0][canPaste ? "paste" : "plain"];
  // Core 3.2.0 (M32Speak): the Speak key by Space, never on a password or sign-in field (src/eternal/voice/SpeakKey.tsx).
  const speak = useSpeakKey({ field, value, onChange, maxLength, external: !!external });
  const actions = withSpeakKey<{ id: string; label: string; width: number }>(bottomRow.actions, speak.shown);
  const columns = speak.shown ? actionColumns(actions) : bottomRow.columns;
  // The selection stays on its key when Paste comes or goes.
  const [pasteShown, setPasteShown] = useState(canPaste);
  if (pasteShown !== canPaste) {
    setPasteShown(canPaste);
    if (bottom && col < 3) setCol(canPaste ? (col === 2 ? 1 : 0) : col === 0 ? 0 : 2);
  }
  const centerColumn = (index: number) => columns.indexOf(index) + Math.floor((actions[index].width - 1) / 2);

  useLayoutEffect(() => {
    if (caret.current == null) return;
    field.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [field, value]);

  const edit = (text: string, backspace = false) => {
    if (external) {
      external.edit(text, backspace);
      if (backspace) sound.erase();
      return;
    }
    const input = focusKeyboardField(field.current);
    const start = input?.selectionStart ?? value.length;
    const end = input?.selectionEnd ?? start;
    const from = backspace && start === end ? start - previousCharacter(value, start) : start;
    if (!backspace && maxLength != null && value.length - (end - from) + text.length > maxLength) return;
    onTyping?.();
    const next = value.slice(0, from) + text + value.slice(end);
    const position = from + text.length;
    if (next === value) {
      input?.setSelectionRange(position, position);
      return;
    }
    caret.current = position;
    onChange(next);
    if (backspace) sound.erase();
  };

  const latestEdit = useRef(edit);
  latestEdit.current = edit;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const paste = () => {
    if (external) return external.paste();
    void api.readClipboard().then((copied) => {
      if (!mounted.current) return;
      const lines = copied.replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "");
      let text = multiline ? lines : lines.replace(/\s*\n\s*/g, " ");
      const input = field.current;
      if (maxLength != null && input) {
        const room = maxLength - input.value.length + (input.selectionEnd ?? 0) - (input.selectionStart ?? 0);
        // Never half of a character made of two.
        text = text.slice(0, Math.max(0, room)).replace(/[\uD800-\uDBFF]$/, "");
      }
      if (text) latestEdit.current(text);
    }, () => {});
  };

  const moveCaret = (forward: boolean): Result => {
    if (external) {
      const result = external.moveCaret(forward);
      if (result !== "edge") sound.caret();
      return "silent";
    }
    const input = focusKeyboardField(field.current);
    if (!input) return "edge";
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? start;
    const position = start !== end ? (forward ? end : start)
      : forward ? end + nextCharacter(value, end) : start - previousCharacter(value, start);
    input.setSelectionRange(position, position);
    if (start !== end || start !== position) sound.caret();
    return "silent";
  };

  // Andrea, 14 Dec: LT held is a temporary uppercase; the key pressed dips for a moment.
  const guide = useFirstVisit("keyboard");
  // Holding a key for its other forms works with the controller only: the guide is for a keyboard opened with
  // one, and leaves as soon as the mouse or the physical keyboard is used.
  const device = useInputDevice();
  const [padGuide, setPadGuide] = useState(device === "pad");
  if (padGuide && device !== "pad") setPadGuide(false);
  // Andrea, 14 Dec: the focus glides from key to key instead of jumping: one highlight, moved to the key in focus.
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const board = root.current;
    const cursor = board?.querySelector<HTMLElement>(".osk-cursor");
    if (!board || !cursor) return;
    const key = board.querySelector<HTMLElement>(".osk-key.is-focused");
    if (!key) { delete board.dataset.cursor; return; }
    const frame = board.getBoundingClientRect(), box = key.getBoundingClientRect();
    const zoom = board.offsetWidth ? frame.width / board.offsetWidth : 1;
    // Andrea, 14 Dec: between keys of different sizes (a letter and «Invio») the highlight changes shape while
    // it travels, without a jump. It stands out by the same margin on every side of every key: a scale would
    // push a wide key further out sideways than a letter.
    const grow = key.offsetHeight * .03;
    const width = key.offsetWidth + grow * 2, height = key.offsetHeight + grow * 2;
    const x = (box.left + box.width / 2 - frame.left) / zoom - width / 2;
    const y = (box.top + box.height / 2 - frame.top) / zoom - height / 2;
    // The first placement has nowhere to glide from.
    const first = board.dataset.cursor === undefined;
    if (first) cursor.style.transition = "none";
    cursor.style.width = `${width}px`;
    cursor.style.height = `${height}px`;
    cursor.style.translate = `${x}px ${y}px`;
    if (first) { void cursor.offsetWidth; cursor.style.transition = ""; }
    board.dataset.cursor = "";
  });
  const [pressed, setPressed] = useState<string | null>(null);
  const pressedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pressedTimer.current), []);
  const press = (key: string | Special) => {
    window.clearTimeout(pressedTimer.current);
    setPressed(key);
    pressedTimer.current = window.setTimeout(() => setPressed(null), 110);
    focusKeyboardField(field.current);
    if (key !== "back") sound.select();
    switch (key) {
      case "shift": setCapsLock((enabled) => !enabled); return;
      case "symbols": setSymbols((enabled) => !enabled); return;
      case "space": edit(" "); return;
      case "back": edit("", true); return;
      case "newline": edit("\n"); return;
      case "paste": paste(); return;
      case "done": onDone(); return;
      case "speak": speak.start(); return; // Core 3.2.0
      default: edit(upper ? key.toUpperCase() : key);
    }
  };

  const chooseVariant = (key: string) => {
    setPicker(null);
    press(key);
  };

  const handle = (a: string, repeat = false, phase?: PadPhase): Result => {
    if (phase === "release") {
      if (a === "lt") setShiftHeld(false);
      if (a !== "a") return "silent";
      const key = pending.current;
      pending.current = null;
      if (key) press(key.keys[0]);
      return "silent";
    }
    if (picker) {
      if (a === "b") setPicker(null);
      if (a === "left" || a === "right") {
        const direction = a === "left" ? -1 : 1;
        setVariantIndex((at) => (at + direction + picker.keys.length) % picker.keys.length);
        return;
      }
      if (a === "a" && !repeat) chooseVariant(picker.keys[variantIndex]);
      return "silent";
    }
    switch (a) {
      case "left":
      case "right": {
        focusKeyboardField(field.current);
        const index = bottom ? columns[col] : col;
        const count = bottom ? actions.length : keys[row].length;
        const next = (index + (a === "left" ? -1 : 1) + count) % count;
        setCol(bottom ? centerColumn(next) : next);
        return;
      }
      case "up":
        focusKeyboardField(field.current);
        if (row === 0) return onExitUp?.() ? undefined : "edge";
        setRow(row - 1);
        return;
      case "down":
        focusKeyboardField(field.current);
        if (bottom) return "edge";
        setRow(row + 1);
        return;
      case "a": {
        // Core 3.2.0: while the Speak key listens, A stops it (whatever key is focused).
        if (speak.live) { if (!repeat) speak.stop(); return "silent"; }
        if (repeat) {
          if (bottom && actions[columns[col]].id === "back") edit("", true);
          const key = pending.current;
          pending.current = null;
          if (key) {
            setVariantIndex(0);
            setPicker(key);
            sound.open();
          }
          return "silent";
        }
        pending.current = null;
        const base = bottom ? actions[columns[col]].id : keys[row][col];
        if (phase === "press" && !bottom) {
          const variants = keyboardVariants(upper ? base.toUpperCase() : base, locale);
          if (variants.length > 1) {
            focusKeyboardField(field.current);
            pending.current = { row, col, keys: variants };
            return "silent";
          }
        }
        press(base);
        return "silent";
      }
      case "x": edit("", true); return "silent";
      case "y": edit(" "); sound.move(); return "silent";
      case "lt":
        if (repeat) return "silent";
        focusKeyboardField(field.current);
        // From the pad the press has a release to wait for; a key of the keyboard has none and toggles.
        if (phase === "press") setShiftHeld(true);
        else setCapsLock((enabled) => !enabled);
        return;
      case "l3":
        if (repeat) return "silent";
        focusKeyboardField(field.current);
        setCapsLock((enabled) => !enabled);
        sound.tab();
        return;
      case "rt":
        if (repeat) return "silent";
        focusKeyboardField(field.current);
        setSymbols((enabled) => !enabled);
        return;
      case "r3":
        if (!repeat && canPaste) press("paste");
        return "silent";
      case "lb":
      case "rb": return moveCaret(a === "rb") ?? (repeat ? "silent" : undefined);
      default: return false;
    }
  };

  const view = (active: boolean) => {
    // The example uses the real layout and variants without changing the user's
    // pending input, sticky modifiers, cursor, or current key.
    const demo = active && !suspended && !external && padGuide && !guide.complete && !!document.querySelector(".app")
      // Its first-visit guide lives in Aster's window: in the Control Center over a game it would wait behind the game.
      && page === document;
    const rows = demo && symbols ? keyboardRows(locale, layout) : keys;
    // The Cyrillic «е» wherever the letters shown are Cyrillic, whichever language chose them.
    const example = rows.some(line => line.includes("е")) ? "е" : "e";
    const exampleRow = demo ? rows.findIndex(line => line.includes(example)) : -1;
    const preview = exampleRow < 0 ? null : {
      row: exampleRow, col: rows[exampleRow].indexOf(example),
      keys: keyboardVariants(upper ? example.toUpperCase() : example, locale),
    };
    const displayed = preview ?? picker;
    const selected = preview ? 1 : variantIndex;
    return (
      <div className={`osk aster-osk ${active ? "is-active" : ""}`} data-layout={symbols && !demo ? "symbols" : upper ? "upper" : "lower"} role="group" aria-label={t("Keyboard")} aria-description={t("Hold A for character variants")}
        ref={root} data-guide-target="keyboard" onMouseDown={(event) => event.preventDefault()}>
        <span className="osk-cursor" aria-hidden="true" />
        {/* Andrea, 18 Dec: in the expanded weather widget «qualsiasi cosa io faccia non lo manda avanti». The keyboard
            there listens above the Control Center (CENTER_PRIORITY + 2), over the guide's usual layer: the guide sits on
            top of whatever keyboard opened it. */}
        {demo && <FirstVisitGuide steps={KEYBOARD_GUIDE} index={0} onAdvance={guide.finish} onBack={guide.finish} priority={Layer.update + 1000} />}
        {rows.map((line, r) => (
          <div className="osk-row" key={r}>
            {line.map((key, c) => (
              <button type="button" key={key}
                className={`osk-key ${active && (preview?.row ?? row) === r && (preview?.col ?? col) === c ? "is-focused" : ""}${pressed === key ? " is-pressed" : ""}`}
                aria-expanded={displayed?.row === r && displayed.col === c ? true : undefined}
                onClick={() => { setPicker(null); setRow(r); setCol(c); press(key); }}>
                <span className="osk-label">{upper ? key.toUpperCase() : key}</span>
              </button>
            ))}
            {active && displayed?.row === r && <div className="osk-variants" data-guide-target={preview ? "keyboard-variants" : undefined} role="listbox" aria-label={t("Character variants")}
              style={{ "--osk-anchor": `${(displayed.col + .5) * 10}%`, "--osk-variant-count": displayed.keys.length } as CSSProperties}>
              {displayed.keys.map((variant, n) => <button type="button" role="option" key={variant}
                tabIndex={preview ? -1 : undefined} aria-selected={selected === n}
                className={`osk-variant ${selected === n ? "is-focused" : ""}`}
                onClick={preview ? undefined : () => chooseVariant(variant)}>{variant}</button>)}
            </div>}
          </div>
        ))}
        <div className="osk-row osk-actions">
          {actions.map(({ id, label, width }, index) => (
            <button type="button" key={id} data-action={id}
              style={{ gridColumn: `span ${width}` }}
              className={"osk-key " + id + (active && !preview && bottom && columns[col] === index ? " is-focused" : "") + (pressed === id ? " is-pressed" : "") + (id === "speak" && speak.live ? " is-live" : "")}
              aria-label={id === "shift" || id === "symbols" || id === "paste" ? t(label) : undefined}
              aria-pressed={id === "shift" ? upper : id === "symbols" ? symbols : undefined}
              onClick={() => { setRow(keys.length); setCol(centerColumn(index)); press(id); }}>
              {id === "shift" ? <svg viewBox="0 0 24 24" fill={upper ? "currentColor" : "none"} stroke={upper ? "none" : "currentColor"}
                strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {(capsLock ? SHIFT_LOCK : shiftHeld ? SHIFT_ON : SHIFT_OFF).map(d => <path key={d} d={d} />)}
              </svg> : id === "speak" ? <SpeakKeyFace live={speak.live} muted={speak.muted} />
                : id === "paste" ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {PASTE.map(d => <path key={d} d={d} />)}
              </svg> : id === "symbols" ? (symbols ? "ABC" : "#+=") : t(id === "done" && external ? "Done" : label)}
            </button>
          ))}
        </div>
        {speak.shown && <SpeakLine live={speak.live} note={speak.note} />}
      </div>
    );
  };

  return { handle, view, choosingVariant: !!picker, canPaste };
}
