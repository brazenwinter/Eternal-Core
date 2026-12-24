// Core 3.2.0 (board M32Speak, signed off 24 Dec): the Speak key on Core's keyboard. The pure parts, tested by
// speakRules.test.mjs: where the key may show (never on a password, a code or a sign-in: his rule, no exceptions), the action
// row with the key in it, and how dictated words go into the field. SpeakKey.tsx runs them.

/** What Core can read about the field the keyboard types into, and the dialog around it. */
export type FieldFacts = {
  type?: string | null;
  autocomplete?: string | null;
  inputMode?: string | null;
  name?: string | null;
  id?: string | null;
  placeholder?: string | null;
  label?: string | null;
  /** The text of the dialog the field sits in (its title and hint), when it has one. */
  around?: string | null;
  /** The field marks itself as secret (data-core-secret). */
  secret?: boolean;
};

const SECRET_TYPES = new Set(["password", "email", "tel", "number"]);
const SECRET_AUTOCOMPLETE = /\b(?:current-password|new-password|one-time-code|username|email|cc-[a-z-]+|webauthn)\b/i;
const SECRET_WORDS = /\b(?:pass(?:word|code|phrase)?|pin|otp|one[ -]?time|verification|2fa|two[ -]?factor|sign[ -]?in|log[ -]?in|user ?name|e-?mail|api[ -]?key|key|token|secret|credential|digits)\b/i;
/** Core keeps every key and sign-in it asks for in Windows' Credential Manager, and its prompts say so. */
const AROUND_WORDS = /\b(?:credential manager|password|passcode|sign[ -]?in|log[ -]?in|user ?name|api key|pin|verification code|one[ -]?time code|the four digits)\b/i;

/** Whether the Speak key may show for this field. Anything that looks like a password, a code or a sign-in: no key. */
export function speakAllowed(field: FieldFacts): boolean {
  if (field.secret) return false;
  if (field.type && SECRET_TYPES.has(field.type.toLowerCase())) return false;
  if (field.autocomplete && SECRET_AUTOCOMPLETE.test(field.autocomplete)) return false;
  if (field.inputMode && /^(?:numeric|decimal|tel|email)$/i.test(field.inputMode)) return false;
  const own = [field.name, field.id, field.placeholder, field.label].filter(Boolean).join(" ").replace(/[_-]+/g, " ");
  if (own && SECRET_WORDS.test(own)) return false;
  if (field.around && AROUND_WORDS.test(field.around)) return false;
  return true;
}

export type ActionKey = { id: string; label: string; width: number };

/**
 * The keyboard's bottom row with the Speak key by Space (ten columns in all, as before): Uppercase 1, Symbols 1, Speak 2,
 * Space 3 (2 on a multi-line keyboard), Delete 1, then the rest as they were. Without it the row stays exactly as it was.
 */
export function withSpeakKey<T extends ActionKey>(actions: readonly T[], shown: boolean): readonly ActionKey[] {
  if (!shown) return actions;
  const multiline = actions.some((key) => key.id === "newline");
  const width: Record<string, number> = multiline
    ? { shift: 1, symbols: 1, space: 2, back: 1, newline: 1, done: 2 }
    : { shift: 1, symbols: 1, space: 3, back: 1, done: 2 };
  const out: ActionKey[] = [];
  for (const key of actions) {
    if (key.id === "space") out.push({ id: "speak", label: "Speak", width: 2 });
    out.push({ id: key.id, label: key.label, width: width[key.id] ?? key.width });
  }
  return out;
}

/** Where dictation started: the text before the cursor, a space if one is needed, and the text after. */
export type Insert = { before: string; spacer: string; after: string };

export function insertAt(value: string, caret: number | null): Insert {
  const at = caret == null || caret < 0 || caret > value.length ? value.length : caret;
  const before = value.slice(0, at);
  return { before, spacer: before && !/\s$/.test(before) ? " " : "", after: value.slice(at) };
}

/** The field's text with the words so far in place (replacing what the last words put there), cut to `maxLength`. */
export function withWords(insert: Insert, words: string, maxLength?: number): { value: string; caret: number } {
  const said = words.trim();
  const middle = said ? insert.spacer + said : "";
  // A space after too, when the words land in the middle of a word or before one.
  const gap = said && insert.after && !/^\s/.test(insert.after) ? " " : "";
  let value = insert.before + middle + gap + insert.after;
  let caret = insert.before.length + middle.length;
  if (maxLength != null && maxLength >= 0 && value.length > maxLength) {
    const room = Math.max(0, maxLength - insert.before.length - insert.after.length);
    const cut = middle.slice(0, room);
    value = insert.before + cut + insert.after;
    caret = insert.before.length + cut.length;
  }
  return { value, caret };
}
