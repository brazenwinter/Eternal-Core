// Core 2.2.0 (UI Tier 1): the word banks for Jarvis's ambient voice (jarvis/ambient.ts), kept apart from the
// event wiring so the picker stays pure and testable in node (ambientLines.test.mjs).
// `{name}` is the game; a line needing a figure is skipped when Core doesn't know it.

export type AmbientLine = { text: string; needs?: ("played" | "percent" | "left")[] };

/** A launch: Core or Steam just started a game. */
export const LAUNCH: AmbientLine[] = [
  { text: "{name}. As good a choice as any, sir." },
  { text: "{name}, then. I'll keep an eye on the time." },
  { text: "Enjoy {name}, sir." },
  { text: "{name} it is. {played} in so far — let's add to it.", needs: ["played"] },
  { text: "Back to {name}. {played} well spent already.", needs: ["played"] },
  { text: "{name}, {percent}% by the achievements. Let's see it higher.", needs: ["percent"] },
];

/** An achievement unlock. */
export const UNLOCKED: AmbientLine[] = [
  { text: "A fresh achievement, sir. Noted." },
  { text: "That one's yours now. {name} is {percent}% done.", needs: ["percent"] },
  { text: "Well done, sir. {left} left in {name}.", needs: ["left"] },
  { text: "{name}: another achievement to your name." },
];

/**
 * Picks a usable line not among `recent` (a ring of picked ids), appending the pick to it; null when no
 * line's figures are known.
 */
export function pickAmbient(bank: AmbientLine[], facts: Record<string, unknown>, recent: string[]): string | null {
  const usable = bank
    .map((line, i) => ({ line, i, id: `${i}:${line.text}` }))
    .filter(({ line }) => (line.needs ?? []).every((need) => facts[need] != null && facts[need] !== ""));
  const fresh = usable.filter((entry) => !recent.includes(entry.id));
  const pool = fresh.length ? fresh : usable;
  if (!pool.length) return null;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  recent.push(chosen.id);
  if (recent.length > 6) recent.splice(0, recent.length - 6);
  return chosen.line.text;
}

/** Fills `{placeholders}` in a picked line from the facts; unknown ones are left as they are (t's own rule). */
export function fillAmbient(text: string, facts: Record<string, unknown>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) =>
    typeof facts[key] === "string" || typeof facts[key] === "number" ? String(facts[key]) : match);
}
