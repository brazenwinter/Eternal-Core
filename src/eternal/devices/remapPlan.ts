// Core 3.4.0 (code check 55): the pure part of remapping (remap.ts), tested on its own.
import type { Action } from "../../input";

/** Core 3.4.0 (code check 55): the whole map after one button changes, or null when it would leave the pad with no
 *  button for Select (A) or for Back (B). A button that did Select or Back hands it to the button that did the new
 *  action (the two swap), so Select and Back are never lost by a change made with that very pad. Pure. */
export function planButton(current: Record<number, Action | "none">, button: number, action: Action | "none"): Record<number, Action | "none"> | null {
  const next = { ...current };
  const before = next[button];
  next[button] = action;
  if ((before === "a" || before === "b") && before !== action) {
    const other = Object.keys(current).map(Number).find((index) => index !== button && current[index] === action);
    if (other !== undefined) next[other] = before;
  }
  const values = Object.values(next);
  return values.includes("a") && values.includes("b") ? next : null;
}
